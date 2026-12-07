# 高信任 AI 编程工程护栏 · 阶段 2（理顺单向分层）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 抽离纯无副作用的 `src/shared/`（9 个模块）与集中承载全部 `'use server'` 的 `src/actions/`（`session.ts` + 12 个动作模块），斩断 `server ↔ ui ↔ app` 循环依赖，并通过 ESLint + TS 编译器 API 全图 DAG 校验与 `allowJs: false` 物理锁死 6 层单向架构。

**Architecture:** 按“自底向上”顺序拆分迁移：先落 `src/shared/` 叶子层（无任何上游依赖），再建 `src/actions/`（含极薄 `withProtectedAction` / `withProtectedForm` 受控原语）并迁入全库 12 个 `'use server'` 模块，最后同时开启 ESLint 分层禁令、TS `resolveModuleName` 全图 DAG 与跨层环检测，以及 `'use server'` 目录唯一性守卫。旧文件路径全部删除，不留双入口兼容壳。

**Tech Stack:** TypeScript 5.9 (`ts.resolveModuleName` + Compiler API), Next.js 16 App Router (`'use server'`), ESLint 9 Flat Config, Vitest 5

**Spec:** [`docs/superpowers/specs/2026-12-06-high-trust-ai-engineering-design.md`](../specs/2026-12-06-high-trust-ai-engineering-design.md)（依赖阶段 1 已合入）

## Global Constraints

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）。
- 阶段 2 **不新增任何 npm 依赖**。
- 不改变任何业务行为、HTTP/Server Action 返回形态、URL 参数或页面交互。
- 迁移至 `src/shared/` 与 `src/actions/` 的旧文件必须**彻底删除**（不留兼容 re-export 壳），同步更新 `src/`、`scripts/` 与 `tests/` 全部引用。
- 每条新增 ESLint 与 DAG 守卫报错均须提供中文根因与修复指引。
- 阶段 2 结束必须独立通过完整门禁：`npm run check && npm run test:integration && npm run test:e2e && npm run build`。

## Review Focus

1. **`src/shared/` 混入间接上游依赖**：`src/shared/view-config.ts`、`board-model.ts`、`table-hierarchy.ts`、`workspace-model.ts` 此前都从 `@/server/views/queries` 或 `@/server/work-items/types` 导入类型；若漏移 `TableRow` 或 `ItemProgress` 到 `src/shared/`，会立刻产生 `shared → server` 违禁边 → 在 Task 1 & Task 2 显式迁出 `ItemProgress` 与 `TableRow`，并由 Task 4 全图 DAG 校验锁死 `shared` 零出边。
2. **Next.js `redirect()` / `notFound()` 异常穿透问题**：`redirect()` 与 `notFound()` 在 Next.js 内部通过抛出特殊 Error 实现；`withProtectedForm` 必须在 `try/catch` 中只捕获 `DomainError`，确保 Next 内部控制流异常原样向上抛出，且 `redirect(target)` 必须在 `try/catch` 之外调用 → 在 Task 3 为 `withProtectedAction` 与 `withProtectedForm` 编写单测钉死控制流语义。
3. **`import { type Foo, bar }` 混合导入被误判为纯类型导入**：`ts.ImportDeclaration` 只有在 `importClause.isTypeOnly === true` 或所有 `namedBindings` 元素均带 `element.isTypeOnly === true`（且无默认/命名空间导入）时才是纯类型导入；否则均为运行时导入 → 在 Task 4 为 `classifyImportKind` 添加单测覆盖纯类型、全 `type` 修饰命名导入、混合导入、默认导入和 `export ... from` 5 种形态。
4. **相对路径 `../../ui/...` 与 `@/*` 别名双轨解析**：正则匹配 `@/ui` 会漏掉相对路径反向导入（本仓此前正是如此）；必须加载 `tsconfig.json` 并通过 `ts.resolveModuleName` 归一化到仓库相对路径后再判定层级 → 在 Task 4 的 DAG 守卫中统一走 `ts.resolveModuleName` 并补负向测试。
5. **棘轮基线路径漂移与 `scripts/*.ts` 断链**：`src/server/contracts.ts` 被 `scripts/` 或 `tests/` 引用；迁移后若 `ratchet-baseline.json` 仍引用旧路径（如 `src/app/auth-actions.ts`）或 `queries.ts` 行数变化未同步，会触发误报 → 在 Task 3/4 同步更新 `serverActionActorWhitelist` 与 `sourceFileMaxLines` 并运行 `npm run typecheck` + `scripts` 编译检查（`tsc --noEmit` 已覆盖 `scripts/**/*.ts`）。

---

## File Structure

- Create (`src/shared/` 9 个纯叶子模块):
  - `src/shared/contracts.ts`
  - `src/shared/work-item-types.ts`
  - `src/shared/reporting-types.ts`
  - `src/shared/quick-filters.ts`
  - `src/shared/view-config.ts`
  - `src/shared/board-model.ts`
  - `src/shared/table-hierarchy.ts`
  - `src/shared/workflow-helpers.ts`
  - `src/shared/workspace-model.ts`
- Delete (旧文件彻底移除):
  - `src/server/contracts.ts`
  - `src/ui/workspace/view-config-schema.ts`, `src/ui/workspace/custom-field-view.ts`, `src/ui/workspace/workflow-helpers.ts`, `src/ui/workspace/model.ts`
  - `src/ui/board/model.ts`, `src/ui/table/hierarchy.ts`
  - `src/app/login/session.ts` 及原 12 个分散的 `'use server'` 文件
- Create (`src/actions/` 动作层):
  - `src/actions/session.ts`（含 `sessionCookie`、`currentSession`、`requirePageActor`、`requireSameOrigin`、`withProtectedAction`、`withProtectedForm`）
  - `src/actions/auth.ts`, `admin.ts`, `my-tasks.ts`, `workload.ts`, `project.ts`, `project-views.ts`, `project-rollover.ts`, `project-tokens.ts`, `project-workflows.ts`, `project-custom-fields.ts`, `table.ts`, `collaboration.ts`
- Modify:
  - `src/server/work-items/types.ts`, `src/server/work-items/hierarchy.ts`, `src/server/views/queries.ts`, `src/server/views/quick-filters.ts`, `src/server/reporting/types.ts`（保留服务端逻辑，纯类型/纯函数改为从 `@/shared/*` 导入）
  - `eslint.config.mjs`（增加分目录层级禁令）
  - `tests/support/ts-ast.ts`（新增 `resolveProjectImports` 与分层 DAG + 环检测工具）
  - `tests/unit/architecture-guards.test.ts` & `tests/arch/ratchet-baseline.json`（新增全图 DAG 守卫、`'use server'` 目录唯一性断言、更新白名单路径）
  - `tsconfig.json`（`allowJs: false`）
  - `tests/unit/action-runtime.test.ts`（新增 `withProtectedAction` / `withProtectedForm` 单元测试）

---

### Task 1: 抽离基础契约与工作项/过滤/报表纯类型至 `src/shared/`

**Files:**

- Create: `src/shared/contracts.ts`, `src/shared/work-item-types.ts`, `src/shared/reporting-types.ts`, `src/shared/quick-filters.ts`
- Delete: `src/server/contracts.ts`
- Modify: `src/server/work-items/types.ts`, `src/server/work-items/hierarchy.ts`, `src/server/reporting/types.ts`, `src/server/views/quick-filters.ts`, 以及全仓引用 `@/server/contracts` / `../contracts` 的 `src/`、`scripts/`、`tests/` 文件

**Interfaces:**

- Consumes: `zod`（仅纯运行时库，零项目内上游依赖）
- Produces:
  - `src/shared/contracts.ts`：导出原 `src/server/contracts.ts` 全部符号（`Id`, `idSchema`, `postgresText`, `Scope`, `scopeSchema`, `ItemType`, `itemTypeSchema`, `TypeFilter`, `typeFilterSchema`, `StatusCategory`, `statusCategorySchema`, `StatusColor`, `statusColorSchema`, `Priority`, `prioritySchema`, `DateRange`, `dateRangeSchema`, `Page`, `Actor`, `ErrorCode`, `DomainError`, `parse`）
  - `src/shared/work-item-types.ts`：导出 `CustomFieldType`, `CustomFieldOption`, `CustomFieldDef`, `CustomFieldValue`, `CustomFieldPatch`, `customFieldTypeSchema`, `customFieldValueSchema`, `customFieldPatchSchema`, `WorkItemFields`, `WorkItemEditPatch`, `WorkItem`, `Status`, `Iteration`, `ItemProgress`, `fieldsSchema`, `versionSchema`, `sameScope`
  - `src/shared/reporting-types.ts`：导出 `categories`, `changeCategorySchema`, `ChangeCategory`
  - `src/shared/quick-filters.ts`：导出 `quickFilterKeys`, `QuickFilterKey`, `quickFilterSchema`, `normalizeQuickFilters`, `parseQuickFilters`, `formatQuickFilters`, `boardQuickFilters`

- [ ] **Step 1: 创建上述 4 个 `src/shared/` 模块并删除 `src/server/contracts.ts`**

1. 将 `src/server/contracts.ts` 整体移至 `src/shared/contracts.ts` 并删除原文件。
2. 从 `src/server/work-items/types.ts` 与 `src/server/work-items/hierarchy.ts` 抽离纯类型、Zod Schema、`ItemProgress` 与 `sameScope` 至 `src/shared/work-item-types.ts`；在 `src/server/work-items/types.ts` 保留 `WorkItemRow`、`workItemSelect`、`toWorkItem`、`scopeId`、`workItemFrom` 并从 `@/shared/work-item-types` 导入（可 re-export 供服务端同层文件过渡或直接改为从 `@/shared/work-item-types` 导入，**UI 层必须直接从 `@/shared/work-item-types` 导入**）。
3. 将 `categories`、`changeCategorySchema`、`ChangeCategory` 抽至 `src/shared/reporting-types.ts`；`src/server/reporting/types.ts` 改由 `@/shared/reporting-types` 导入；`src/ui/reporting/changes-filter-bar.tsx` 改为从 `@/shared/reporting-types` 导入 `categories`。
4. 将纯函数部分抽至 `src/shared/quick-filters.ts`；`src/server/views/quick-filters.ts` 仅保留 `appendQuickFilterClauses`（调用 `@/shared/quick-filters`）；`src/ui/workspace/quick-filter-bar.tsx` 改为从 `@/shared/quick-filters` 导入。

- [ ] **Step 2: 批量重写全仓 `contracts` 及上述纯模块导入路径**

将 `src/`、`scripts/`、`tests/` 中所有 `@/server/contracts` 与相对路径 `../contracts` / `../../server/contracts` 统一更新为 `@/shared/contracts`，同时更新 `tests/unit/quick-filters.test.ts` 指向 `@/shared/quick-filters`。

- [ ] **Step 3: 验证快检全绿**

Run: `npm run check`
Expected: `format:check`、`lint`、`typecheck`、`test:unit` 全部 PASS，无任何指向已删除 `src/server/contracts.ts` 的残留导入。

- [ ] **Step 4: 提交**

```bash
git add -A
git commit -m "refactor: extract core contracts and pure domain types into src/shared"
```

---

### Task 2: 迁出被服务端/动作引用的 5 个纯视图模型至 `src/shared/`

**Files:**

- Create: `src/shared/view-config.ts`, `src/shared/board-model.ts`, `src/shared/table-hierarchy.ts`, `src/shared/workflow-helpers.ts`, `src/shared/workspace-model.ts`
- Delete:
  - `src/ui/workspace/view-config-schema.ts`
  - `src/ui/workspace/custom-field-view.ts`
  - `src/ui/board/model.ts`
  - `src/ui/table/hierarchy.ts`
  - `src/ui/workspace/workflow-helpers.ts`
  - `src/ui/workspace/model.ts`
- Modify: `src/server/views/queries.ts`, `src/server/views/board.ts`, `src/server/views/csv.ts`, `src/server/integrations/read-model.ts`, `src/server/work-items/workflows.ts`, `src/server/work-items/my-tasks.ts`, 所有相关 `src/ui/`、`src/app/` 及 `tests/unit/` 导入

**Interfaces:**

- Consumes: `zod`, `@/shared/contracts`, `@/shared/work-item-types`
- Produces:
  - `src/shared/view-config.ts`：合并原 `custom-field-view.ts` + `view-config-schema.ts` 全部导出，并新增导出 `TableRow`（自 `src/server/views/queries.ts` 移入）
  - `src/shared/board-model.ts`：原 `src/ui/board/model.ts` 全部导出（改为依赖 `@/shared/contracts`、`@/shared/view-config`、`@/shared/work-item-types`）
  - `src/shared/table-hierarchy.ts`：原 `src/ui/table/hierarchy.ts` 全部导出（依赖 `@/shared/contracts`、`@/shared/view-config`）
  - `src/shared/workflow-helpers.ts`：原 `src/ui/workspace/workflow-helpers.ts` 全部导出（依赖 `@/shared/contracts`、`@/shared/work-item-types`）
  - `src/shared/workspace-model.ts`：原 `src/ui/workspace/model.ts` 全部导出（依赖 `@/shared/contracts`、`@/shared/view-config`、`@/shared/work-item-types`）

- [ ] **Step 1: 创建 5 个 `src/shared/` 文件并验证均仅依赖 `zod` 与 `src/shared/*`**

1. 将 `TableRow` 定义从 `src/server/views/queries.ts` 移入 `src/shared/view-config.ts`，并在 `src/server/views/queries.ts` 改为 `import { ..., type TableRow } from '@/shared/view-config'`（保留 `export type { TableRow }` 供服务端调用方无感消费）。
2. 将 `src/ui/workspace/custom-field-view.ts`（127 行）与 `src/ui/workspace/view-config-schema.ts`（83 行）合并入 `src/shared/view-config.ts`（含 `TableRow` 合计约 225 行，远低于 500 行上限）。
3. 迁移 `board-model.ts`、`table-hierarchy.ts`、`workflow-helpers.ts`、`workspace-model.ts` 到 `src/shared/`，删除原 `src/ui/` 下的 6 个旧文件。

- [ ] **Step 2: 更新全仓 `src/` 与 `tests/` 引用路径**

1. 服务端 6 个反向引用文件（`read-model.ts`、`board.ts`、`csv.ts`、`queries.ts`、`workflows.ts`、`my-tasks.ts`）全部改为从 `@/shared/*` 导入。
2. `src/ui/` 与 `src/app/` 及 `tests/unit/{board,custom-field-view,table-hierarchy,workflows,query-parsers,workspace-header,quick-filters}.test.ts` 同步改为从 `@/shared/*` 导入。
3. 核查 `grep -rnE "from ['\"].*(\.\./ui|@/ui)" src/server/` 输出为空。

- [ ] **Step 3: 运行 `npm run check` 验证零破坏**

Run: `npm run check`
Expected: PASS（0 errors，全部单测绿灯）

- [ ] **Step 4: 提交**

```bash
git add -A
git commit -m "refactor: move shared view models and helpers into src/shared to break server-to-ui cycles"
```

---

### Task 3: 建立 `src/actions/` 并统一迁入全部 12 个 `'use server'` 模块

**Files:**

- Create: `src/actions/session.ts`
- Create: `tests/unit/action-runtime.test.ts`
- Create: `src/actions/{auth,admin,my-tasks,workload,project,project-views,project-rollover,project-tokens,project-workflows,project-custom-fields,table,collaboration}.ts`
- Delete: `src/app/login/session.ts`, `src/app/auth-actions.ts`, `src/app/admin/actions.ts`, `src/app/my-tasks/actions.ts`, `src/app/workload/actions.ts`, `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/view-actions.ts`, `src/app/projects/[projectId]/rollover-actions.ts`, `src/app/projects/[projectId]/settings/tokens/actions.ts`, `src/app/projects/[projectId]/settings/workflow-actions.ts`, `src/app/projects/[projectId]/settings/custom-field-actions.ts`, `src/ui/table/actions.ts`, `src/ui/item-detail/collaboration-actions.ts`
- Modify: 所有引用上述 session 与 action 文件的 `src/app/`、`src/ui/` 文件及 `tests/arch/ratchet-baseline.json`（更新白名单路径为 `src/actions/auth.ts`）

**Interfaces:**

- Consumes: `next/headers`, `next/navigation`, `@/server/accounts/auth`, `@/shared/contracts`
- Produces in `src/actions/session.ts`:
  - `export type UserActor = Extract<Actor, { kind: 'user' }>;`
  - `export async function sessionCookie(): Promise<string>`
  - `export async function currentSession(): Promise<UserSession | null>`
  - `export async function requirePageActor(): Promise<UserActor>`
  - `export async function requireSameOrigin(): Promise<void>`
  - `export async function withProtectedAction<T>(run: (actor: UserActor) => Promise<T>, mapError: (error: DomainError) => T): Promise<T>`
  - `export async function withProtectedForm(run: (actor: UserActor) => Promise<string | void>, options: { fallbackPath: string; notFoundOnMissing?: boolean; errorPath?: (code: ErrorCode) => string }): Promise<never>`

- [ ] **Step 1: 为 `withProtectedAction` 与 `withProtectedForm` 编写失败单测**

创建 `tests/unit/action-runtime.test.ts`（mock `next/headers`、`next/navigation` 与 `@/server/accounts/auth`），验证：

1. `withProtectedAction` 正常执行顺序为先 `requireBusinessActor` 再 `requireSameOrigin` 再 `run(actor)`；
2. `withProtectedAction` 捕获 `DomainError` 并交给 `mapError`，非 `DomainError`（如 `TypeError`）原样抛出；
3. `withProtectedForm` 在 `run` 返回目标路径时调用 `redirect(target)`，返回 `void` 时调用 `redirect(fallbackPath)`；
4. `withProtectedForm` 在 `notFoundOnMissing: true` 且抛出 `DomainError('not_found')` 时调用 `notFound()`，其余 `DomainError` 重定向到 `errorPath?.(code) ?? fallbackPath?error=code`；且 Next `redirect()` 抛出的控制流错误绝不被 `catch` 吞掉。

- [ ] **Step 2: 运行单测确认失败**

Run: `npm run test:unit -- tests/unit/action-runtime.test.ts`
Expected: FAIL（`src/actions/session.ts` 尚不存在）

- [ ] **Step 3: 创建 `src/actions/session.ts` 并验证单测通过**

实现 `session.ts` 导出上述 6 个函数。注意 `withProtectedForm` 中先捕获 `DomainError` 到局部变量，在 `try/catch` 块**外部**调用 `redirect(target ?? options.fallbackPath)`。

Run: `npm run test:unit -- tests/unit/action-runtime.test.ts`
Expected: PASS

- [ ] **Step 4: 将全部 12 个 `'use server'` 模块迁入 `src/actions/` 并统一使用受控原语**

1. 按设计稿 2.3 的映射表迁入 12 个文件并删除原文件与 `src/app/login/session.ts`。
2. 除 `src/actions/auth.ts`（保持 `signIn`、`changePasswordAction`、`signOut` 原有显式 `requireSameOrigin()` 流程）外，其余 11 个动作模块的导出函数统一委托 `withProtectedAction` 或 `withProtectedForm`（局部已有 `execute`/`withActor` 的文件直接在其内部委托 `withProtectedAction`）。
3. 更新全部 `src/app/` 与 `src/ui/` 中对 `session` 与各 action 的导入路径为 `@/actions/*`。
4. 更新 `tests/arch/ratchet-baseline.json` 中 `serverActionActorWhitelist` 键名为 `"src/actions/auth.ts"`。
5. 核查 `grep -rnE "from ['\"].*(@/app|\.\./app)" src/ui/` 输出为空。

- [ ] **Step 5: 验证快检与集成测试通过**

Run: `npm run check`
Expected: PASS（`architecture-guards.test.ts` 中 `'use server'` 安全守卫与行数棘轮全部通过）

- [ ] **Step 6: 提交**

```bash
git add -A
git commit -m "refactor: centralize all server actions and session runtime under src/actions"
```

---

### Task 4: 锁死 6 层无环 DAG、`allowJs: false` 与全量验收

**Files:**

- Modify: `eslint.config.mjs`
- Modify: `tsconfig.json:23`
- Modify: `tests/support/ts-ast.ts`
- Modify: `tests/unit/architecture-guards.test.ts`
- Modify: `tests/arch/ratchet-baseline.json` (若 `queries.ts` 等存量行数下降可同步收紧基线)

**Interfaces:**

- Consumes: `tsconfig.json`, `typescript` (`ts.resolveModuleName`)
- Produces in `tests/support/ts-ast.ts`:
  - `export type Layer = 'lib' | 'shared' | 'components' | 'server' | 'actions' | 'ui' | 'app';`
  - `export type ResolvedEdge = { from: string; to: string; fromLayer: Layer; toLayer: Layer; specifier: string; isTypeOnly: boolean; line: number };`
  - `classifyImportKind(node: ts.ImportDeclaration | ts.ExportDeclaration): 'type' | 'value'`
  - `collectInternalDependencyEdges(repoRoot: string): ResolvedEdge[]`
  - `findCrossLayerCycles(edges: readonly ResolvedEdge[]): Layer[][]`

- [ ] **Step 1: 为 DAG 边界、混合导入分类、环检测及 `'use server'` 目录唯一性编写测试**

在 `tests/unit/architecture-guards.test.ts` 追加：

1. `classifies_type_only_vs_value_imports_accurately`（单元测试 `classifyImportKind` 覆盖：`import type { A }` → `'type'`、`import { type A, type B }` → `'type'`、`import { type A, b }` → `'value'`、`import A` → `'value'`、`export type { A } from './x'` → `'type'`、`export { a } from './x'` → `'value'`）。
2. `enforces_unidirectional_six_layer_dag_and_zero_cross_layer_cycles`（全仓守卫）：
   - 调用 `collectInternalDependencyEdges(REPO_ROOT)` 扫描 `src/**/*.{ts,tsx}`；
   - 按设计稿 2.1 矩阵校验每条跨层边（同层互引允许）：
     - `lib`: 禁止指向任何其他层
     - `shared`: 禁止指向任何其他层（含 `import type`）；同时额外校验 `shared` 禁止导入外部包 `next/*`、`react`、`react-dom`、`pg`
     - `components`: 仅允许 `lib`
     - `server`: 仅允许 `shared`；同时额外校验 `server` 禁止导入 `next/*`、`react`、`react-dom`
     - `actions`: 仅允许 `server`、`shared`
     - `ui`: 允许 `actions`、`components`、`shared`、`lib`，以及对 `server` 的 **`isTypeOnly === true`** 导入；严禁 `ui → app`（含 `import type`）与 `ui → server` 运行时值导入
     - `app`: 允许所有层（但禁止指向 `src/server/db.ts`）
   - 校验 `findCrossLayerCycles(edges.filter((e) => !e.isTypeOnly))` 返回 `[]`。
3. `restricts_use_server_directives_exclusively_to_src_actions`：断言全仓所有含 `'use server'` 指令的文件路径均以 `src/actions/` 开头。
4. 在 `ESLint 指导性架构禁令` 组补充 `lintText` 验证：`src/shared/x.ts` 导 `@/server/db`、`src/server/x.ts` 导 `next/navigation`、`src/ui/x.tsx` 导 `@/app/page`、`src/components/ui/x.tsx` 导 `@/ui/board/board` 均触发带中文指引的 `no-restricted-imports`。

- [ ] **Step 2: 运行测试确认新 ESLint 与 AST 断言先失败**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: FAIL（`collectInternalDependencyEdges` 等未实现、ESLint 分层禁令未配置）

- [ ] **Step 3: 实现 `tests/support/ts-ast.ts` 全图解析与环检测、更新 `eslint.config.mjs` 与 `tsconfig.json`**

1. 在 `tests/support/ts-ast.ts` 实现 `classifyImportKind`、`collectInternalDependencyEdges`（读取 `tsconfig.json` via `ts.readConfigFile` + `ts.parseJsonConfigFileContent`，逐条调用 `ts.resolveModuleName` 解析 `@/*` 与相对路径，同时检查 `ts.isImportDeclaration` 与带 `moduleSpecifier` 的 `ts.isExportDeclaration`）与 `findCrossLayerCycles`（DFS 找有向图环）。
2. 更新 `eslint.config.mjs`：按互斥目录组合成对应的 `no-restricted-imports` 规则：
   - `src/shared/**/*.{ts,tsx}`：禁违禁 UI 库 + 禁 `@/server/*`, `@/actions/*`, `@/ui/*`, `@/app/*`, `@/components/*`, `next`, `next/*`, `react`, `react-dom`, `pg`, `pg/*`
   - `src/server/**/*.{ts,tsx}`：禁违禁 UI 库 + 禁 `@/ui/*`, `@/app/*`, `@/actions/*`, `@/components/*`, `next`, `next/*`, `react`, `react-dom`
   - `src/actions/**/*.{ts,tsx}`：禁违禁 UI 库 + 禁 `@/ui/*`, `@/app/*`, `@/components/*`, `pg`, `pg/*`, `@/server/db`, `**/server/db` + 禁 `*.css`
   - `src/ui/**/*.{ts,tsx}`：禁违禁 UI 库 + 禁 DB + 禁 CSS + 禁 `@/app/*`
   - `src/components/**/*.{ts,tsx}`：禁违禁 UI 库 + 禁 DB + 禁 CSS + 禁 `@/server/*`, `@/actions/*`, `@/ui/*`, `@/app/*`
   - `src/app/layout.tsx`：禁违禁 UI 库 + 禁 DB
   - `src/app/**/*.{ts,tsx}`（排除 `layout.tsx`）：禁违禁 UI 库 + 禁 DB + 禁 CSS
3. 更新 `tsconfig.json`：将 `"allowJs": true` 改为 `"allowJs": false`。
4. 更新 `tests/unit/css-layers.test.ts`（如涉及导入路径或需同步纳入 `src/actions` 扫描）。

- [ ] **Step 4: 运行完整门禁（单测 + 集成 + E2E + 构建）**

1. `npm run check`
2. `docker compose -f compose.dev.yaml up -d --wait postgres-test`
3. `set -a; . ./.env.example; set +a`
4. `npm run test:integration && npm run test:e2e && npm run build`
   Expected: 全绿，零错误、零跨层违规、零循环依赖。

- [ ] **Step 5: 提交**

```bash
git add -A
git commit -m "chore: enforce 6-layer unidirectional DAG guards and disable allowJs"
```
