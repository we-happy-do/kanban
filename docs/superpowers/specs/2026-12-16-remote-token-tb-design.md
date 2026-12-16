# 内网读写令牌与 `npm run tb` 双模式远程执行设计

## 1. 目标与边界

- **核心需求**：支持项目主/备管理员签发**仅读（`read_only`）**或**读写（`read_write`）**项目令牌，使内网其他机器上的 OpenCode / 管理员无需直连 PostgreSQL，即可通过 `npm run tb` 远程操作单个项目的表格数据与项目设置。
- **「刚刚好」边界**：
  - 严格**单项目作用域**：每个令牌仅绑定其签发项目，不能跨项目读取或写入，不能远程新建/删除项目、不能管理工作区账号。
  - 冻结 `/api/v1/*` 只读契约：`/api/v1/*` 保持只读且零破坏性变更；远程写能力收敛在单一受控端点 `POST /api/tb`。
  - 复用现有业务层：将 `tb` 命令执行引擎迁入 `src/server/tb/`，本地 CLI 与 `POST /api/tb` 100% 共享同一套命令解析、可读名解析与事务校验逻辑。

## 2. 数据模型与迁移

新增只增迁移 `db/migrations/016_token_scope.sql`（同步登记 SHA-256 至 `tests/arch/ratchet-baseline.json`）：

```sql
-- Up Migration
ALTER TABLE project_tokens
  ADD COLUMN scope text NOT NULL DEFAULT 'read_only'
  CHECK (scope IN ('read_only', 'read_write'));

-- Down Migration
ALTER TABLE project_tokens
  DROP COLUMN scope;
```

- 存量令牌默认 `read_only`，零向后兼容风险。
- `src/shared/contracts.ts` 新增 `tokenScopeSchema = z.enum(['read_only', 'read_write'])` 与 `TokenScope` 类型，`Actor` 的 `token` 分支补充 `scope: TokenScope`。

## 3. 令牌签发与鉴权规则

### 3.1 签发与列表（`src/server/integrations/tokens.ts`）

- `issueToken(actor, projectId, { name, expiresAt, allowComments?, scope? })`：
  - 仍要求 `withProjectWriteTx(actor, projectId, 'admin', ...)`，主/备项目管理员均可签发。
  - `scope` 默认 `'read_only'`，支持 `'read_write'`。
- `listTokens(actor, projectId)`：额外返回 `scope: TokenScope`。
- `revokeToken` 不变，项目任意活跃管理员均可撤销。
- `authenticateToken(secret)`（供 `/api/v1/*` 使用）：行为不变，仍仅校验未撤销且未过期，返回 `{ kind: 'token', tokenId, projectId, allowComments, scope }`；`/api/v1/*` 本身仅暴露 `GET` 路由，保持严格只读。

### 3.2 `POST /api/tb` 专用鉴权（`authenticateTbToken(secret)`）

- 校验 `digest(secret)` 命中 `project_tokens` 且 `revoked_at IS NULL AND expires_at > clock_timestamp()`；未命中返回 `401 UNAUTHENTICATED`。
- **实时签发者校验**：联表核验 `issued_by` 仍为活跃已激活账号（`a.disabled_at IS NULL AND a.password_hash IS NOT NULL`）且仍为该项目的活跃管理员（`m.role = 'admin' AND m.exited_at IS NULL`）。一旦签发者被停用、降级为普通成员或移出项目，令牌调用 `POST /api/tb` 立即被拒（`403 FORBIDDEN`）。
- 鉴权通过后返回 `{ tokenId, projectId, scope, issuerUserId, issuerLogin }`。
- 执行命令时使用 `{ kind: 'user', userId: issuerUserId }` 作为业务 `actor`（保证 `withProjectWriteTx` 事务锁内二次校验管理员权限且所有审计事件记在签发者名下），同时通过 `remote` 上下文强制锁定单项目与命令白名单。

## 4. `src/server/tb/` 模块迁移与安全门禁

### 4.1 架构分层合规

- 将 `scripts/tb/` 下的纯业务与命令模块迁至 `src/server/tb/`，确保 `src/app/api/tb/route.ts → @/server/tb/*` 严格遵守 `app → server` 单向分层且兼容 `output: 'standalone'` 构建。
- 拆分超过 500 行的模块以遵守 `defaultMaxSourceLines: 500` 棘轮：
  - `cmd-items.ts` 拆分为 `cmd-items.ts`（查询/单条/归档）与 `cmd-items-batch.ts`（`bulk-update` / `move` / `reparent` / `export` / `import` 入口）；
  - `import-items.ts` 拆分为 `import-parse.ts`（解析、预检、拓扑规划）与 `import-items.ts`（执行引擎）。
- `scripts/tb/runtime.ts`（本地数据库 URL 解析与本机默认管理员解析）与 `scripts/tb.ts`（双模式 CLI 入口）留在 `scripts/`。

### 4.2 远程安全策略门禁（`src/server/tb/remote-policy.ts`）

当 `ctx.remote` 存在时，在进入任何命令处理器前统一拦截：

1. **禁止服务端本地参数**：拒绝 `--target`、`--as`、`--url`、`--token`、`--output`，拒绝非 `-` 的 `--file`（防止探测或读写服务器本地文件系统）。
2. **命令白名单**：
   - **`read_only` 允许**：`projects list|get`、`items list|get|export`、`links list`、`views list`、`settings show`、`settings iterations|statuses|members|fields|templates|tokens list`、`settings workflow show`、`settings workflow templates list`。
   - **`read_write` 额外允许**：`projects update|archive|unarchive`、`items create|update|bulk-update|move|reparent|archive|restore|import`、`links create|delete`、`views save|delete`、`settings iterations save|archive|unarchive|rollover`、`settings statuses save|enable|disable|set-default|reorder`、`settings members add|set-role|remove`、`settings workflow set-defaults|set-rules`、`settings workflow templates save|update|delete|apply`、`settings fields set-required-builtin|save|reorder`、`settings templates set`。
   - **远程模式一律禁止（含 `read_write`）**：`accounts *`、`projects create|delete|set-admin`、`settings members supplement-admin`、`settings tokens create|revoke`（防止远程令牌自我签发或跨项目/工作区越权）。
3. **单项目强绑定（Project Pinning）**：
   - 远程模式下 `--project` 可省略，默认自动绑定 `remote.projectId`；
   - 若显式传入 `--project`，解析后必须等于 `remote.projectId`，否则直接返回 `403 FORBIDDEN`；
   - `projects list` 仅返回绑定的单个项目；
   - `settings workflow templates save|update|delete` 在远程模式下禁止操作工作区级模板（仅限当前项目级模板）。

## 5. `POST /api/tb` 协议与 `npm run tb` 双模式

### 5.1 HTTP 协议（`src/app/api/tb/route.ts`）

- 请求：`POST /api/tb`
  - Header：`Authorization: Bearer <token>`、`Content-Type: application/json`
  - Body：`{ "argv": string[], "stdin"?: string }`（限制总请求体 ≤ 5 MiB，避免恶意大包）
- 响应：`Cache-Control: no-store`
  - 成功（`200`）：`{ ok: true, command, dryRun, data, summary? }`
  - 失败（`400/401/403/404/409/413/500`）：`{ ok: false, error: { code, message, details? } }`，与本地 CLI `--json` 错误契约完全一致。

### 5.2 `npm run tb` 双模式客户端（`scripts/tb.ts`）

- 新增全局选项 `--url <baseUrl>`（或环境变量 `TB_URL`）与 `--token <secret>`（或环境变量 `TB_TOKEN`）。
- 未配置 `url` 时沿用本地直连数据库模式；配置 `url` 时进入远程模式（必须同时提供 `token`，且不允许与 `--target` / `--as` 混用）。
- **透明本地文件桥接**：
  - 远程执行 `items import --file <path>`（`<path> !== '-'`）时，客户端在本机读取文件内容，将参数改写为 `--file -` 并把文件内容放入 HTTP `stdin`；
  - 远程执行 `items export --output <path>` 时，客户端剥离 `--output` 后请求服务端，拿到导出内容后写回本机 `<path>`（JSON 模式保持原有 `{ count, format, output }` 返回结构）。

## 6. Web UI 与 CLI 令牌管理更新

- **Web UI**（`src/app/projects/[projectId]/settings/tokens/page.tsx`、`form.tsx`、`src/actions/project-tokens.ts`、`src/shared/i18n/messages.ts`）：
  - 签发表单新增「权限范围」选择（`仅读（只读 API 与只读 CLI）` / `读写（内网远程 CLI 读写本项目）`，默认 `仅读`）；
  - 已签发令牌列表清晰展示权限徽标（`仅读` / `读写`，以及 `含评论` / `仅元数据`）；
  - 页面提示与文案同步更新（中英文 `zh-CN` / `en`），不再误导为“仅只读”；
  - 改动完成后执行 `1280×800` 与 `1920×1080` 双视口截图并逐张视觉巡检。
- **CLI**（`tb settings tokens create`）：
  - 新增 `--scope <read_only|read_write>`（默认 `read_only`），输出摘要明确标注权限级别。
- **文档**：同步更新 `skills/traceboard-cli/SKILL.md`、`docs/ai-integration.md`、`AGENTS.md`、`README.zh-CN.md`、`README.md`。
