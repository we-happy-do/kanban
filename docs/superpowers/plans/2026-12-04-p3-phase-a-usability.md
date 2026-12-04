# P3 阶段 A · 高频易用性升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为现有团队项目管理工作台落地 P3 阶段 A 全部 6 项高频易用性升级：状态自定义配色、看板独立工具栏与管理员就地状态管理、增强新建弹窗与就地回车快建、右侧滑出工作项详情抽屉、表格/看板快捷筛选胶囊、变更记录日期选择器与预设、以及表格原子批量编辑字段。

**Architecture:** 基于当前工作区已有未提交改动（含 `src/server/cursor.ts`、看板分页与 `AssigneeCell`）增量演进，新增 `006_status_colors.sql` 迁移，沿用 PostgreSQL 原生 SQL + Zod + 事务审计 + Next.js Server Actions + 零外部 UI 依赖原生 CSS 变量架构。抽屉与独立详情页共享核心编辑视图组件，看板就地管理复用既有 `settings.ts` 事务不变量，变更页日期选择器在前端转换为既有带时区 ISO 的 `from`/`to` 参数以 100% 保持 API/MCP 与 URL 兼容。

**Tech Stack:** Next.js 16 (App Router) / React 19 / TypeScript 5.9 / PostgreSQL (`pg` + `node-pg-migrate`) / Zod 4 / `@dnd-kit/core` / Vitest 5 / Playwright

**Spec:** [`docs/superpowers/specs/2026-12-04-p3-feishu-alignment-design.md`](../specs/2026-12-04-p3-feishu-alignment-design.md)（本计划覆盖阶段 A；阶段 B、C 在阶段 A 全部验收通过后各自单独起草实施计划）

## Global Constraints

- 基于当前工作区继续开发，严禁回退或覆盖现有未提交的表格/看板/报表分页与负责人单元格改动。
- 零新增外部 UI 组件库或样式框架，严格使用 `.ws-page` 与 `--ws-*` 浅色令牌，唯一主色 `--ws-primary: #2563eb`。
- `statuses.category` 保持 `unstarted | started | completed` 三类固定语义不变；所有状态展示均保留完整中文名，不单靠颜色区分语义。
- 项目工作台保持双行横向页头、无左侧栏；桌面端 `1280×800` 与窄屏 `390×844` 均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- 保留既有关键无障碍与 E2E 语义：表格 `role="region" aria-label="批量操作"`、`迁移选中项`、`CreateItemDialog` 的 `新建标题`/`初始状态`、看板列 `role="region" aria-label="<状态名>"` 且仅工作项卡片使用 `<article>`。
- 所有写操作 Server Action 均须校验 `requirePageActor()`、`requireSameOrigin()` 与项目权限，并在数据库事务内持有 `lockProject`。
- 每个阶段结束前须全部通过 `npm run db:migrate`、`npm run lint`、`npm run typecheck`、`npm run build`、`npm run test:unit`、`npm run test:integration`、`npm run test:e2e`。

## Review Focus

1. **看板携带表格的 `open` 快捷筛选**：从表格点中 `qf=open,mine` 后切换看板时，看板必须忽略 `open`（仍展示全部启用状态列），同时保留 `mine` / `overdue` / `high` 筛选；切回表格时原 `open` 仍生效。→ 见 Task 2。
2. **批量字段编辑的原子性与并发冲突**：批量改状态/负责人/优先级/归档中包含已归档项、跨项目 ID 或被并发修改的项时，整批必须回滚且不写入任何 `work_item_events`；无实质变化的项不写冗余事件。→ 见 Task 3。
3. **归档迭代与空白标题的快速新建防御**：查看已归档迭代或已归档列表时，表格组尾与看板列底不得渲染快速新建入口；服务端 `createItem` 遇空白标题或归档迭代返回明确错误且不跳页。→ 见 Task 4。
4. **看板就地状态管理的不变量拦截**：在看板弹窗中尝试停用默认状态、某语义分类最后一个启用状态或仍有活跃工作项使用的状态时，必须在弹窗内以 `role="alert"` 明确报错并保持原列不变。→ 见 Task 5。
5. **详情抽屉 URL 边界与跨项目隔离**：直接访问 `?item=<不存在或他项目ID>` 时，工作台页面必须安全降级关闭抽屉且不暴露任何跨项目信息；从工作台点击标题打开 `?item=<id>` 后按浏览器后退或 `Escape` 须关闭抽屉并保持筛选/分页状态。→ 见 Task 6。

---

## File Structure

- **Create**
  - `db/migrations/006_status_colors.sql` — `statuses.color` 列与预设色板 CHECK 约束
  - `src/ui/workspace/status-colors.ts` — 8 色预设元数据与 `resolveStatusColor(color, category)` 回退工具
  - `src/server/views/quick-filters.ts` — `QuickFilterKey` 解析、URL 序列化与 SQL 条件构造
  - `src/ui/workspace/quick-filter-bar.tsx` — 表格与看板共用的快捷筛选胶囊条
  - `src/ui/board/board-toolbar.tsx` — 看板搜索、快捷筛选、筛选浮层、泳道、卡片字段与管理员状态管理入口
  - `src/ui/board/status-manager-dialog.tsx` — 看板内管理员就地状态管理弹窗（增/改名/配色/排序/停用/设默认）
  - `src/ui/item-detail/item-detail-editor.tsx` — 抽屉与独立详情页共用的核心工作项编辑/归档/恢复表单
  - `src/ui/item-detail/item-detail-drawer.tsx` — 右侧滑出工作项详情抽屉（同步 `?item=`、遮罩/Esc/后退关闭）
  - `src/ui/reporting/range.ts` — 变更页日期预设与本地时区 ISO 范围换算纯函数
  - `src/ui/reporting/changes-filter-bar.tsx` — 变更记录快捷预设（今天/近 7 天/本周/当前迭代/自定义）与本地日期选择器
  - `tests/unit/quick-filters.test.ts` — 快捷筛选解析与看板 `open` 忽略单测
  - `tests/unit/changes-range.test.ts` — 变更页日期预设与本地时区 ISO 换算单测
  - `tests/e2e/p3-phase-a.spec.ts` — 阶段 A 端到端全链路与 390px 响应式验收测试
- **Modify**
  - `src/server/contracts.ts` — 新增 `statusColorSchema` / `StatusColor`
  - `src/server/work-items/types.ts` — `Status` 增加 `color: StatusColor | null`
  - `src/server/work-items/settings.ts` — `listStatuses` / `saveStatus` 支持读取与持久化 `color`
  - `src/server/work-items/commands.ts` — 新增原子命令 `bulkUpdateItems`
  - `src/server/views/queries.ts` — `TableRow` 增加 `statusColor`，`matchingSql` / `queryTable` / `allMatchingRows` 支持 `quickFilters`
  - `src/server/views/board.ts` — `queryBoard` 支持 `quickFilters`（忽略 `open`）与状态颜色字段
  - `src/app/projects/[projectId]/actions.ts` — 新增 `createItemAction`、`boardStatusAction`、`getItemDetailAction`、`saveItemInlineAction`、`changeArchiveInlineAction`；`changeSettings` 传递 `color`
  - `src/app/projects/[projectId]/view-actions.ts` & `src/ui/workspace/model.ts` — 保留 `qf` 查询参数
  - `src/app/projects/[projectId]/page.tsx` — 接入 `qf`、`item` 抽屉、看板筛选成员加载、看板工具栏 props、创建后不强制跳页
  - `src/app/projects/[projectId]/settings/page.tsx` — 状态行与新建条增加颜色选择器
  - `src/app/projects/[projectId]/items/[itemId]/page.tsx` — 复用 `ItemDetailEditor`
  - `src/app/projects/[projectId]/changes/page.tsx` — 接入 `ChangesFilterBar`
  - `src/ui/workspace/workspace.css` & `src/ui/board/board.css` & `src/ui/table/table.css` & `src/ui/item-detail/item-detail.css` — 8 色状态变量、快捷胶囊、看板工具栏/幽灵列/快建条、详情抽屉样式
  - `src/ui/workspace/create-item-dialog.tsx` — 增加类型/负责人/优先级/截止日期，改为无跳页创建
  - `src/ui/table/actions.ts` & `src/ui/table/work-table.tsx` & `src/ui/table/toolbar.tsx` — 快捷筛选、批量改状态/负责人/优先级/归档、组尾/表尾快建、点击标题打开抽屉、状态色展示
  - `src/ui/board/board.tsx` & `src/ui/board/model.ts` — 集成 `BoardToolbar`、`StatusManagerDialog`、色点列头、列菜单、幽灵加列、卡片字段显隐、列底快建、点击卡片打开抽屉
  - `tests/unit/board.test.ts` & `tests/integration/work-items.test.ts` & `tests/integration/table.test.ts` & `tests/e2e/p2-pages-style.spec.ts` — 适配新增字段与变更页日期选择器测试

---

### Task 1: Status Custom Color (`006_status_colors.sql` + Settings + CSS Palette)

**Files:**

- Create: `db/migrations/006_status_colors.sql`, `src/ui/workspace/status-colors.ts`
- Modify: `src/server/contracts.ts`, `src/server/work-items/types.ts`, `src/server/work-items/settings.ts`, `src/server/views/queries.ts`, `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/settings/page.tsx`, `src/ui/workspace/workspace.css`, `src/ui/table/work-table.tsx`
- Test: `tests/integration/work-items.test.ts`, `tests/unit/board.test.ts`

**Interfaces:**

- Produces:
  - `statusColorSchema = z.enum(['slate','blue','indigo','violet','emerald','amber','orange','rose'])`, `type StatusColor` in `src/server/contracts.ts`
  - `Status.color: StatusColor | null` in `src/server/work-items/types.ts`
  - `TableRow.statusColor: StatusColor | null` in `src/server/views/queries.ts`
  - `saveStatus(actor, projectId, raw: { id?: Id; name: string; category?: StatusCategory; color?: StatusColor | null }): Promise<Status>` in `src/server/work-items/settings.ts`
  - `resolveStatusColor(color: StatusColor | null | undefined, category: StatusCategory): StatusColor` and `statusColorOptions` in `src/ui/workspace/status-colors.ts`

- [ ] **Step 1: Write the failing integration test for custom status color persistence & validation**

In `tests/integration/work-items.test.ts`, add test `saves_and_updates_optional_status_color`:

- Creating a status with `{ name: '提测中', category: 'started', color: 'violet' }` returns `color: 'violet'` and `listStatuses` preserves it.
- Updating the status with `{ id, name: '待发布', color: 'amber' }` updates both name and color; updating with `{ id, name: '待发布', color: null }` resets to `null`.
- Passing an invalid color string rejects with `{ code: 'invalid' }`.

- [ ] **Step 2: Run integration test to verify it fails**

Run: `npm run test:integration -- tests/integration/work-items.test.ts`
Expected: FAIL because `statuses.color` column and `saveStatus` color parameter do not exist yet.

- [ ] **Step 3: Create migration `db/migrations/006_status_colors.sql`**

Add up/down SQL migration adding nullable `color text CHECK (color IS NULL OR color IN ('slate','blue','indigo','violet','emerald','amber','orange','rose'))` to `statuses`.

- [ ] **Step 4: Implement `statusColorSchema`, `Status.color`, `saveStatus` color support, `TableRow.statusColor`, `status-colors.ts`, settings picker & CSS palette**

- Export `statusColorSchema` / `StatusColor` in `src/server/contracts.ts`.
- Add `color: StatusColor | null` to `Status` in `src/server/work-items/types.ts` and include `color` in `statusColumns` & `saveStatus` SQL (`update statuses set name=$3, color=case when $4::boolean then $5 else color end ...`) in `src/server/work-items/settings.ts` so omitted `color` on rename preserves existing color while explicit `null` clears it.
- Include `s.color as "statusColor"` in `tableRowSelect` & `TableRow` in `src/server/views/queries.ts`; update test fixture in `tests/unit/board.test.ts`.
- Create `src/ui/workspace/status-colors.ts` with `statusColorOptions` (8 labeled swatches) and `resolveStatusColor(color, category)` (`unstarted -> slate`, `started -> blue`, `completed -> emerald`).
- Add `[data-status-color="<tone>"]` CSS variables & pill/dot styling in `src/ui/workspace/workspace.css` (keeping `data-status-category` intact for existing selectors and tests).
- Wire color `<select>` in `src/app/projects/[projectId]/settings/page.tsx` and `changeSettings` in `src/app/projects/[projectId]/actions.ts`, and render `data-status-color={resolveStatusColor(row.statusColor, row.statusCategory)}` in `src/ui/table/work-table.tsx`.

- [ ] **Step 5: Run unit & integration tests to verify they pass**

Run: `npm run test:unit && npm run test:integration -- tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add db/migrations/006_status_colors.sql src/server/contracts.ts src/server/work-items/types.ts src/server/work-items/settings.ts src/server/views/queries.ts src/ui/workspace/status-colors.ts src/ui/workspace/workspace.css src/ui/table/work-table.tsx src/app/projects/[projectId]/actions.ts src/app/projects/[projectId]/settings/page.tsx tests/integration/work-items.test.ts tests/unit/board.test.ts
git commit -m "feat(status): support custom status colors across schema, settings, and pills"
```

---

### Task 2: Quick Filters (`qf` Query Parameter + SQL Intersection + Shared Capsule Bar)

**Files:**

- Create: `src/server/views/quick-filters.ts`, `src/ui/workspace/quick-filter-bar.tsx`, `tests/unit/quick-filters.test.ts`
- Modify: `src/server/views/queries.ts`, `src/server/views/board.ts`, `src/ui/workspace/model.ts`, `src/app/projects/[projectId]/view-actions.ts`, `src/app/projects/[projectId]/page.tsx`, `src/ui/table/toolbar.tsx`, `src/ui/workspace/workspace.css`
- Test: `tests/unit/quick-filters.test.ts`, `tests/integration/table.test.ts`

**Interfaces:**

- Produces:
  - `quickFilterKeys = ['mine','open','overdue','high'] as const`, `type QuickFilterKey`
  - `parseQuickFilters(raw?: string): QuickFilterKey[]`, `formatQuickFilters(keys: readonly QuickFilterKey[]): string | null`, `boardQuickFilters(keys: readonly QuickFilterKey[]): QuickFilterKey[]` (strips `'open'`) in `src/server/views/quick-filters.ts`
  - `QuickFilterBar({ active, href, includeOpen }: { active: QuickFilterKey[]; href: string; includeOpen: boolean })` in `src/ui/workspace/quick-filter-bar.tsx`

- [ ] **Step 1: Write failing unit & integration tests for quick filters (including Review Focus #1)**

- In `tests/unit/quick-filters.test.ts`:
  - `parseQuickFilters('mine,overdue,invalid,mine')` returns `['mine','overdue']` (deduplicated, canonical order).
  - `boardQuickFilters(['mine','open','overdue','high'])` returns `['mine','overdue','high']` (ignores `open` without dropping others).
- In `tests/integration/table.test.ts`:
  - `applies_quick_filters_intersected_with_view_filters_and_board_ignores_open`: verifies `mine`, `open`, `overdue` (due `< today` and non-completed), `high` (`high` or `urgent`) intersect via AND with `config.filters`; verifies `queryBoard` ignores `open` while enforcing `mine`/`overdue`/`high` and still returning completed columns.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- tests/unit/quick-filters.test.ts && npm run test:integration -- tests/integration/table.test.ts`
Expected: FAIL because `quick-filters.ts` does not exist.

- [ ] **Step 3: Implement `quick-filters.ts`, SQL predicates in `queries.ts` & `board.ts`, and `QuickFilterBar` UI**

- Implement `src/server/views/quick-filters.ts` with parsing, serialization, `boardQuickFilters`, and `appendQuickFilterClauses(where, parameter, actor, quickFilters)`.
- Extend `matchingSql`, `queryTable`, `allMatchingRows` in `src/server/views/queries.ts` and `queryBoard` in `src/server/views/board.ts` to accept optional `quickFilters?: QuickFilterKey[]` (included in cursor digest context; `queryBoard` passes `boardQuickFilters(input.quickFilters ?? [])`).
- Preserve `qf` in `ScopeRedirectQuery` (`src/ui/workspace/model.ts`), `view-actions.ts`, `ProjectPage` (`src/app/projects/[projectId]/page.tsx`), `export/route.ts`, and `TableToolbar`.
- Build `src/ui/workspace/quick-filter-bar.tsx` rendering toggle links/buttons for `我负责的` (`mine`), `未完成` (`open`, when `includeOpen`), `已逾期` (`overdue`), `高优` (`high`), and `重置` (shown when any quick filter is active), styled per `p3-table-workspace.png`. Render inside table toolbar area on `/projects/[projectId]`.

- [ ] **Step 4: Run unit & integration tests to verify they pass**

Run: `npm run test:unit && npm run test:integration -- tests/integration/table.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/views/quick-filters.ts src/server/views/queries.ts src/server/views/board.ts src/ui/workspace/quick-filter-bar.tsx src/ui/workspace/model.ts src/ui/workspace/workspace.css src/ui/table/toolbar.tsx src/app/projects/[projectId]/view-actions.ts src/app/projects/[projectId]/page.tsx src/app/projects/[projectId]/export/route.ts tests/unit/quick-filters.test.ts tests/integration/table.test.ts
git commit -m "feat(filters): add quick filter pills intersected with table and board queries"
```

---

### Task 3: Atomic Bulk Field Editing (Backend Command + Table Bulk Action Bar)

**Files:**

- Modify: `src/server/work-items/commands.ts`, `src/ui/table/actions.ts`, `src/ui/table/work-table.tsx`, `src/ui/table/table.css`
- Test: `tests/integration/work-items.test.ts`

**Interfaces:**

- Produces:
  - `bulkUpdateItems(actor: Actor, projectId: Id, raw: { ids: Id[]; operation: { kind: 'status'; statusId: Id } | { kind: 'assignee'; assigneeId: Id | null } | { kind: 'priority'; priority: Priority } | { kind: 'archive' } }): Promise<{ updated: number }>` in `src/server/work-items/commands.ts`
  - `tableMutation` extends union with `{ kind: 'bulk-update'; ids: Id[]; operation: ... }` returning `{ ok: true; updated: number }`

- [ ] **Step 1: Write failing integration tests for `bulkUpdateItems` (including Review Focus #2)**

In `tests/integration/work-items.test.ts`, add tests:

- `bulk_updates_status_assignee_priority_and_archive_with_shared_change_id`: bulk updates 2 items' status, assignee (including `null`), priority, and archives them; verifies `version` increments, events share `changeId` and `occurredAt`, and unchanged items emit no duplicate event.
- `rejects_bulk_update_atomically_when_any_item_is_archived_or_cross_project`: mixing 1 valid item + 1 archived (or other-project) item rejects with `conflict` / `not_found` and leaves the valid item untouched with zero events written.

- [ ] **Step 2: Run integration test to verify it fails**

Run: `npm run test:integration -- tests/integration/work-items.test.ts`
Expected: FAIL with `bulkUpdateItems` not defined.

- [ ] **Step 3: Implement `bulkUpdateItems`, extend `tableMutation` and contextual bulk bar in `WorkTable`**

- Implement `bulkUpdateItems` in `src/server/work-items/commands.ts`: single transaction with `lockProject(..., 'write')`, validates target status enabled or target assignee active, locks all `ids` with `order by w.id for update of w`, rejects if count mismatch (`not_found`) or any item archived (`conflict`), updates only changed rows with `version = version + 1`, appends `status` / `assignee` / `archived` events with shared `changeId` & `occurredAt`.
- Extend `tableMutation` and `TableMutation` type in `src/ui/table/actions.ts`.
- Expand the contextual bulk bar (`role="region" aria-label="批量操作"`) in `src/ui/table/work-table.tsx` while preserving existing `已选 N 项`, `迁移到`, `迁移选中项`, `取消选择`: add compact `批量改状态`, `批量改负责人`, `批量改优先级`, and `批量归档` controls per `p3-table-workspace.png`.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/commands.ts src/ui/table/actions.ts src/ui/table/work-table.tsx src/ui/table/table.css tests/integration/work-items.test.ts
git commit -m "feat(table): add atomic bulk status, assignee, priority, and archive actions"
```

---

### Task 4: Enhanced Create Item Dialog & In-Place Quick Create (Table + Board)

**Files:**

- Modify: `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/page.tsx`, `src/ui/workspace/create-item-dialog.tsx`, `src/ui/table/toolbar.tsx`, `src/ui/table/work-table.tsx`, `src/ui/table/table.css`, `src/ui/board/board.tsx`, `src/ui/board/board.css`
- Test: `tests/integration/work-items.test.ts`

**Interfaces:**

- Produces:
  - `createItemInline(projectId: Id, scope: Scope, raw: { title: string; statusId?: Id; type?: ItemType; assigneeId?: Id | null; priority?: Priority; dueDate?: string | null }): Promise<{ ok: true; item: { id: Id; number: number; title: string } } | { ok: false; error: string }>` in `src/app/projects/[projectId]/actions.ts`
  - `CreateItemDialog({ statuses, members, createAction, onCreated }: ...)` staying on current page after creation

- [ ] **Step 1: Write failing integration test verifying full-field creation and archived-scope rejection (Review Focus #3)**

In `tests/integration/work-items.test.ts`, add test `creates_item_with_all_optional_fields_and_rejects_blank_or_archived_scope`:

- `createItem` persists `type`, `assigneeId`, `priority`, `dueDate`, `statusId` in one call.
- Blank/whitespace title rejects with `{ code: 'invalid' }`; archived iteration rejects with `{ code: 'conflict' }`.

- [ ] **Step 2: Run integration test to verify behavior**

Run: `npm run test:integration -- tests/integration/work-items.test.ts`
Expected: Verify current coverage or failure for any gap.

- [ ] **Step 3: Implement `createItemInline`, upgrade `CreateItemDialog`, and add inline quick-create rows to Table & Board**

- Add `createItemInline` in `src/app/projects/[projectId]/actions.ts` (`requirePageActor` + `requireSameOrigin` + `createItem` + `revalidatePath`), returning `{ ok: true, item }` without redirecting away. Keep legacy `addItem` export if referenced anywhere.
- Upgrade `src/ui/workspace/create-item-dialog.tsx` to preserve exact labels `新建标题` and `初始状态`, add optional controls `类型`, `负责人` (active members), `优先级`, `截止日期`, submit via `createItemInline` + `router.refresh()`, close modal, and render an accessible `role="status"` toast with link to open the created item.
- Ensure `ProjectPage` (`src/app/projects/[projectId]/page.tsx`) also fetches `listProjectMembers` when `boardTab` is true (needed by `CreateItemDialog`, Board filter popover, and Drawer).
- In `src/ui/table/work-table.tsx`, when `!archived && canCreate`, render a subtle inline quick-create row (`+ 快速新建工作项，回车保存...`) at the bottom of flat table and at the bottom of each status group (automatically pre-selecting that group's `statusId` when `config.groupBy[0] === 'status'`).
- In `src/ui/board/board.tsx`, when `canCreate` (unarchived scope), render `+ 快速新建` at the bottom of each column; clicking expands an inline input (`Enter` submits with that column's `status.id`, `Esc` cancels, `router.refresh()`).

- [ ] **Step 4: Run unit, integration, and existing E2E board/table tests**

Run: `npm run typecheck && npm run test:unit && npm run test:integration -- tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/app/projects/[projectId]/actions.ts src/app/projects/[projectId]/page.tsx src/ui/workspace/create-item-dialog.tsx src/ui/table/toolbar.tsx src/ui/table/work-table.tsx src/ui/table/table.css src/ui/board/board.tsx src/ui/board/board.css tests/integration/work-items.test.ts
git commit -m "feat(workspace): enhance create item dialog and add inline quick-create in table and board"
```

---

### Task 5: Upgraded Board Toolbar, Card Field Toggles & In-Place Admin Status Management

**Files:**

- Create: `src/ui/board/board-toolbar.tsx`, `src/ui/board/status-manager-dialog.tsx`
- Modify: `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/page.tsx`, `src/ui/board/board.tsx`, `src/ui/board/model.ts`, `src/ui/board/board.css`
- Test: `tests/unit/board.test.ts`, `tests/integration/work-items.test.ts`

**Interfaces:**

- Produces:
  - `manageProjectStatus(projectId: Id, raw: { kind: 'save'; id?: Id; name: string; category?: StatusCategory; color?: StatusColor | null } | { kind: 'reorder'; id: Id; direction: 'up' | 'down' } | { kind: 'toggle'; id: Id; enabled: boolean } | { kind: 'default'; id: Id }): Promise<{ ok: true } | { ok: false; error: string }>` in `src/app/projects/[projectId]/actions.ts`
  - `CardFieldPrefs = { number: boolean; type: boolean; priority: boolean; assignee: boolean; dueDate: boolean }` with `defaultCardFields` in `src/ui/board/model.ts`
  - `BoardToolbar` in `src/ui/board/board-toolbar.tsx` and `StatusManagerDialog` in `src/ui/board/status-manager-dialog.tsx`

- [ ] **Step 1: Write failing unit & integration tests for board card metadata, status color dots, and status-manager error mapping (Review Focus #4)**

- In `tests/unit/board.test.ts`: verify `BoardCard` carries `type` and `buildBoard` preserves `status.color` on columns.
- In `tests/integration/work-items.test.ts`: verify attempting to disable a status with active items or the last enabled status of a category rejects with `{ code: 'conflict' }` (already covered in part; add explicit active-item block test).

- [ ] **Step 2: Run tests to verify failure on missing `BoardCard.type` / status color check**

Run: `npm run test:unit -- tests/unit/board.test.ts`
Expected: FAIL because `BoardCard` does not yet include `type`.

- [ ] **Step 3: Implement `manageProjectStatus`, `BoardToolbar`, `StatusManagerDialog`, and upgraded `Board` UI**

- Add `w.type` to `cardSelect` in `src/server/views/board.ts` and `BoardCard` in `src/ui/board/model.ts`.
- Add `manageProjectStatus` in `src/app/projects/[projectId]/actions.ts` wrapping `saveStatus`, `reorderStatus`, `setStatusEnabled`, `setDefaultStatus` with clear Chinese error text (`conflict`: 提示默认状态/末位语义状态/存在活跃工作项不可停用；`forbidden`: 无项目管理员权限).
- Build `src/ui/board/board-toolbar.tsx` matching `p3-board-workspace.png`:
  - Search input (`q`), `QuickFilterBar` (`includeOpen={false}`), filter popover (assignee/type/priority; applies to `config.filters` via URL push while preserving `statusIds` if present), `按负责人分泳道` toggle, `卡片字段 ▾` popover (persisted in `localStorage` under `kanban:board-fields:${projectId}`), pagination links (`返回首页`/`下一页`), admin `管理状态` button, and `createButton`.
- Build `src/ui/board/status-manager-dialog.tsx` (`<dialog>`): lists all project statuses with color swatch picker, rename input, category badge, up/down reorder, enable/disable, set default, plus inline add-status strip; surfaces errors via `role="alert"` inside the dialog and calls `router.refresh()` on success.
- Upgrade `src/ui/board/board.tsx` & `board.css`:
  - Render colored status dot + count + admin `⋯` quick menu (编辑/左移/右移/停用) in each column header.
  - Render trailing admin-only dashed ghost column (`<div>`, NOT `<article>`) with `+ 添加状态列` button opening `StatusManagerDialog` focused on add input.
  - Render `type` badge, priority badge, overdue date highlight, and card field toggles cleanly on cards while preserving exact `drag-${item.id}`, `<article>`, `<section aria-label={column.status.name}>`, and `流转状态` select semantics.

- [ ] **Step 4: Run unit tests & typecheck**

Run: `npm run typecheck && npm run test:unit && npm run test:integration -- tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/views/board.ts src/ui/board/model.ts src/ui/board/board-toolbar.tsx src/ui/board/status-manager-dialog.tsx src/ui/board/board.tsx src/ui/board/board.css src/app/projects/[projectId]/actions.ts src/app/projects/[projectId]/page.tsx tests/unit/board.test.ts tests/integration/work-items.test.ts
git commit -m "feat(board): add board search/filter toolbar, card field toggles, and in-place status manager"
```

---

### Task 6: Right-Anchored Slide-Over Item Detail Drawer & Shared Editor

**Files:**

- Create: `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/item-detail/item-detail-drawer.tsx`
- Modify: `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/page.tsx`, `src/app/projects/[projectId]/items/[itemId]/page.tsx`, `src/ui/item-detail/item-detail.css`, `src/ui/table/work-table.tsx`, `src/ui/board/board.tsx`
- Test: `tests/integration/work-items.test.ts`

**Interfaces:**

- Produces:
  - `ItemDetailPayload = { item: WorkItem; project: ProjectRef; statuses: Status[]; members: ProjectMember[]; iterations: Iteration[] }`
  - `getItemDetailAction(projectId: Id, itemId: Id): Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }>`
  - `saveItemInlineAction(projectId: Id, itemId: Id, version: number, raw: Partial<WorkItemFields>): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>`
  - `changeArchiveInlineAction(projectId: Id, itemId: Id, version: number, restore: boolean, statusId?: Id): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>`
  - `ItemDetailEditor` (used in both standalone page & drawer) and `ItemDetailDrawer` (controlled by `?item=<itemId>` URL param)

- [ ] **Step 1: Write failing integration test verifying cross-project item lookup isolation (Review Focus #5)**

In `tests/integration/work-items.test.ts`, add test `getItem_rejects_cross_project_and_malformed_ids_with_not_found`:

- Calling `getItem(actor, projectA, itemInProjectB.id)` and `getItem(actor, projectA, 'not-a-uuid')` both reject with `{ code: 'not_found' }`.

- [ ] **Step 2: Run integration test to confirm baseline**

Run: `npm run test:integration -- tests/integration/work-items.test.ts`
Expected: PASS (pins invariant before wiring drawer loader).

- [ ] **Step 3: Build `ItemDetailEditor`, `ItemDetailDrawer`, inline detail Server Actions, and wire into Table, Board & Standalone Detail Page**

- Add `getItemDetailAction`, `saveItemInlineAction`, `changeArchiveInlineAction` in `src/app/projects/[projectId]/actions.ts`.
- Create `src/ui/item-detail/item-detail-editor.tsx` supporting both `mode="page"` and `mode="drawer"`:
  - Preserves all existing labels & locators (`标题`, `详情描述`, `状态`, `负责人`, `类型`, `优先级`, `截止日期`, `保存工作项`, `归档工作项`, `恢复后状态`, `恢复工作项`) and keeps zero nested `<form>` elements.
  - Displays status pill with `data-status-color` and `data-category`.
- Create `src/ui/item-detail/item-detail-drawer.tsx` matching `p3-item-drawer.png`:
  - Right-anchored `role="dialog" aria-modal="true"` panel over translucent backdrop; sticky header with short code, type chip, `vN` badge, `独立页打开 ↗` link to `/projects/${projectId}/items/${itemId}`, and `×` close button.
  - Closes on Escape, backdrop click, or `×` by removing `item` from URL (`router.push` without `item`); handles browser Back naturally because opening a card/row pushes `?item=<itemId>`.
  - If `?item=<invalidOrForeignId>` is present on SSR or fetch fails with `not_found`, renders no drawer and avoids crashing the page.
- Update `WorkTable` (`work-table.tsx`) and `Board` (`board.tsx`):
  - Work-item title `<Link>` points to the current workspace URL with `item=<row.id>` (preserving `scope`, `tab`, `config`, `q`, `qf`, `lanes`, `cursor`, `archived`!). Middle/Cmd/Ctrl-click or drawer's `独立页打开 ↗` navigates to `/projects/${projectId}/items/${itemId}`.
  - Verify `tests/e2e/board.spec.ts` lines 73–76 still pass seamlessly (`column.getByRole('link', { name: /FLOW-1/ }).click()` → opens drawer with `combobox[name="状态"]` & `combobox[name="负责人"]` → `page.goBack()` closes drawer back to board!).
- Refactor `src/app/projects/[projectId]/items/[itemId]/page.tsx` to reuse `ItemDetailEditor` while keeping all P2 standalone page assertions green.

- [ ] **Step 4: Run typecheck & existing board/table/detail E2E tests**

Run: `npm run typecheck && npm run test:e2e -- tests/e2e/board.spec.ts tests/e2e/table.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ui/item-detail/item-detail-editor.tsx src/ui/item-detail/item-detail-drawer.tsx src/ui/item-detail/item-detail.css src/app/projects/[projectId]/actions.ts src/app/projects/[projectId]/page.tsx src/app/projects/[projectId]/items/[itemId]/page.tsx src/ui/table/work-table.tsx src/ui/board/board.tsx tests/integration/work-items.test.ts
git commit -m "feat(detail): add slide-over item detail drawer synced with URL and shared editor"
```

---

### Task 7: Changes Page Date Picker & Presets + Full Phase A E2E & Verification

**Files:**

- Create: `src/ui/reporting/range.ts`, `src/ui/reporting/changes-filter-bar.tsx`, `tests/unit/changes-range.test.ts`, `tests/e2e/p3-phase-a.spec.ts`
- Modify: `src/app/projects/[projectId]/changes/page.tsx`, `src/ui/reporting/reporting.css`, `tests/e2e/p2-pages-style.spec.ts`

**Interfaces:**

- Produces:
  - `type RangePreset = 'today' | '7d' | 'week' | 'iteration' | 'custom'`
  - `localDatesToIsoRange(startDate: string, endDate: string, offsetMinutes: number): { from: string; to: string }` and `presetToLocalDates(preset: Exclude<RangePreset, 'custom'>, now: Date, iteration?: { startsOn: string; endsOn: string }): { startDate: string; endDate: string }` in `src/ui/reporting/range.ts`
  - `ChangesFilterBar` in `src/ui/reporting/changes-filter-bar.tsx`

- [ ] **Step 1: Write failing unit tests for date presets and timezone ISO conversion**

In `tests/unit/changes-range.test.ts`:

- `localDatesToIsoRange('2026-12-01', '2026-12-04', -480)` produces `{ from: '2026-12-01T00:00:00+08:00', to: '2026-12-05T00:00:00+08:00' }` (exclusive end next-day `00:00:00`).
- `presetToLocalDates('today', ...)` returns `{ startDate: today, endDate: today }`.
- `presetToLocalDates('7d', ...)` returns 7 inclusive local days ending today.
- `presetToLocalDates('week', ...)` starts on Monday of current week through today.
- `presetToLocalDates('iteration', ..., { startsOn: '2026-12-01', endsOn: '2026-12-14' })` returns iteration bounds.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/changes-range.test.ts`
Expected: FAIL because helper module does not exist yet.

- [ ] **Step 3: Implement `ChangesFilterBar` and integrate into `src/app/projects/[projectId]/changes/page.tsx`**

- Implement pure date-range conversion helper (`src/ui/reporting/range.ts`) + client component `src/ui/reporting/changes-filter-bar.tsx` matching `p3-changes-enhanced.png`:
  - Top row: segmented preset buttons (`今天`, `近 7 天`, `本周`, `当前迭代` when in iteration scope, `自定义`) + local timezone indicator (`本地时区 <Intl tz>`).
  - Bottom row: `<input type="date">` labeled `开始日期` and `结束日期`, `工作项类型` select, `变更类别` select, and primary button `查询变更`.
  - On submit (or preset click), computes `[from, to)` with local timezone offset and navigates to `/projects/${projectId}/changes?scope=...&from=...&to=...&type=...&category=...` (preserving 100% compatibility with backend `parseRange`, URL links, API, and MCP).
  - If `startDate > endDate`, allows submit or directly navigates with inverted range so backend/client shows `role="alert"` banner consistently.
- Update `tests/e2e/p2-pages-style.spec.ts` lines 560–567 to test invalid date range via the new `开始日期` / `结束日期` inputs (and direct invalid ISO URL query).

- [ ] **Step 4: Write comprehensive Phase A E2E test suite `tests/e2e/p3-phase-a.spec.ts`**

Cover all Phase A deliverables + Review Focus items + `1280×800` & `390×844` zero-overflow checks:

1. Custom status color creation in settings & in-place creation/reorder/disable-conflict error in Board `StatusManagerDialog` + trailing `+ 添加状态列`.
2. Board toolbar search, quick filters (`我负责的` / `已逾期` / `高优`, verifying table `open` quick filter does not hide completed columns on board), card field toggle persistence, and column-bottom inline quick create.
3. Table enhanced `CreateItemDialog` (stays on page with status toast), table inline quick create, quick filter pills intersected with saved view filters, and contextual bulk edit (`批量改状态` / `批量改负责人` / `批量改优先级` / `批量归档`).
4. Right slide-over `ItemDetailDrawer` open from Table & Board, multi-field save with optimistic lock, `Escape` / `page.goBack()` close preserving filters, `独立页打开` navigation, and safe dismissal on invalid `?item=` param.
5. Changes page quick presets (`今天` / `近 7 天` / `当前迭代`) & date picker inputs producing valid `[from, to)` queries and invalid range alert.

- [ ] **Step 5: Run full Phase A verification suite (lint, typecheck, build, unit, integration, E2E)**

Run:

```bash
npm run lint && npm run typecheck && npm run build && npm run test:unit && npm run test:integration && npm run test:e2e
```

Expected: ALL commands exit 0 with 0 failures.

- [ ] **Step 6: Commit**

```bash
git add src/ui/reporting/range.ts src/ui/reporting/changes-filter-bar.tsx src/ui/reporting/reporting.css src/app/projects/[projectId]/changes/page.tsx tests/unit/changes-range.test.ts tests/e2e/p3-phase-a.spec.ts tests/e2e/p2-pages-style.spec.ts
git commit -m "feat(changes): replace manual ISO inputs with date picker presets and complete P3 Phase A verification"
```
