# OpenCode 第一公民化与独立 `tb` 客户端 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 TraceBoard 的远程 `tb` CLI 升级为 OpenCode 第一公民工具链：新增工作区跨项目全局令牌、工作项外部单号幂等同步、面向 AI 巡检与内网 TM 通知的跨项目查询/报表能力，以及零依赖独立单文件远程客户端 `skills/traceboard-cli/tb.mjs` 并全量同步文档与 Skill。

**Architecture:** 服务端新增只增迁移 `017_workspace_tokens_and_external_key.sql`（独立表 `workspace_tokens` + `work_items.external_key/external_url` 唯一约束），在 `src/server/projects/access.ts` 扩展 `AsyncLocalStorage` 远程上下文支持全局令牌全项目访问与写锁实时复核，并向 `src/server/tb/` 增量补齐跨项目查询、外部编号幂等导入、报表与本地令牌管理；前端在 `/admin` 复用 `AdminBrowser` 新增「全局令牌」Tab 并在工作项详情只读展示外部来源；客户端提供零依赖 Node 24 单文件脚本 `skills/traceboard-cli/tb.mjs` 与 `scripts/tb.ts` 共享同一 `POST /api/tb` 契约。

**Tech Stack:** TypeScript 5.9, Node 24, Next.js 16, PostgreSQL (`pg` + `node-pg-migrate`), Zod 4, Vitest, Playwright, Tailwind CSS v4 (`--ws-*` tokens).

**Spec:** [docs/superpowers/specs/2026-12-18-opencode-first-class-tb-design.md](../specs/2026-12-18-opencode-first-class-tb-design.md)

## Global Constraints

- Node 24 (`engines.node: 24.x`)；内循环跑 `npm run check`，全量门禁跑 `npm run verify`。
- 6 层单向依赖：`shared / lib ← components/ui ← server ← actions ← ui ← app`，零跨层环。
- `db/migrations/` 只增不改，新增迁移必须同步登记 SHA-256 至 `tests/arch/ratchet-baseline.json`。
- 所有新建/修改 `src/` 源文件遵守 `defaultMaxSourceLines: 500` 及既有 `sourceFileMaxLines` 棘轮，不新增 `legacyCssMaxLines` 行数，不得擅自放宽基线。
- `/api/v1/*` 只读契约与 OpenAPI 严格冻结不变：不接受 `workspace_tokens`，绝不返回 `login`、`email`、`description` 或凭据。
- `skills/traceboard-cli/tb.mjs` 必须零第三方依赖（仅 Node 24 内置模块与全局 `fetch`），可在仓库外任意孤立目录直接执行。
- 桌面端双视口支持（`1280×800` 与 `1920×1080`），涉 UI 改动必须通过 `npm run verify:evidence` 产出截图并逐张视觉巡检；UI 文案支持 `zh-CN` / `en`。

## Review Focus

1. **全局令牌签发者被停用或撤职后的并发写/读请求**：令牌未过期未吊销但签发者不再是活跃 `workspace_admin` 时，入口鉴权与写事务内 `FOR SHARE` 校验（含 `lockProject` 与 `lockWorkspace`）必须立即返回 `403 FORBIDDEN`（Task 2 测试钉死）。
2. **`externalKey` 命中已归档工作项时的重复拉取导入**：再次导入已归档工作项的外部单号必须预检报 `CONFLICT` 而不静默重复建单（Task 4 测试钉死）。
3. **跨项目 `--due-in-days` 边界与归档过滤**：不带 `--include-overdue` 仅命中 `[today, today+N]` 未完成项，带 `--include-overdue` 额外包含 `< today` 未完成逾期项，已完成项与已归档项目/迭代均被排除（Task 5 测试钉死）。
4. **独立客户端 `tb.mjs` 在仓库外零依赖孤立目录执行**：脱离仓库与 `node_modules` 仍能完成 `config set`、本机 `--file` 导入、`--out` 导出，并在网络不可达时返回合法 JSON 错误与 exit `1`（Task 6 测试钉死）。
5. **权限隔离与 `/api/v1/*` 冻结守卫**：非工作区管理员调用 `/admin` 令牌 Action 返回拒绝，旧单项目令牌调用 `accounts list` / `reports workload` / 跨项目 `items list` 被拒，`/api/v1/*` 拒绝 `workspace_tokens` 且不泄 `login`/`email`（Task 2、Task 3、Task 7 测试钉死）。

---

## File Structure Map

- **Database & Ratchet**
  - Create: `db/migrations/017_workspace_tokens_and_external_key.sql`
  - Modify: `tests/arch/ratchet-baseline.json` (register migration SHA-256)
- **Domain & Auth**
  - Modify: `src/shared/work-item-types.ts`, `src/server/work-items/types.ts`, `src/server/work-items/commands.ts`, `src/server/work-items/detail.ts`
  - Create: `src/server/integrations/workspace-tokens.ts`
  - Modify: `src/server/integrations/tokens.ts`, `src/server/projects/access.ts`
- **TB Server Engine (`src/server/tb/`)**
  - Modify: `src/server/tb/types.ts`, `src/server/tb/remote-policy.ts`, `src/server/tb/dispatch.ts`, `src/server/tb/resolve.ts`, `src/server/tb/csv.ts`, `src/server/tb/cmd-projects.ts`, `src/server/tb/cmd-settings-core.ts`, `src/server/tb/cmd-items.ts`, `src/server/tb/import-parse.ts`, `src/server/tb/import-items.ts`, `src/app/api/tb/route.ts`
  - Create: `src/server/tb/cmd-tokens.ts`, `src/server/tb/items-query.ts`, `src/server/tb/cmd-reports.ts`
- **Standalone Client & Repo CLI**
  - Create: `skills/traceboard-cli/tb.mjs`
  - Modify: `scripts/tb.ts`
- **Web UI & Actions**
  - Modify: `src/actions/admin.ts`, `tests/support/action-permission-matrix.ts`, `src/app/admin/page.tsx`, `src/ui/management/admin-browser.tsx`, `src/app/projects/[projectId]/settings/tokens/page.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/item-detail/readonly-rail-fields.tsx`, `src/shared/i18n/messages.ts`
  - Create: `src/ui/management/admin-token-forms.tsx`, `src/ui/item-detail/external-source-field.tsx`
- **Docs & Skill**
  - Modify: `skills/traceboard-cli/SKILL.md`, `AGENTS.md`, `README.zh-CN.md`, `README.md`, `docs/ai-integration.md`

---

### Task 1: 数据库只增迁移与 `WorkItem` 外部单号领域层

**Files:**

- Create: `db/migrations/017_workspace_tokens_and_external_key.sql`
- Modify: `tests/arch/ratchet-baseline.json`
- Modify: `src/shared/work-item-types.ts:68-168`
- Modify: `src/server/work-items/types.ts:81-101`
- Modify: `src/server/work-items/commands.ts:128-310`
- Modify: `src/server/work-items/detail.ts:41-138`
- Test: `tests/integration/external-key.test.ts`

**Interfaces:**

- Consumes: `db/migrations/016_token_scope.sql`, `src/server/work-items/commands.ts` (`createItem`, `createItemInTx`, `editItem`, `editItemInTx`)
- Produces:
  - DB table `workspace_tokens(id, name, digest, issued_by, created_at, expires_at, revoked_at, allow_comments, scope)`
  - DB columns `work_items.external_key`, `work_items.external_url` + unique index `work_items_project_external_key_uidx`
  - `WorkItemFields` / `WorkItem` / `createItemSchema` / `editItemPatchSchema` 扩展 `externalKey: string | null`、`externalUrl: string | null`

- [ ] **Step 1: 创建只增迁移并登记 SHA-256**

按 Spec §5.1 创建 `db/migrations/017_workspace_tokens_and_external_key.sql`（含 Up 与 Down Migration），计算 `sha256sum db/migrations/017_workspace_tokens_and_external_key.sql` 并写入 `tests/arch/ratchet-baseline.json` 的 `migrations` 字段。

- [ ] **Step 2: 编写失败的集成测试 `tests/integration/external-key.test.ts`**

测试名与断言：

- `supports_external_key_and_url_on_create_edit_detail_and_enforces_project_uniqueness`：
  1. `createItem` 传入 `externalKey: 'REQ-1024'`、`externalUrl: 'https://pm.lan/req/1024'`，返回的 `WorkItem` 与 `loadItemDetailDynamic` 均包含两字段；
  2. 同项目再次 `createItem` 使用相同 `externalKey: 'REQ-1024'` 抛出 `DomainError('conflict')`；
  3. 另一项目使用相同 `externalKey: 'REQ-1024'` 成功创建；
  4. `createItem` 传入非法 `externalUrl: 'javascript:alert(1)'` 抛出 `DomainError('invalid')`；
  5. `editItem` 可更新与清空（`null`）`externalKey` / `externalUrl`；
  6. 归档含 `externalKey` 的工作项后，同项目再创建相同 `externalKey` 仍抛出 `DomainError('conflict')`；
  7. `/api/v1/*` `read('list_items', ...)` 返回结构不含 `externalKey` / `externalUrl`（契约冻结不变）。

- [ ] **Step 3: 运行测试确认失败**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/external-key.test.ts`
Expected: FAIL（`externalKey` / `externalUrl` 未被 schema 或 SQL 支持）

- [ ] **Step 4: 实现 `WorkItem` 外部单号字段读写与唯一冲突映射**

1. `src/shared/work-item-types.ts`：`WorkItemFields` 增加 `externalKey: string | null`、`externalUrl: string | null`；`fieldsSchema` 增加 `externalKey: postgresText.trim().min(1).max(128).nullable()` 与 `externalUrl: postgresText.trim().min(1).max(1000).refine((v) => /^https?:\/\//.test(v)).nullable()`（`createItemSchema` 默认可选/未传写入 `null`）。
2. `src/server/work-items/types.ts`：`workItemSelect` 补充 `w.external_key as "externalKey", w.external_url as "externalUrl"`。
3. `src/server/work-items/commands.ts`：`createItemInTx` 与 `editItemInTx` 持久化 `external_key` / `external_url`；捕获 pg `23505` 且约束名为 `work_items_project_external_key_uidx` 时映射为 `new DomainError('conflict', '该外部编号在当前项目中已存在')`。
4. `src/server/work-items/detail.ts`：`loadItemDetailDynamic` 的 `target` CTE 补选 `w.external_key as "externalKey", w.external_url as "externalUrl"`。

- [ ] **Step 5: 运行集成测试与架构守卫确认通过**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/external-key.test.ts && npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add db/migrations/017_workspace_tokens_and_external_key.sql tests/arch/ratchet-baseline.json src/shared/work-item-types.ts src/server/work-items/types.ts src/server/work-items/commands.ts src/server/work-items/detail.ts tests/integration/external-key.test.ts
git commit -m "feat(db): add workspace_tokens table and work_items external_key"
```

---

### Task 2: 工作区全局令牌服务、双令牌鉴权与跨项目事务锁

**Files:**

- Create: `src/server/integrations/workspace-tokens.ts`
- Modify: `src/server/integrations/tokens.ts:92-160`
- Modify: `src/server/projects/access.ts:68-288`
- Test: `tests/integration/workspace-tokens.test.ts`

**Interfaces:**

- Consumes: Task 1 `workspace_tokens` 表，`src/server/accounts/passwords.ts` (`opaque`, `digest`, `validSecret`)
- Produces:
  - `src/server/integrations/workspace-tokens.ts`:
    - `WorkspaceTokenRecord`: `{ id: Id; name: string; issuedBy: string; issuedByLogin: string; createdAt: Date; expiresAt: Date; revokedAt: Date | null; allowComments: boolean; scope: TokenScope }`
    - `issueWorkspaceToken(actor: Actor, raw: { name: string; expiresAt: string; allowComments?: boolean; scope?: TokenScope }): Promise<{ id: Id; secret: string; scope: TokenScope; allowComments: boolean }>`
    - `listWorkspaceTokens(actor: Actor): Promise<WorkspaceTokenRecord[]>`
    - `revokeWorkspaceToken(actor: Actor, tokenId: Id): Promise<void>`
    - `authenticateWorkspaceToken(secret: string): Promise<Extract<TbTokenAuth, { kind: 'workspace' }> | null>`
  - `src/server/integrations/tokens.ts`:
    - `TbTokenAuth`:
      ```ts
      export type TbTokenAuth =
        | {
            kind: 'workspace';
            tokenId: Id;
            scope: TokenScope;
            allowComments: boolean;
            issuerUserId: Id;
            issuerLogin: string;
          }
        | {
            kind: 'project';
            tokenId: Id;
            projectId: Id;
            scope: TokenScope;
            allowComments: boolean;
            issuerUserId: Id;
            issuerLogin: string;
          };
      ```
    - `authenticateTbToken(secret: string): Promise<TbTokenAuth>`
  - `src/server/projects/access.ts`:
    - `TbRemoteTxContext`:
      ```ts
      export type TbRemoteTxContext =
        | { kind: 'workspace'; tokenId: Id; scope: TokenScope; issuerUserId: Id }
        | { kind: 'project'; tokenId: Id; projectId: Id; issuerUserId: Id };
      ```
    - `assertTbRemoteWriteTokenInTx(client: PoolClient, projectId?: Id): Promise<void>`（在 `lockProject` 与 `lockWorkspace` 内均强制调用）

- [ ] **Step 1: 编写失败的集成测试 `tests/integration/workspace-tokens.test.ts`**

测试名与断言（覆盖 Review Focus #1 与 #5）：

- `manages_workspace_tokens_for_workspace_admins_only`：非工作区管理员调用 `issueWorkspaceToken` / `listWorkspaceTokens` / `revokeWorkspaceToken` 抛 `DomainError('forbidden')`；工作区管理员签发 `read_only` 与 `read_write` 令牌，列表可查，吊销后 `authenticateTbToken` 抛 `DomainError('unauthenticated')`。
- `authenticates_workspace_token_for_tb_and_rejects_on_v1_api`：`authenticateTbToken` 返回 `kind: 'workspace'`；`authenticateToken`（供 `/api/v1/*` 使用）传入全局令牌返回 `null`（冻结契约不受影响）。
- `allows_global_token_access_across_all_projects_and_enforces_live_tx_locks`：
  1. 工作区管理员未加入项目 B 时，全局 `read_only` 令牌在 `withTbRemoteTxContext({ kind: 'workspace', scope: 'read_only', ... })` 下可调用 `listVisibleProjects` 看到项目 A/B、可调用 `requireProject(actor, projectB.id, 'admin')`（用于 `settings show` / `listTokens` / `listWorkflowTemplates`），但调用 `createItem` 或 `updateWorkflowTemplate`（走 `lockWorkspace`）时抛出 `DomainError('forbidden')`；
  2. 全局 `read_write` 令牌可跨未加入项目 B 创建工作项并调用 `createProject`；
  3. 吊销签发者的 `workspace_admin`（或停用该账号）后，即便令牌未过期未吊销，`authenticateTbToken` 与写事务内 `assertTbRemoteWriteTokenInTx` 均立刻抛出 `DomainError('forbidden')`；
  4. 旧单项目令牌仍返回 `kind: 'project'` 且严格隔离跨项目读写。

- [ ] **Step 2: 运行测试确认失败**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/workspace-tokens.test.ts`
Expected: FAIL（`workspace-tokens.ts` 不存在）

- [ ] **Step 3: 实现 `workspace-tokens.ts`、更新 `tokens.ts` 与 `access.ts`**

1. 创建 `src/server/integrations/workspace-tokens.ts` 实现 `issueWorkspaceToken`、`listWorkspaceTokens`、`revokeWorkspaceToken`、`authenticateWorkspaceToken`（`authenticateWorkspaceToken` 校验 `revoked_at IS NULL AND expires_at > clock_timestamp()` 后联表校验 `a.workspace_admin AND a.disabled_at IS NULL AND a.password_hash IS NOT NULL`，不满足抛 `DomainError('forbidden', '全局令牌签发者已不再是活跃工作区管理员')`）。
2. `src/server/integrations/tokens.ts`：`authenticateTbToken` 先调用 `authenticateWorkspaceToken(secret)`，返回 `null` 时回退查 `project_tokens` 并返回 `{ kind: 'project', ... }`；`authenticateToken` 保持不变只查 `project_tokens`。
3. `src/server/projects/access.ts`：
   - 扩展 `TbRemoteTxContext` 为 `'workspace' | 'project'`；
   - `assertTbRemoteWriteTokenInTx(client, projectId?)`：
     - `remote.kind === 'workspace'`：对 `workspace_tokens` 加 `FOR SHARE` 锁复核未吊销、未过期、`scope = 'read_write'` 且签发者为活跃工作区管理员；
     - `remote.kind === 'project'`：若 `!projectId || remote.projectId !== projectId` 抛 `DomainError('forbidden')`，否则按原逻辑 `FOR SHARE` 校验 `project_tokens`；
   - `lockWorkspace(client)` 末尾调用 `await assertTbRemoteWriteTokenInTx(client)`；`lockProject` 继续调用 `await assertTbRemoteWriteTokenInTx(client, projectId)`；
   - `requireProject(actor, projectId, permission, sql)`：当 `tbRemoteTxScope.getStore()?.kind === 'workspace'` 时，查 `select 1 from projects where id = $1`，不存在抛 `DomainError('not_found')`，存在即放行；
   - `listVisibleProjects(actor, options)`：当 `tbRemoteTxScope.getStore()?.kind === 'workspace'` 时返回全部项目（按 `includeArchived` 过滤归档项）。

- [ ] **Step 4: 运行测试并复核旧令牌测试零回归**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/workspace-tokens.test.ts tests/integration/tokens.test.ts tests/integration/tb-remote.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/server/integrations/workspace-tokens.ts src/server/integrations/tokens.ts src/server/projects/access.ts tests/integration/workspace-tokens.test.ts
git commit -m "feat(auth): add workspace-wide tokens and cross-project tx lock enforcement"
```

---

### Task 3: `POST /api/tb` 全局策略、本地 `tokens` 命令与 `login` 透出

**Files:**

- Create: `src/server/tb/cmd-tokens.ts`
- Modify: `src/server/tb/types.ts:46-90`
- Modify: `src/server/tb/remote-policy.ts:1-125`
- Modify: `src/server/tb/dispatch.ts:1-80`
- Modify: `src/server/tb/resolve.ts:79-99`
- Modify: `src/server/tb/cmd-projects.ts:40-65`
- Modify: `src/server/tb/cmd-settings-core.ts:346-354`
- Modify: `src/app/api/tb/route.ts:65-108`
- Test: `tests/integration/tb-workspace-remote.test.ts`

**Interfaces:**

- Consumes: Task 2 `TbTokenAuth`、`TbRemoteTxContext`、`workspace-tokens.ts`
- Produces:
  - `TbRemoteContext`:
    ```ts
    export type TbRemoteContext =
      | { kind: 'workspace'; tokenId: Id; scope: TokenScope; allowComments: boolean }
      | { kind: 'project'; tokenId: Id; projectId: Id; scope: TokenScope; allowComments: boolean };
    ```
  - `TbCommandContext.baseUrl?: string`（`POST /api/tb` 传入安全基地址供后续 Task 4/5 拼装任务 Web `url`）
  - `runTokensCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult>`（`tokens list | create | revoke`）
  - `settings members list` 每项追加 `login: string`、`email: string | null`

- [ ] **Step 1: 编写失败的集成测试 `tests/integration/tb-workspace-remote.test.ts`**

测试名与断言（覆盖 Spec §5.2.4 权限矩阵与 Review Focus #5）：

- `supports_local_workspace_tokens_cli_lifecycle`：本地 CLI 执行 `tokens create --name "OpenCode" --scope read_write --allow-comments`、`tokens list`、`tokens revoke --id <id>` 均成功且输出符合 JSON 契约。
- `enforces_workspace_remote_policy_and_exposes_member_logins`：
  1. 全局 `read_only` 令牌远程调用 `projects list` 返回全工作区全部活跃项目；调用 `accounts list` 返回账号含 `login` 且不含密码哈希；调用 `settings members list --project <CODE>` 返回成员含 `login` 与 `email`；调用 `settings show --project <CODE>` 成功；
  2. 全局 `read_only` 令牌调用 `items create`、`projects create` 返回 `403 FORBIDDEN`；
  3. 全局 `read_write` 令牌可跨项目调用 `projects create`、`items create`（含管理员未加入的项目）及 `settings workflow templates create --shared`；
  4. 全局 `read_write` 令牌调用 `accounts create`、`projects delete`、`projects set-admin`、`settings members supplement-admin`、`settings tokens create`、`tokens list`、`tokens create` 一律返回 `403 FORBIDDEN`；
  5. 旧单项目令牌调用 `accounts list`、`projects create`、`reports workload` 返回 `403 FORBIDDEN`。

- [ ] **Step 2: 运行测试确认失败**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/tb-workspace-remote.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `cmd-tokens.ts`、双类型 `remote-policy.ts`、`route.ts` 与成员 `login` 透出**

1. `src/server/tb/types.ts`：更新 `TbRemoteContext` 为 `'workspace' | 'project'` 联合类型，`TbCommandContext` 新增可选 `baseUrl?: string`；在 `BOOLEAN_FLAGS` 中补齐 Task 5 所需布尔参数（`open`, `overdue`, `include-overdue`, `blocked`, `unassigned`, `unscheduled`, `unestimated`, `include-archived-projects`, `only-overloaded`）。
2. `src/server/tb/cmd-tokens.ts`：实现本地 `tokens list | create | revoke`，复用 `listWorkspaceTokens` / `issueWorkspaceToken` / `revokeWorkspaceToken`。
3. `src/server/tb/remote-policy.ts`：扩展 `resolveCanonicalCommandKey` 识别 `items comments <subAction>`（返回 `items comments list` 等完整三段键）；按 Spec §5.2.4 维护 `WORKSPACE_READ_COMMANDS`、`WORKSPACE_WRITE_COMMANDS`、`PROJECT_READ_COMMANDS`、`PROJECT_WRITE_COMMANDS`，仅对 `remote.kind === 'project'` 拦截 `--shared` 工作流模板。
4. `src/server/tb/dispatch.ts`：注册 `case 'tokens': return runTokensCommand(action, ctx)`；按 `ctx.remote.kind` 构造对应的 `TbRemoteTxContext` 传给 `withTbRemoteTxContext`。
5. `src/app/api/tb/route.ts`：将 `authenticateTbToken` 返回的 `kind` 透传到 `cmdCtx.remote`，并设置 `baseUrl`（优先 `configuredAppUrl()`，若环境未显式配置外部地址则安全回退 `new URL(request.url).origin`）。
6. `src/server/tb/resolve.ts`、`cmd-projects.ts`、`cmd-settings-core.ts`：
   - `resolveProjectForContext` 仅在 `ctx.remote?.kind === 'project'` 时自动绑定并锁定单项目；`workspace` 模式和本地模式一样解析 `--project`；
   - `cmd-projects.ts` `projects list` 仅在 `ctx.remote?.kind === 'project'` 时返回单项目，全局远程模式返回全部项目（按 `includeArchived` 过滤）；
   - `cmd-settings-core.ts` `settings members list` 批量查 `accounts(id, login, email)` 为每条成员补上 `login` 与 `email`。

- [ ] **Step 4: 运行测试确认通过**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/tb-workspace-remote.test.ts tests/integration/tb-remote.test.ts tests/integration/tb-projects.test.ts tests/integration/tb-settings.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/server/tb/types.ts src/server/tb/remote-policy.ts src/server/tb/dispatch.ts src/server/tb/resolve.ts src/server/tb/cmd-projects.ts src/server/tb/cmd-settings-core.ts src/server/tb/cmd-tokens.ts src/app/api/tb/route.ts tests/integration/tb-workspace-remote.test.ts
git commit -m "feat(tb): support workspace tokens, remote policy, and member login output"
```

---

### Task 4: 外部编号 CLI 读写与 `items import` 幂等 Upsert

**Files:**

- Modify: `src/server/tb/resolve.ts:101-140`
- Modify: `src/server/tb/csv.ts:92-145`
- Modify: `src/server/tb/cmd-items.ts:116-308`
- Modify: `src/server/tb/import-parse.ts:39-390`
- Modify: `src/server/tb/import-items.ts:24-228`
- Test: `tests/integration/tb-import.test.ts`

**Interfaces:**

- Consumes: Task 1 `WorkItem.externalKey` / `externalUrl`、`createItemInTx` / `editItemInTx`、Task 3 `ctx.baseUrl`
- Produces:
  - `resolveItemRef(projectId, projectCode, ref)` 支持 `ext:<externalKey>`
  - `items create` / `items update` 支持 `--external-key`、`--external-url`（及 `--input` 中 `externalKey`/`externalUrl`）
  - `items get` 返回对象额外携带 `shortNumber`、`assigneeLogin`、`url`（`item` 自带 `externalKey`/`externalUrl`）
  - `items import` 按 `externalKey` 幂等匹配未归档项更新（保留未传字段），命中归档项报 `CONFLICT`，批次重复 `externalKey` 预检拦截；`results[]` 每项增加 `externalKey: string | null`（`created`/`updated` 保持整数计数不变）

- [ ] **Step 1: 在 `tests/integration/tb-import.test.ts` 中追加失败用例**

新增测试名与断言（覆盖 Spec §5.3 与 Review Focus #2）：

- `idempotently_upserts_by_external_key_preserves_untouched_fields_and_blocks_archived_or_duplicate_keys`：
  1. 首次 `items import`（JSON 含 `externalKey: 'REQ-100'`, `externalUrl: 'https://pm.lan/100'`, `title: '初版需求'`, `priority: 'high'`）创建 1 条，`data.created === 1`、`data.updated === 0`、`data.results[0].externalKey === 'REQ-100'`；
  2. 先用 `items update --item ext:REQ-100 --status 进行中 --due-date 2026-12-25` 修改看板内字段；
  3. 再次 `items import`（仅传 `externalKey: 'REQ-100', title: '更新后需求'`）：`data.created === 0`、`data.updated === 1`，标题更新为 `更新后需求`，且原有状态 `进行中` 与截止日期 `2026-12-25` 完好保留；
  4. `items get --item ext:REQ-100` 返回 `externalKey: 'REQ-100'`、`shortNumber`、`assigneeLogin`、`url`；
  5. 同批次两行重复相同 `externalKey: 'DUP-1'`：预检直接失败且整批零写入；
  6. 归档 `ext:REQ-100` 后再次 `items import` 传入 `externalKey: 'REQ-100'`：预检报错含 `已归档`（`CONFLICT` 语义）且不新建重复项；
  7. CSV 含 `外部编号,外部链接,标题` 表头可正常幂等导入。

- [ ] **Step 2: 运行测试确认失败**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/tb-import.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `ext:` 解析、CSV 别名、`items create/update/get` 与 `items import` 外部编号幂等**

1. `src/server/tb/resolve.ts`：`resolveItemRef` 当 `needle.startsWith('ext:')` 时按 `work_items(project_id, external_key)` 精确查询返回 `{ id, number, version }`。
2. `src/server/tb/csv.ts`：`BUILTIN_HEADER_ALIASES` 补齐 `externalkey` / `external_key` / `外部编号` → `externalKey` 与 `externalurl` / `external_url` / `外部链接` → `externalUrl`。
3. `src/server/tb/cmd-items.ts`：`create` / `update` 允许 `--external-key` / `--external-url`（支持 `none`/`null` 清空），`get` 补查询负责人 `login` 并附带 `shortNumber`、`assigneeLogin`、`url`。
4. `src/server/tb/import-parse.ts`：解析 `externalKey` / `external_key` / `externalUrl` / `external_url`；校验同批次 `externalKey` 唯一性；当无内部 `id/key/number` 但有 `externalKey` 时按项目查询 `work_items`，命中已归档项抛 `TbError('CONFLICT', ...)`，命中未归档项判定为 `update`（`create-only` 拒绝），未命中按 `update-only` 报错或判定为 `create`。
5. `src/server/tb/import-items.ts`：`buildCreateInput` / `buildEditPatch` 透传 `externalKey` / `externalUrl`；`results` 每项补上 `externalKey: item.externalKey`，保持 `created` / `updated` 为数字计数不变。

- [ ] **Step 4: 运行测试确认通过**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/tb-import.test.ts tests/integration/tb-items.test.ts tests/unit/tb-import.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/server/tb/resolve.ts src/server/tb/csv.ts src/server/tb/cmd-items.ts src/server/tb/import-parse.ts src/server/tb/import-items.ts tests/integration/tb-import.test.ts
git commit -m "feat(tb): support external_key idempotent upsert and ext: lookup"
```

---

### Task 5: 跨项目 `items list` 巡检筛选、只读 `comments list` 与 `reports` 报表命令

**Files:**

- Create: `src/server/tb/items-query.ts`
- Create: `src/server/tb/cmd-reports.ts`
- Modify: `src/server/tb/cmd-items.ts:49-128`
- Modify: `src/server/tb/dispatch.ts:25-65`
- Test: `tests/integration/tb-query-reports.test.ts`

**Interfaces:**

- Consumes: Task 3 `TbCommandContext`（含 `remote` 与 `baseUrl`）、`src/server/reporting/{changes,analytics,workload,timezone}.ts`、`src/server/work-items/{comments,links}.ts`
- Produces:
  - `src/server/tb/items-query.ts`: `runItemsListQuery(ctx: TbCommandContext): Promise<TbCommandResult>`
  - `src/server/tb/cmd-items.ts`: 支持 `items comments list --project <P> --item <I> [--cursor <c>] [--limit <n>]`
  - `src/server/tb/cmd-reports.ts`: `runReportsCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult>`（支持 `changes` / `analytics` / `workload`）

- [ ] **Step 1: 编写失败的集成测试 `tests/integration/tb-query-reports.test.ts`**

测试名与断言（覆盖 Spec §5.4 与 Review Focus #3）：

- `queries_items_across_projects_with_due_in_days_open_blocked_and_tm_fields`：
  1. 准备 2 个活跃项目（各含需求池 + 活跃迭代 + 已归档迭代）与 1 个已归档项目；在活跃迭代里创建：今天+2 天到期未完成任务、已逾期 1 天未完成任务、今天+2 天到期已完成任务、被阻塞任务、无排期无负责人任务、带 `externalKey: 'REQ-200'` 任务；
  2. 全局 `read_only` 令牌执行 `items list --open --due-in-days 3`（不传 `--project`、不传 `--scope`）：命中两个活跃项目活跃迭代内 `[today, today+3]` 未完成项，**排除**已逾期项、已完成项、已归档迭代与已归档项目；每条均返回 `projectCode`、`projectName`、`shortNumber`、`assigneeLogin`、`statusName`、`statusCategory`、`iterationName`、`externalKey`、`url`；
  3. 加上 `--include-overdue`：同时命中 `< today` 的未完成逾期项，仍排除已完成项；
  4. 分别校验 `--overdue`、`--blocked`、`--unassigned`、`--unscheduled`、`--unestimated`、`--status-category unstarted,started`、`--external-key "REQ-*"`、`--projects <P1>`、`--field "模块=核心"`（单项目）；
  5. 校验 `--due-before` / `--due-after` 闭区间筛选；
  6. 单项目 `--project <P1>` 返回 `{ project, total, items }`，跨项目返回 `{ projects, total, items }`。
- `supports_readonly_item_comments_list_respecting_allow_comments`：
  1. `allowComments: true` 的令牌调用 `items comments list --project <P> --item <KEY> --limit 1` 返回评论含 `author.login` 及 `nextCursor`，可翻页拉取第 2 页；
  2. `allowComments: false` 的令牌返回 `403 FORBIDDEN`。
- `supports_reports_changes_analytics_and_workload_with_member_logins`：
  1. `reports changes --project <P> --scope <iter> --from ... --to ... --category moved_in` 复用 `listChanges` 正常返回迁入事件；
  2. `reports changes --from ... --to ...`（跨项目默认 `--scope all`）聚合两项目事件，其中移动事件 `category === 'moved'`，每条含 `projectCode`、`shortNumber`、`actorLogin`、`afterAssigneeLogin`、`url`；传入 `--category moved_in` 报错 `INVALID_INPUT`；
  3. `reports analytics --project <P> --iteration <iter>` 返回 KPIs 与成员行（每行含 `assigneeLogin`）；
  4. `reports workload` 跨项目返回团队负荷成员行（每行含 `assigneeLogin`），支持 `--only-overloaded`。

- [ ] **Step 2: 运行测试确认失败**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/tb-query-reports.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `items-query.ts`、`items comments list` 与 `cmd-reports.ts`**

1. `src/server/tb/items-query.ts`（单文件 `< 380` 行）：
   - 按项目集合（单项目 / `--projects` / 全局全部活跃项目）构造参数化 SQL 查询（避免 N+1），关联 `projects`、`statuses`、`accounts`（取 `display_name` 与 `login`）、`iterations`、`blockedByCountSelectSql`；
   - 按 `resolveTimezone()` 计算 `today`，下推全部日期/状态分类/阻塞/未分配/未排期/未估时/`external_key`（精确或前缀 `*`）/自定义字段筛选；
   - 默认 `--scope` 为 `active`（需求池 + 未归档迭代），兼容显式 `--scope backlog | <iter> | all`；
   - 按 `--due-in-days`/`--overdue` 默认 `dueDate:asc, priority:desc` 排序，并用 `ctx.baseUrl ?? configuredAppUrl()` 生成任务直达 `url`。
2. `src/server/tb/cmd-items.ts`：`case 'list'` 委托 `runItemsListQuery(ctx)`；新增 `case 'comments'` 仅支持 `list`（校验 `ctx.remote && !ctx.remote.allowComments` 抛 `FORBIDDEN`，调 `listItemComments` 并批量补 `author.login`）。
3. `src/server/tb/cmd-reports.ts`（单文件 `< 380` 行）：实现 `changes`（单项目+具体 scope 调 `listChanges`；`--scope all` 或跨项目走统一 `work_item_events` 查询并校验 `moved_in`/`moved_out`）、`analytics`（调 `getIterationAnalytics` 并补 `assigneeLogin`）、`workload`（调 `getTeamWorkload` 并补 `assigneeLogin`）。
4. `src/server/tb/dispatch.ts`：注册 `case 'reports': return runReportsCommand(action, ctx)`；`items` 传 `rest` 给 `runItemsCommand` 以支持 `items comments list`。

- [ ] **Step 4: 运行测试确认通过**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/tb-query-reports.test.ts tests/integration/tb-items.test.ts tests/integration/tb-remote.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/server/tb/items-query.ts src/server/tb/cmd-reports.ts src/server/tb/cmd-items.ts src/server/tb/dispatch.ts tests/integration/tb-query-reports.test.ts
git commit -m "feat(tb): add cross-project items query filters, comments list, and reports commands"
```

---

### Task 6: 方案 B 零依赖单文件远程客户端 `skills/traceboard-cli/tb.mjs` 与共享契约测试

**Files:**

- Create: `skills/traceboard-cli/tb.mjs`
- Modify: `scripts/tb.ts:19-41`
- Test: `tests/unit/tb-standalone-client.test.ts`
- Test: `tests/integration/tb-standalone-remote.test.ts`

**Interfaces:**

- Consumes: `POST /api/tb` 协议（`{ argv, stdin? }` → `{ ok, command, dryRun, data, summary? }` / `{ ok: false, error }`）、`~/.config/traceboard/tb.json` 格式
- Produces:
  - 可执行零依赖脚本 `skills/traceboard-cli/tb.mjs`（export `runStandaloneTb(argv, ctx?)` 便于单元测试，同时直接执行时运行 CLI）

- [ ] **Step 1: 编写失败的单元与集成契约测试**

1. `tests/unit/tb-standalone-client.test.ts`（覆盖 Review Focus #4）：
   - `has_zero_external_or_repo_imports`：静态扫描 `skills/traceboard-cli/tb.mjs` 仅允许 `node:*` 导入，无第三方包或相对代码库导入；
   - `runs_from_isolated_temp_dir_without_node_modules`：将 `skills/traceboard-cli/tb.mjs` 复制到 `/tmp/<rand>/tb.mjs`，通过 `execFileSync(process.execPath, [isolatedPath, 'config', 'set', ...])` 与 `config show` / `use` / `remove` 验证在仓库外完全可用且生成 `0600` 配置文件；
   - `rejects_local_flags_and_returns_structured_json_on_network_failure`：传入 `--local` / `--target` / `--as` 返回 exit `1` 与 `INVALID_INPUT` JSON；连不可达端口返回 exit `1` 与合法 JSON 错误（无未捕获异常堆栈）。
2. `tests/integration/tb-standalone-remote.test.ts`：
   - 用同一组远程契约场景同时驱动 `skills/traceboard-cli/tb.mjs`（`runStandaloneTb`）与 `scripts/tb.ts`（`runTb`）调用 `POST /api/tb`：
     - 全局令牌 `items list --open --due-in-days 3`；
     - 本地 `--file <jsonPath>` 桥接 `items import`（含 `externalKey`）；
     - 本地 `--input <jsonPath>` 桥接 `items create`；
     - `items export --format csv --out <outPath>` 自动落盘；
     - 断言两套客户端的退出码、JSON 响应结构与落盘文件内容完全一致。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:unit -- tests/unit/tb-standalone-client.test.ts`
Expected: FAIL（`skills/traceboard-cli/tb.mjs` 不存在）

- [ ] **Step 3: 实现 `skills/traceboard-cli/tb.mjs` 并同步 `scripts/tb.ts` 用法说明**

1. 创建 `skills/traceboard-cli/tb.mjs`（`chmod +x`），仅使用 `node:fs`、`node:os`、`node:path`、`node:stream/consumers`、`node:url` 与全局 `fetch`：
   - 完整实现 `config show|set|use|remove`（权限 `0600`，`TB_CONFIG` / `XDG_CONFIG_HOME` / `TB_URL` / `TB_TOKEN` / `TB_PROFILE` 优先级与 `scripts/tb/config.ts` 一致）；
   - 实现与 `scripts/tb.ts` 一致的 `prepareRemoteRequest`（剥离 `--url/--token/--profile`，桥接 `--file`、`--input/--op/--clone-options` 及 `items create|update` 的 `--fields`，处理 `items export --out` 本地写盘）；
   - 拦截 `--local`/`--target`/`--as` 给出明确中文提示；
   - 增加 `AbortSignal.timeout(30_000)` 与网络/非 JSON 响应兜底错误处理。
2. 更新 `scripts/tb.ts` 顶部 `USAGE_TEXT`，补充 `tokens`、`reports` 与 `items comments list` 子命令说明。

- [ ] **Step 4: 运行单元与集成测试确认通过**

Run: `npm run test:unit -- tests/unit/tb-standalone-client.test.ts && set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/tb-standalone-remote.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add skills/traceboard-cli/tb.mjs scripts/tb.ts tests/unit/tb-standalone-client.test.ts tests/integration/tb-standalone-remote.test.ts
git commit -m "feat(tb): add zero-dependency standalone remote client tb.mjs"
```

---

### Task 7: Web UI —— 工作区「全局令牌」Tab、工作项外部来源展示与项目令牌引导

**Files:**

- Create: `src/ui/management/admin-token-forms.tsx`
- Create: `src/ui/item-detail/external-source-field.tsx`
- Modify: `src/actions/admin.ts:15-88`
- Modify: `tests/support/action-permission-matrix.ts:36-43`
- Modify: `src/ui/management/admin-browser.tsx:11-125`
- Modify: `src/app/admin/page.tsx:1-345`
- Modify: `src/app/projects/[projectId]/settings/tokens/page.tsx:50-65`
- Modify: `src/ui/item-detail/item-detail-editor.tsx`（保持 `<= 891` 行棘轮）
- Modify: `src/ui/item-detail/readonly-rail-fields.tsx:18-51`
- Modify: `src/shared/i18n/messages.ts`
- Test: `tests/e2e/workspace-tokens.spec.ts`

**Interfaces:**

- Consumes: Task 2 `listWorkspaceTokens` / `issueWorkspaceToken` / `revokeWorkspaceToken`、Task 1 `WorkItem.externalKey` / `externalUrl`
- Produces:
  - `src/actions/admin.ts`: `administerWorkspace` 支持 `operation = 'issue-workspace-token' | 'revoke-workspace-token'`（或新增同等级 `workspace-admin` Action 并登记 `ACTION_PERMISSION_MATRIX`）
  - `src/ui/management/admin-browser.tsx`: `AdminSection = 'accounts' | 'projects' | 'tokens'`
  - `src/ui/item-detail/external-source-field.tsx`: `ExternalSourceField({ externalKey, externalUrl }: { externalKey: string | null; externalUrl: string | null })`

- [ ] **Step 1: 编写失败的 E2E 测试 `tests/e2e/workspace-tokens.spec.ts`**

测试名与断言（覆盖 Spec §5.6 与 Review Focus #5）：

- `workspace_admin_can_issue_and_revoke_global_tokens_and_view_item_external_source`（在桌面视口运行）：
  1. 工作区管理员进入 `/admin`，切换到「全局令牌」Tab；
  2. 点击「签发全局令牌」，填写名称、选择「读写」权限、勾选「允许读取评论」、提交，断言页面展示一次性明文令牌与独立 `tb.mjs` 配置命令且支持复制；
  3. 刷新后列表中显示该令牌（状态正常、权限徽标「读写」+「含评论」），不再显示明文；
  4. 打开该行详情抽屉并确认「吊销令牌」，状态变为「已吊销」；
  5. 普通非工作区管理员访问 `/admin` 收到 404；
  6. 打开带有 `externalKey` + `externalUrl` 的工作项详情抽屉，断言展示只读外部编号与带 `target="_blank" rel="noopener noreferrer"` 的外链。

- [ ] **Step 2: 实现 Server Action、`/admin`「全局令牌」Tab 与外部来源只读展示**

1. `src/actions/admin.ts` & `tests/support/action-permission-matrix.ts`：在 `administerWorkspace` 中增加 `issue-workspace-token`（解析 `name`、`scope`、`expiresInDays`、`allowComments`，调用 `issueWorkspaceToken` 并通过 `AdminState` 返回一次性 `tokenSecret` / `credential`）与 `revoke-workspace-token`（调用 `revokeWorkspaceToken`），同步更新 `ACTION_PERMISSION_MATRIX['src/actions/admin.ts']` 的 `domainTarget`。
2. `src/ui/management/admin-token-forms.tsx`（新建，纯 Tailwind v4 + `--ws-*` 令牌）：实现签发全局令牌表单（含一次性明文展示、一键复制、独立 `tb.mjs config set` 示例）与详情抽屉内的吊销确认按钮。
3. `src/ui/management/admin-browser.tsx` & `src/app/admin/page.tsx`：扩展 `AdminSection` 增加 `'tokens'` Tab，并行加载 `listWorkspaceTokens(actor)`，渲染 4 列摘要（名称、权限范围、签发者、状态：正常/已过期/已吊销）与筛选（正常/已过期/已吊销），保持 `src/app/admin/page.tsx` 行数 `< 450`。
4. `src/ui/item-detail/external-source-field.tsx`：无 `externalKey` 且无 `externalUrl` 时返回 `null`；否则渲染紧凑只读外部来源栏（有 `externalUrl` 时以 `target="_blank" rel="noopener noreferrer"` 打开）。接入 `item-detail-editor.tsx`（严守 891 行上限）与 `readonly-rail-fields.tsx`。
5. `src/app/projects/[projectId]/settings/tokens/page.tsx`：在顶部提示条追加引导链接（工作区管理员可前往 `/admin` 签发跨项目全局令牌）。
6. `src/shared/i18n/messages.ts`：同步补齐中英文文案。

- [ ] **Step 3: 运行架构守卫、类型检查与 E2E 测试**

Run: `npm run check && set -a; . ./.env.example; set +a; npm run test:e2e -- tests/e2e/workspace-tokens.spec.ts`
Expected: PASS

- [ ] **Step 4: 执行双视口截图与逐张视觉巡检**

Run: `set -a; . ./.env.example; set +a; npm run verify:evidence -- --screenshots-only --routes "/admin,/projects"`（并确保覆及 `/admin` 全局令牌 Tab 与带外部编号的详情抽屉），使用 `read_file` 逐张检查 `1280×800` 与 `1920×1080` 截图无遮挡、无溢出、无中英混排或对比度问题。

- [ ] **Step 5: 提交**

```bash
git add src/actions/admin.ts tests/support/action-permission-matrix.ts src/ui/management/admin-browser.tsx src/ui/management/admin-token-forms.tsx src/app/admin/page.tsx src/app/projects/[projectId]/settings/tokens/page.tsx src/ui/item-detail/external-source-field.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/item-detail/readonly-rail-fields.tsx src/shared/i18n/messages.ts tests/e2e/workspace-tokens.spec.ts
git commit -m "feat(ui): add workspace global tokens tab in /admin and item external source display"
```

---

### Task 8: 方案 B 全量文档与 Skill 同步 + 全量门禁验证

**Files:**

- Modify: `skills/traceboard-cli/SKILL.md`
- Modify: `AGENTS.md`
- Modify: `README.zh-CN.md`
- Modify: `README.md`
- Modify: `docs/ai-integration.md`

**Interfaces:**

- Consumes: Task 1–7 全部已验证的命令名、参数名与独立客户端路径 `skills/traceboard-cli/tb.mjs`
- Produces: 完整对齐方案 B 的 Skill 与项目文档，且通过全量 CI 级别门禁

- [ ] **Step 1: 重写并同步 `skills/traceboard-cli/SKILL.md`**

确保涵盖：

1. 默认第一公民调用方式为 `node <skill目录>/tb.mjs ... --json`（无需克隆整仓，仓库部署机本地直连数据库才用 `npm run tb -- --local`）；
2. 首次配置流程：向工作区管理员索取内网地址 + `/admin` 签发的全局令牌，仅需执行一次 `config set --profile default ... --default`；
3. 新增完整命令速查：跨项目 `items list`（`--open` / `--due-in-days` / `--include-overdue` / `--overdue` / `--blocked` / `--external-key` / `--field`）、`items comments list`、`reports changes|analytics|workload`、`accounts list`、本地 `tokens list|create|revoke`、`ext:<externalKey>`；
4. 新增两条标准工作流范式：
   - 外部需求/问题 MCP 拉取 → 按 `externalKey` + `externalUrl` 幂等 `items import --dry-run` 再正式写入；
   - 跨项目查 3 天到期未完成任务 → 提取 `assigneeLogin`（域账号/工号）+ `shortNumber` + `title` + `dueDate` + `url` → 调用内网 TM 精准通知。

- [ ] **Step 2: 同步项目文档（`AGENTS.md`、`README.zh-CN.md`、`README.md`、`docs/ai-integration.md`）**

逐一检查并更新所有关于“仅单项目远程令牌”“必须 `npm run tb`”的过时表述，统一说明：

- OpenCode / 团队日常优先通过独立零依赖客户端 `skills/traceboard-cli/tb.mjs` + 工作区全局令牌（`/admin` 签发，经 `POST /api/tb`）跨项目读写与巡检；
- 单项目 `project_tokens` 与 `/api/v1/*` 只读契约继续保持兼容与冻结。

- [ ] **Step 3: 运行全量验证门禁**

Run:

```bash
npm run check
npm run verify
```

Expected: `format:check`、`lint`、`typecheck`、`test:unit`、`build`、`test:integration`、`test:e2e` 全部绿灯退出码 `0`。

- [ ] **Step 4: 提交**

```bash
git add skills/traceboard-cli/SKILL.md AGENTS.md README.zh-CN.md README.md docs/ai-integration.md
git commit -m "docs(tb): switch skill and project docs to standalone tb.mjs and global tokens"
```
