# P3 阶段 C · 结构化与跨项目闭环 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 P3 阶段 C 全部 4 项结构化与跨项目闭环能力：需求→子任务严格两层父子拆解（树形表格/看板进度/跨范围详情）、项目轻量自定义字段（单选/多选/数字全链路接入与表格单选/数字行内直改）、跨项目「我的工作台」（`/my-tasks`）与事务化迭代收口结转，并向后兼容扩展 `/api/v1/*` 与 `/api/mcp` 只读摘要。

**Architecture:** 基于阶段 B 验收通过且工作区干净的基线（迁移至 `007_collaboration_workflows.sql`）追加单份迁移 `008_hierarchy_fields.sql`。工作台表格新增 `layout: 'hierarchy'` 按顶层行 50 条分页并批量展开子项，而 `/api/v1/*` 与 MCP `list_items` 继续沿用 `layout: 'flat'` 与既有游标上下文确保 100% 向后兼容；自定义字段写入复用于 `editItem` 同事务乐观锁而不污染 `work_item_events`；迭代结转从 `moveItems` 与 `saveIteration` 提取事务内共享原语，在单事务内原子完成新建目标迭代、迁移与源迭代归档。

**Tech Stack:** Node.js 24 / Next.js 16 (App Router) / React 19 / TypeScript 5.9 / PostgreSQL (`pg` + `node-pg-migrate`) / Zod 4 / `@modelcontextprotocol/sdk` / `@dnd-kit/core` / Vitest 5 / Playwright

**Spec:** [`docs/superpowers/specs/2026-12-04-p3-feishu-alignment-design.md`](../specs/2026-12-04-p3-feishu-alignment-design.md)（阶段 C：C1–C4）

## Global Constraints

- 执行前须确保阶段 B 已收尾且工作区干净（迁移已到 `007_collaboration_workflows.sql`），仅新增迁移 `db/migrations/008_hierarchy_fields.sql`，严禁修改既有迁移文件。
- 所有写操作入口须经 `requireBusinessActor`（页面动作通过 `requirePageActor()`）与 `requireSameOrigin()`，并在持有项目事务锁（`lockProject`）后按「项目锁 → 迭代行锁（按 ID 升序）→ 工作项行锁（按 ID 升序）」顺序校验角色与业务不变量。
- 零外部 UI/样式框架，严格沿用 `src/ui/workspace/workspace.css` 的 `.ws-page` 与 `--ws-*` 浅色令牌，唯一主操作色 `--ws-primary: #2563eb`，中文文案。
- `statuses.category` 严格保持 `unstarted | started | completed`；成员完成率统计维持独立工作项口径（默认 `task`），不因父子拆解重复计数；自定义字段变更不写入 `work_item_events`。
- `/api/v1/*` 与 `/api/mcp` 保持只读向后兼容（仅追加字段），严格禁返账户邮箱、登录名、任务描述与凭据；评论令牌 `allow_comments` 边界维持阶段 B 契约。
- 登录后默认首页维持 `/projects`；桌面端 `1280×800` 与窄屏 `390×844` 下所有新增/改造页面均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- 集成与 E2E 测试串行执行：启动 `docker compose -f compose.dev.yaml up -d --wait postgres-test`，加载 `set -a; . ./.env.example; set +a`，禁止并发运行或指向业务库；运行 E2E 前停止本地 `npm run dev`。
- 阶段 C 结束须全量通过 `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`。

## Review Focus

1. **归档子项封堵三层树与父子并发竞争**：工作项若存在任意子项（含**已归档**子项），绝对禁止再被设为其他工作项的子项；并发请求同时把 A 挂到 B 下、把 B 挂到 C 下时，必须在 `lockProject` 事务锁内按最新状态串行校验，杜绝三层树或环路。→ 见 Task 1。
2. **层级分页零重复与对外平铺游标向后兼容**：表格 `layout: 'hierarchy'` 在第 50 个顶层行下挂多个命中筛选的子项时，第一页须完整带出该父项的子项且第二页绝不重复；父项未命中筛选时子项自动成为独立顶层行占位；`/api/v1/.../items` 与 MCP `list_items` 使用阶段 B 游标格式续页仍保持严格每页 50 条平铺语义。→ 见 Task 2。
3. **停用字段/选项历史保留与表格/视图/CSV 安全降级**：停用字段或软停用选项后，详情与 API/MCP 仍可读历史标签；编辑同一工作项的多选字段时保留已持有的旧停用选项，但拒绝新选入已停用选项；已保存视图含已停用 `cf:<id>` 列/分组/筛选时自动静默忽略不报错；CSV 导出对动态自定义字段表头与值均执行防公式注入转义。→ 见 Task 3、Task 4。
4. **跨项目「我的工作台」权限、范围与改派失效隔离**：已退出项目、停用账号、已归档工作项、已归档迭代中的工作项与只读令牌均不得通过 `/my-tasks` 读取或修改；若页面打开后某工作项被改派给他人或迁入已归档迭代，行内改状态必须在事务锁内拒绝，且正常改状态仍严格遵守阶段 B 流转规则。→ 见 Task 5。
5. **迭代结转全事务回滚与并发变更拦截**：预览结转后若任一选中项在提交前被完成、移出源迭代、归档或版本递增，或目标迭代被归档/日期非法，整笔结转（含快速新建的目标迭代、源迭代归档、工作项迁移与事件写入）必须原子回滚零残留；无待结转项且勾选归档时可直接归档源迭代且不写冗余迁移事件。→ 见 Task 6。

---

## File Structure

- **Create**
  - `db/migrations/008_hierarchy_fields.sql` — `work_items.parent_id`（复合外键、自引用检查、部分索引）、`custom_fields` 与 `work_item_field_values` 表与索引
  - `src/server/work-items/hierarchy.ts` — 父子两层校验原语、`listParentCandidates`、`loadHierarchySummaries`、`listItemChildren`
  - `src/ui/item-detail/hierarchy-section.tsx` — 详情内父工作项链接/选择/解除关联、子工作项进度与 `+ 添加子任务` 组件
  - `src/ui/table/hierarchy.ts` — 纯函数叶子分组内父子缩进排序与深度标注（`arrangeLeafHierarchy`）
  - `src/server/work-items/custom-fields.ts` — `listCustomFields`、`saveCustomField`、`reorderCustomField`、`loadItemFieldValues`、事务内值校验与写入原语
  - `src/app/projects/[projectId]/settings/custom-field-actions.ts` — 项目设置自定义字段 CRUD / 排序 Server Actions
  - `src/ui/settings/custom-fields-panel.tsx` — 设置页自定义字段管理面板（新建、改名/选项/颜色、表格/看板展示开关、排序、停用）
  - `src/ui/workspace/custom-field-view.ts` — 前后端共用纯函数：`parseCustomFieldKey`、`resolveEffectiveViewConfig`、`formatCustomFieldDisplay`
  - `src/server/work-items/my-tasks.ts` — `listMyWorkItems`（跨项目聚合 + 独立 KPI）与 `updateMyTaskStatus`
  - `src/app/my-tasks/page.tsx` & `src/app/my-tasks/actions.ts` — `/my-tasks` 路由与跨项目行内改状态/抽屉 Server Actions
  - `src/ui/my-tasks/my-tasks.tsx` & `src/ui/my-tasks/my-tasks.css` — 我的工作台 KPI 卡、筛选条、分组列表与跨项目抽屉容器
  - `src/server/work-items/rollover.ts` — `getRolloverPreview` 与原子事务 `rolloverIteration`
  - `src/app/projects/[projectId]/rollover-actions.ts` — 结转预览与执行 Server Actions
  - `src/ui/workspace/iteration-rollover-dialog.tsx` — 工作台页头与项目设置共用的「结束并结转」按钮与弹窗
  - `tests/unit/table-hierarchy.test.ts` — 叶子组内父子缩进与跨组孤立徽章纯函数单测
  - `tests/unit/custom-field-view.test.ts` — 动态视图解析、默认追加、停用回退与展示格式化纯函数单测
  - `tests/integration/hierarchy.test.ts` — 两层树约束、并发加锁、跨范围进度与归档恢复集成测试
  - `tests/integration/table-hierarchy.test.ts` — 顶层分页 51 项零重复、孤立子项、分组计数与 API 游标兼容集成测试
  - `tests/integration/custom-fields.test.ts` — 15 字段上限并发、选项软停用/硬删、值校验、乐观锁回滚、视图/CSV/API/MCP 集成测试
  - `tests/integration/my-tasks.test.ts` — 跨项目权限、归档迭代隔离、独立 KPI 与改派失效拦截集成测试
  - `tests/integration/iteration-rollover.test.ts` — 结转预览、父子独立迁移、新建目标迭代、空结转归档与整批回滚集成测试
  - `tests/e2e/p3-phase-c.spec.ts` — 阶段 C 全链路端到端与 `1280×800` / `390×844` 零溢出验收测试
- **Modify**
  - `src/server/work-items/types.ts` — `WorkItem.parentId`、`workItemSelect` 与 `CustomField*` 类型/Schema 导出
  - `src/server/work-items/commands.ts` — `createItem` 支持 `parentId`；`editItem` 支持 `parentId` 与 `customFields` 补丁；提取 `moveItemsInTx` 供结转复用
  - `src/server/work-items/settings.ts` — 提取 `saveIterationInTx` 供结转复用
  - `src/server/work-items/comments.ts` — 新增 `loadChecklistProgress(actor, projectId, itemIds)` 批量汇总
  - `src/server/work-items/detail.ts` — `loadItemDetailPayload` 扩展 `parent`、`children`、`childProgress`、`customFields`、`customFieldValues`
  - `src/server/views/queries.ts` — 支持 `layout?: 'flat' | 'hierarchy'`、`cf:<uuid>` 列/单选分组/筛选、`TableRow` 层级与字段投影
  - `src/server/views/preferences.ts` — 兼容动态列/分组/筛选的 `viewConfigSchema` 与 `viewSelection`
  - `src/server/views/board.ts` — 加载 `childProgress` 与自定义字段值，沿用有效 `customFields` 筛选
  - `src/server/views/csv.ts` & `src/app/projects/[projectId]/export/route.ts` — 导出有效可见自定义字段列（默认视图自动附加 `showInTable` 字段，表头与值均防公式注入）
  - `src/server/integrations/read-model.ts` — `list_items`（列表与 `itemId` 单项双入口）追加 `parentId`、`childProgress`、`checklistProgress`、`customFields`
  - `src/app/projects/[projectId]/actions.ts` & `src/app/projects/[projectId]/page.tsx` & `src/app/projects/[projectId]/settings/page.tsx` — 接入层级操作、自定义字段加载、层级表格布局与设置面板
  - `src/app/projects/page.tsx` & `src/app/admin/page.tsx` & `src/ui/workspace/project-header.tsx` — 全局顶栏增「我的工作台」导航，项目页头面包屑更新为 `我的工作台 / 我的项目 / ...` 并挂载管理员活跃迭代 `结束并结转` 入口
  - `src/ui/workspace/model.ts` & `src/ui/workspace/workspace.css` — `countActiveFilters` 计入 `customFields`，补齐面包屑与结转弹窗样式
  - `src/ui/item-detail/item-detail-editor.tsx` & `item-detail.css` — 接入 `HierarchySection`、父项归档前提示子项数、右侧属性栏「自定义字段」编辑区
  - `src/ui/table/{actions.ts,toolbar.tsx,work-table.tsx,table.css}` — 树形缩进/徽章、`cf:<id>` 列/筛选/单选分组设置、单选与数字单元格行内直改、多选只读芯片
  - `src/ui/board/{model.ts,board-toolbar.tsx,board.tsx,board.css}` — `CardFieldPrefs` 向后兼容扩展 `childProgress` 与 `customFields`、卡片子任务进度徽章与字段芯片、保留表格自定义字段筛选
  - `docs/api/openapi.yaml` & `docs/ai-integration.md` — 更新 `WorkItem` 新增 4 个只读摘要字段契约
  - `tests/unit/{board,workspace-header}.test.ts` & `tests/integration/{table,views,api,mcp}.test.ts` — 适配新增字段与回归用例

---

### Task 1: Migration `008_hierarchy_fields.sql` + Hierarchy Core, Commands & Detail UI (C1 Core)

**Files:**

- Create: `db/migrations/008_hierarchy_fields.sql`, `src/server/work-items/hierarchy.ts`, `src/ui/item-detail/hierarchy-section.tsx`, `tests/integration/hierarchy.test.ts`
- Modify: `src/server/work-items/types.ts`, `src/server/work-items/commands.ts`, `src/server/work-items/detail.ts`, `src/app/projects/[projectId]/actions.ts`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/item-detail/item-detail.css`
- Test: `tests/integration/hierarchy.test.ts`, `tests/integration/bootstrap.test.ts`

**Interfaces:**

- Consumes: `db`, `transaction`, `lockProject`, `requireProject`, `digestScope`, `makeCursor`, `parseCursor`
- Produces:
  - DB schema in `db/migrations/008_hierarchy_fields.sql`:
    - `work_items.parent_id uuid`, composite FK `(project_id, parent_id) REFERENCES work_items(project_id, id)`, `CHECK (parent_id IS NULL OR parent_id <> id)`, partial index `work_items_parent_idx ON work_items(project_id, parent_id) WHERE parent_id IS NOT NULL`
    - `custom_fields(id, project_id, name, field_type, options, position, show_in_table, show_in_board, enabled)` with `UNIQUE (project_id, id)` and index `(project_id, position, id)`
    - `work_item_field_values(project_id, item_id, field_id, value_json)` with `PRIMARY KEY (item_id, field_id)`, composite FKs to `work_items(project_id, id)` and `custom_fields(project_id, id)`, index `(project_id, field_id)`
  - In `src/server/work-items/types.ts`: `WorkItem.parentId: Id | null`; `createItem` & `editItem` accept optional `parentId?: Id | null`
  - In `src/server/work-items/hierarchy.ts`:
    - `type ItemProgress = { completed: number; total: number }`
    - `type HierarchySummary = { parentId: Id | null; parentNumber: number | null; parentTitle: string | null; parentArchived: boolean; childProgress: ItemProgress | null }`
    - `type ParentCandidate = { id: Id; number: number; title: string; type: ItemType; statusName: string; scope: Scope }`
    - `type ChildItemSummary = { id: Id; number: number; title: string; type: ItemType; statusId: Id; statusName: string; statusCategory: StatusCategory; statusColor: StatusColor | null; assigneeName: string | null; scope: Scope; archivedAt: string | null }`
    - `assertParentLinkAllowed(client: PoolClient, projectId: Id, childId: Id | null, parentId: Id): Promise<void>`
    - `listParentCandidates(actor: Actor, projectId: Id, raw?: { excludeItemId?: Id; search?: string; cursor?: string }): Promise<Page<ParentCandidate>>`
    - `loadHierarchySummaries(actor: Actor, projectId: Id, itemIds: readonly Id[]): Promise<Map<Id, HierarchySummary>>`
    - `listItemChildren(actor: Actor, projectId: Id, itemId: Id): Promise<ChildItemSummary[]>`
  - `loadItemDetailPayload` in `src/server/work-items/detail.ts` adds `parent: (ParentCandidate & { archived: boolean }) | null`, `children: ChildItemSummary[]`, `childProgress: ItemProgress | null`
  - Server Actions in `src/app/projects/[projectId]/actions.ts`: `searchParentCandidatesAction(projectId, excludeItemId, search)` and `createChildItemAction(projectId, parentId, scope, title)`

- [ ] **Step 1: Write failing integration tests for two-level hierarchy invariants & races (Review Focus #1)**

In `tests/integration/hierarchy.test.ts`, add tests:

- `archived_child_still_blocks_third_level`: creates root `R`, parent `P` under `null`, child `C` under `P`; archives `C`; attempts `editItem` setting `P.parentId = R.id` and asserts `{ code: 'conflict' }` (or `'invalid'`, pinned as `'conflict'` for hierarchy invariant violation); also asserts self-reference (`P.parentId = P.id`), cross-project parent ID (`not_found` / `invalid`), non-root parent (`C` as parent of `D`), and archived parent target all reject cleanly.
- `concurrent_parent_linking_prevents_three_level_tree`: fires two concurrent `editItem` calls (`Promise.allSettled`) linking `A -> B` and `B -> C`; asserts at most one succeeds and the DB never ends with a 2-hop chain.
- `cross_scope_parent_keeps_archived_history_and_excludes_archived_children_from_progress`: places parent `R` in iteration 2, completed child `C1` in iteration 1, active child `C2` in backlog, and archived child `C3` in iteration 2; verifies `loadHierarchySummaries` reports `childProgress: { completed: 1, total: 2 }` (cross-scope active only); archives `R`, verifies `C2` remains active with `parentArchived: true`, editing `C2.title` preserves `C2.parentId = R.id`, and restoring `C3` preserves `C3.parentId = R.id`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/hierarchy.test.ts`
Expected: FAIL because `008_hierarchy_fields.sql` and `src/server/work-items/hierarchy.ts` do not exist.

- [ ] **Step 3: Create `008_hierarchy_fields.sql`, implement `hierarchy.ts`, wire `commands.ts`/`detail.ts` and `HierarchySection` UI**

- Write `db/migrations/008_hierarchy_fields.sql` with Up and Down sections for `work_items.parent_id`, `custom_fields` (`name` trimmed `1..60`, `field_type IN ('single_select','multi_select','number')`, `position > 0`), and `work_item_field_values`.
- Extend `WorkItem` and `workItemSelect` (`w.parent_id as "parentId"`) in `src/server/work-items/types.ts`; add optional `parentId: idSchema.nullable().optional()` to `createItemSchema` and `editItem` patch schema.
- Implement `src/server/work-items/hierarchy.ts`:
  - `assertParentLinkAllowed`: inside project lock, checks `childId !== parentId`, locks/reads target parent row in `projectId` (`parent_id IS NULL AND archived_at IS NULL`, else `conflict`), and if `childId` is non-null checks `NOT EXISTS (SELECT 1 FROM work_items WHERE project_id=$1 AND parent_id=$2)` (including archived children! else `conflict`).
  - `listParentCandidates`: returns unarchived root items (`parent_id IS NULL AND archived_at IS NULL`, excluding `excludeItemId`, optional search on title / `CODE-N`, keyset paginated by `number ASC, id ASC`, 20/page).
  - `loadHierarchySummaries`: single batch query computing parent metadata + active child counts (`COUNT(*) FILTER (WHERE c.archived_at IS NULL)` and `completed` where `s.category = 'completed'`; `childProgress` is `null` when `total === 0`).
  - `listItemChildren`: returns all children (active first, then archived) across all scopes with status/assignee/scope metadata.
- Update `createItem` and `editItem` in `src/server/work-items/commands.ts`: validate `parentId` ONLY when `parentId` is explicitly being set/changed to a non-null UUID (so ordinary edits when an existing parent was later archived keep `parentId` untouched!); `parentId: null` clears the link cleanly.
- Update `src/server/work-items/detail.ts`, `src/app/projects/[projectId]/actions.ts`, `src/ui/item-detail/hierarchy-section.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, and `src/ui/item-detail/item-detail.css`:
  - In main column below description (or checklist): render `子工作项` section with progress badge `completed/total`, list of cross-scope children (clickable to open drawer/detail, showing scope badge & status pill), and inline `+ 添加子任务` input (default `type: 'task'`, inheriting `parentId` and current item's `scope` when that scope is writable; disabled with clear note when item is archived or itself a child).
  - When item is a child, render clickable `父工作项 CODE-N · 标题` (with `已归档` chip if parent archived) + `解除关联` button; when item is a root with zero children, offer lightweight parent selector (`关联父工作项`) backed by `searchParentCandidatesAction`.
  - In the `归档操作` card, when active child count `> 0`, display clear warning note `该工作项下仍有 N 个活跃子工作项，归档父项不会自动归档子项。`.

- [ ] **Step 4: Run migration bootstrap & hierarchy integration tests**

Run: `npm run typecheck && npm run test:integration -- tests/integration/bootstrap.test.ts tests/integration/hierarchy.test.ts tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add db/migrations/008_hierarchy_fields.sql src/server/work-items/hierarchy.ts src/server/work-items/types.ts src/server/work-items/commands.ts src/server/work-items/detail.ts src/app/projects/[projectId]/actions.ts src/ui/item-detail/hierarchy-section.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/item-detail/item-detail.css tests/integration/hierarchy.test.ts
git commit -m "feat(hierarchy): add 008 migration, two-level hierarchy invariants, and detail UI"
```

---

### Task 2: Hierarchical Table Layout, Board Progress Badge & API `parentId`/`childProgress`/`checklistProgress` (C1 Views + API)

**Files:**

- Create: `src/ui/table/hierarchy.ts`, `tests/unit/table-hierarchy.test.ts`, `tests/integration/table-hierarchy.test.ts`
- Modify: `src/server/work-items/comments.ts`, `src/server/views/queries.ts`, `src/server/views/board.ts`, `src/server/integrations/read-model.ts`, `src/app/projects/[projectId]/page.tsx`, `src/ui/table/work-table.tsx`, `src/ui/table/table.css`, `src/ui/board/model.ts`, `src/ui/board/board.tsx`, `src/ui/board/board-toolbar.tsx`, `src/ui/board/board.css`, `tests/unit/board.test.ts`, `tests/integration/api.test.ts`
- Test: `tests/unit/table-hierarchy.test.ts`, `tests/unit/board.test.ts`, `tests/integration/table-hierarchy.test.ts`, `tests/integration/api.test.ts`

**Interfaces:**

- Consumes: `loadHierarchySummaries`, `ItemProgress` (Task 1)
- Produces:
  - `loadChecklistProgress(actor: Actor, projectId: Id, itemIds: readonly Id[]): Promise<Map<Id, ItemProgress>>` in `src/server/work-items/comments.ts`
  - `TableRow` adds `parentId: Id | null`, `parentNumber: number | null`, `parentArchived: boolean`, `childProgress: ItemProgress | null`, `depth: 0 | 1`
  - `queryTable(actor, projectId, scope, input: { config, search?, archived?, quickFilters?, cursor?, layout?: 'flat' | 'hierarchy' }): Promise<TableResult>` (`layout` defaults to `'flat'` so existing API/MCP cursor digest is byte-for-byte preserved!)
  - `arrangeLeafHierarchy(rows: readonly TableRow[]): TableRow[]` in `src/ui/table/hierarchy.ts`
  - `BoardCard.childProgress: ItemProgress | null`; `CardFieldPrefs.childProgress: boolean` (default `true`, backward-compatible in `parseCardFieldPrefs`)
  - `read('list_items')` appends `parentId`, `childProgress` (`ItemProgress | null`), `checklistProgress` (`ItemProgress`, `{ completed: 0, total: 0 }` when none) in both `itemId` and paginated list branches

- [ ] **Step 1: Write failing unit & integration tests for hierarchy pagination, leaf grouping & API projections (Review Focus #2)**

- In `tests/unit/table-hierarchy.test.ts`:
  - `nests_children_under_parent_within_same_leaf_group_and_marks_cross_group_orphans`: verifies children whose parent is present in the same leaf slice appear directly after their parent with `depth: 1` (preserving child sort order), while children whose parent is absent stay at `depth: 0` with `parentNumber` preserved for the `↳ CODE-N` badge.
- In `tests/unit/board.test.ts`:
  - `parseCardFieldPrefs_defaults_childProgress_true_for_legacy_storage`: verifies legacy 5-key JSON in `localStorage` decodes `childProgress: true`.
- In `tests/integration/table-hierarchy.test.ts`:
  - `paginates_by_top_level_rows_without_duplicates_and_promotes_filtered_orphans`: creates 51 root items where root #50 has 3 matching children; queries `queryTable(..., { layout: 'hierarchy' })` page 1 & page 2; asserts page 1 contains all 50 roots + the 3 children nested directly under root #50 (`depth: 1`), page 2 contains root #51 only with zero duplicate IDs; filters out root #50 (e.g. by type/priority) and verifies its 3 children become top-level rows (`depth: 0`) carrying `parentNumber`.
  - `groups_accurately_when_parent_and_child_span_different_leaf_groups`: parent is `started` and child is `completed`; grouping by `status` shows accurate count 1 in each group, with child at `depth: 0` and `parentNumber` set; when both are `started`, child nests at `depth: 1` under parent inside the `started` group.
- In `tests/integration/api.test.ts`:
  - `list_items_returns_hierarchy_and_checklist_progress_with_flat_cursor_compat`: verifies both paginated `list_items` (50/page flat cursor unchanged) and `itemId` single-item lookup return `parentId`, `childProgress` (`{ completed, total }` or `null`), and `checklistProgress` (`{ completed, total }`, `{ completed: 0, total: 0 }` when empty).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- tests/unit/table-hierarchy.test.ts tests/unit/board.test.ts && npm run test:integration -- tests/integration/table-hierarchy.test.ts tests/integration/api.test.ts`
Expected: FAIL because `hierarchy.ts` (UI), `layout: 'hierarchy'`, and `loadChecklistProgress` do not exist yet.

- [ ] **Step 3: Implement `loadChecklistProgress`, `arrangeLeafHierarchy`, `queryTable` hierarchy layout, Board badges & `read-model.ts` projections**

- Add `loadChecklistProgress` in `src/server/work-items/comments.ts` using a single `GROUP BY item_id` query returning `{ completed, total }` per `itemId`.
- Implement `src/ui/table/hierarchy.ts` (`arrangeLeafHierarchy`).
- Update `src/server/views/queries.ts`:
  - Include `w.parent_id as "parentId"` in `tableRowSelect`, hydrate `parentNumber`, `parentArchived`, and `childProgress` via `loadHierarchySummaries` for returned rows.
  - When `layout === 'flat'` (default) or `archived === true`: keep exact existing cursor context hash (do NOT alter the hash tuple for `'flat'` so Stage B cursors continue working seamlessly!).
  - When `layout === 'hierarchy'` and flat (ungrouped, `!archived`):
    - Include `'hierarchy'` in cursor digest context.
    - Query matching **top-level rows** (`w.parent_id IS NULL OR NOT EXISTS (<same matching predicate for parent>)`) with keyset cursor pagination `LIMIT pageSize + 1` (50 top-level rows per page).
    - Single batch query loads all matching children (`w.parent_id = ANY(pageRootIds)`) ordered by the same sort keys + `w.id ASC`, and interleaves them under their parent with `depth: 1` (top-level rows get `depth: 0`).
  - When grouped (`grouping.length > 0`): group matching rows first so group counts stay 100% accurate, then apply `arrangeLeafHierarchy` on each leaf group's `rows`.
- Pass `layout: 'hierarchy'` ONLY from `src/app/projects/[projectId]/page.tsx` (never from `read-model.ts` or `allMatchingRows` CSV export).
- Update `src/ui/table/work-table.tsx` & `table.css`: render child indentation (`depth === 1`), collapsible expand/collapse toggle per parent row (client state, default expanded), `completed/total` progress badge on parent title cell, and `↳ CODE-N` parent chip on cross-group/orphan children (`depth === 0 && row.parentNumber`).
- Update `src/server/views/board.ts`, `src/ui/board/model.ts`, `board-toolbar.tsx`, `board.tsx`, and `board.css`: hydrate `childProgress` on `BoardCard`, add `子任务进度` toggle in `卡片字段 ▾` (`CardFieldPrefs.childProgress`, default `true`), and render compact `completed/total` chip on cards with active children.
- Update `src/server/integrations/read-model.ts` (`list_items` both `itemId` and list paths) to batch-load `loadHierarchySummaries` and `loadChecklistProgress` and project `parentId`, `childProgress`, and `checklistProgress`.

- [ ] **Step 4: Run unit & integration tests to verify they pass**

Run: `npm run test:unit && npm run test:integration -- tests/integration/table-hierarchy.test.ts tests/integration/table.test.ts tests/integration/api.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ui/table/hierarchy.ts src/server/work-items/comments.ts src/server/views/queries.ts src/server/views/board.ts src/server/integrations/read-model.ts src/app/projects/[projectId]/page.tsx src/ui/table/work-table.tsx src/ui/table/table.css src/ui/board/model.ts src/ui/board/board-toolbar.tsx src/ui/board/board.tsx src/ui/board/board.css tests/unit/table-hierarchy.test.ts tests/unit/board.test.ts tests/integration/table-hierarchy.test.ts tests/integration/api.test.ts
git commit -m "feat(hierarchy-views): add tree table pagination/grouping, board progress badge, and API projections"
```

---

### Task 3: Custom Fields Management & Atomic Value Writes (C2 Core)

**Files:**

- Create: `src/server/work-items/custom-fields.ts`, `src/app/projects/[projectId]/settings/custom-field-actions.ts`, `src/ui/settings/custom-fields-panel.tsx`, `tests/integration/custom-fields.test.ts`
- Modify: `src/server/work-items/types.ts`, `src/server/work-items/commands.ts`, `src/server/work-items/detail.ts`, `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/settings/page.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/management/management.css`
- Test: `tests/integration/custom-fields.test.ts`, `tests/integration/work-items.test.ts`

**Interfaces:**

- Consumes: `db`, `transaction`, `lockProject`, `requireProject`, `statusColorSchema`
- Produces:
  - In `src/server/work-items/types.ts`:
    - `type CustomFieldType = 'single_select' | 'multi_select' | 'number'`
    - `type CustomFieldOption = { id: Id; label: string; color?: StatusColor | null; enabled: boolean }`
    - `type CustomFieldDef = { id: Id; projectId: Id; name: string; fieldType: CustomFieldType; options: CustomFieldOption[]; position: number; showInTable: boolean; showInBoard: boolean; enabled: boolean }`
    - `type CustomFieldValue = Id | Id[] | number`
    - `type CustomFieldPatch = Record<Id, CustomFieldValue | null>` (`customFieldPatchSchema` exported for `tableMutation` and `actions.ts`)
  - In `src/server/work-items/custom-fields.ts`:
    - `listCustomFields(actor: Actor, projectId: Id): Promise<CustomFieldDef[]>`
    - `saveCustomField(actor: Actor, projectId: Id, raw: { id?: Id; name: string; fieldType?: CustomFieldType; options?: Array<{ id?: Id; label: string; color?: StatusColor | null; enabled?: boolean }>; showInTable?: boolean; showInBoard?: boolean; enabled?: boolean }): Promise<CustomFieldDef>`
    - `reorderCustomField(actor: Actor, projectId: Id, fieldId: Id, direction: 'up' | 'down'): Promise<void>`
    - `loadItemFieldValues(actor: Actor, projectId: Id, itemIds: readonly Id[]): Promise<Map<Id, Record<Id, CustomFieldValue>>>`
    - `applyCustomFieldPatchInTx(client: PoolClient, projectId: Id, itemId: Id, patch: CustomFieldPatch): Promise<boolean>` (returns `true` if any stored value changed)
  - `editItem(actor, projectId, id, version, rawPatch: Partial<WorkItemFields> & { parentId?: Id | null; customFields?: CustomFieldPatch })` in `src/server/work-items/commands.ts`
  - `loadItemDetailPayload` adds `customFields: CustomFieldDef[]` and `customFieldValues: Record<Id, CustomFieldValue>`

- [ ] **Step 1: Write failing integration tests for custom field management & atomic value writes (Review Focus #3 part 1)**

In `tests/integration/custom-fields.test.ts`, add tests:

- `enforces_15_enabled_field_limit_under_concurrency_and_option_soft_disable`:
  - Regular member rejected (`forbidden`); field type immutable on update (`invalid`).
  - Creates 14 enabled fields, races 2 concurrent `saveCustomField` calls creating fields #15 and #16, asserts exactly 1 succeeds and 1 fails with `conflict`.
  - Creates `single_select` & `multi_select` with options `[optA, optB, optC]`, assigns `optA` to an archived item and `optB` to an active item, leaves `optC` unused; saves field renaming `optA` (preserves `optA.id`) and omitting `optA` & `optC`: asserts `optC` is physically removed while `optA` is preserved with `enabled: false`.
- `validates_custom_field_values_atomically_inside_editItem_with_disabled_option_retention`:
  - Rejects cross-project field/option IDs, non-finite numbers (`NaN`/`Infinity`), and writes to disabled fields (`invalid`).
  - With `multi_select` holding `[disabledOpt, activeOpt1]`, updating to `[disabledOpt, activeOpt2]` succeeds (retaining already-held disabled option), while adding a _different_ disabled option `[disabledOpt, disabledOpt2]` rejects with `invalid`.
  - Updating only a custom field increments `work_items.version` by 1 and appends **0** rows to `work_item_events`; setting `null` deletes the `work_item_field_values` row; combining a valid title edit with an invalid custom field (or stale `version`) rolls back both title and custom field atomically.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/custom-fields.test.ts`
Expected: FAIL because `src/server/work-items/custom-fields.ts` does not exist.

- [ ] **Step 3: Implement `custom-fields.ts`, wire `editItem` & `detail.ts`, and build Settings + Detail UI**

- Add custom field types and `customFieldPatchSchema` (checking `Number.isFinite` for numbers, deduplicating `multi_select` UUID arrays) in `src/server/work-items/types.ts`.
- Implement `src/server/work-items/custom-fields.ts`:
  - `saveCustomField`: inside `lockProject(client, actor, projectId, 'admin')`, checks enabled count `< 15` when inserting an enabled field or re-enabling a disabled field (`conflict`); rejects `fieldType` change on edit (`invalid`); for `single_select`/`multi_select` updates, queries all referenced option IDs in `work_item_field_values` for `(project_id, field_id)` (across active AND archived items) so any referenced option omitted from payload is automatically kept with `enabled: false`, while unreferenced omitted options are removed.
  - `applyCustomFieldPatchInTx`: loads referenced `custom_fields` for `projectId` (missing -> `invalid`) and existing `work_item_field_values` for `itemId`; rejects any write on `enabled === false` field (`invalid`); validates `single_select` option is enabled (or unchanged), `multi_select` allows enabled options OR options already present in `beforeValue` for that item, and `number` is finite; compares normalized JSON against `beforeValue`, upserts or deletes changed rows, and returns whether anything changed.
- Update `editItem` in `src/server/work-items/commands.ts`: evaluate built-in field changes + `parentId` change + `customFields` patch in the same `versioned` transaction; bump `version` once if any changed; do NOT emit `work_item_events` for custom fields.
- Update `src/server/work-items/detail.ts` and `src/app/projects/[projectId]/actions.ts` (`saveItemInlineAction` forwards `customFields`).
- Build `src/app/projects/[projectId]/settings/custom-field-actions.ts` & `src/ui/settings/custom-fields-panel.tsx`, and mount the `自定义字段` card on `src/app/projects/[projectId]/settings/page.tsx` (preserving existing Iteration/Status/Workflow/Member sections and locators).
- Extend `src/ui/item-detail/item-detail-editor.tsx` right property column with `自定义字段` inputs (`single_select` dropdown, `multi_select` checkboxes/chips, `number` input; disabled fields and archived items render historical values read-only) submitted atomically in `handleSave` alongside built-in properties (keeping failed draft values intact on error).

- [ ] **Step 4: Run integration tests & typecheck**

Run: `npm run typecheck && npm run test:integration -- tests/integration/custom-fields.test.ts tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/custom-fields.ts src/server/work-items/types.ts src/server/work-items/commands.ts src/server/work-items/detail.ts src/app/projects/[projectId]/actions.ts src/app/projects/[projectId]/settings/custom-field-actions.ts src/app/projects/[projectId]/settings/page.tsx src/ui/settings/custom-fields-panel.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/management/management.css tests/integration/custom-fields.test.ts
git commit -m "feat(custom-fields): add custom field settings and atomic editItem value persistence"
```

---

### Task 4: Custom Fields in Saved Views, Table Inline Edit, Board Chips, CSV & API/MCP `customFields` (C2 Integration)

**Files:**

- Create: `src/ui/workspace/custom-field-view.ts`, `tests/unit/custom-field-view.test.ts`
- Modify: `src/server/views/queries.ts`, `src/server/views/preferences.ts`, `src/server/views/board.ts`, `src/server/views/csv.ts`, `src/server/integrations/read-model.ts`, `src/app/projects/[projectId]/page.tsx`, `src/app/projects/[projectId]/export/route.ts`, `src/ui/workspace/model.ts`, `src/ui/table/actions.ts`, `src/ui/table/toolbar.tsx`, `src/ui/table/work-table.tsx`, `src/ui/table/table.css`, `src/ui/board/model.ts`, `src/ui/board/board-toolbar.tsx`, `src/ui/board/board.tsx`, `src/ui/board/board.css`, `docs/api/openapi.yaml`, `docs/ai-integration.md`, `tests/unit/workspace-header.test.ts`, `tests/unit/board.test.ts`, `tests/integration/custom-fields.test.ts`, `tests/integration/table.test.ts`, `tests/integration/views.test.ts`, `tests/integration/api.test.ts`, `tests/integration/mcp.test.ts`
- Test: `tests/unit/custom-field-view.test.ts`, `tests/unit/workspace-header.test.ts`, `tests/unit/board.test.ts`, `tests/integration/custom-fields.test.ts`, `tests/integration/table.test.ts`, `tests/integration/views.test.ts`, `tests/integration/api.test.ts`, `tests/integration/mcp.test.ts`

**Interfaces:**

- Consumes: `CustomFieldDef`, `CustomFieldValue`, `CustomFieldPatch`, `listCustomFields`, `loadItemFieldValues` (Task 3)
- Produces:
  - In `src/ui/workspace/custom-field-view.ts` (zero DB/server imports):
    - `type CustomFieldColumnKey = \`cf:${Id}\``
    - `parseCustomFieldKey(key: string): Id | null`
    - `resolveEffectiveViewConfig(config: ViewConfig, defs: readonly CustomFieldDef[], isDefaultView: boolean): ViewConfig`
    - `formatCustomFieldDisplay(def: CustomFieldDef, value: CustomFieldValue | undefined): string`
  - In `src/server/views/queries.ts`:
    - `ColumnKey = BuiltinColumnKey | CustomFieldColumnKey`; `GroupKey = BuiltinGroupKey | CustomFieldColumnKey`
    - `Filters.customFields?: Record<Id, Id[]>`
    - `TableRow.customFields: Record<Id, CustomFieldValue>`
  - In `src/ui/board/model.ts`:
    - `BoardCard.customFields: Record<Id, CustomFieldValue>`
    - `CardFieldPrefs.customFields: Record<Id, boolean>` (backward-compatible in `parseCardFieldPrefs`)
  - In `src/server/integrations/read-model.ts`:
    - `list_items` appends `customFields: Array<{ fieldId: Id; name: string; type: CustomFieldType; value: CustomFieldValue; displayValue: string }>`

- [ ] **Step 1: Write failing unit & integration tests for custom field views, inline edit, CSV & API/MCP (Review Focus #3 part 2)**

- In `tests/unit/custom-field-view.test.ts`:
  - `resolveEffectiveViewConfig`: appends enabled `showInTable` fields to `defaultView` ordered by `position, id`; preserves explicit columns on saved views; silently strips disabled/missing `cf:<id>` from `columns`, `groupBy`, and `filters.customFields`, strips `groupBy` on non-`single_select`, and strips filters on `number` fields.
  - `formatCustomFieldDisplay`: resolves soft-disabled option labels for historical values and joins multi-select labels with `、`.
- In `tests/unit/workspace-header.test.ts` & `tests/unit/board.test.ts`:
  - `countActiveFilters` counts non-empty `filters.customFields` dimensions; `boardFilters` preserves `customFields`; `parseCardFieldPrefs` decodes missing `customFields` to `{}`.
- Extend `tests/integration/custom-fields.test.ts`, `tests/integration/table.test.ts`, `tests/integration/views.test.ts`, `tests/integration/api.test.ts`, `tests/integration/mcp.test.ts`:
  - `filters_groups_and_saves_views_with_custom_fields_and_silently_falls_back_when_disabled`: asserts OR within one `single_select`/`multi_select` field, AND across fields (built-in + custom), grouping by `single_select` puts empty values in `未填写` last and orders filled groups by option order, saved view persists `cf:<id>` columns/group/filter, disabling field causes zero error on query/export, and cross-project field ID in `filters.customFields` is ignored cleanly.
  - `exports_visible_custom_field_columns_to_csv_with_formula_protection`: verifies default view exports `showInTable` fields, saved view exports its chosen columns, and formula-prefixed field name/option label (`=HYPERLINK(...)`) is neutralized with leading `'`.
  - `api_and_mcp_list_items_project_custom_fields_with_historical_labels`: verifies both `/api/v1/.../items` (list + `itemId` mode) and MCP `list_items` return `customFields` containing `{ fieldId, name, type, value, displayValue }` including soft-disabled option labels and zero email/login/description/token fields.

- [ ] **Step 2: Run unit & integration tests to verify they fail**

Run: `npm run test:unit -- tests/unit/custom-field-view.test.ts tests/unit/workspace-header.test.ts tests/unit/board.test.ts && npm run test:integration -- tests/integration/custom-fields.test.ts tests/integration/table.test.ts tests/integration/views.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`
Expected: FAIL because `custom-field-view.ts` and dynamic view/API extensions do not exist yet.

- [ ] **Step 3: Implement dynamic view schema, SQL filters, grouping, table inline edit, board chips, CSV & API/MCP projections**

- Implement `src/ui/workspace/custom-field-view.ts`.
- Extend `src/server/views/queries.ts`:
  - Update `viewConfigSchema`: allow `cf:<uuid>` in `columns` (max `columnKeys.length + 15` = `22`, still requiring `'title'` and uniqueness) and `groupBy` (max `3`), add `customFields: z.record(idSchema, z.array(idSchema).max(200)).optional()` to `filtersSchema`, keep `sort` strictly on `BuiltinColumnKey`.
  - Inside `matchingSql` / `queryTable` / `allMatchingRows`: load `listCustomFields(actor, projectId)`, normalize `config` via `resolveEffectiveViewConfig(config, defs, input.isDefaultView ?? false)` before building SQL & cursor digest; translate `filters.customFields[fieldId]` into `EXISTS (SELECT 1 FROM work_item_field_values v WHERE v.project_id=$1 AND v.item_id=w.id AND v.field_id=$f AND ...)` (single_select `value_json #>> '{}' = ANY(...)`, multi_select `value_json ?| ...` — OR within field, AND across fields).
  - Hydrate `TableRow.customFields` via `loadItemFieldValues`; extend `groupRows` to support `cf:<singleSelectId>` (ordered by option index in `def.options`, `'__empty__'` -> `未填写` last).
- Update `src/server/views/csv.ts` & `src/app/projects/[projectId]/export/route.ts`: pass `isDefaultView: !view && !override`, resolve effective columns from `defs`, format custom field cells via `formatCustomFieldDisplay`, and sanitize both headers and values with `cell()`.
- Update `src/app/projects/[projectId]/page.tsx`: compute `const isDefaultView = !selectedView && (!custom || unavailable)` and pass it to `queryTable` and `resolveEffectiveViewConfig`, ensuring saved views and explicit custom URL configs keep their exact column list while the default view appends enabled `showInTable` fields.
- Update `src/server/views/board.ts`, `src/ui/board/{model,board-toolbar,board}.tsx`, `board.css`, and `src/ui/workspace/model.ts`:
  - `boardFilters` preserves `customFields`; `BoardToolbar.applyBoardFilters` keeps `config.filters.customFields` intact (no silent wipe); `queryBoard` hydrates `BoardCard.customFields` via `loadItemFieldValues`.
  - In `卡片字段 ▾`, list enabled `showInBoard` custom fields (backed by `CardFieldPrefs.customFields[fieldId] ?? true`); render compact chips on cards.
- Update `src/ui/table/{actions.ts,toolbar.tsx,work-table.tsx,table.css}` and `src/app/projects/[projectId]/page.tsx`:
  - Pass `customFields: CustomFieldDef[]` & `effectiveConfig` into `TableToolbar` and `WorkTable`.
  - `TableToolbar` exposes enabled `single_select` / `multi_select` fields in `筛选`, enabled `single_select` fields in `分组`, and enabled custom fields in `列设置`.
  - `tableMutation` (`edit` patch) accepts optional `customFields: customFieldPatchSchema.optional()`.
  - `WorkTable` renders enabled `single_select` as inline `<select>` (immediate `edit` mutation with rollback on error), enabled `number` as inline `<input type="number">` (commits on `Enter`/`onBlur` when value changed, clearing deletes row via `null`, resets on error), and `multi_select` as read-only option chips (archived mode renders all read-only).
- Update `src/server/integrations/read-model.ts` (`list_items` list + `itemId` branches) to batch-load `listCustomFields` + `loadItemFieldValues` and project populated `customFields` entries; update `docs/api/openapi.yaml` and `docs/ai-integration.md`.

- [ ] **Step 4: Run unit, integration & typecheck suites**

Run: `npm run typecheck && npm run test:unit && npm run test:integration -- tests/integration/custom-fields.test.ts tests/integration/table.test.ts tests/integration/views.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ui/workspace/custom-field-view.ts src/server/views/queries.ts src/server/views/preferences.ts src/server/views/board.ts src/server/views/csv.ts src/server/integrations/read-model.ts src/app/projects/[projectId]/page.tsx src/app/projects/[projectId]/export/route.ts src/ui/workspace/model.ts src/ui/table/actions.ts src/ui/table/toolbar.tsx src/ui/table/work-table.tsx src/ui/table/table.css src/ui/board/model.ts src/ui/board/board-toolbar.tsx src/ui/board/board.tsx src/ui/board/board.css docs/api/openapi.yaml docs/ai-integration.md tests/unit/custom-field-view.test.ts tests/unit/workspace-header.test.ts tests/unit/board.test.ts tests/integration/custom-fields.test.ts tests/integration/table.test.ts tests/integration/views.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts
git commit -m "feat(custom-fields-views): integrate custom fields into views, inline table edit, board, CSV, and API/MCP"
```

---

### Task 5: Cross-Project "My Workbench" (`/my-tasks`) & Navigation (C3)

**Files:**

- Create: `src/server/work-items/my-tasks.ts`, `src/app/my-tasks/page.tsx`, `src/app/my-tasks/actions.ts`, `src/ui/my-tasks/my-tasks.tsx`, `src/ui/my-tasks/my-tasks.css`, `tests/integration/my-tasks.test.ts`
- Modify: `src/app/projects/page.tsx`, `src/app/admin/page.tsx`, `src/ui/workspace/project-header.tsx`, `src/ui/workspace/workspace.css`, `src/ui/item-detail/item-detail-drawer.tsx`
- Test: `tests/integration/my-tasks.test.ts`

**Interfaces:**

- Consumes: `listVisibleProjects`, `lockProject`, `editItem`, `listStatuses`, `getProjectWorkflowConfig`, `loadItemDetailPayload`, `allowedStatusOptions`
- Produces in `src/server/work-items/my-tasks.ts`:
  - `type MyTasksCategory = 'open' | 'unstarted' | 'started' | 'completed'`
  - `type MyTasksOrder = 'project' | 'dueDate'`
  - `type MyTasksSummary = { pendingCount: number; inProgressCount: number; dueSoonOrOverdueCount: number }`
  - `type MyTaskItem = { id: Id; projectId: Id; projectCode: string; projectName: string; number: number; title: string; type: ItemType; statusId: Id; statusName: string; statusCategory: StatusCategory; statusColor: StatusColor | null; priority: Priority; dueDate: string | null; scope: Scope; iterationName: string | null; version: number }`
  - `type MyTasksResult = { projects: ProjectRef[]; summary: MyTasksSummary; items: MyTaskItem[]; statusesByProject: Record<Id, Status[]>; workflowsByProject: Record<Id, ProjectWorkflowConfig> }`
  - `listMyWorkItems(actor: Actor, raw?: { projectId?: Id; category?: MyTasksCategory; overdueOnly?: boolean; search?: string; order?: MyTasksOrder }): Promise<MyTasksResult>`
  - `updateMyTaskStatus(actor: Actor, projectId: Id, itemId: Id, version: number, statusId: Id): Promise<WorkItem>`
- Server Actions in `src/app/my-tasks/actions.ts`: `updateMyTaskStatusAction`, `getMyTaskDetailAction`, `saveMyTaskDetailAction`, `changeMyTaskArchiveAction`

- [ ] **Step 1: Write failing integration tests for `/my-tasks` isolation, KPI independence & status-write guards (Review Focus #4)**

In `tests/integration/my-tasks.test.ts`, add tests:

- `lists_only_active_project_and_unarchived_scope_items_with_independent_kpis`:
  - Sets up 2 projects where user is active member + 1 project where user exited; creates backlog item, active-iteration item, archived-iteration item, archived item, completed item, overdue item, due-in-3-days item, and due-in-5-days item.
  - Verifies read-only token gets `forbidden`; filtering to exited/foreign `projectId` gets `not_found`.
  - Verifies archived items, archived-iteration items, and exited-project items are excluded from BOTH `items` and `summary`.
  - Verifies switching `category: 'completed'`, `overdueOnly: true`, or `search: 'DEV-1'` filters `items` (including short-number search) while `summary` (`pendingCount`, `inProgressCount`, `dueSoonOrOverdueCount`) stays aggregated over the selected `projectId` scope only.
- `updateMyTaskStatus_rejects_reassigned_or_archived_iteration_items_and_enforces_workflow_rules`:
  - Reassigning an item to another member or moving it into an archived iteration causes `updateMyTaskStatus` from a stale page to reject with `conflict` (leaving item unchanged).
  - Under `enforce_transitions = true`, illegal target status rejects with `invalid` and legal target updates status & increments version.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/my-tasks.test.ts`
Expected: FAIL because `src/server/work-items/my-tasks.ts` does not exist.

- [ ] **Step 3: Implement `my-tasks.ts`, `/my-tasks` page/actions/UI, and update global navigation**

- Implement `src/server/work-items/my-tasks.ts`:
  - Base predicate shared by KPI & list queries: `m.user_id = actor.userId AND m.exited_at IS NULL AND a.disabled_at IS NULL AND w.assignee_id = actor.userId AND w.archived_at IS NULL AND (w.iteration_id IS NULL OR i.archived_at IS NULL)` (plus optional `w.project_id = $projectId`).
  - KPI SQL: `pendingCount` (`s.category = 'unstarted'`), `inProgressCount` (`s.category = 'started'`), `dueSoonOrOverdueCount` (`s.category <> 'completed' AND w.due_date IS NOT NULL AND w.due_date <= CURRENT_DATE + 3`).
  - List SQL adds `category` (`open` = `s.category <> 'completed'`, default), `overdueOnly` (`s.category <> 'completed' AND w.due_date < CURRENT_DATE`), `search` (`w.title ILIKE` or `(p.code || '-' || w.number::text) ILIKE`), ordered by `project` (`p.code ASC, w.due_date ASC NULLS LAST, w.number ASC`) or `dueDate` (`w.due_date ASC NULLS LAST, priority DESC, p.code ASC, w.number ASC`).
  - `updateMyTaskStatus`: acquires `lockProject(client, actor, projectId, 'write')`, locks item row, verifies `!archivedAt`, `assigneeId === actor.userId`, and `(iteration_id IS NULL OR target iteration unarchived)` (else `conflict`), then delegates to `editItem` (or shared in-tx edit logic) so Stage B transition rules, version checks, and `status` events execute identically.
- Build `src/app/my-tasks/actions.ts`, `src/app/my-tasks/page.tsx`, `src/ui/my-tasks/my-tasks.tsx`, and `src/ui/my-tasks/my-tasks.css` aligning with `p3-my-tasks.png`:
  - Top bar via `AppTopBar` (`我的工作台` / `我的项目` / optional `工作区管理` / `退出登录`), 3 KPI cards, filter strip (项目下拉, `全部未完成 | 未开始 | 进行中 | 已完成`, `仅看已逾期`, 搜索框, `按项目分组 | 按截止日期`).
  - Row inline status `<select>` filtered by `allowedStatusOptions(statusesByProject[row.projectId], workflowsByProject[row.projectId], row.type, row.statusId)`.
  - Clicking title pushes `?drawerProject=<row.projectId>&item=<row.id>` (preserving active filters) and opens `ItemDetailDrawer` bound to `drawerProject` (SSR + client fetch safely dismisses on invalid/unauthorized IDs); extend `ItemDetailDrawer` to also clear `drawerProject` when closing so URL stays clean.
- Update `src/app/projects/page.tsx` and `src/app/admin/page.tsx` `AppTopBar` actions to add `我的工作台` link (`/my-tasks`), and update `src/ui/workspace/project-header.tsx` top breadcrumb to `我的工作台 / 我的项目 / <Project>` (keeping exact link text `我的项目` and login redirect `/projects` untouched).

- [ ] **Step 4: Run integration tests & typecheck**

Run: `npm run typecheck && npm run test:integration -- tests/integration/my-tasks.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/my-tasks.ts src/app/my-tasks/page.tsx src/app/my-tasks/actions.ts src/ui/my-tasks/my-tasks.tsx src/ui/my-tasks/my-tasks.css src/app/projects/page.tsx src/app/admin/page.tsx src/ui/workspace/project-header.tsx src/ui/workspace/workspace.css tests/integration/my-tasks.test.ts
git commit -m "feat(my-tasks): add cross-project personal workbench and global navigation links"
```

---

### Task 6: Transactional Iteration Rollover Service & Shared Dialog (C4)

**Files:**

- Create: `src/server/work-items/rollover.ts`, `src/app/projects/[projectId]/rollover-actions.ts`, `src/ui/workspace/iteration-rollover-dialog.tsx`, `tests/integration/iteration-rollover.test.ts`
- Modify: `src/server/work-items/commands.ts`, `src/server/work-items/settings.ts`, `src/ui/workspace/project-header.tsx`, `src/app/projects/[projectId]/settings/page.tsx`, `src/ui/workspace/workspace.css`
- Test: `tests/integration/iteration-rollover.test.ts`, `tests/integration/work-items.test.ts`, `tests/integration/reporting.test.ts`

**Interfaces:**

- Consumes: `lockProject`, `appendEvents`, `requireScope`
- Produces:
  - Internal transactional helpers `saveIterationInTx` (`src/server/work-items/settings.ts`) and `moveItemsInTx` (`src/server/work-items/commands.ts`), keeping existing `saveIteration` and `moveItems` public signatures identical
  - In `src/server/work-items/rollover.ts`:
    - `type RolloverCandidate = { id: Id; number: number; title: string; type: ItemType; statusName: string; statusColor: StatusColor | null; assigneeName: string | null; dueDate: string | null; version: number }`
    - `type RolloverPreview = { iteration: Iteration; completedCount: number; incompleteCount: number; completionRate: number | null; candidates: RolloverCandidate[]; targetIterations: Iteration[]; suggestedTarget: { kind: 'iteration'; iterationId: Id } | { kind: 'backlog' } }`
    - `type RolloverTarget = { kind: 'backlog' } | { kind: 'iteration'; iterationId: Id } | { kind: 'new_iteration'; name: string; startsOn: string; endsOn: string }`
    - `type RolloverInput = { sourceIterationId: Id; selected: Array<{ id: Id; version: number }>; target: RolloverTarget; archiveSource: boolean }`
    - `type RolloverResult = { moved: number; targetScope: Scope; createdIteration: Iteration | null; sourceArchived: boolean }`
    - `getRolloverPreview(actor: Actor, projectId: Id, sourceIterationId: Id): Promise<RolloverPreview>`
    - `rolloverIteration(actor: Actor, projectId: Id, raw: RolloverInput): Promise<RolloverResult>`
  - Server Actions in `src/app/projects/[projectId]/rollover-actions.ts`: `loadRolloverPreviewAction(projectId, sourceIterationId)` and `executeRolloverAction(projectId, input)`
  - `IterationRolloverButton` in `src/ui/workspace/iteration-rollover-dialog.tsx`

- [ ] **Step 1: Write failing integration tests for iteration rollover & atomic rollback (Review Focus #5)**

In `tests/integration/iteration-rollover.test.ts`, add tests:

- `rolls_over_selected_incomplete_items_creates_target_iteration_archives_source_and_writes_audit`:
  - Regular member rejected with `forbidden`; archived source iteration rejected with `conflict`; empty `selected` with `archiveSource: false` rejected with `invalid`.
  - Source iteration has 1 completed child subtask, 1 incomplete parent requirement, and 2 incomplete tasks; preview reports `completedCount: 1, incompleteCount: 3, completionRate: 0.25`, suggests first unarchived iteration with `startsOn > source.startsOn` (or `backlog` if none).
  - Rolls over 2 selected items (leaving 1 unchecked item & the completed child in source) into `{ kind: 'new_iteration', name: '迭代 08', ... }` with `archiveSource: true`; verifies parent/child moved independently, source is archived, both moved items share one `changeId`/`occurredAt`, source `getIterationChangeSummary` reports `moved_out: 2` and target reports `moved_in: 2`.
- `archives_iteration_with_zero_incomplete_items_without_move_events`: confirms `selected: [], archiveSource: true` archives source cleanly with `moved: 0` and 0 `moved` events.
- `rolls_back_entire_transaction_when_selected_item_becomes_completed_moved_archived_or_stale`:
  - Tests stale `version`, concurrently completed item, concurrently archived item, and archived target iteration; asserts `rolloverIteration` rejects with `conflict` and ZERO side effects persist (no newly created target iteration, source still unarchived, all item versions and events unchanged).

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/iteration-rollover.test.ts`
Expected: FAIL because `src/server/work-items/rollover.ts` does not exist.

- [ ] **Step 3: Extract shared transaction helpers, implement `rollover.ts` and shared `IterationRolloverDialog` UI**

- Extract `saveIterationInTx` in `src/server/work-items/settings.ts` and `moveItemsInTx` in `src/server/work-items/commands.ts` without changing existing exports.
- Implement `src/server/work-items/rollover.ts`:
  - `getRolloverPreview`: requires `admin`, verifies source iteration exists (`not_found`) and unarchived (`conflict`), queries unarchived items in source iteration to compute `completedCount`, `incompleteCount`, `completionRate`, and `candidates` (`s.category <> 'completed'`, ordered by `w.number ASC`), lists other unarchived iterations, and computes `suggestedTarget` (first with `starts_on > source.starts_on` ordered by `starts_on ASC, id ASC`, else `{ kind: 'backlog' }`).
  - `rolloverIteration`: validates Zod schema (dedup `selected` IDs, reject `selected.length === 0 && !archiveSource` with `invalid`, reject target iteration equal to `sourceIterationId` with `invalid`, validate `endsOn >= startsOn` for `new_iteration`); inside single `transaction`:
    1. `lockProject(client, actor, projectId, 'admin')`.
    2. Lock source (and existing target if `target.kind === 'iteration'`) iteration rows ordered by `id` (`FOR UPDATE`), verify source unarchived (`conflict`) and target unarchived (`conflict`).
    3. When `selected.length === 0`: skip creating/locking target iteration and proceed straight to step 5 (`moved: 0, createdIteration: null`). When `selected.length > 0` and `target.kind === 'new_iteration'`: create target iteration via `saveIterationInTx`.
    4. If `selected.length > 0`: lock selected items `ORDER BY w.id FOR UPDATE OF w`, verify count matches (`not_found`), every item matches `version`, `!archivedAt`, `iteration_id === sourceIterationId`, and `statusCategory !== 'completed'` (`conflict`), then move and append shared-`changeId` `moved` events via `moveItemsInTx`.
    5. If `archiveSource`: `UPDATE iterations SET archived_at = clock_timestamp() WHERE project_id = $1 AND id = $2`.
- Build `src/app/projects/[projectId]/rollover-actions.ts` and `src/ui/workspace/iteration-rollover-dialog.tsx` matching `p3-iteration-rollover.png`:
  - Summary bar (`已完成`, `待结转`, `完成率`), checkable candidate table (default all checked), 3-mode target selector (`已有未归档迭代` pre-selecting `suggestedTarget` / `退回待办池` / `+ 快速新建下一迭代` with inline name & start/end date inputs), `结转完成后立即归档「当前迭代」` checkbox (default checked), inline `role="alert"` error banner, and zero-candidate friendly archive confirmation state.
- Mount `IterationRolloverButton` (`结束并结转`) in:
  1. `src/ui/workspace/project-header.tsx` right action area when `admin && selected && !selected.archivedAt` (automatically available across all 4 project tabs without breaking `stats`/`changes` props; on success navigates to target scope or refreshes current view).
  2. `src/app/projects/[projectId]/settings/page.tsx` inside each unarchived iteration row's `.mgmt-actions`.

- [ ] **Step 4: Run integration tests & typecheck**

Run: `npm run typecheck && npm run test:integration -- tests/integration/iteration-rollover.test.ts tests/integration/work-items.test.ts tests/integration/reporting.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/rollover.ts src/server/work-items/commands.ts src/server/work-items/settings.ts src/app/projects/[projectId]/rollover-actions.ts src/ui/workspace/iteration-rollover-dialog.tsx src/ui/workspace/project-header.tsx src/app/projects/[projectId]/settings/page.tsx src/ui/workspace/workspace.css tests/integration/iteration-rollover.test.ts
git commit -m "feat(rollover): add transactional iteration rollover service and shared dialog"
```

---

### Task 7: Stage C Comprehensive E2E Suite, Upgrade Migration Drill & Full CI Gate

**Files:**

- Create: `tests/e2e/p3-phase-c.spec.ts`
- Modify: (only if breadcrumb or settings additions require selector sync) `tests/e2e/p2-pages-style.spec.ts`, `tests/e2e/workspace-style.spec.ts`

**Interfaces:**

- Consumes: All Stage C deliverables from Tasks 1–6

- [ ] **Step 1: Write comprehensive Stage C E2E suite `tests/e2e/p3-phase-c.spec.ts`**

Cover all C1–C4 journeys + Review Focus #1–#5 + `1280×800` & `390×844` zero horizontal overflow checks:

1. **C1 Hierarchy**: from a requirement's right detail drawer, add 2 child subtasks (complete 1 in another iteration), verify cross-iteration progress `1/2` in drawer, tree table, and board card (plus `卡片字段 ▾` toggle); verify same-leaf-group nesting vs cross-group `↳ CODE-N` badge in grouped table; verify archiving parent displays active child count notice without archiving children.
2. **C2 Custom Fields**: admin creates `single_select` (`showInTable`, `showInBoard`), `multi_select`, and `number` fields in `/settings`; edits `single_select` & `number` inline in table and `multi_select` in drawer; filters & groups by `single_select`, saves team view, exports CSV asserting dynamic columns & escaped `=SUM(A1)` option label; disables an option and a field, confirming historical read-only display, zero error on saved view, and `/api/v1/.../items` + `/api/mcp` `list_items` returning `parentId`, `childProgress`, `checklistProgress`, and `customFields` without sensitive leakage.
3. **C3 My Workbench**: verify login still lands on `/projects`; navigate via `AppTopBar` and `ProjectHeader` breadcrumb (`我的工作台 / 我的项目 / ...`) to `/my-tasks`; verify cross-project items exclude archived iterations, KPI cards stay stable across category/search filters, inline status change obeys Stage B transition rules, and clicking a title slides open the right detail drawer and saves cleanly.
4. **C4 Iteration Rollover**: open `结束并结转` from workspace header (and verify button in `/settings`), uncheck 1 incomplete item, select `+ 快速新建下一迭代` + `结转完成后立即归档`, submit, verify moved items land in the new iteration, unchecked item stays in archived source, and `/changes` records matching `moved_out` / `moved_in` counts.
5. **Responsive check**: verify `document.documentElement.scrollWidth <= window.innerWidth` at `1280×800` and `390×844` on `/my-tasks`, `/settings` (with custom fields + rollover), tree table, board with field chips, and open rollover dialog.

- [ ] **Step 2: Verify `007` → `008` upgrade migration and run full CI verification gate**

Run:

```bash
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build
```

Expected: ALL commands exit `0` with zero failures or regressions across P0, P1, P2, P3-A, P3-B, and P3-C suites.

- [ ] **Step 3: Commit**

```bash
git add tests/e2e/p3-phase-c.spec.ts
git commit -m "test(e2e): add P3 Phase C structured work and cross-project verification suite"
```
