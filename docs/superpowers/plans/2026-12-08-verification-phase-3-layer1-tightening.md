# 高信任自动化验证体系 · 阶段 3（第一层架构低噪收紧）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在零新增 npm 依赖、零生产业务行为改动前提下，打破现有 1 条同层运行时循环依赖并锁死全仓文件级无环，封装 `withProjectWriteTx` / `withWorkspaceWriteTx` / `withWorkspaceAdminTx` 收口标准写事务并用 AST 白名单禁止裸调 `transaction()`，开启 `tsconfig.json` `"noImplicitReturns": true`，并建立测试期核心 SQL 行结构 Zod 契约校验。

**Architecture:** 先抽离无逆向依赖的 `src/server/work-items/workflow-invariants.ts` 切断 `access.ts → clone.ts → workflows.ts → access.ts` 环并在 `ts-ast.ts` 增加全图文件级环检测；再在 `src/server/projects/access.ts` 导出 3 个受控写事务原语，统一迁移标准项目/工作区写调用点，用 `ratchet-baseline.json` 的 `rawTransactionWhitelist` + AST 守卫锁死新增裸事务调用；最后开启 `noImplicitReturns` 并用 Zod 在真实 PG 集成测试中校验核心查询返回行结构。

**Tech Stack:** TypeScript 5.9 (`typescript` Compiler API), Zod 4, Vitest 5, PostgreSQL (`pg`), Node.js 24 LTS

**Spec:** [`docs/superpowers/specs/2026-12-08-high-trust-verification-system-design.md`](../specs/2026-12-08-high-trust-verification-system-design.md)

## Global Constraints

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）；所有报错文案与文档统一使用中文。
- 阶段 3 **零新增 npm 依赖**（严禁修改 `package.json` 的 `dependencies` 或 `devDependencies`）。
- 严禁改变任何生产业务行为、锁获取顺序（特别是 `lockWorkspace` 必须先于 `lockProject` 防死锁）、数据库表结构或 API 响应格式。
- 修改后的 `src/` 文件须严格遵守 `<= 500` 行上限与 6 层单向 DAG（`src/server/projects/access.ts` 须保持 `<= 500` 行）。
- 阶段 3 结束必须独立通过完整 `npm run verify`。

## Review Focus

1. **`accounts/admin.ts` 锁顺序颠倒引发死锁**：`addProjectMember` 与 `setProjectMembership` 必须先 `lockWorkspace(client)` 再 `lockProject(client, actor, projectId, 'admin')` → Task 2 明确这两处使用 `withWorkspaceWriteTx` 再在回调内调 `lockProject`，保留原锁顺序并跑 `tests/integration/access.test.ts` 验证。
2. **`commands.ts` 迁移后重复调用 `lockProject` 触发 SQL 预算超标**：原 `versioned()` 内调了一次 `lockProject`，迁移到 `withProjectWriteTx` 后若不删除会多打 3 条 SQL → Task 2 将其重构为 `readLockedVersionedItem(client, projectId, id, version, archived)`（前提为已持项目写锁），并用 `query-budgets.test.ts` 与 `work-items.test.ts` 验证。
3. **文件级环检测误报 `import type`**：类型导入编译期擦除、不构成运行时环 → Task 1 的 `findFileRuntimeCycles` 严格只遍历 `!edge.isTypeOnly`，并在单测用正反合成图（2 节点互环、3 节点环、纯 `import type` 双向引用）验证。
4. **裸 `transaction()` 守卫漏判别名导入或成员调用**：如 `import { transaction as tx } from '../db'` → Task 2 在 `ts-ast.ts` 同时追踪从 `db` 模块导入的 `transaction` 别名与直接调用，并用合成源码单测验证。
5. **`sql-row-contracts.test.ts` 与 PostgreSQL 真实列类型/日期格式漂移**：`pg` 驱动对 `date` / `timestamptz` 返回类型取决于 SQL 是否 `::text` 转换 → Task 3 针对真实领域查询返回对象（`ProjectRef`、`ProjectMember`、`WorkItem`、`Status`、`Iteration`、`CustomFieldDef`、`TableRow`）编写精准 Zod Schema，在真实 `kanban_test` 库上逐一校验。

---

## File Structure

- Create: `src/server/work-items/workflow-invariants.ts` — 纯 PG 事务内工作流不变量校验（`typeDefaultsFrom`、`assertWorkflowInvariants`）
- Modify: `src/server/work-items/workflows.ts` — 改从 `./workflow-invariants` 导入并重导出 `assertWorkflowInvariants`
- Modify: `src/server/projects/clone.ts` — 改从 `../work-items/workflow-invariants` 导入，切断运行时环
- Modify: `tests/support/ts-ast.ts` — 新增 `findFileRuntimeCycles` 与 `scanRawTransactionUsage`
- Modify: `tests/unit/architecture-guards.test.ts` — 升级全仓文件级无环守卫并新增裸 `transaction()` 白名单守卫
- Modify: `src/server/projects/access.ts` — 导出 `withProjectWriteTx`、`withWorkspaceWriteTx`、`withWorkspaceAdminTx`
- Modify: 标准写事务模块（`src/server/integrations/tokens.ts`、`src/server/projects/item-templates.ts`、`src/server/views/preferences.ts`、`src/server/work-items/{comments,custom-fields,rollover,settings,templates,workflows,commands,my-tasks}.ts`、`src/server/accounts/admin.ts`、`src/server/projects/lifecycle.ts`、`src/server/reporting/capacity.ts`）— 统一改用受控事务原语
- Modify: `tests/arch/ratchet-baseline.json` — 新增 `rawTransactionWhitelist`
- Modify: `tsconfig.json` — 开启 `"noImplicitReturns": true`
- Modify: `scripts/cli/tui.ts`、`src/ui/item-detail/safe-markdown.tsx`、`src/ui/table/work-table.tsx`、`tests/unit/cli-server.test.ts` — 修复 5 处 `noImplicitReturns` 告警
- Create: `tests/support/sql-row-schemas.ts` — 核心实体与视图查询返回 Zod 契约 Schema
- Create: `tests/integration/sql-row-contracts.test.ts` — 真实 PostgreSQL 行结构契约集成测试
- Modify: `tests/capability-map.json` — 将 `tests/integration/sql-row-contracts.test.ts` 纳入能力地图归属

---

### Task 1: 消除同层运行时环并锁死全仓文件级无环

**Files:**

- Create: `src/server/work-items/workflow-invariants.ts`
- Modify: `src/server/work-items/workflows.ts:1-40`
- Modify: `src/server/projects/clone.ts:15`
- Modify: `tests/support/ts-ast.ts`
- Modify: `tests/unit/architecture-guards.test.ts`

**Interfaces:**

- Consumes: `collectInternalDependencyEdges`, `ResolvedEdge` from `tests/support/ts-ast.ts`
- Produces:
  - `export const typeDefaultsFrom: string` & `export async function assertWorkflowInvariants(client: PoolClient, projectId: Id): Promise<void>` in `src/server/work-items/workflow-invariants.ts`
  - `export function findFileRuntimeCycles(edges: readonly ResolvedEdge[]): string[][]` in `tests/support/ts-ast.ts`

- [ ] **Step 1: 在 `tests/unit/architecture-guards.test.ts` 新增失败的全仓文件级运行时无环守卫**

新增测试 `enforces_zero_file_level_runtime_cycles_across_src`：

1. 用合成边数组验证 `findFileRuntimeCycles`：检出 2 节点互环与 3 节点环、忽略 `isTypeOnly: true` 的双向类型引用；
2. 对 `collectInternalDependencyEdges(REPO_ROOT)` 调用 `findFileRuntimeCycles`，断言返回 `[]`（违规时输出完整环路径与中文拆分指引）。

- [ ] **Step 2: 在 `tests/support/ts-ast.ts` 实现 `findFileRuntimeCycles` 并运行单测确认红灯**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts -t "enforces_zero_file_level_runtime_cycles_across_src"`  
Expected: FAIL，精准报出既有环 `src/server/projects/access.ts -> src/server/projects/clone.ts -> src/server/work-items/workflows.ts -> src/server/projects/access.ts`。

- [ ] **Step 3: 抽离 `src/server/work-items/workflow-invariants.ts` 切断同层环**

- 新建 `src/server/work-items/workflow-invariants.ts`，迁入 `typeDefaultsFrom` 与 `assertWorkflowInvariants`（仅依赖 `pg` 与 `@/shared/contracts`）；
- `src/server/work-items/workflows.ts` 改为 `import { assertWorkflowInvariants, typeDefaultsFrom } from './workflow-invariants'` 并 `export { assertWorkflowInvariants }`；
- `src/server/projects/clone.ts` 改为 `import { assertWorkflowInvariants } from '../work-items/workflow-invariants'`。

- [ ] **Step 4: 运行架构单测与工作流/克隆集成测试验证绿灯**

Run: `npm run check`  
Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/workflows.test.ts tests/integration/project-clone.test.ts`  
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/server/work-items/workflow-invariants.ts src/server/work-items/workflows.ts src/server/projects/clone.ts tests/support/ts-ast.ts tests/unit/architecture-guards.test.ts
git commit -m "refactor(server): 抽离工作流不变量模块切断同层环并锁死全仓文件级无环"
```

---

### Task 2: 受控写事务原语收口与裸 `transaction()` 白名单 AST 守卫

**Files:**

- Modify: `src/server/projects/access.ts`
- Modify: `src/server/integrations/tokens.ts`、`src/server/projects/item-templates.ts`、`src/server/views/preferences.ts`、`src/server/work-items/{comments,custom-fields,rollover,settings,templates,workflows,commands,my-tasks}.ts`、`src/server/accounts/admin.ts`、`src/server/projects/lifecycle.ts`、`src/server/reporting/capacity.ts`
- Modify: `tests/arch/ratchet-baseline.json`
- Modify: `tests/support/ts-ast.ts`
- Modify: `tests/unit/architecture-guards.test.ts`

**Interfaces:**

- Consumes: `transaction` from `src/server/db.ts`, `lockProject`, `lockWorkspace`, `requireWorkspaceAdmin` from `src/server/projects/access.ts`
- Produces:
  - `export async function withProjectWriteTx<T>(actor: Actor, projectId: Id, permission: 'write' | 'admin', run: (client: PoolClient) => Promise<T>, options?: { allowArchived?: boolean }): Promise<T>` in `src/server/projects/access.ts`
  - `export async function withWorkspaceWriteTx<T>(run: (client: PoolClient) => Promise<T>): Promise<T>` in `src/server/projects/access.ts`
  - `export async function withWorkspaceAdminTx<T>(actor: Actor, run: (client: PoolClient) => Promise<T>): Promise<T>` in `src/server/projects/access.ts`
  - `rawTransactionWhitelist` in `tests/arch/ratchet-baseline.json`
  - `export function scanRawTransactionUsage(filePath: string, content: string): Array<{ line: number; detail: string }>` in `tests/support/ts-ast.ts`

- [ ] **Step 1: 在 `tests/unit/architecture-guards.test.ts` 新增失败的裸 `transaction()` 白名单守卫**

新增测试 `restricts_raw_transaction_usage_to_controlled_primitives_and_whitelist`：

1. 用合成源码自测 `scanRawTransactionUsage`（拦截 `import { transaction } from '../db'`、`import { transaction as tx } from '@/server/db'` 及其调用，放行未导入 `transaction` 的普通文件）；
2. 扫描全仓 `src/**/*.{ts,tsx}`（排除 `src/server/db.ts` 与 `baseline.rawTransactionWhitelist`），断言零裸 `transaction` 导入/调用，违规报错中文指引改用 `withProjectWriteTx` / `withWorkspaceWriteTx` / `withWorkspaceAdminTx`。

- [ ] **Step 2: 实现 `scanRawTransactionUsage` 并登记 `rawTransactionWhitelist` 确认红灯**

在 `tests/arch/ratchet-baseline.json` 新增：
`"rawTransactionWhitelist": ["src/server/projects/access.ts", "src/server/accounts/auth.ts", "src/server/projects/lifecycle.ts", "src/server/views/preferences.ts", "src/server/work-items/templates.ts"]`。  
Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts -t "restricts_raw_transaction_usage_to_controlled_primitives_and_whitelist"`  
Expected: FAIL（列出待迁移的 10 个业务写文件）。

- [ ] **Step 3: 在 `src/server/projects/access.ts` 实现 3 个受控原语并迁移全部标准写事务**

- 新增并导出 `withProjectWriteTx`、`withWorkspaceWriteTx`、`withWorkspaceAdminTx`；`access.ts` 内 `createProject` 改用 `withWorkspaceAdminTx`。
- 迁移标准项目写调用至 `withProjectWriteTx`：`integrations/tokens.ts`（2 处，`revokeToken` 传 `{ allowArchived: true }`）、`projects/item-templates.ts`、`views/preferences.ts`（2 处视图写，保留 `saveRangePreference` 在白名单）、`work-items/comments.ts`、`work-items/custom-fields.ts`（3 处）、`work-items/rollover.ts`、`work-items/settings.ts`（6 处）、`work-items/templates.ts`（`applyTemplate`）、`work-items/workflows.ts`（2 处）、`work-items/my-tasks.ts`、`work-items/commands.ts`（6 处；将 `versioned()` 重构为 `readLockedVersionedItem(client, projectId, id, version, archived)`，避免重复 `lockProject`）。
- 迁移标准工作区写调用至 `withWorkspaceWriteTx` / `withWorkspaceAdminTx`：`reporting/capacity.ts`（4 处用 `withWorkspaceWriteTx`）、`projects/lifecycle.ts`（`setProjectArchived` 用 `withWorkspaceWriteTx`，`deleteProject` 用 `withWorkspaceAdminTx`）、`accounts/admin.ts`（`bootstrapAdmin` / `addProjectMember` / `setProjectMembership` 用 `withWorkspaceWriteTx` 严格保持先 `lockWorkspace` 再 `lockProject` 的防死锁顺序，其余 6 处用 `withWorkspaceAdminTx`）。
- 确认 `src/server/projects/access.ts` 行数 `<= 500`。

- [ ] **Step 4: 运行全量单测与集成测试验证绿灯**

Run: `npm run check`  
Run: `set -a; . ./.env.example; set +a; npm run test:integration`  
Expected: 全部 PASS（含 `query-budgets.test.ts`、`permission-matrix.test.ts`、`stateful-model.property.test.ts`、`access.test.ts`、`work-items.test.ts`）。

- [ ] **Step 5: 提交**

```bash
git add src/server/ tests/arch/ratchet-baseline.json tests/support/ts-ast.ts tests/unit/architecture-guards.test.ts
git commit -m "refactor(server): 收口项目与工作区写事务原语并锁死裸 transaction 白名单"
```

---

### Task 3: 开启 `noImplicitReturns`、测试期核心 SQL 行结构 Zod 契约校验与阶段 3 全量验证

**Files:**

- Modify: `tsconfig.json`
- Modify: `scripts/cli/tui.ts:28-44`
- Modify: `src/ui/item-detail/safe-markdown.tsx:39-61`
- Modify: `src/ui/table/work-table.tsx:206-290`
- Modify: `tests/unit/cli-server.test.ts:58-69`
- Create: `tests/support/sql-row-schemas.ts`
- Create: `tests/integration/sql-row-contracts.test.ts`
- Modify: `tests/capability-map.json`

**Interfaces:**

- Consumes: `seedScenario` from `tests/support/seed-scenarios.ts`, `withTestDatabase` from `tests/support/setup-db.ts`, 核心读函数（`listProjectCards`、`getProject`、`listProjectMembers`、`listStatuses`、`listIterations`、`listCustomFields`、`getItem`、`queryTable`）
- Produces (`tests/support/sql-row-schemas.ts`):
  - `projectRefSchema`、`projectCardSummarySchema`、`projectMemberSchema`、`statusSchema`、`iterationSchema`、`customFieldDefSchema`、`workItemSchema`、`tableRowSchema`

- [ ] **Step 1: 开启 `tsconfig.json` `"noImplicitReturns": true` 并修复 5 处存量告警**

修改 `tsconfig.json` 增加 `"noImplicitReturns": true`；依次修复：

- `scripts/cli/tui.ts` 第 28 行与第 41 行 `validate` 末尾补 `return undefined;`；
- `src/ui/item-detail/safe-markdown.tsx` `rawHtmlEnd` 末尾补 `return undefined;`；
- `src/ui/table/work-table.tsx` `value()` 补齐默认兜底 `return null;`；
- `tests/unit/cli-server.test.ts` `getFreePort` 回调中避免混用 `return server.close(...)` 与隐式 `undefined`（改为 `server.close(...); return;`）。

Run: `npm run typecheck`  
Expected: PASS（0 报错）

- [ ] **Step 2: 编写 `tests/support/sql-row-schemas.ts` 与集成测试 `tests/integration/sql-row-contracts.test.ts`**

在 `sql-row-contracts.test.ts` 中使用 `withTestDatabase()` + `seedScenario('complex-workspace')`，调用真实核心读函数并逐行执行对应 Zod Schema `.parse()`，验证数据库真实列类型、别名、可空性与枚举值完全对齐 TypeScript 契约；同时验证人为破坏字段类型时 Schema 精准报错，并将 `tests/integration/sql-row-contracts.test.ts` 登记到 `tests/capability-map.json` 对应能力域中以通过能力地图归属守卫。

- [ ] **Step 3: 运行契约测试与阶段 3 全量门禁 `npm run verify`**

Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/sql-row-contracts.test.ts`  
Run: `npm run verify`  
Expected: 全部 PASS（`format:check`、`lint`、`typecheck`、`test:unit`、`test:integration`、`test:e2e`、`build` 全绿）

- [ ] **Step 4: 提交**

```bash
git add tsconfig.json scripts/cli/tui.ts src/ui/item-detail/safe-markdown.tsx src/ui/table/work-table.tsx tests/unit/cli-server.test.ts tests/support/sql-row-schemas.ts tests/integration/sql-row-contracts.test.ts tests/capability-map.json
git commit -m "feat(types): 开启 noImplicitReturns 并新增测试期核心 SQL 行结构契约校验"
```
