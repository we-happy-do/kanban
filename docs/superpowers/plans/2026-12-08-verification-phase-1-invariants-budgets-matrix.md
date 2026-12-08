# 高信任自动化验证体系 · 阶段 1（高杠杆验证底座与静态防线扩面）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在零新增 npm 依赖、零生产业务行为变更的前提下，落地全局 DB 不变量审计器、有状态 `fast-check` 模型检验、`withQueryCounter` 防 N+1 SQL 次数棘轮、57 个 `'use server'` 动作权限矩阵注册守卫与真实 DB 权限矩阵测试，以及 `tests/`/`scripts/` 静态卫生与只读脱敏静态守卫。

**Architecture:** 在 `tests/support/` 沉淀无业务污染的验证基础设施（`db-invariants.ts`、`action-permission-matrix.ts`）；在 `src/server/db.ts` 通过 Node 24 内置 `AsyncLocalStorage` 注入仅测试态生效的 `withQueryCounter`；在 `tests/integration/` 新增有状态模型测试、SQL 预算测试与全角色权限矩阵测试；在 `tests/support/ts-ast.ts` 与 `tests/unit/architecture-guards.test.ts` 扩充全仓注释扫描、测试卫生与只读脱敏 AST 守卫。

**Tech Stack:** TypeScript 5.9 (`typescript` Compiler API), Vitest 5, fast-check 4, PostgreSQL (`pg`), Node.js 24 LTS (`node:async_hooks`)

**Spec:** [`docs/superpowers/specs/2026-12-08-high-trust-verification-system-design.md`](../specs/2026-12-08-high-trust-verification-system-design.md)

## Global Constraints

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）；所有文档、报错文案统一使用中文。
- 阶段 1 **零新增 npm 依赖**（严禁修改 `package.json` 的 `dependencies` 或 `devDependencies`）。
- 严禁修改任何生产业务行为、数据库表结构或 `/api/v1/*`、`/api/mcp` 运行时响应格式。
- 所有 DB 集成测试必须绑定隔离测试库 `kanban_test`（`withTestDatabase()` + advisory lock `821445`），严禁触碰业务库。
- `withQueryCounter` 仅在 `NODE_ENV === 'test' || KANBAN_QUERY_METRICS === '1'` 激活，生产默认零包装零开销。
- 所有新增静态守卫报错必须自带**中文根因说明与修复路径**；禁止提交临时产物（`.next*/`、`test-results/`、`playwright-report/`、`.env`）。
- 阶段 1 结束必须独立通过完整 `npm run verify`。

## Review Focus

1. **归档项目与纯 SQL 夹具差异导致不变量误报**：生产规则允许已归档项目（`archived_at IS NOT NULL`）无有效管理员，且纯 `INSERT` 构造的分页夹具不写 `work_item_events` → Task 1 将不变量 #2 限定为 `archived_at IS NULL`，为 #6 事件检查提供 `{ requireEvents?: boolean }`（默认 `true`），并用正反例集成测试锁死。
2. **`withQueryCounter` 漏计事务内查询或并发异步串台**：若只包裹 `db.query` 会漏计 `transaction()` 内的 `client.query`，若用模块全局变量会并发串台 → Task 3 用 `AsyncLocalStorage` 隔离异步上下文，同时包裹 `db.query` 与 `transaction` 内 `client.query`（过滤 `BEGIN`/`COMMIT`/`ROLLBACK`），单测覆盖生产态零计数、事务内计数与并发隔离。
3. **有状态 `fast-check` 失败难复现或拖慢默认集成门禁**：随机序列若无确定性种子或默认跑太多次会引发不稳定 → Task 2 读取 `FUZZ_RUNS`（默认 `12`，单序列 `<= 20` 步）与 `FUZZ_SEED`，失败时输出一键复现命令。
4. **动作权限注册表漏检箭头函数导出或遗留过期条目**：`'use server'` 文件可能使用 `export const fn = async () => ...` → Task 4 复用 `analyzeServerActionExports` 做 1:1 双向差集检查，并用合成数据验证漏登记与多余条目均报错。
5. **只读脱敏静态守卫误伤 `mcp.ts` 工具注册元数据 `description` 或漏检嵌套对象**：`mcp.ts` 注册工具时合法使用 `description: descriptions[name]`，但 `read-model.ts` 及 `api/v1` 返回对象绝不能含 `description`/`email`/`login`/`password_hash` → Task 5 用 TS AST 递归扫描返回对象字面量并仅放行 `server.registerTool(...)` 配置参数，用正反合成源码在单测锁死。

---

## File Structure

- Create: `tests/support/db-invariants.ts` — 7 组全局 DB 不变量检查与只读脱敏深度扫描器
- Create: `tests/integration/db-invariants.test.ts` — 不变量审计器与脱敏扫描器正反例验证
- Modify: `tests/integration/api.test.ts` — 接入 `assertReadModelRedaction` 与 `assertDatabaseInvariants`
- Modify: `tests/integration/mcp.test.ts` — 接入 `assertReadModelRedaction` 与 `assertDatabaseInvariants`
- Create: `tests/integration/stateful-model.property.test.ts` — 8 类命令的有状态 `fast-check` 模型检验
- Modify: `src/server/db.ts` — 注入测试态 `AsyncLocalStorage` `withQueryCounter` 钩子
- Modify: `tests/arch/ratchet-baseline.json` — 新增 `queryCountMax` 棘轮基线
- Create: `tests/unit/db-query-counter.test.ts` — `withQueryCounter` 生产零开销/事务捕获/并发隔离单测
- Create: `tests/integration/query-budgets.test.ts` — 6 条核心读路径 5 条 vs 25 条防 N+1 预算测试
- Create: `tests/support/action-permission-matrix.ts` — 全仓 13 文件 57 个 `'use server'` 动作权限注册表
- Create: `tests/integration/permission-matrix.test.ts` — 8 种身份 × 3 种项目态真实 PG 权限矩阵测试
- Modify: `tests/support/ts-ast.ts` — 新增 `scanTestHygiene` 与 `scanReadModelSensitiveLeaks`
- Modify: `tests/unit/architecture-guards.test.ts` — 新增动作矩阵 1:1 守卫、全仓屏蔽注释扩面、测试卫生守卫与只读脱敏静态守卫

---

### Task 1: 全局 DB 不变量审计器与只读脱敏断言器

**Files:**

- Create: `tests/support/db-invariants.ts`
- Create: `tests/integration/db-invariants.test.ts`
- Modify: `tests/integration/api.test.ts`
- Modify: `tests/integration/mcp.test.ts`

**Interfaces:**

- Consumes: `db` from `@/server/db`, `withTestDatabase` from `tests/support/setup-db.ts`
- Produces (`tests/support/db-invariants.ts`):
  - `export type InvariantViolation = { rule: string; detail: string; sampleIds?: string[] }`
  - `export type InvariantOptions = { requireEvents?: boolean }`
  - `export async function checkDatabaseInvariants(sql?: Pick<typeof db, 'query'>, options?: InvariantOptions): Promise<InvariantViolation[]>`
  - `export async function assertDatabaseInvariants(sql?: Pick<typeof db, 'query'>, options?: InvariantOptions): Promise<void>`
  - `export function assertReadModelRedaction(payload: unknown, sensitiveValues: readonly string[]): void`

- [ ] **Step 1: 编写失败的集成测试用例 `tests/integration/db-invariants.test.ts`**

覆盖 6 个用例：

1. `passes_on_valid_seeded_workspace_and_archived_project_without_admin`：创建活跃项目与归档项目（移除归档项目管理员后仍合法），断言 `await checkDatabaseInvariants()` 返回 `[]`。
2. `detects_active_project_missing_admin`：直接 SQL 将活跃项目唯一管理员置 `exited_at = now()`，断言命中 `rule: 'active_project_admin_floor'`。
3. `detects_three_level_hierarchy_and_counter_drift`：直接 SQL 构造 3 层父子链及将 `project_counters.last_number` 调小至小于 `max(work_items.number)`，断言分别命中 `rule: 'two_level_hierarchy'` 与 `rule: 'project_counter_monotonic'`。
4. `detects_missing_events_unless_opted_out`：直接 SQL 插入无事件的工作项，断言默认 `checkDatabaseInvariants()` 命中 `rule: 'work_item_events_present'`，传入 `{ requireEvents: false }` 时不报该项。
5. `detects_workflow_invariant_violation`：直接 SQL 停用某类型唯一 `completed` 状态，断言命中 `rule: 'workflow_status_completeness'`。
6. `assertReadModelRedaction_blocks_forbidden_keys_and_sensitive_values`：嵌套对象含 `email`/`login`/`passwordHash`/`description` 或包含隐私值子串时抛出明确中文错误；干净投影对象通过。

- [ ] **Step 2: 运行测试确认红灯**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/db-invariants.test.ts`  
Expected: FAIL（`tests/support/db-invariants.ts` 尚不存在）

- [ ] **Step 3: 实现 `tests/support/db-invariants.ts`**

按设计文档 1.1 实现 7 组检查：

- `workspace_admin_floor`：`accounts` 非空时须至少 1 名 `workspace_admin AND disabled_at IS NULL AND password_hash IS NOT NULL`。
- `active_project_admin_floor`：对所有 `projects WHERE archived_at IS NULL` 校验存在活跃 `role = 'admin'` 成员。
- `workflow_status_completeness`：每个项目 × `(task|requirement|defect)` × `(unstarted|started|completed)` 至少 1 个启用状态，且 `project_type_defaults`（及 `task` 的 `is_default`）有效指向启用适用 `unstarted` 状态。
- `work_item_status_and_scope`：`work_items.status_id` 同项目存在且未归档项类型在 `statuses.applicable_types` 中，`iteration_id` 非空时同项目存在。
- `two_level_hierarchy`：无自环、无跨项目父子、无 `child -> parent -> grandparent` 3 层链。
- `work_item_bounds_and_counters`：`version >= 1`、`start_date <= due_date`、`estimate_days >= 0`、`project_counters.last_number >= COALESCE(MAX(work_items.number), 0)`，以及 `options.requireEvents !== false` 时的 `work_item_events_present`。
- `assertReadModelRedaction`：递归检查所有对象键不在 `['email', 'login', 'passwordHash', 'password_hash', 'tokenHash', 'token_hash', 'secret', 'description']` 中，且所有字符串叶子值不包含任何非空 `sensitiveValues` 子串。

- [ ] **Step 4: 将脱敏与不变量断言接入 `tests/integration/api.test.ts` 与 `tests/integration/mcp.test.ts`**

在 `api.test.ts` 的 8 端点契约循环中对每个 200 响应体调用 `assertReadModelRedaction(body, ['private-email@example.test', 'private-login-name', 'PRIVATE DESCRIPTION'])`，测试结尾调用 `await assertDatabaseInvariants()`；在 `mcp.test.ts` 对应响应处同样接入 `assertReadModelRedaction` 与 `await assertDatabaseInvariants()`。

- [ ] **Step 5: 运行集成测试验证绿灯**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/db-invariants.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`  
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add tests/support/db-invariants.ts tests/integration/db-invariants.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts
git commit -m "test(invariants): 新增全局 DB 不变量审计器与只读脱敏深度扫描"
```

---

### Task 2: 有状态 `fast-check` 模型检验

**Files:**

- Create: `tests/integration/stateful-model.property.test.ts`

**Interfaces:**

- Consumes: `assertDatabaseInvariants` from `tests/support/db-invariants.ts`, `withTestDatabase` from `tests/support/setup-db.ts`, 领域命令 `createItem`/`editItem`/`archiveItem`/`restoreItem` (`@/server/work-items/commands`), `saveIteration` (`@/server/work-items/settings`), `executeIterationRollover` (`@/server/work-items/rollover`), `setProjectArchived` (`@/server/projects/lifecycle`), `setProjectMembership` (`@/server/accounts/admin`)
- Produces: 可由 `FUZZ_RUNS`（默认 `12`）与 `FUZZ_SEED` 控制的有状态集成属性测试套件

- [ ] **Step 1: 编写有状态模型测试 `tests/integration/stateful-model.property.test.ts`**

设计极简内存 `Model`（`archived: boolean`, `members: Map<Id, 'admin' | 'member'>`, `iterations: Id[]`, `statuses: Status[]`, `items: Map<Id, { version: number; scope: Scope; statusId: Id; parentId: Id | null; archived: boolean; type: ItemType; assigneeId: Id | null }>`），实现 8 个 `fc.AsyncCommand<Model, Real>`：

- `CreateItemCmd`：在随机范围（backlog 或已有迭代）创建工作项；项目归档时断言抛 `DomainError('conflict')`，否则同步模型 `version = 1`。
- `EditItemCmd`：编辑随机已有工作项的状态/优先级/负责人/日期；含 25% 概率传入过期 `version - 1` 断言抛 `DomainError('conflict')`。
- `LinkUnlinkParentCmd`：尝试将随机项挂载到另一项或清空 `parentId`；对自环、父项已有父项、当前项已有子项或归档项目断言抛 `DomainError`。
- `ArchiveRestoreItemCmd`：归档或恢复工作项，校验版本号递增与状态切换。
- `CreateIterationCmd`：新建有效日期区间迭代。
- `RolloverIterationCmd`：存在 ≥2 迭代时把源迭代未完成项滚动至目标迭代，同步模型 `scope`。
- `ToggleProjectArchiveCmd`：切换项目归档与恢复状态。
- `UpdateMemberRoleCmd`：升降级/移除普通成员，尝试降级或移除唯一管理员时断言抛 `DomainError('conflict')`。

在 `fc.assert(fc.asyncProperty(fc.commands(commandArbs, { maxCommands: 20 }), ...), { numRuns, seed })` 中，每条序列执行前重置测试项目状态并在序列末尾调用 `await assertDatabaseInvariants()`；`catch` 块在重抛前附带输出 `FUZZ_SEED=<seed> FUZZ_RUNS=1 npm run test:integration -- tests/integration/stateful-model.property.test.ts`。

- [ ] **Step 2: 运行测试验证默认档与指定种子复现**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/stateful-model.property.test.ts`  
Run: `set -a; . ./.env.example; set +a; FUZZ_SEED=20261208 FUZZ_RUNS=3 npm run test:integration -- tests/integration/stateful-model.property.test.ts`  
Expected: 两次均 PASS，且默认 12 runs 总耗时控制在 15 秒内。

- [ ] **Step 3: 提交**

```bash
git add tests/integration/stateful-model.property.test.ts
git commit -m "test(property): 新增有状态 fast-check 领域模型检验与不变量巡检"
```

---

### Task 3: `withQueryCounter` 钩子与 6 条核心读路径防 N+1 棘轮

**Files:**

- Modify: `src/server/db.ts:1-40`
- Modify: `tests/arch/ratchet-baseline.json`
- Create: `tests/unit/db-query-counter.test.ts`
- Create: `tests/integration/query-budgets.test.ts`

**Interfaces:**

- Consumes: `db`, `transaction` from `@/server/db`
- Produces:
  - `export type QueryMetric = { sql: string; durationMs: number; inTransaction: boolean }` in `src/server/db.ts`
  - `export async function withQueryCounter<T>(run: () => Promise<T>): Promise<{ result: T; queries: QueryMetric[] }>` in `src/server/db.ts`
  - `queryCountMax` object in `tests/arch/ratchet-baseline.json`（keys: `listProjectCards`, `queryTable`, `queryBoard`, `getIterationAnalytics`, `getTeamWorkload`, `readListItems`）

- [ ] **Step 1: 编写失败的单元测试 `tests/unit/db-query-counter.test.ts`**

验证 3 项行为（使用 mock/stub `Pool` 或纯函数逻辑，零 DB 依赖）：

1. `returns_empty_queries_when_metrics_disabled_in_production`：临时设置 `NODE_ENV = 'production'` 且删除 `KANBAN_QUERY_METRICS`，断言 `withQueryCounter` 不记录查询且不包装回调。
2. `records_both_direct_and_transaction_queries_ignoring_tx_control`：在测试态断言 `db.query` 与 `transaction` 内 `client.query` 均被记录，`BEGIN`/`COMMIT`/`ROLLBACK` 不计入 `queries`。
3. `isolates_concurrent_async_counters`：通过 `Promise.all` 并发运行两个 `withQueryCounter`，断言各自只统计自己上下文的查询条数。

- [ ] **Step 2: 运行单测确认红灯**

Run: `npm run test:unit -- tests/unit/db-query-counter.test.ts`  
Expected: FAIL（`withQueryCounter` 未导出）

- [ ] **Step 3: 在 `src/server/db.ts` 实现 `withQueryCounter`**

使用 `AsyncLocalStorage<QueryMetric[]>`；通过辅助函数 `isQueryMetricsEnabled()` 判断 `process.env.NODE_ENV === 'test' || process.env.KANBAN_QUERY_METRICS === '1'`；在 `db.query` 与 `transaction` 内（仅当 store 存在且启用时，对 `client.query` 做轻量包装并在 `finally` 恢复原方法）记录 `{ sql, durationMs, inTransaction }`，跳过匹配 `/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i` 的控制语句。确保 `src/server/db.ts` 保持精简（< 120 行）。

- [ ] **Step 4: 运行单测验证绿灯**

Run: `npm run test:unit -- tests/unit/db-query-counter.test.ts`  
Expected: PASS

- [ ] **Step 5: 编写集成测试 `tests/integration/query-budgets.test.ts` 并实测锁定 `queryCountMax` 基线**

构造两档数据（5 条与 25 条工作项，均含父子关系、评论、自定义字段、多迭代、3 名成员），用 `withQueryCounter` 依次测量 6 条核心读路径：

1. `listProjectCards(actor)`
2. `queryTable(actor, projectId, scope, { config: defaultView })`
3. `queryBoard(actor, projectId, scope, { lanes: true })`
4. `getIterationAnalytics(actor, projectId, iterationId, { period: 'iteration' })`
5. `getTeamWorkload(actor, { period: 'month', month })`
6. `read('list_items', tokenActor, { projectId, scope })`

将实测最大条数写入 `tests/arch/ratchet-baseline.json` 的 `queryCountMax`，测试双重断言：`small.queries.length <= max`、`large.queries.length <= max` 且 `large.queries.length === small.queries.length`（确保零 N+1 线性增长）。

- [ ] **Step 6: 运行集成测试与 `npm run check` 验证绿灯**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/query-budgets.test.ts && npm run check`  
Expected: PASS

- [ ] **Step 7: 提交**

```bash
git add src/server/db.ts tests/arch/ratchet-baseline.json tests/unit/db-query-counter.test.ts tests/integration/query-budgets.test.ts
git commit -m "test(perf): 新增测试态 SQL 计数钩子与 6 条核心读路径防 N+1 棘轮"
```

---

### Task 4: 57 个 `'use server'` 动作权限矩阵注册守卫与真实 DB 权限矩阵测试

**Files:**

- Create: `tests/support/action-permission-matrix.ts`
- Modify: `tests/unit/architecture-guards.test.ts`
- Create: `tests/integration/permission-matrix.test.ts`

**Interfaces:**

- Consumes: `analyzeServerActionExports`, `hasUseServerDirective`, `listFiles` from `tests/support/ts-ast.ts`; `assertDatabaseInvariants` from `tests/support/db-invariants.ts`
- Produces (`tests/support/action-permission-matrix.ts`):
  - `export type ActionAuthTier = 'public-auth' | 'self-user' | 'workspace-admin' | 'project-read' | 'project-write' | 'project-admin' | 'project-or-workspace-admin'`
  - `export type ArchivedProjectPolicy = 'reject' | 'allow' | 'n/a'`
  - `export type ActionPermissionEntry = { authTier: ActionAuthTier; archivedPolicy: ArchivedProjectPolicy; domainTarget: string }`
  - `export const ACTION_PERMISSION_MATRIX: Record<string, Record<string, ActionPermissionEntry>>`

- [ ] **Step 1: 在 `tests/unit/architecture-guards.test.ts` 新增失败的 1:1 动作权限注册守卫**

新增测试 `enforces_one_to_one_action_permission_matrix_registration`：扫描 `src/actions/*.ts` 中所有含 `'use server'` 指令的文件与 `analyzeServerActionExports` 导出的函数名集合，与 `ACTION_PERMISSION_MATRIX` 做双向差集比较；漏登记或存在已删除的过期键时输出带中文修复指引的违规信息。同时添加负例单元测试验证缺项与多余项均被拦截。

- [ ] **Step 2: 运行单测确认红灯**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts -t "enforces_one_to_one_action_permission_matrix_registration"`  
Expected: FAIL（`tests/support/action-permission-matrix.ts` 尚不存在）

- [ ] **Step 3: 编写 `tests/support/action-permission-matrix.ts` 登记全部 13 文件 57 个动作**

完整逐一登记 `auth.ts`(3)、`admin.ts`(1)、`collaboration.ts`(9)、`my-tasks.ts`(4)、`project-custom-fields.ts`(3)、`project-lifecycle.ts`(7)、`project-rollover.ts`(2)、`project-tokens.ts`(2)、`project-views.ts`(2)、`project-workflows.ts`(7)、`project.ts`(12)、`table.ts`(1)、`workload.ts`(4) 合计 57 个导出动作的 `authTier`、`archivedPolicy`、`domainTarget`。

- [ ] **Step 4: 运行架构守卫单测验证绿灯**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`  
Expected: PASS

- [ ] **Step 5: 编写并运行真实 DB 权限笛卡尔矩阵测试 `tests/integration/permission-matrix.test.ts`**

构建 8 种真实身份（非成员 `workspaceAdmin`、`projectAdmin`、`projectMember`、`exitedMember`、`disabledUser`、`foreignUser`、`readOnlyToken(allowComments=false)`、`commentToken(allowComments=true)`）× 3 种项目态（`activeProject`、`archivedProject`、`foreignProject`），对以下 6 大权限档位的代表性领域函数逐一执行全矩阵断言，收尾调用 `await assertDatabaseInvariants()`：

- `workspace-admin`：`createProject`、`updateWorkspaceProjectAdmin`
- `project-read`：`getProject`、`listScopeItems`、`listItemComments`（含 `allowComments` 开关验证）
- `project-write`：`createItem`、`createComment`
- `project-admin`（归档拒写）：`saveStatus`、`issueToken`、`saveProjectItemTemplate`
- `project-admin`（归档允许）：`revokeToken`
- `project-or-workspace-admin`：`updateProjectProfile`、`setProjectArchived`、`deleteProject`

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/permission-matrix.test.ts`  
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add tests/support/action-permission-matrix.ts tests/unit/architecture-guards.test.ts tests/integration/permission-matrix.test.ts
git commit -m "test(security): 新增 57 动作权限矩阵注册守卫与全角色笛卡尔集成测试"
```

---

### Task 5: 屏蔽注释扩面、测试卫生守卫、只读脱敏静态守卫与阶段 1 全量验证

**Files:**

- Modify: `tests/support/ts-ast.ts`
- Modify: `tests/unit/architecture-guards.test.ts`

**Interfaces:**

- Consumes: `scanForbiddenComments`, `listFiles`, `REPO_ROOT` from `tests/support/ts-ast.ts`
- Produces (`tests/support/ts-ast.ts`):
  - `export type TestHygieneViolation = { line: number; kind: 'only' | 'unexplained_skip' | 'no_assertions'; detail: string }`
  - `export function scanTestHygiene(filePath: string, content: string): TestHygieneViolation[]`
  - `export type SensitiveLeakViolation = { line: number; kind: 'forbidden_key' | 'forbidden_sql_column'; token: string }`
  - `export function scanReadModelSensitiveLeaks(filePath: string, content: string): SensitiveLeakViolation[]`

- [ ] **Step 1: 在 `tests/unit/architecture-guards.test.ts` 编写失败的 3 项静态守卫与正反合成源码自测**

1. `forbids_lint_and_type_suppression_comments_in_tests_and_scripts`：复用 `scanForbiddenComments` 扫描 `tests/` 与 `scripts/` 全部 `.ts`/`.tsx` 文件，断言零违规。
2. `enforces_test_hygiene_across_tests`：先用合成源码自测 `scanTestHygiene`（拦截 `it.only(...)`、拦截无注释的 `test.skip(...)`、放行带同/前一行原因注释的 `.skip(...)`、拦截无 `expect`/`fc.assert`/断言助手调用的空壳测试），再全量扫描 `tests/unit`、`tests/integration`、`tests/e2e` 断言零违规。
3. `forbids_sensitive_fields_in_readonly_integration_layer`：先用合成源码自测 `scanReadModelSensitiveLeaks`（拦截返回对象中的 `email`/`login`/`passwordHash`/`description` 及 SQL 中的 `password_hash`/`token_hash`，放行 `server.registerTool(name, { description: ... }, ...)` 的工具元数据），再扫描 `src/server/integrations/read-model.ts`、`src/server/integrations/mcp.ts` 与 `src/app/api/v1/**/*.{ts,tsx}` 断言零违规。

- [ ] **Step 2: 运行单测确认红灯**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`  
Expected: FAIL（`scanTestHygiene` / `scanReadModelSensitiveLeaks` 未导出）

- [ ] **Step 3: 在 `tests/support/ts-ast.ts` 实现 `scanTestHygiene` 与 `scanReadModelSensitiveLeaks`**

使用 TypeScript AST 遍历 `CallExpression`、`ObjectLiteralExpression`、`PropertyAssignment`、`ShorthandPropertyAssignment` 与字符串/模板字面量；在 `mcp.ts` 中识别包裹于 `server.registerTool(...)` 第 2 参数的对象字面量作为工具元数据白名单。

- [ ] **Step 4: 运行单测与阶段 1 全量门禁 `npm run verify`**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`  
Run: `npm run verify`  
Expected: 全部 PASS（`check`、全部集成测试、全部 E2E、`build` 全绿）

- [ ] **Step 5: 提交**

```bash
git add tests/support/ts-ast.ts tests/unit/architecture-guards.test.ts
git commit -m "test(arch): 扩展屏蔽注释零容忍至全仓并新增测试卫生与只读脱敏静态守卫"
```
