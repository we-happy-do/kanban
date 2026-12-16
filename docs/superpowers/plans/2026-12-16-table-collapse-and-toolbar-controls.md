# 表格默认折叠、切页记忆与工具栏重置实现计划

> **执行指引**：按任务顺序使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐步落地，使用复选框（`- [ ]`）追踪进度。

**目标**：让表格分组与父子任务在首次加载和整页刷新时默认全部折叠，在应用内切页时于前端内存中保留展开态，补齐分组级全量展开/收起按钮，并在表格工具栏补充「分组清空」与「排序重置」功能。

**架构**：新增纯前端内存态存储模块（`src/ui/table/table-collapse-store.ts`），以 `${projectId}:${scopeKey}` 为键维护 `expandedParents` 与 `expandedGroups` 集合（空集即默认全折叠，浏览器整页刷新自然重置）。改造 `WorkTable` 由该内存态驱动父子任务与受控 `<details className="work-group">`，并将 `GroupConfigPopover` / `SortConfigPopover` 抽离至 `src/ui/table/toolbar-config-popovers.tsx`，确保 `toolbar.tsx` 保持在 802 行棘轮基线以下。

**技术栈**：Next.js App Router、React 19、TypeScript、Tailwind CSS v4、Vitest、Playwright。

**设计文档**：`docs/superpowers/specs/2026-12-16-table-collapse-and-toolbar-controls-design.md`

## 全局约束

- 界面（`lang="zh-CN"`）与文档使用中文；所有新增界面文案须在 `src/shared/i18n/` 中同时提供 `zh` 与 `en` 键。
- 不将折叠状态写入 `localStorage`、`sessionStorage` 或服务端数据库；不修改 API 与数据库表结构。
- 不修改 `tests/arch/ratchet-baseline.json`（`src/ui/table/toolbar.tsx` ≤ 802 行、`src/ui/table/work-table.tsx` ≤ 999 行、新建文件 ≤ 500 行）。
- 仅支持桌面浏览器视口（`1280×800` 与 `1920×1080`），涉 UI 改动需完成双视口截图与视觉巡检。
- 严格遵循 6 层单向依赖 DAG（`shared/lib ← components/ui ← server ← actions ← ui ← app`）。

## 重点审查边界

- 多级分组下，不同一级分组包含同名子分组键（例如 `status:todo` 与 `status:doing` 下均有 `priority:high`）：展开/折叠其一不得影响另一个（路径键使用 `\0` 分隔）。
- 折叠分组或父任务时，其内部隐藏行若处于选中态或行内标题编辑态：必须同步清理隐藏行的选中态并退出行内编辑。
- 在分组折叠态下点击 `<summary>` 内的 `TriCheckbox`：不得残留隐藏行选中态（勾选时自动展开该分组并选中可见行，且不触发 `<summary>` 二次切换）。
- 在同一 SPA 会话内切换不同范围（如迭代 A 与待办池）或不同项目：折叠态按 `${projectId}:${scopeKey}` 严格隔离。
- 排序弹窗「重置」按钮在当前排序已等于 `defaultView.sort`（`[{ key: 'number', direction: 'asc' }]`）时必须禁用；当排序被修改或清空时，点击「重置」将草稿恢复为默认排序，点「应用」生效。

---

### Task 1：前端内存态折叠存储与分组路径辅助模块

**涉及文件：**

- 新建：`src/ui/table/table-collapse-store.ts`
- 测试：`tests/unit/table-collapse-store.test.ts`

**接口约定：**

- 依赖：`@/shared/contracts` 的 `Id`、`Scope`；`@/server/views/queries` 的 `RowGroup`；`@/shared/view-config` 的 `TableRow`。
- 导出：
  - `export type TableCollapseState = { expandedParents: ReadonlySet<Id>; expandedGroups: ReadonlySet<string> };`
  - `export function tableCollapseStorageKey(projectId: Id, scope: Scope): string`
  - `export function joinGroupPath(parentPath: string | null, key: string): string`
  - `export function collectGroupPaths(groups: readonly RowGroup<TableRow>[], parentPath?: string | null): string[]`
  - `export function getTableCollapseState(storageKey: string): TableCollapseState`
  - `export function setTableCollapseState(storageKey: string, next: TableCollapseState): void`
  - `export function resetTableCollapseStoreForTest(): void`

- [ ] **Step 1：编写红灯单元测试**

创建 `tests/unit/table-collapse-store.test.ts`，覆盖：

1. `tableCollapseStorageKey` 将待办池格式化为 `${projectId}:backlog`，迭代格式化为 `${projectId}:iteration:${iterationId}`。
2. `getTableCollapseState` 默认返回空的 `expandedParents` 与 `expandedGroups`（全部折叠）。
3. `setTableCollapseState` 按键持久化状态且不同项目/范围相互隔离。
4. `collectGroupPaths` 在不同父分组包含同名子分组键时仍生成唯一的 `\0` 分隔路径。
5. `resetTableCollapseStoreForTest` 清空所有存储项。

- [ ] **Step 2：运行单元测试确认红灯**

执行：`npm run test:unit -- tests/unit/table-collapse-store.test.ts`
预期：因 `src/ui/table/table-collapse-store.ts` 尚未创建而失败。

- [ ] **Step 3：实现 `src/ui/table/table-collapse-store.ts`**

基于模块级 `Map<string, TableCollapseState>` 实现读写防御拷贝及 `tableCollapseStorageKey`、`joinGroupPath`、`collectGroupPaths`、`getTableCollapseState`、`setTableCollapseState`、`resetTableCollapseStoreForTest`。

- [ ] **Step 4：运行单元测试确认绿灯**

执行：`npm run test:unit -- tests/unit/table-collapse-store.test.ts`
预期：全部用例通过。

- [ ] **Step 5：提交**

```bash
git add src/ui/table/table-collapse-store.ts tests/unit/table-collapse-store.test.ts
git commit -m "feat(table): add in-memory collapse store and group path helpers"
```

---

### Task 2：`WorkTable` 默认折叠、切页记忆与分组全量展开/收起条

**涉及文件：**

- 修改：`src/shared/i18n/table/rows.ts`
- 修改：`src/ui/table/work-table.tsx`

**接口约定：**

- 依赖：`./table-collapse-store` 的 `tableCollapseStorageKey`、`joinGroupPath`、`collectGroupPaths`、`getTableCollapseState`、`setTableCollapseState`。
- 产出：
  - `src/shared/i18n/table/rows.ts` 新增双语文案键：
    - `'tbl.row.groupControlsAria'`：`'分组折叠控制'` / `'Group collapse controls'`
    - `'tbl.row.expandAllGroups'`：`'展开全部分组'` / `'Expand all groups'`
    - `'tbl.row.collapseAllGroups'`：`'收起全部分组'` / `'Collapse all groups'`
  - `WorkTable` 行为更新：
    - 从 `getTableCollapseState(collapseKey)` 初始化 `expandedParents` 与 `expandedGroups`（默认空集即全部折叠）。
    - 每次父任务或分组展开/收起变更均同步写回 `setTableCollapseState(collapseKey, ...)`。
    - 受控渲染 `<details open={isGroupExpanded} data-group-path={groupPath}>`，在 `<summary>` 点击时（排除复选框等交互子元素）拦截默认行为并切换 `expandedGroups`。
    - `displayedOrder` 排除折叠分组与折叠父任务内的隐藏行；收起或行移入折叠分组时清理隐藏行的选中态与行内编辑态。
    - 勾选折叠分组的 `TriCheckbox` 时自动展开该分组（与勾选折叠父任务行保持一致）再选中可见行。
    - 当 `result.kind === 'grouped'` 且 `allGroupPaths.length > 0` 时，在分组列表上方渲染分组级「展开全部分组 / 收起全部分组」操作条。

- [ ] **Step 1：在 `src/shared/i18n/table/rows.ts` 补充中/英双语文案键**

在 `zh` 与 `en` 映射中新增 `'tbl.row.groupControlsAria'`、`'tbl.row.expandAllGroups'` 与 `'tbl.row.collapseAllGroups'`。

- [ ] **Step 2：改造 `src/ui/table/work-table.tsx`**

接入 `tableCollapseStorageKey` 与内存态折叠存储、受控 `<details>`、分组全量展开/收起条，以及 `displayedIds` 隐藏选中/编辑态清理逻辑。

- [ ] **Step 3：运行静态检查与单元测试**

执行：`npm run check`
预期：格式化、ESLint、TypeScript、单元测试及架构行数守卫全部通过。

- [ ] **Step 4：提交**

```bash
git add src/shared/i18n/table/rows.ts src/ui/table/work-table.tsx
git commit -m "feat(table): default-collapse groups and subtasks with in-memory persistence"
```

---

### Task 3：工具栏「分组清空」与「排序重置」

**涉及文件：**

- 新建：`src/ui/table/toolbar-config-popovers.tsx`
- 修改：`src/shared/i18n/table/toolbar.ts`
- 修改：`src/ui/table/toolbar.tsx`
- 测试：`tests/unit/toolbar-config-popovers.test.ts`

**接口约定：**

- 依赖：`@/shared/view-config` 的 `defaultView`、`BuiltinColumnKey`、`GroupKey`、`SortKey`、`ViewConfig`；`@/ui/workspace/popover` 的 `WorkspacePopover`。
- 产出：
  - `src/shared/i18n/table/toolbar.ts` 新增文案键：`'tbl.tb.reset'`：`'重置'` / `'Reset'`
  - `export function isDefaultSort(sort: readonly SortKey[]): boolean`
  - `export function GroupConfigPopover(props: GroupConfigPopoverProps)`
  - `export function SortConfigPopover(props: SortConfigPopoverProps)`

- [ ] **Step 1：编写 `isDefaultSort` 红灯单元测试**

创建 `tests/unit/toolbar-config-popovers.test.ts`，校验：

1. `isDefaultSort(defaultView.sort)` 返回 `true`。
2. `isDefaultSort([{ key: 'number', direction: 'desc' }])` 返回 `false`。
3. `isDefaultSort([])` 返回 `false`。
4. `isDefaultSort([{ key: 'number', direction: 'asc' }, { key: 'priority', direction: 'desc' }])` 返回 `false`。

- [ ] **Step 2：运行单元测试确认红灯**

执行：`npm run test:unit -- tests/unit/toolbar-config-popovers.test.ts`
预期：因 `src/ui/table/toolbar-config-popovers.tsx` 尚未创建而失败。

- [ ] **Step 3：补充 `'tbl.tb.reset'` 文案键并实现 `src/ui/table/toolbar-config-popovers.tsx`**

- 在 `src/shared/i18n/table/toolbar.ts` 的 `zh`（`'重置'`）与 `en`（`'Reset'`）中补充 `'tbl.tb.reset'`。
- 将分组与排序弹窗从 `src/ui/table/toolbar.tsx` 拆出至 `src/ui/table/toolbar-config-popovers.tsx`：
  - `GroupConfigPopover`：底部按钮 `[清空] [取消] [应用]`；`groupDraft.length === 0` 时禁用「清空」，点击将草稿置为 `[]`。
  - `SortConfigPopover`：底部按钮 `[重置] [取消] [应用]`；`isDefaultSort(sortDraft)` 为真时禁用「重置」，点击将草稿恢复为 `defaultView.sort`。
- 在 `src/ui/table/toolbar.tsx` 中接入上述两个组件，使其行数远低于 802 行基线。

- [ ] **Step 4：运行单元测试与 `npm run check`**

执行：`npm run test:unit -- tests/unit/toolbar-config-popovers.test.ts && npm run check`
预期：全部通过。

- [ ] **Step 5：提交**

```bash
git add src/shared/i18n/table/toolbar.ts src/ui/table/toolbar-config-popovers.tsx src/ui/table/toolbar.tsx tests/unit/toolbar-config-popovers.test.ts
git commit -m "feat(table): add group clear and sort reset controls in toolbar"
```

---

### Task 4：E2E 用例适配、新增覆盖与双视口视觉验证

**涉及文件：**

- 修改：`tests/e2e/subtask-rollup-bulk.spec.ts`
- 修改：`tests/e2e/p3-phase-c.spec.ts`
- 修改：`tests/e2e/p8-phase-b.spec.ts`
- 修改：`tests/e2e/table.spec.ts`

**接口约定：**

- 基于隔离 PostgreSQL 测试库（`127.0.0.1:55433/kanban_test`）端到端验证设计文档中的全部用户交互路径。

- [ ] **Step 1：启动测试数据库并运行既有受影响 E2E 套件**

```bash
docker compose -f compose.dev.yaml up -d --wait postgres-test
set -a; . ./.env.example; set +a
npm run test:e2e -- tests/e2e/subtask-rollup-bulk.spec.ts tests/e2e/p3-phase-c.spec.ts tests/e2e/p8-phase-b.spec.ts tests/e2e/table.spec.ts
```

记录因默认折叠初始态导致的既有断言差异。

- [ ] **Step 2：适配既有 E2E 断言**

调整 `subtask-rollup-bulk.spec.ts`、`p3-phase-c.spec.ts`、`p8-phase-b.spec.ts` 与 `table.spec.ts` 中原先假设分组或子任务默认展开的断言。

- [ ] **Step 3：补充新行为的端到端 E2E 用例**

在 `tests/e2e/table.spec.ts` 新增覆盖：

1. 首次进入时分组与父子任务均默认折叠。
2. 展开指定分组与父任务后，切至看板页再切回表格页，两者展开态均保留。
3. 执行整页刷新（`page.reload()`）后，分组与父子任务重置回全折叠。
4. 点击「展开全部分组 / 收起全部分组」控制所有层级分组。
5. 分组弹窗「清空」清空各级分组并切回平铺表格。
6. 排序弹窗「重置」恢复默认排序（编号升序）并在默认态下禁用。

- [ ] **Step 4：复跑 E2E、`npm run check` 并采集双视口截图**

```bash
npm run check
set -a; . ./.env.example; set +a
npm run test:e2e -- tests/e2e/subtask-rollup-bulk.spec.ts tests/e2e/p3-phase-c.spec.ts tests/e2e/p8-phase-b.spec.ts tests/e2e/table.spec.ts
npm run verify:evidence -- --screenshots-only
```

逐张巡检生成的 `1280×800` 与 `1920×1080` 截图。

- [ ] **Step 5：提交**

```bash
git add tests/e2e/
git commit -m "test(e2e): cover table default collapse, in-memory persistence, and toolbar reset"
```
