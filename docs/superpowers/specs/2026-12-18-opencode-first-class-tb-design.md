# OpenCode 第一公民化：全局令牌、外部编号幂等同步、跨项目巡检与独立 `tb` 客户端设计

## 1. 背景、意图与核心动机

TraceBoard 面向 5–30 人小团队的私有部署，坚持「刚刚好（Just-Enough）」哲学：不在 Web 应用内堆砌重型消息推送中心、定时任务调度器或平台连接器，而是把 **OpenCode 这类 AI Agent 终端工具作为看板的第一公民**，由 OpenCode 在团队成员/管理员本机充当编排层：

1. **拉取入库（偶尔 1–2 次/周）**：OpenCode 通过内网需求平台与问题平台的 MCP 拉取需求与缺陷，按**外部单号**（如需求号、问题单号）幂等同步到 TraceBoard，不重复建单、已存在则增量更新。
2. **检索分析**：OpenCode 调用 AI 跨项目检索看板数据（如“查找最近 3 天即将到期的未完成任务”、逾期/阻塞/最近变更/成员负荷）。
3. **直连内网 TM 通知**：拿到任务与负责人后，利用团队账号现有的 `login`（即内网域账号/工号）和看板任务直达链接，直接经内网 TM 工具触达相关人，不由人在 Web 页面上手工通知。

现有 `tb` CLI（[2026-12-16-remote-token-tb-design.md](2026-12-16-remote-token-tb-design.md)）存在四个结构性缺口，限制了上述闭环：

- 远程令牌强绑单项目（`project_tokens.project_id NOT NULL`），小团队跨多项目巡检必须签发多把令牌、切换多个 profile；
- 缺少按外部单号幂等去重的存储与导入能力（现有自定义字段仅支持 `single_select | multi_select | number`，无文本类型）；
- `items list` 缺跨项目查询、日期/到期/状态分类/阻塞/自定义字段筛选，缺 `assigneeLogin` 与 Web `url`，且后端现成的变更流水、迭代统计与团队负荷报表尚未接入 CLI；
- CLI 只能通过 `npm run tb` 在完整代码库内运行，其他机器上的 OpenCode 无法脱离仓库开箱即用。

---

## 2. 目标、非目标与反目标

### 目标（Goals）

- **全局跨项目令牌**：工作区管理员可签发一把全局令牌（`read_only` / `read_write`），直接对团队内全部项目生效，无需逐项目签发令牌或补位成员。
- **外部单号幂等去重**：工作项支持可选的 `externalKey`（同项目唯一）与 `externalUrl`；`items import` 原生按 `externalKey` 幂等创建或增量更新，支持多次反复拉取同步而不产生重复工作项。
- **面向 AI 巡检与 TM 通知的数据完备性**：
  - `items list` 省略 `--project` 时默认跨全部未归档项目查询，补齐日期/到期/未完成/阻塞/自定义字段/外部单号等筛选；
  - 任务列表、详情、成员列表、报表结果直接带出 `assigneeLogin` / `login`（直通内网 TM 域账号）、`projectCode`、`shortNumber` 与任务 Web 直达 `url`；
  - 将后端已有的 `changes` / `analytics` / `workload` 与只读 `comments list` 接入 `tb` CLI。
- **零依赖独立远程客户端（方案 B 全量切换）**：提供不依赖仓库和 `node_modules` 的 Node 24 单文件客户端 `skills/traceboard-cli/tb.mjs`，与 `skills/traceboard-cli/SKILL.md` 一同分发；同时完整同步仓内 `scripts/tb.ts`、所有文档与技能说明，不留旧方案残留。

### 非目标（Non-Goals）

- 不在 TraceBoard 内置定时任务、Webhook 推送、内网 TM 协议适配或站内通知中心。
- 不做“通知已发送”回写状态机或防重复通知去重（用户明确表示重复通知无妨，不把看板做重）。
- 不新增评论/检查清单/附件的 CLI 写命令（本次仅暴露只读 `items comments list` 供 AI 查上下文）。
- 不改写冻结的 `/api/v1/*` 只读契约与 OpenAPI（`/api/v1/*` 继续仅支持原有 `project_tokens` 且严格禁返 `login`、`email`、描述与凭据）。
- 不改 `accounts` 表结构（团队建号时已将内网 TM 域账号/工号直接存入 `accounts.login`，`display_name` 为人名）。

### 反目标（Anti-Goals）

- 禁止远程令牌（即便是全局 `read_write` 令牌）自我签发/吊销令牌、创建账号或永久删除项目（防止单把令牌泄露后权限永久扩散或不可逆删库）。
- 禁止破坏现有单项目 `project_tokens` 的隔离性与既有集成测试（向后兼容旧令牌）。
- 禁止在单文件远程客户端 `skills/traceboard-cli/tb.mjs` 中引入任何第三方 npm 依赖或服务端源码引用。

---

## 3. 约束与架构红线

- **6 层单向依赖**：`shared / lib ← components/ui ← server ← actions ← ui ← app`，零跨层环。
- **只增迁移与校验和**：新增 `db/migrations/017_workspace_tokens_and_external_key.sql`（不可改旧迁移），并同步登记 SHA-256 至 `tests/arch/ratchet-baseline.json`。
- **源文件行数棘轮**：所有新建或修改的 `src/` 源文件遵守 `defaultMaxSourceLines: 500`，必要时拆分为高内聚子模块（如 `src/server/tb/cmd-reports.ts`、`src/server/tb/cmd-tokens.ts`、`src/server/tb/items-query.ts`），不得擅自放宽基线。
- **安全与隐私边界**：
  - `/api/v1/*` 只读 API 保持严格冻结，绝不返回 `login`、`email` 或 `description`；
  - `POST /api/tb` 继续使用 `Cache-Control: no-store`、5 MiB 请求体上限、Bearer 鉴权与事务内实时锁校验；
  - 本地配置文件 `~/.config/traceboard/tb.json` 保持 `0600` 权限，位于仓库外，禁止在 CLI 输出中回显明文令牌（仅首次签发时展示一次）。
- **UI 规范与视觉巡检**：新增/修改的 Web UI 仅支持桌面视口（`1280×800` 与 `1920×1080`），遵守 `DESIGN.md` 与 `--ws-*` 语义令牌，且提 PR 前必须产出双视口截图并逐张视觉巡检。

---

## 4. 方案对比与选型

讨论过程中明确排除了“在看板内自建 MCP Server / 定时任务 / 内置 TM 推送”（违背「刚刚好」原则与 `AGENTS.md` 不再维护远程 MCP 层的约束），重点对比了以下两个实际可行方案：

| 维度              | 方案 A：仅增强服务端与仓内 `npm run tb`               | 方案 B（已选定）：方案 A + 零依赖单文件远程客户端 `tb.mjs` 随 Skill 分发                        |
| ----------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 服务端能力        | 全局令牌 + `externalKey` 幂等 + 跨项目查询 + 报表     | 与方案 A 完全一致                                                                               |
| OpenCode 接入方式 | 每台跑 OpenCode 的机器都需 clone 整仓并 `npm install` | 复制 `skills/traceboard-cli/`（含 `SKILL.md` + `tb.mjs`）并配一次地址和全局令牌，无需仓库与依赖 |
| 维护成本          | 无额外客户端文件                                      | 多维护 ~250 行零依赖单文件脚本（纯 `POST /api/tb` 薄壳），通过共享契约测试防漂移                |
| 适用性            | 仅适合维护看板仓库的开发者本机                        | 适合团队任意成员/PM 的日常电脑，真正实现 OpenCode 第一公民化                                    |

**最终选定：方案 B**，并且全量更新仓内 CLI、Skill、项目文档与 README，避免新旧两套范式混杂。

---

## 5. 详细设计

### 5.1 数据库变更（`db/migrations/017_workspace_tokens_and_external_key.sql`）

新增只增迁移文件，包含两部分：

1. **新增工作区全局令牌表 `workspace_tokens`**（独立于 `project_tokens`，零影响现有单项目令牌与 `/api/v1/*`）：

```sql
CREATE TABLE workspace_tokens (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  digest text NOT NULL UNIQUE,
  issued_by uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz,
  allow_comments boolean NOT NULL DEFAULT false,
  scope text NOT NULL DEFAULT 'read_only' CHECK (scope IN ('read_only', 'read_write'))
);
CREATE INDEX workspace_tokens_created ON workspace_tokens(created_at DESC, id);
```

2. **为 `work_items` 增加外部单号与外部链接列**：

```sql
ALTER TABLE work_items
  ADD COLUMN external_key text CHECK (
    external_key IS NULL OR (length(btrim(external_key)) BETWEEN 1 AND 128 AND external_key = btrim(external_key))
  ),
  ADD COLUMN external_url text CHECK (
    external_url IS NULL OR (
      length(btrim(external_url)) BETWEEN 1 AND 1000
      AND external_url = btrim(external_url)
      AND external_url ~ '^https?://'
    )
  );

CREATE UNIQUE INDEX work_items_project_external_key_uidx
  ON work_items(project_id, external_key)
  WHERE external_key IS NOT NULL;
```

- `external_key` 区分大小写按精确去首尾空白文本匹配（如 `REQ-1024`、`ISSUE-42`、`gh:org/repo#42`），保证不同外部系统前缀不会误撞。
- 唯一索引覆盖未归档与已归档工作项：已归档工作项继续保留其 `external_key` 占用，防止二次拉取悄悄重复建单。
- Down migration 反向删除唯一索引、删除 `external_url`/`external_key` 列、删除 `workspace_tokens` 表。

---

### 5.2 全局令牌鉴权与「全部项目生效」权限模型

#### 5.2.1 令牌管理业务层（`src/server/integrations/tokens.ts` 或拆出 `workspace-tokens.ts`）

- `issueWorkspaceToken(actor, { name, expiresAt, allowComments?, scope? })`：
  - 通过 `withWorkspaceAdminTx(actor, ...)` 校验 `actor` 为活跃工作区管理员（`workspace_admin = true AND disabled_at IS NULL AND password_hash IS NOT NULL`）；
  - 使用现有 `opaque()` + `digest()` 生成一次性密钥并落库，返回 `{ id, secret, scope, allowComments }`。
- `listWorkspaceTokens(actor)`：校验 `requireWorkspaceAdmin(actor)`，按 `created_at DESC, id` 返回 `{ id, name, issuedBy, issuedByLogin, createdAt, expiresAt, revokedAt, allowComments, scope }`。
- `revokeWorkspaceToken(actor, tokenId)`：在 `withWorkspaceAdminTx` 内将 `revoked_at = coalesce(revoked_at, clock_timestamp())`，不存在返回 `not_found`。

#### 5.2.2 `POST /api/tb` 双令牌鉴权（`authenticateTbToken(secret)`）

- 先查 `workspace_tokens`（`digest = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()`）：
  - 命中后联表核验 `issued_by` 仍为活跃已激活的工作区管理员（`a.workspace_admin AND a.disabled_at IS NULL AND a.password_hash IS NOT NULL`）；若签发者被停用或被撤掉工作区管理员角色，立即返回 `403 FORBIDDEN`；
  - 返回 `{ kind: 'workspace', tokenId, scope, allowComments, issuerUserId, issuerLogin }`。
- 若未命中 `workspace_tokens`，再按原逻辑查 `project_tokens`（保持旧单项目令牌 100% 兼容）：
  - 返回 `{ kind: 'project', tokenId, projectId, scope, allowComments, issuerUserId, issuerLogin }`。
- 两者皆未命中返回 `401 UNAUTHENTICATED`。

#### 5.2.3 全部项目生效的上下文与事务锁（`src/server/projects/access.ts`）

扩展 `TbRemoteTxContext` 为联合类型：

```ts
export type TbRemoteTxContext =
  | { kind: 'workspace'; tokenId: Id; scope: TokenScope; issuerUserId: Id }
  | { kind: 'project'; tokenId: Id; projectId: Id; issuerUserId: Id };
```

在 `withTbRemoteTxContext` 作用域内：

1. **`requireProject(actor, projectId, permission, sql)`**：
   - 若当前处于 `remote.kind === 'workspace'`：
     - 校验项目存在（`select 1 from projects where id = $1`），不存在返回 `not_found`；
     - 放行项目存在性校验（包括 `settings show`、`settings tokens list`、`settings workflow templates list` 这类只读管理元数据查询，行为与现有单项目 `read_only` 令牌保持一致），**不要求 `issuerUserId` 存在于 `project_members`**，从而实现一把全局令牌直接覆盖全部项目（包括新建项目与其他管理员创建的项目）；
     - 写权限隔离由两道防线保证：入口层 `remote-policy.ts` 命令白名单拦截 + 事务层 `assertTbRemoteWriteTokenInTx` 实时锁校验。
2. **`lockProject` 与 `lockWorkspace` → `assertTbRemoteWriteTokenInTx(client, projectId?)`**：
   - 在 `lockProject` 与 `lockWorkspace`（覆盖 `withProjectWriteTx`、`withWorkspaceWriteTx`、`withWorkspaceAdminTx` 及 `templates.ts#lockEditableTemplate` 等全部写事务入口）内统一调用 `assertTbRemoteWriteTokenInTx`；
   - 若 `remote.kind === 'workspace'`：在写事务内对 `workspace_tokens` 行加 `FOR SHARE` 锁，实时复核 `revoked_at IS NULL AND expires_at > clock_timestamp()`、`scope = 'read_write'` 且签发者仍为活跃工作区管理员；
   - 若 `remote.kind === 'project'`：保持原有单项目令牌实时锁校验（且在 `lockWorkspace` 且未绑定该项目时拒绝越权）。
3. **`listVisibleProjects(actor, options)`**：
   - 若当前处于 `remote.kind === 'workspace'`：返回工作区全部项目（默认仅活跃项目，`includeArchived: true` 时含归档项目），顺序与现有保持一致。
4. **审计归属**：写操作沿用 `actor = { kind: 'user', userId: issuerUserId }`，事件表 `work_item_events` / `project_audit_events` 继续记录在签发该令牌的工作区管理员名下。

#### 5.2.4 远程安全策略矩阵（`src/server/tb/remote-policy.ts`）

远程模式继续统一拦截本地文件/连接参数（`--target`、`--as`、`--url`、`--token`、`--out`、非 `-` 的 `--file`、非内联/非 `-` 的 JSON 文件参数）。命令白名单按令牌类型分档：

| 令牌类型                      | 允许的只读命令（`read_only` & `read_write`）                                                                                                                                                                                                                                                                         | 额外允许的写命令（仅 `read_write`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 一律禁止（仅本地 CLI / Web）                                                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **全局令牌（`workspace`）**   | `projects list\|get`、`items list\|get\|export`、`items comments list`、`links list`、`views list`、`reports changes\|analytics\|workload`、`accounts list`、`settings show`、`settings iterations\|statuses\|members\|fields\|templates\|tokens list`、`settings workflow show`、`settings workflow templates list` | `projects create\|update\|archive\|unarchive`、`items create\|update\|bulk-update\|move\|reparent\|archive\|restore\|import`、`links create\|delete`、`views save\|delete`、`settings iterations save\|archive\|unarchive\|rollover`、`settings statuses save\|enable\|disable\|set-default\|reorder`、`settings members add\|set-role\|remove`、`settings workflow set-default\|save-rules`、`settings workflow templates create\|update\|delete\|apply`（含 `--shared`）、`settings fields save\|reorder\|set-required-builtins`、`settings templates set` | `accounts create`、`projects delete`、`projects set-admin`、`settings members supplement-admin`、`settings tokens create\|revoke`、`tokens *` |
| **旧单项目令牌（`project`）** | 原有只读白名单 + `items comments list` + 单项目 `reports changes\|analytics`（禁止 `accounts list` 与跨项目 `reports workload`）                                                                                                                                                                                     | 保持原有单项目写白名单不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 保持原有禁止项不变                                                                                                                            |

---

### 5.3 外部单号幂等同步（`externalKey` / `externalUrl`）

#### 5.3.1 领域模型与写命令

- `WorkItem`（`src/shared/work-item-types.ts`）新增 `externalKey: string | null`、`externalUrl: string | null`。
- `createItemSchema` / `editItemPatchSchema` / `createItemInTx` / `editItem` 支持写入与清空（`null`）`externalKey`、`externalUrl`：
  - URL 校验：非空时必须以 `http://` 或 `https://` 开头且长度 `<= 1000`；
  - 唯一冲突处理：PostgreSQL 唯一约束 `work_items_project_external_key_uidx` 冲突（错误码 `23505`）统一映射为 `DomainError('conflict', '该外部编号在当前项目中已存在')`。
- `tb items create` / `tb items update` 新增选项 `--external-key <key|none>`、`--external-url <url|none>`（JSON `--input` 同步支持 `externalKey` / `externalUrl` 字段）。
- `resolveItemRef(projectId, projectCode, ref)` 新增 `ext:<externalKey>` 前缀解析，避免与数字编号或 `PROJ-12` 歧义；例如 `tb items get --project PROJ --item ext:REQ-1024`。

#### 5.3.2 `tb items import` 幂等 Upsert 规则（`src/server/tb/import-parse.ts` & `import-items.ts`）

支持 JSON 字段 `externalKey`（别名 `external_key`）与 `externalUrl`（别名 `external_url`），CSV 表头同步支持 `externalKey` / `externalUrl` / `外部编号` / `外部链接`。

每行判定 `create` vs `update` 的优先级：

1. 若行内给出内部标识（`id` / `key` / `number`）→ 按既有逻辑解析目标工作项（`update`）；
2. 否则若行内给出非空 `externalKey`：
   - 先检查本批次内是否重复出现相同 `externalKey`，重复则在预检阶段直接报错拦截；
   - 查询 `work_items WHERE project_id = $1 AND external_key = $2`：
     - **命中且 `archived_at IS NULL`** → 判定为 `update`（`create-only` 模式下报错 `INVALID_INPUT`），仅更新本次输入中显式提供的字段，保留看板内已有状态、排期、负责人、自定义字段等未传字段；
     - **命中但 `archived_at IS NOT NULL`** → 预检报错 `CONFLICT`（`外部编号 "<key>" 对应的工作项 <CODE>-<N> 已归档，请先恢复或更换编号`），防止静默重建重复单；
     - **未命中** → `update-only` 模式下报错 `NOT_FOUND`，否则判定为 `create` 并写入 `externalKey` / `externalUrl`。
3. 均未给出 → 按既有逻辑判定为 `create`。

**执行结果返回兼容增强（非破坏性）**：保留 `items import` 现有响应结构 `{ created: number, updated: number, failed: ImportRowError[], results: [...] }`（不破坏既有 `--json` 消费端与集成测试），在 `results[]` 每项内同步带上 `externalKey: string | null`（且 `results[i].item` 本身已包含 `externalKey` / `externalUrl`），便于 OpenCode 记录同步汇总。

---

### 5.4 面向 AI 巡检与 TM 通知的查询、成员与报表补齐

#### 5.4.1 `tb items list` 跨项目与高价值筛选（`src/server/tb/cmd-items.ts` + 拆分 `src/server/tb/items-query.ts`）

- **项目范围解析**：
  - 传入 `--project <ref>`：单项目查询（与原行为一致）；
  - 传入 `--projects <ref1,ref2>`：指定多个项目（全局令牌或本地模式允许，旧单项目令牌拒绝）；
  - 省略 `--project` 与 `--projects`：
    - 旧单项目令牌 → 自动绑定单项目（兼容原有行为）；
    - 全局令牌或本地模式 → **自动查询全部未归档项目**（可通过 `--include-archived-projects` 含归档项目）。
- **作用域（`--scope`）默认值**：
  - 单项目或跨项目省略 `--scope` 时，默认查**所有未归档作用域**（需求池 + 该项目下所有 `archived_at IS NULL` 的迭代），这样 `tb items list --open --due-in-days 3` 无需额外记 `--scope all` 就能直接命中当前进行中迭代的任务；
  - 显式传 `--scope backlog`、具体迭代名或 `--scope all`（含已归档迭代的查询语义按需明确：`all` 保持原逻辑覆盖所有迭代，`active` 仅未归档作用域；跨项目模式支持 `active | backlog | all`）。
- **新增筛选参数**（均在 SQL 层直接下推，不拉全表到 JS 内存过滤）：
  - `--open`：仅未完成（`s.category <> 'completed'`）；
  - `--status-category <unstarted|started|completed>`：支持逗号多值；
  - `--due-in-days <N>`：非负整数；按服务端业务时区 `resolveTimezone()`（默认 `APP_TIMEZONE` 即 `Asia/Shanghai`）计算当天 `today`，筛选 `s.category <> 'completed' AND w.due_date IS NOT NULL AND w.due_date >= today AND w.due_date <= today + N`；
  - `--include-overdue`：配合 `--due-in-days <N>` 使用时，改为 `w.due_date <= today + N`（即包含已逾期 + 未来 N 天内到期）；
  - `--overdue`：已逾期且未完成（`s.category <> 'completed' AND w.due_date IS NOT NULL AND w.due_date < today`）；
  - `--due-before <YYYY-MM-DD>`、`--due-after <YYYY-MM-DD>`：闭区间日期筛选（独立使用时不过滤状态，可组合 `--open`）；
  - `--blocked`：复用 `blockedQuickFilterSql`；
  - `--unassigned`、`--unscheduled`（`start_date IS NULL AND due_date IS NULL`）、`--unestimated`（`estimate_days IS NULL` 且无活跃子项）；
  - `--external-key <pattern>`：精确匹配，或末尾带 `*` 做前缀匹配（如 `--external-key "REQ-*"`）；
  - 扩展已有筛选：`--type`、`--priority`、`--status`（单项目下）支持逗号多值；`--assignee` 支持按 `login` / `displayName` / `unassigned` 跨项目解析（跨项目时按工作区账号匹配）；`--field <字段名=值1,值2>`（可重复传入，单项目模式下按自定义字段筛选）。
- **排序与条数**：支持 `--sort <dueDate|startDate|priority|number|status|assignee|title|estimateDays>:<asc|desc>`；跨项目模式下默认按 `dueDate:asc`（或 `projectCode:asc, number:asc`），使用 `--due-in-days` / `--overdue` 时默认按 `dueDate:asc, priority:desc`。
- **返回数据结构增强**（`items list` 每项 & `items get` 的 `item`）：
  - 必带字段：`projectId`、`projectCode`、`projectName`、`shortNumber`（`${projectCode}-${number}`）、`statusName`、`statusCategory`、`assigneeId`、`assigneeName`、`assigneeLogin`（`string | null`，直通内网 TM 域账号）、`externalKey`、`externalUrl`、`scope`、`iterationName`（`string | null`）、`url`（任务 Web 直达链接，优先使用 `configuredAppUrl()`，在 `POST /api/tb` 请求且 `APP_BASE_URL` 未显式指向外部地址时可复用安全基地址；统一生成 `${baseUrl}/projects/${projectId}/items/${id}`）。
  - 兼容原有结构：`items list` 单项目时继续返回 `{ project, total, items }`；跨项目时返回 `{ projects, total, items }`（保留 `total` 和 `items` 字段，避免破坏消费端）。

#### 5.4.2 成员与账号的 `login` 透出

- `tb settings members list`：在 `src/server/tb/cmd-settings-core.ts` 层通过批量查询 `accounts(id, login, email)` 为每位成员补上 `login` 与 `email`（不改变 `listProjectMembers` 的公共返回签名，防止误泄漏到 `/api/v1/*`）。
- `tb accounts list`：全局令牌远程只读放行，返回 `{ id, login, displayName, email, active, ready, workspaceAdmin }`（不含任何密码或临时凭据）。

#### 5.4.3 只读评论与报表命令（复用现有 `src/server/reporting/*`）

1. **评论只读翻页**：
   - `tb items comments list --project <P> --item <I> [--cursor <c>] [--limit <1-50>]`
   - 尊重远程令牌的 `allowComments` 开关（未开启时返回 `403 FORBIDDEN`），每条评论的 `author` 附带 `login`。
2. **新增 `reports` 资源命令（`src/server/tb/cmd-reports.ts`）**：
   - `tb reports changes [--project <P> | --projects P1,P2] [--scope <backlog|iter|all>] --from <ISO> --to <ISO> [--type all|task|requirement|defect] [--category created|completed|reopened|moved|moved_in|moved_out|created_completed] [--cursor <c>]`
     - **默认 `--scope`**：省略 `--scope` 时默认 `all`（与 `items list` 保持一致）。
     - **单项目 + 具体作用域**（显式指定单个 `--project` 且 `--scope` 为 `backlog` 或具体迭代）：直接复用 `listChanges`，完整支持相对于该作用域的 `moved_in` / `moved_out` 分类；
     - **全作用域（`--scope all`）或跨项目模式（省略 `--project` / 指定 `--projects`）**：走统一的 `work_item_events` 聚合查询（覆盖目标项目集合在 `[from, to)` 内的事件，按 `occurred_at DESC, id DESC` 排序与游标翻页），其中 `kind = 'moved'` 统一归类为 `moved`；若在此模式下传入 `--category moved_in` 或 `moved_out`，直接返回 `INVALID_INPUT`（提示需指定单个 `--project` 与具体 `--scope` 才能区分迁入/迁出）；每条结果补齐 `projectCode`、`shortNumber`、`actorLogin`、`afterAssigneeLogin`、`url`。
   - `tb reports analytics --project <P> --iteration <iter> [--period iteration|month|week] [--month YYYY-MM] [--week YYYY-MM-DD] [--type all|task|requirement|defect] [--unit days|count] [--tz <IANA>]`
     - 复用 `getIterationAnalytics`，并为 `members` 补齐 `assigneeLogin`。
   - `tb reports workload [--projects P1,P2] [--period month|week] [--month YYYY-MM] [--week YYYY-MM-DD] [--type all|task|requirement|defect] [--status-scope active|open] [--only-overloaded] [--tz <IANA>]`
     - 复用 `getTeamWorkload`（天然跨项目！），为 `members` 补齐 `assigneeLogin`（直通 TM 提醒过载成员）。
3. **新增本地/管理 `tokens` 资源命令（`src/server/tb/cmd-tokens.ts`）**（仅本地 CLI 模式允许，远程禁止）：
   - `tb tokens list`
   - `tb tokens create --name "<名称>" [--scope read_only|read_write] [--allow-comments] [--expires-in-days 90 | --expires-at <ISO>]`
   - `tb tokens revoke --id <token-id>`

---

### 5.5 方案 B 核心：零依赖单文件远程客户端与全量切换

#### 5.5.1 `skills/traceboard-cli/tb.mjs`

- **定位**：OpenCode 第一公民远程执行客户端，**纯 Node 24 ESM 单文件（零 npm 依赖，不 import 任何 `src/` 或 `scripts/` 代码）**，文件头带 `#!/usr/bin/env node` 且具备可执行权限。
- **使用方式**：
  - 脱离仓库任意目录执行：`node /path/to/skills/traceboard-cli/tb.mjs <command> --json`（或软链/放入 PATH 后直接 `tb <command> --json`）。
- **完整功能**：
  1. `config show | set | use | remove`：读写 `~/.config/traceboard/tb.json`（权限 `0600`，支持 `TB_CONFIG` / `XDG_CONFIG_HOME` / `TB_URL` / `TB_TOKEN` / `TB_PROFILE`；对 `--url` 与 `--host/--port/--protocol` 做与现有 `scripts/tb/config.ts` 一致的校验和脱敏）；
  2. 远程请求透明桥接：
     - `--file <path>`（`<path> !== '-'`）本地读取文件内容并改写为 `--file -` + HTTP `stdin`；
     - `--input` / `--op` / `--clone-options` 以及 `items create|update` 的 `--fields`：本地路径自动读取内容内联传入；
     - `items export --out <path>`：剥离 `--out` 发送请求，拿到 `csv` / `items` 后在本机落盘并补回 `outPath` 字段；
  3. 仅支持远程模式（若传入 `--local` / `--target` / `--as`，明确报错提示“独立客户端仅支持内网远程模式，本地直连数据库请在部署机仓库内使用 `npm run tb`”）；
  4. 与 `POST /api/tb` 统一错误/成功 JSON 输出契约与退出码（`0` / `1`），且增加合理 HTTP 超时与网络错误友好提示（如连不上内网地址时返回 `INTERNAL` / 明确中文提示而非未捕获堆栈）。
- **防漂移保证**：
  - 新增单元测试（`tests/unit/tb-standalone-client.test.ts`）与集成测试：用同一组远程调用用例（`config set/show/use/remove`、文件桥接导入导出、全局令牌跨项目查询与写入、错误码透传）同时验证 `skills/traceboard-cli/tb.mjs` 与 `scripts/tb.ts`，确保两套入口行为始终一致。

#### 5.5.2 全量同步清单（彻底切换到方案 B）

1. **`skills/traceboard-cli/SKILL.md`**：
   - 默认第一公民命令改为 `node <skill目录>/tb.mjs ...`（标注可设 `alias tb="node ..."`，并说明部署机本地直连数据库才用 `npm run tb -- --local`）；
   - 首次配置引导改为：向工作区管理员索取**内网地址 + 全局令牌**（在 Web「工作区管理 → 全局令牌」签发），只需执行一次 `config set --profile default ... --default`；
   - 新增两条开箱即用标准工作流范式：
     - **范式 A（外部 MCP 拉取 → 幂等入库）**：从需求/问题平台 MCP 获取数据 → 组装含 `externalKey` / `externalUrl` 的 JSON → `items import --project <CODE> --file - --dry-run --json` 预检 → 正式入库；
     - **范式 B（跨项目 AI 巡检 → 内网 TM 通知）**：执行 `items list --open --due-in-days 3 --include-overdue --json`（或 `reports workload --only-overloaded` / `reports changes`）→ 读取每条的 `assigneeLogin`（域账号/工号）、`shortNumber`、`title`、`dueDate`、`url` → 调用内网 TM 工具按 `assigneeLogin` 精准通知。
2. **项目文档同步**：
   - `AGENTS.md`：更新「本地优先与单项目内网远程边界」段落，反映全局工作区令牌（`workspace_tokens`）与独立远程 `skills/traceboard-cli/tb.mjs`，同时保留 `/api/v1/*` 只读冻结说明；
   - `README.zh-CN.md`、`README.md`、`docs/ai-integration.md`：同步更新 OpenCode 接入说明与全局令牌入口。

---

### 5.6 Web UI 改动范围

1. **工作区管理 `/admin` 新增「全局令牌」Tab**：
   - `src/ui/management/admin-browser.tsx`：`AdminSection` 扩展为 `'accounts' | 'projects' | 'tokens'`，沿用现有桌面端三段式布局（顶部标签 + 搜索/状态筛选 + 「签发全局令牌」弹窗 + 右侧抽屉展示元数据与「吊销令牌」确认操作）；
   - 签发表单字段：令牌名称、权限范围（`仅读（跨项目只读查询与报表）` / `读写（OpenCode 跨项目同步与维护）`，默认 `仅读`）、有效期（复用现有项目令牌的期限选择）、可选勾选「允许读取评论」；
   - 签发成功后一次性展示明文令牌 + 一键复制按钮 + 独立客户端配置命令提示；
   - 服务端 Action 放在 `src/actions/admin.ts`（走 `withProtectedAction` / `withProtectedForm`）并同步登记至 `tests/support/action-permission-matrix.ts`（工作区管理员权限）。
2. **工作项详情面板展示外部来源**：
   - 在工作项详情元信息区域，当 `externalKey` 或 `externalUrl` 非空时展示紧凑只读「外部编号」（若同时有 `externalUrl`，渲染为 `target="_blank" rel="noopener noreferrer"` 的可点击链接）；无外部来源时不占任何空间。
3. **旧项目令牌页面文案微调**：
   - 项目设置里的「项目令牌」保持原有功能不变（兼容 `/api/v1/*` 与单项目场景），补充一行轻量提示引导“如需跨全部项目供 OpenCode 使用，请前往「工作区管理 → 全局令牌」签发”。
4. **双视口视觉验收**：
   - 实现完成后对 `/admin`（含「全局令牌」Tab 与签发弹窗/详情抽屉）及带外部编号的工作项详情页执行 `1280×800` 与 `1920×1080` 双视口截图巡检。

---

## 6. 留给实施者决定的细节

以下细节不影响整体架构与用户体验，由实施计划与编码阶段直接落定：

- `src/server/tb/` 内新命令文件的具体拆分粒度（只要所有文件遵守 500 行棘轮与零循环依赖）；
- `src/shared/i18n/messages.ts` 中新增中英文文案 key 的具体命名；
- `items list` 跨项目查询时的单 SQL 查询方案 vs 按项目分批查询方案（需保证无 N+1、有明确排序与 `limit` 截断）；
- 单元、集成、E2E 测试文件拆分方式及 fixture 构造细节。
