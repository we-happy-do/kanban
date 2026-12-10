# 子任务创建、父任务人天自动汇总与表格批量操作增强 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现表格选中父任务即创建子任务、父任务预估人天按未归档子任务读时动态汇总与写时锁定保护、底部悬浮零下跳批量条、Shift/分组便捷多选、全可编辑列批量修改及同项目跨迭代批量换父任务。

**Architecture:** 采用读时动态汇总 + 写时事务锁保护（零数据库迁移），在现有 `loadHierarchySummaries` CTE 中顺带聚合未归档子任务人天（零额外 SQL 查询）；服务端将批量写操作拆至 `src/server/work-items/bulk-commands.ts` 保持文件行数远低于 500 行棘轮上限；前端新增 `TableWorkspace` 共享选中态、`table-selection.ts` 纯选择逻辑，以及独立 Tailwind 风格的 `BulkActionBar` / `BulkEditDialog` / `BulkMoveDialog` 以严格遵守 CSS 与行数棘轮。

**Tech Stack:** Next.js 16 (App Router, Server Actions), React 19, TypeScript, PostgreSQL (`pg`), Zod, Tailwind CSS v4 (`--ws-*` tokens), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-subtask-rollup-and-bulk-ops-design.md`

## Global Constraints

- 严格遵守 6 层单向依赖：`shared / lib ← components/ui ← server ← actions ← ui ← app`（零跨层环）。
- 零数据库迁移：不得修改或新增 `db/migrations/` 文件，`work_items.estimate_days` 保留 `0..999` 单项手填值。
- 严格遵守 `tests/arch/ratchet-baseline.json`：新源文件 ≤ 500 行，`work-table.tsx` ≤ 999 行，`queries.ts` ≤ 507 行，`toolbar.tsx` ≤ 802 行，`item-detail-editor.tsx` ≤ 891 行，`table.css` ≤ 711 行（新增样式使用 Tailwind v4 工具类与 `--ws-*` 令牌）；查询预算 `queryTable` ≤ 9、`queryBoard` ≤ 11、`readListItems` ≤ 8。
- 所有受保护写操作必须在 `withProjectWriteTx` 事务内加 `FOR UPDATE` 行锁、校验乐观锁 `version`、更新 `version = version + 1` 并按既有规则记录审计事件。
- 全中文 UI 文案与错误提示；`/api/v1/*` 与 `/api/mcp` 保持只读兼容且禁返邮箱、登录名、任务描述与凭据。
- 内循环门禁：`npm run check`（`format:check` + `lint` + `typecheck` + `test:unit`）。

## Review Focus

1. **多子任务汇总超过 999 天时的排序、分页与 API 输出**：3 个子任务各 500 天（合计 1500 天）在表格按 `estimateDays` 排序/游标分页及 `/api/v1` 输出时，不得整数溢出或撞上 `maximum: 999` 校验（由 Task 1 集成测试固定）。
2. **有活跃子任务但子任务人天全为 `null`**：父任务即使曾手填 `5` 天，也必须展示 `estimateDays: null` 且 `estimateRolledUp: true` 锁定不可编辑；全部子任务归档后恢复显示 `5` 天并解锁（由 Task 1 集成测试固定）。
3. **批量改 `type` 混合「兼容状态 + 不兼容状态 + 已是目标类型」**：仅不兼容状态的行重映射到 `statusId`，兼容行保留原状态，已是目标类型的行版本与状态均不变（由 Task 2 集成测试固定）。
4. **折叠父任务后的 Shift 连选**：折叠隐藏的子行不在可见列表中，Shift 范围连选不得静默选中隐藏子行（由 Task 3 单元测试固定）。
5. **批量迁移到已归档迭代中的父任务**：`syncScopeWithParent: true` 时服务端事务原子拒绝；`syncScopeWithParent: false` 时仅更新 `parent_id` 成功（由 Task 2 集成测试与 Task 4 交互固定）。

---

## File Structure

- **Create:**
  - `src/server/work-items/bulk-commands.ts` — `bulkUpdateOperationSchema`, `bulkUpdateVersionsSchema`, `bulkUpdateItems`, `bulkReparentItems`
  - `src/shared/table-selection.ts` — 纯函数：Shift 范围连选、分组/全局三态状态与切换
  - `src/ui/table/table-workspace.tsx` — 共享 `selected` 状态并向 `TableToolbar` 透传 `selectedParent`
  - `src/ui/table/bulk-action-bar.tsx` — 视口底部居中悬浮操作条（零下跳）
  - `src/ui/table/bulk-edit-dialog.tsx` — 全可编辑内置列 + 自定义字段批量编辑弹窗
  - `src/ui/table/bulk-move-dialog.tsx` — 迁移到范围 / 迁移到同项目父任务（跨迭代） / 解除父任务弹窗
  - `tests/unit/table-selection.test.ts` — 多选纯逻辑单元测试
  - `tests/integration/bulk-operations.test.ts` — 全列批量修改与跨迭代批量换父任务集成测试
  - `tests/e2e/subtask-rollup-bulk.spec.ts` — 选中建子任务、人天汇总锁定、零下跳悬浮条与批量操作 E2E
- **Modify:**
  - `src/server/work-items/hierarchy.ts` — `HierarchySummary` 增加 `activeChildEstimateSum`、`hasActiveChildren`
  - `src/server/work-items/commands.ts` — `editItem` 增加活跃子任务人天锁定；移除已迁出至 `bulk-commands.ts` 的批量实现并按需 re-export
  - `src/server/work-items/detail.ts` — 透出有效 `estimateDays` 与 `estimateRolledUp`
  - `src/shared/view-config.ts` — `TableRow` 增加 `estimateRolledUp: boolean`
  - `src/shared/board-model.ts` — `BoardCard` 增加 `estimateRolledUp: boolean`
  - `src/server/views/queries.ts` — 表格行透出有效 `estimateDays` 与 `estimateRolledUp`；按 `estimateDays` 排序使用有效汇总表达式
  - `src/server/views/board.ts` — 看板卡片透出有效 `estimateDays` 与 `estimateRolledUp`
  - `src/server/integrations/read-model.ts` & `docs/api/openapi.yaml` — 只读模型透出有效 `estimateDays` 与 `estimateRolledUp`，移除 `maximum: 999`
  - `src/actions/table.ts` — 接入扩展 `bulkUpdateOperationSchema`、`bulk-reparent` 及自定义冲突错误文案透传
  - `src/actions/project.ts` — `CreateItemInlineInput` 支持可选 `parentId`
  - `src/ui/workspace/create-item-dialog.tsx` — 支持 `defaultParent`（「新建子任务」按钮、可清除父项横幅）
  - `src/ui/table/toolbar.tsx` — 透传 `selectedParent` 给 `CreateItemDialog`
  - `src/ui/table/work-table.tsx` — 受控选中态、Shift 连选、分组三态复选框、`Escape` 清空、接入 `BulkActionBar`/弹窗、只读汇总人天单元格
  - `src/app/projects/[projectId]/page.tsx` — 表格分支使用 `TableWorkspace`
  - `src/ui/board/board.tsx` — 汇总人天 Tooltip 标注
  - `src/ui/item-detail/item-detail-editor.tsx` — 汇总态只读人天展示且保存时不提交 `estimateDays`

---

### Task 1: 读时人天汇总核心与写时锁定保护

**Files:**

- Modify: `src/server/work-items/hierarchy.ts:22-30,166-223`
- Modify: `src/server/work-items/commands.ts:186-250`
- Modify: `src/server/work-items/detail.ts:42-69`
- Modify: `src/shared/view-config.ts:82-94`
- Modify: `src/shared/board-model.ts`
- Modify: `src/server/views/queries.ts:143-180,267-308`
- Modify: `src/server/views/board.ts:70-95`
- Modify: `src/server/integrations/read-model.ts:100-135,190-235`
- Modify: `docs/api/openapi.yaml:365-395`
- Test: `tests/integration/hierarchy.test.ts`, `tests/integration/api.test.ts`

**Interfaces:**

- Produces:
  - `HierarchySummary`: `{ parentId: Id | null; parentNumber: number | null; parentTitle: string | null; parentArchived: boolean; childProgress: ItemProgress | null; hasActiveChildren: boolean; activeChildEstimateSum: number | null }`
  - `TableRow.estimateRolledUp: boolean`（`estimateDays` 为有效值）
  - `BoardCard.estimateRolledUp: boolean`（`estimateDays` 为有效值）
  - `ItemDetailPayload.estimateRolledUp: boolean`（`item.estimateDays` 为有效值）
  - `editItem` 在存在未归档子任务且修改 `estimateDays` 时抛出 `DomainError('conflict', '该工作项存在未归档子任务，预估人天由子任务自动汇总，不可直接修改')`

- [ ] **Step 1: 在 `tests/integration/hierarchy.test.ts` 编写失败集成测试**

覆盖以下断言：

1. 父任务手填 `estimateDays: 5`，创建两个未归档子任务（均未填人天）后：`queryTable`、`queryBoard`、`loadItemDetailPayload` 返回父任务 `estimateDays === null` 且 `estimateRolledUp === true`；调用 `editItem` 修改父任务 `estimateDays` 抛出 `DomainError('conflict')`。
2. 给两个子任务分别设置 `estimateDays: 2.5` 和 `3.25` 后：上述读模型均返回父任务 `estimateDays === 5.75`、`estimateRolledUp === true`。
3. 归档其中一个子任务（`2.5`）后：父任务变为 `estimateDays === 3.25`、`estimateRolledUp === true`；归档全部子任务后：父任务恢复为 `estimateDays === 5`、`estimateRolledUp === false`，且 `editItem` 修改 `estimateDays` 成功；恢复子任务后重新进入汇总态。
4. 三个子任务各设 `500` 天（合计 `1500` 天），`queryTable` 按 `estimateDays` 降序/升序排序与游标分页正常返回且父任务排在首位/末位，`/api/v1` 只读接口返回 `estimateDays === 1500` 且 `estimateRolledUp === true`。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:integration -- tests/integration/hierarchy.test.ts`
Expected: FAIL（`estimateRolledUp` 缺失、`estimateDays` 未汇总、`editItem` 未拦截）

- [ ] **Step 3: 实现读时汇总、排序与写时锁定**

1. `src/server/work-items/hierarchy.ts`：在 `loadHierarchySummaries` 的 `child_stats` CTE 中增加 `sum(c.estimate_days) filter (where c.archived_at is null)::float8 as "estimateSum"`，映射 `hasActiveChildren: row.total > 0` 与 `activeChildEstimateSum: row.estimateSum === null ? null : Math.round(Number(row.estimateSum) * 100) / 100`。
2. `src/shared/view-config.ts` 与 `src/shared/board-model.ts`：分别给 `TableRow` 和 `BoardCard` 添加 `estimateRolledUp: boolean`。
3. `src/server/views/queries.ts`：
   - `hydrateRows` 中当 `summary?.hasActiveChildren` 为真时将 `estimateDays` 设为 `summary.activeChildEstimateSum`，并设置 `estimateRolledUp: Boolean(summary?.hasActiveChildren)`。
   - `sortSql('estimateDays', direction)` 使用有效人天标量子查询：
     `(case when exists (select 1 from work_items c where c.project_id=w.project_id and c.parent_id=w.id and c.archived_at is null) then (select sum(c.estimate_days) from work_items c where c.project_id=w.project_id and c.parent_id=w.id and c.archived_at is null) else w.estimate_days end)`，按 `round(expr * 100)::bigint`（或 `lpad` 零填充定长 `text` 以复用现有 `text` 游标校验，避免修改 `cursorSchema` 的 int32 限制且天然支持 > 999 汇总值！），保持 `queries.ts` ≤ 507 行。
4. `src/server/views/board.ts`、`src/server/work-items/detail.ts`、`src/server/integrations/read-model.ts`、`docs/api/openapi.yaml`：透出有效 `estimateDays` 与 `estimateRolledUp`，并从 `docs/api/openapi.yaml` 移除 `estimateDays` 的 `maximum: 999`。
5. `src/server/work-items/commands.ts`：`editItem` 锁住 `before` 后，若 `patch.estimateDays !== undefined && estimateDays !== before.estimateDays`，查询 `work_items` 是否存在 `parent_id = id AND archived_at IS NULL`，存在则抛出 `DomainError('conflict', '该工作项存在未归档子任务，预估人天由子任务自动汇总，不可直接修改')`。

- [ ] **Step 4: 运行集成测试与架构/查询预算测试**

Run: `npm run test:integration -- tests/integration/hierarchy.test.ts tests/integration/api.test.ts tests/integration/query-budgets.test.ts`
Expected: PASS（含 `queryTable <= 9`, `queryBoard <= 11`, `readListItems <= 8`）

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/hierarchy.ts src/server/work-items/commands.ts src/server/work-items/detail.ts src/shared/view-config.ts src/shared/board-model.ts src/server/views/queries.ts src/server/views/board.ts src/server/integrations/read-model.ts docs/api/openapi.yaml tests/integration/hierarchy.test.ts
git commit -m "feat: roll up parent estimateDays from active subtasks on read and lock manual edits"
```

---

### Task 2: 全列批量修改与同项目跨迭代批量换父任务（Server + Actions）

**Files:**

- Create: `src/server/work-items/bulk-commands.ts`
- Modify: `src/server/work-items/commands.ts:360-483`（移出批量实现并 re-export，确保两文件均远低于 500 行）
- Modify: `src/actions/table.ts:1-91`
- Modify: `src/actions/project.ts`（`CreateItemInlineInput` 增加可选 `parentId?: Id | null`）
- Test: `tests/integration/bulk-operations.test.ts`

**Interfaces:**

- Consumes: `withProjectWriteTx`, `requireScope`, `applyCustomFieldPatchInTx`, `appendEvents`, `toWorkItem`, `workItemSelect`, `workItemFrom`
- Produces:
  - `BulkUpdateOperation`:
    - `{ kind: 'status'; statusId: Id }`
    - `{ kind: 'assignee'; assigneeId: Id | null }`
    - `{ kind: 'priority'; priority: Priority }`
    - `{ kind: 'archive' }`
    - `{ kind: 'type'; type: ItemType; statusId?: Id }`
    - `{ kind: 'startDate'; startDate: string | null }`
    - `{ kind: 'dueDate'; dueDate: string | null }`
    - `{ kind: 'estimateDays'; estimateDays: number | null }`
    - `{ kind: 'customField'; fieldId: Id; value: CustomFieldValue | null }`
  - `bulkReparentItems(actor: Actor, projectId: Id, raw: { ids: Id[]; versions?: Record<Id, number>; parentId: Id | null; syncScopeWithParent?: boolean }): Promise<{ updated: number; moved: number }>`
  - `TableMutation` 新增 `{ kind: 'bulk-reparent'; ids: Id[]; versions?: Record<Id, number>; parentId: Id | null; syncScopeWithParent?: boolean }`
  - `CreateItemInlineInput` 新增 `parentId?: Id | null`

- [ ] **Step 1: 在 `tests/integration/bulk-operations.test.ts` 编写失败集成测试**

覆盖以下断言：

1. `bulkUpdateItems` `kind: 'type'`：混合「兼容状态 + 不兼容状态 + 已是目标类型」3 项，传入 `statusId` 后仅不兼容项更新 `status_id`，兼容项保留原状态，已是目标类型项 `version` 不变；不传 `statusId` 且存在不兼容项时整批拒绝。
2. `bulkUpdateItems` `startDate` / `dueDate`：正常设值与清空；任意一行违反 `startDate <= dueDate` 时整批原子拒绝。
3. `bulkUpdateItems` `estimateDays`：正常设值与清空；命中存在未归档子任务的父项时整批原子拒绝并抛出 `conflict`。
4. `bulkUpdateItems` `customField`：`single_select`、`multi_select`、`number` 的设值与清空（`null`），非法选项整批拒绝。
5. `bulkReparentItems`：
   - 同项目跨迭代（迭代 A → 迭代 B 的父任务）且 `syncScopeWithParent: true`：批量更新 `parent_id` 与 `iteration_id` 并写入 `moved` 事件，原父任务与新父任务汇总人天同步变化；
   - `syncScopeWithParent: false`：仅改 `parent_id`，保留原迭代；
   - 目标父任务位于已归档迭代且 `syncScopeWithParent: true` 时整批拒绝，`syncScopeWithParent: false` 时仅改 `parent_id` 成功；
   - `parentId: null` 批量解除父任务关联；
   - 包含目标父项自身或包含已有子任务（含已归档）的父项时整批原子拒绝。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:integration -- tests/integration/bulk-operations.test.ts`
Expected: FAIL（模块或操作类型不存在）

- [ ] **Step 3: 实现 `src/server/work-items/bulk-commands.ts` 并更新 Actions**

1. 将现有 `bulkUpdateOperationSchema`、`bulkUpdateVersionsSchema`、`bulkUpdateItems` 从 `commands.ts` 迁入 `src/server/work-items/bulk-commands.ts`（`commands.ts` re-export 保持既有导入不断裂），将共享内部辅助函数（如 `requireAssignee`、`assertTransitions`、`enabledStatus`）导出为同目录内部函数供 `bulk-commands.ts` 复用。
2. 实现扩展的 `type`（仅重映射不兼容状态行）、`startDate`、`dueDate`、`estimateDays`（查活跃子任务拦截）、`customField`（复用 `applyCustomFieldPatchInTx`）及 `bulkReparentItems`。
3. 更新 `src/actions/table.ts`：接入 `bulk-reparent` 分支；当 `error.code === 'conflict' && error.message !== error.code` 时透传具体中文冲突提示（方便前端直接展示服务端精确原因）。
4. 更新 `src/actions/project.ts`：`CreateItemInlineInput` 与 `createItemInlineAction` 支持可选 `parentId?: Id | null` 并透传给 `createItem`。

- [ ] **Step 4: 运行测试验证通过**

Run: `npm run test:integration -- tests/integration/bulk-operations.test.ts tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/bulk-commands.ts src/server/work-items/commands.ts src/actions/table.ts src/actions/project.ts tests/integration/bulk-operations.test.ts
git commit -m "feat: support full-column bulk updates and intra-project batch reparenting"
```

---

### Task 3: 便捷多选纯逻辑与表格工作区共享选中态（选中父任务即建子任务）

**Files:**

- Create: `src/shared/table-selection.ts`
- Create: `src/ui/table/table-workspace.tsx`
- Modify: `src/ui/workspace/create-item-dialog.tsx:27-165,200-240`
- Modify: `src/ui/table/toolbar.tsx:45-125,730-760`
- Modify: `src/app/projects/[projectId]/page.tsx:210-258`
- Test: `tests/unit/table-selection.test.ts`

**Interfaces:**

- Produces:
  - `src/shared/table-selection.ts`:
    - `applyRowCheckboxSelection(selected: readonly Id[], visibleOrder: readonly Id[], targetId: Id, checked: boolean, shiftKey: boolean, lastAnchorId: Id | null): { next: Id[]; anchorId: Id }`
    - `getSelectionTriState(selectedSet: ReadonlySet<Id>, groupIds: readonly Id[]): 'none' | 'partial' | 'all'`
    - `toggleGroupSelection(selected: readonly Id[], groupIds: readonly Id[]): Id[]`
  - `CreateItemDialog` 新增可选 prop `defaultParent?: { id: Id; number: number; title: string } | null`
  - `TableWorkspace` 组件：持有 `selected: Id[]`，按 `href` 重置，计算 `selectedParent` 并传给 `TableToolbar`，将 `selected` / `onSelectedChange` 传给 `WorkTable`

- [ ] **Step 1: 在 `tests/unit/table-selection.test.ts` 编写失败单元测试**

覆盖以下断言：

1. 普通点击切换单行选中并更新 `anchorId`。
2. Shift + 点击按 `visibleOrder` 闭区间选中（正向与反向均正确），且仅作用于 `visibleOrder`（被折叠隐藏的子行不在 `visibleOrder` 中，不会被选中）。
3. Shift + 点击取消选中时，区间内全部取消。
4. `lastAnchorId` 不在当前 `visibleOrder`（如已被筛选或折叠）时，退化为单行切换。
5. `getSelectionTriState` 与 `toggleGroupSelection` 正确返回 `'none' | 'partial' | 'all'` 并在部分选中时点击变为全选、全选时点击变为全不选。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:unit -- tests/unit/table-selection.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `table-selection.ts`、`CreateItemDialog` 扩展与 `TableWorkspace`**

1. 实现 `src/shared/table-selection.ts`。
2. 更新 `src/ui/workspace/create-item-dialog.tsx`：接受 `defaultParent`，打开弹窗时初始化 `activeParent = defaultParent ?? null`；按钮在 `defaultParent` 存在时显示「新建子任务」，弹窗顶部渲染可清除的父任务横幅，提交时传入 `parentId: activeParent?.id ?? null`。
3. 更新 `src/ui/table/toolbar.tsx`：新增可选 prop `selectedParent?: { id: Id; number: number; title: string } | null` 并传给 `CreateItemDialog`（确保 `toolbar.tsx` ≤ 802 行）。
4. 创建 `src/ui/table/table-workspace.tsx` 并在 `src/app/projects/[projectId]/page.tsx` 表格分支接入（此时先让 `WorkTable` 接受可选受控 props `selected` / `onSelectedChange`，Task 5 完成完整集成）。

- [ ] **Step 4: 运行单元测试与 `typecheck`**

Run: `npm run test:unit -- tests/unit/table-selection.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/shared/table-selection.ts src/ui/table/table-workspace.tsx src/ui/workspace/create-item-dialog.tsx src/ui/table/toolbar.tsx src/app/projects/[projectId]/page.tsx tests/unit/table-selection.test.ts
git commit -m "feat: add table selection helpers and create-subtask context from selected root item"
```

---

### Task 4: 底部悬浮批量操作条、全列批量编辑弹窗与批量迁移弹窗

**Files:**

- Create: `src/ui/table/bulk-action-bar.tsx`
- Create: `src/ui/table/bulk-edit-dialog.tsx`
- Create: `src/ui/table/bulk-move-dialog.tsx`

**Interfaces:**

- Consumes: `TableMutation`, `BulkUpdateOperation`, `searchParentCandidatesAction`, `TableRow`, `Status`, `ProjectMember`, `Iteration`, `CustomFieldDef`
- Produces:
  - `BulkActionBar`: 视口底部居中 `fixed` 悬浮条（纯 Tailwind 工具类 + `--ws-*` 令牌，零 `table.css` 新增行），暴露快捷改状态/负责人/优先级、「批量编辑…」按钮、「迁移…」按钮、「批量归档」按钮、「取消选择」按钮。
  - `BulkEditDialog`: 覆盖 7 个内置可编辑列（`type`、`status`、`assignee`、`priority`、`startDate`、`dueDate`、`estimateDays`）与所有启用的 `customFields`，支持设值与清空；`type` 存在不兼容状态时显示目标状态下拉；`estimateDays` 选中项含 `estimateRolledUp` 时显示提示。
  - `BulkMoveDialog`: 支持「迁移到迭代/待办池」、「迁移到父任务（搜索候选根项、过滤已选 IDs、默认勾选同时迁移到目标父任务所在范围，父项迭代已归档时自动取消并禁用）」、「解除父任务关联」。

- [ ] **Step 1: 实现 `src/ui/table/bulk-edit-dialog.tsx`**

使用既有 `Dialog`、`StatusSelect`、`MemberCombobox`、`PrioritySelect`、`ItemTypeSelect`、`DatePicker` 组件；提交时调用 `onSubmit(operation: BulkUpdateOperation)` 并在弹窗内展示服务端错误。

- [ ] **Step 2: 实现 `src/ui/table/bulk-move-dialog.tsx`**

使用既有 `Dialog` 与 `Combobox`（参考 `hierarchy-section.tsx` 搜索父项模式）调用 `searchParentCandidatesAction`，支持三种迁移模式并提交 `move` 或 `bulk-reparent`。

- [ ] **Step 3: 实现 `src/ui/table/bulk-action-bar.tsx`**

使用 `fixed bottom-5 left-1/2 z-40 -translate-x-1/2` 居中悬浮布局（`max-w-[calc(100vw-2rem)]`、背景 `bg-card`、边框 `border-[var(--ws-status-started-border)]`、阴影 `shadow-lg`），零文档流占位，彻底消除表格下跳。

- [ ] **Step 4: 运行 `npm run check` 验证类型、Lint、格式与架构守卫**

Run: `npm run check`
Expected: PASS（含 `architecture-guards.test.ts` 与 `css-layers.test.ts`）

- [ ] **Step 5: Commit**

```bash
git add src/ui/table/bulk-action-bar.tsx src/ui/table/bulk-edit-dialog.tsx src/ui/table/bulk-move-dialog.tsx
git commit -m "feat: add floating bulk action bar, full-column bulk edit dialog, and bulk reparent dialog"
```

---

### Task 5: 表格多选集成、父任务只读汇总展示（Table + Board + ItemDetail）

**Files:**

- Modify: `src/ui/table/work-table.tsx`（移除旧内联 `.ws-bulk-bar`，接入受控选中态、Shift 连选、分组三态全选、表头三态全选、`Escape` 清空、`BulkActionBar`、`BulkEditDialog`、`BulkMoveDialog` 与只读汇总 `estimateDays` 单元格）
- Modify: `src/ui/board/board.tsx:770-785`（汇总人天 Tooltip 标注「由子任务汇总」）
- Modify: `src/ui/item-detail/item-detail-editor.tsx:180-215,475-495,690-720`（`estimateRolledUp === true` 时只读展示且保存不提交 `estimateDays`）

**Interfaces:**

- Consumes: Task 1 (`estimateRolledUp`), Task 3 (`table-selection.ts`, `TableWorkspace`), Task 4 (`BulkActionBar`, `BulkEditDialog`, `BulkMoveDialog`)
- Produces: 完整的端到端表格/看板/详情交互

- [ ] **Step 1: 更新 `src/ui/table/work-table.tsx`**

1. 支持受控 `selected` / `onSelectedChange`（未传入时回退内部 state）。
2. 替换旧内联 `.ws-bulk-bar` 为 `<BulkActionBar />` + `<BulkEditDialog />` + `<BulkMoveDialog />`，并在 `.work-table-section` 加上 `pb-20`（Tailwind）避免悬浮条遮挡末行。
3. 行复选框接入 `applyRowCheckboxSelection`（记录 `lastAnchorId`，按当前已展开可见行顺序支持 Shift 连选）；分组头增加三态复选框（`getSelectionTriState` + `toggleGroupSelection`）；表头复选框支持三态全选；监听全局 `keydown`（`Escape` 在非输入/非弹窗态清空选中）。
4. `estimateDays` 单元格：当 `row.estimateRolledUp` 为 `true` 时，渲染只读汇总值（`row.estimateDays === null ? '—' : `${row.estimateDays} 天``）与轻量汇总提示/Tooltip，不进入行内编辑。
5. 确认 `work-table.tsx` 行数 ≤ 999。

- [ ] **Step 2: 更新 `src/ui/board/board.tsx` 与 `src/ui/item-detail/item-detail-editor.tsx`**

1. `board.tsx`：`estimateDays` Tooltip 在 `item.estimateRolledUp` 为 `true` 时显示 `预估人天：${item.estimateDays} 天（由子任务汇总）`。
2. `item-detail-editor.tsx`：读取 `initialDetail.estimateRolledUp`（并在 `HierarchySection` 新增子任务后可随 `router.refresh()` 同步）；汇总态下表单输入框设为 `disabled` + 提示文案「由未归档子任务自动汇总」，且 `handleSave` 跳过提交 `estimateDays` 字段；确认 `item-detail-editor.tsx` ≤ 891 行。

- [ ] **Step 3: 运行 `npm run check` 验证全部门禁**

Run: `npm run check`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add src/ui/table/work-table.tsx src/ui/board/board.tsx src/ui/item-detail/item-detail-editor.tsx
git commit -m "feat: wire floating bulk bar, multi-select, and read-only rolled-up estimates in UI"
```

---

### Task 6: 端到端测试与全量验证

**Files:**

- Create: `tests/e2e/subtask-rollup-bulk.spec.ts`

- [ ] **Step 1: 编写 Playwright E2E 测试 `tests/e2e/subtask-rollup-bulk.spec.ts`**

验证以下核心用户路径：

1. **选中父任务即建子任务 + 人天汇总锁定**：勾选一个根工作项 → 断言表格 `boundingBox().y` 勾选前后完全一致（零下跳）→ 工具栏按钮变为「新建子任务」→ 点击创建带 `estimateDays: 2.5` 的子任务 → 再创建第二个带 `estimateDays: 1.5` 的子任务 → 表格中父任务预估人天自动显示 `4 天` 且点击不可行内编辑 → 打开父任务详情确认预估人天为只读汇总态 `4`。
2. **Shift 范围连选 + 全列批量编辑**：Shift+点击选中两个子任务 → 打开「批量编辑…」修改 `dueDate` 与 `estimateDays` → 表格刷新且父任务汇总人天同步更新。
3. **跨迭代批量迁移到另一个父任务**：勾选两个子任务 → 打开「迁移…」切到「迁移到父任务」→ 搜索并选中另一迭代的根工作项（默认同步迁移范围）→ 提交后在目标迭代下看到两个子任务已挂在新父任务名下，且新旧父任务预估人天均准确更新。

- [ ] **Step 2: 运行定向 E2E 与全量验证**

Run:

1. `npm run check`
2. `npm run test:integration -- tests/integration/hierarchy.test.ts tests/integration/bulk-operations.test.ts tests/integration/api.test.ts tests/integration/query-budgets.test.ts`
3. `npm run test:e2e -- tests/e2e/subtask-rollup-bulk.spec.ts tests/e2e/table.spec.ts`
   Expected: 全部 PASS

- [ ] **Step 3: Commit**

```bash
git add tests/e2e/subtask-rollup-bulk.spec.ts
git commit -m "test(e2e): cover subtask creation from selection, rollup lock, zero-shift bar, and bulk ops"
```
