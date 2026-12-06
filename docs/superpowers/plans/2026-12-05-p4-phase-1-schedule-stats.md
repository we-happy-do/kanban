# P4 阶段 1 · 排期与预估人天底座 + 项目内统计看板升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为工作项引入内置可选字段「计划开始日期（`start_date`）」与「预估人天（`estimate_days`）」并贯通新建、表格、看板、详情、CSV 与只读 API/MCP；按需引入官方 `echarts`（SVG 渲染器），将 `/projects/[projectId]/stats` 升级为支持「本周 / 按月 / 整迭代」与「人天 / 事项数」切换的完整统计看板（燃尽/燃起、状态与投向分布、成员负载与未完成下钻）。

**Architecture:** 在 P3 基线（迁移 `008_hierarchy_fields.sql`）之上追加迁移 `009_schedule_estimates.sql`。将估分插值、父子去重、周期产能折算与历史事件按日回放抽为纯函数与统一服务层（`src/server/reporting/`），复用既有 `work_item_events` 不新增审计事件枚举；前端仅按需引入 `echarts/core` + `SVGRenderer` 封装 `<EChart />` 渲染 4 类统计图，其余壳层、KPI、表格与详情抽屉严格沿用 `.ws-*` 原生 CSS 令牌并对齐 Stitch 设计稿 `p4-project-stats.png`。

**Tech Stack:** Node.js 24 / Next.js 16 (App Router) / React 19 / TypeScript 5.9 / PostgreSQL (`pg` + `node-pg-migrate`) / Zod 4 / `echarts` (core + SVGRenderer) / `@modelcontextprotocol/sdk` / Vitest 5 / Playwright

**Spec:** [`docs/superpowers/specs/2026-12-05-p4-analytics-workload-design.md`](../specs/2026-12-05-p4-analytics-workload-design.md)（阶段 1）  
**Visual Blueprint:** [`.stitch/designs/p4-project-stats.png`](../../../.stitch/designs/p4-project-stats.png)（修正：移除 Stitch 顶部装饰性通知/帮助图标；成员表「已完成 / 未完成 / 总数」维持整数件数链接）

## Global Constraints

- 仅新增 `db/migrations/009_schedule_estimates.sql`，严禁修改既有 `001`–`008` 迁移文件。
- 阶段 1 同步更新 `AGENTS.md`：仍严禁引入 Tailwind 或通用 UI 组件库，沿用 `.ws-*` / `.app-*` 浅色令牌与中文文案，精准放开统计图表按需使用 `echarts/core` + `SVGRenderer`（不引入第三方 React wrapper）。
- 所有写操作须经 `requireBusinessActor`（页面经 `requirePageActor()`）与 `requireSameOrigin()`，事务内持 `lockProject` 并校验 `version` 乐观锁；不新增 `work_item_events.kind` 枚举值，不污染 `/changes`。
- `statuses.category` 严格保持 `unstarted | started | completed`；`/api/v1/*` 与 `/api/mcp` 保持只读向后兼容（仅追加字段），禁返账户邮箱、登录名、任务描述与凭据。
- `APP_TIMEZONE` 默认 `'Asia/Shanghai'`（经 `Intl.DateTimeFormat` 校验）；桌面端 `1280×800` 与窄屏 `390×844` 均满足 `document.documentElement.scrollWidth <= window.innerWidth`；所有报表边界无 `NaN` / `Infinity`。
- 集成与 E2E 前须启动 `docker compose -f compose.dev.yaml up -d --wait postgres-test` 并 `set -a; . ./.env.example; set +a`；串行运行，运行 E2E 前停止本地 `npm run dev`。
- 阶段 1 结束须全量通过 `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`。

## Review Focus

1. **部分更新触发跨字段日期非法与数值精度边界**：原工作项已有 `dueDate = 2026-04-10`，仅 patch `startDate = 2026-04-12`（或反向）必须在事务内合并旧值后以 `DomainError('invalid')` 拒绝；`estimateDays` 拒绝负数、`> 999`、`NaN` 及超过 2 位小数（如 `1.234`），且 PostgreSQL `numeric` 读出字符串必须可靠转为 JS `number`。→ 见 Task 1。
2. **表格游标分页下 `startDate` / `estimateDays` 升/降序均 `NULLS LAST`**：`queryTable` 按 `estimateDays` 或 `startDate` 升序与降序分页时，空值项均须排在末尾，且游标翻页零重复、零漏行，不破坏既有 `cursorSchema` 整数/字符串键校验。→ 见 Task 2。
3. **父子去重在完整活跃范围一次性计算且不误伤跨迭代父项**：迭代内父项一旦存在至少 1 条同迭代活跃子项（即便子项尚未估分或已完成），父项人天被抑制且不进入「未填预估人天 / 未排日期」预警；但若子项全部位于其他迭代或已归档，父项自身人天保留不漏算。→ 见 Task 3、Task 4。
4. **整迭代不裁剪延期项 + 当期实际交付按完整人天期末对账**：`period=iteration` 必须全额计入 `dueDate > iter.endsOn` 的延期任务（与燃尽图及 `get_iteration_member_stats` 一致）；`deliveredDays` 在 `week/month` 下对延期完成项计完整 `estimate_days`（不被插值归零），且滤掉当期内完成又于期末前重开的项。→ 见 Task 4。
5. **无估分老项目首日降级与 E2E 兼容性**：迭代内全部任务均无 `estimate_days` 且 URL 未传 `unit` 时，`/stats` 自动按 `count` 渲染图表并展示引导提示，显式传 `?unit=days` 时仍严格显示人天视图且无 `NaN`；已退出成员与「未分配」行不触发超标预警。→ 见 Task 5、Task 6。

---

## File Structure

- **Create**
  - `db/migrations/009_schedule_estimates.sql` — `work_items.start_date`、`work_items.estimate_days`、CHECK 约束与活跃排期部分索引
  - `src/server/reporting/timezone.ts` — `APP_TIMEZONE` 解析、本地今日、自然周/自然月边界、上一周期与 `[from, to)` ISO 转换
  - `src/server/reporting/interpolation.ts` — 工作日计数、飞书同款估分插值、完整范围父子抑制集合、精确舍入与展示格式化
  - `src/server/reporting/capacity-math.ts` — 纯函数：迭代/月/周/W1–W5 容量折算、负载率与 `available | healthy | overloaded` 判定
  - `src/server/reporting/burndown.ts` — 基于 `work_item_events` 逐日状态回放、工作日阶梯理想燃尽线与燃起总范围曲线
  - `src/server/reporting/analytics.ts` — `getIterationAnalytics` 与 `listAnalyticsDrilldownItems`（阶段 1 使用默认容量 21/5，阶段 2 无缝注入持久化容量解析器）
  - `src/ui/charts/echarts-setup.ts` — 按需注册 `echarts/core` 折线/柱状/环形图、MarkLine/Tooltip/Legend 与 `SVGRenderer`
  - `src/ui/charts/echart.tsx` — 轻量 Client Component（`ResizeObserver` 自适应、click 下钻回调、PNG 导出、`role="img"`）
  - `src/ui/charts/chart-options.ts` — 纯函数构造燃尽/燃起、状态环形图、投向环形图、成员堆叠柱状图+警戒线的 ECharts option
  - `src/ui/charts/charts.css` — 图表卡片、图例、导出按钮与响应式高度样式
  - `src/ui/reporting/project-stats-dashboard.tsx` — 项目内统计看板客户端交互层（周期/单位控制、图表下钻、右侧明细与 `ItemDetailDrawer`）
  - `tests/unit/reporting-interpolation.test.ts` — 时区、插值、舍入与父子抑制纯函数单测
  - `tests/unit/reporting-capacity.test.ts` — 迭代/周/W1–W5 容量折算与过载边界纯函数单测
  - `tests/integration/schedule-estimates.test.ts` — 迁移、日期/人天校验、表格排序分页、CSV 与 API/MCP 阶段 1 增量集成测试
  - `tests/integration/analytics.test.ts` — 燃尽/燃起回放、整迭代/按月/本周口径、实际交付期末对账与预警作用域集成测试
  - `tests/e2e/p4-phase-1.spec.ts` — 阶段 1 端到端用户旅程与 `1280×800` / `390×844` 零溢出测试
- **Modify**
  - `AGENTS.md` — 精准放开统计图表按需使用 `echarts/core` + `SVGRenderer`
  - `package.json` — 新增官方 `echarts` 依赖
  - `src/server/work-items/types.ts` — `WorkItemFields` / `fieldsSchema` / `workItemSelect` / `toWorkItem` 新增 `startDate` 与 `estimateDays`
  - `src/server/work-items/commands.ts` — `createItem` / `editItem` 写入并校验 `startDate <= dueDate`
  - `src/server/work-items/hierarchy.ts` — `ChildItemSummary` 追加 `estimateDays`，供父项详情汇总子任务总人天
  - `src/server/views/queries.ts` — `columnKeys` 与 `defaultView.columns` 增加 `startDate` / `estimateDays` 及方向感知 `NULLS LAST` 排序
  - `src/server/views/csv.ts` — 导出 `计划开始` 与 `预估人天` 列
  - `src/server/reporting/types.ts` & `src/server/reporting/members.ts` — `MemberRow` 追加 `open` 与 `estimateDays` 汇总（向后兼容）；`listMemberItems` 支持 `filter`
  - `src/server/integrations/read-model.ts` — `list_items` 追加 `startDate` / `estimateDays`；`get_iteration_member_stats` 追加 `open` / `estimateDays`
  - `src/app/projects/[projectId]/actions.ts` — `createItemInline` / `saveItem` 支持 `startDate` / `estimateDays`
  - `src/app/projects/[projectId]/stats/page.tsx` & `src/ui/reporting/reporting.css` — 升级为完整图表看板并接入详情抽屉与 backlog 引流
  - `src/ui/workspace/create-item-dialog.tsx` & `src/ui/workspace/model.ts` — 新建弹窗补齐计划开始日期与预估人天
  - `src/ui/item-detail/item-detail-editor.tsx` & `hierarchy-section.tsx` — 详情编辑排期/人天并汇总子任务人天
  - `src/ui/table/{config.tsx,work-table.tsx,table.css}` — 新增两列展示与行内编辑
  - `src/ui/board/{model.ts,board-toolbar.tsx,board.tsx,board.css}` — `CardFieldPrefs` 扩展 `estimateDays`（默认开）与 `startDate`（默认关）
  - `docs/api/openapi.yaml` & `docs/ai-integration.md` — 同步阶段 1 只读字段增量
  - `tests/unit/board.test.ts` & `tests/e2e/p2-pages-style.spec.ts` — 适配新增卡片字段默认值与 `/stats` 升级断言

---

### Task 1: Migration `009_schedule_estimates.sql` + Work Item Commands, Validation & Detail/Create UI

**Files:**

- Create: `db/migrations/009_schedule_estimates.sql`, `tests/integration/schedule-estimates.test.ts`
- Modify: `src/server/work-items/types.ts`, `src/server/work-items/commands.ts`, `src/server/work-items/hierarchy.ts`, `src/app/projects/[projectId]/actions.ts`, `src/ui/workspace/create-item-dialog.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/item-detail/hierarchy-section.tsx`
- Test: `tests/integration/schedule-estimates.test.ts`, `tests/integration/bootstrap.test.ts`

**Interfaces:**

- Consumes: `db`, `transaction`, `lockProject`, `requireProject`, `DomainError`, `parse`
- Produces:
  - DB schema `db/migrations/009_schedule_estimates.sql`: `work_items.start_date date`, `work_items.estimate_days numeric(6,2)` with `work_items_estimate_days_range` (`NULL` or `0..999`), `work_items_date_order` (`start_date IS NULL OR due_date IS NULL OR due_date >= start_date`), partial index `work_items_schedule_idx (project_id, assignee_id, start_date, due_date) WHERE archived_at IS NULL`, plus clean `Down Migration`.
  - In `src/server/work-items/types.ts`:
    - `WorkItemFields` adds `startDate: string | null` and `estimateDays: number | null`.
    - `fieldsSchema` adds `startDate: z.iso.date().nullable()` and `estimateDays: z.number().finite().min(0).max(999).refine((n) => Math.round(n * 100) === n * 100).nullable()`.
    - `toWorkItem` converts `row.estimateDays` (`string | number | null`) via `row.estimateDays === null ? null : Number(row.estimateDays)`.
  - In `src/server/work-items/hierarchy.ts`: `ChildItemSummary` adds `estimateDays: number | null`.
  - In `src/app/projects/[projectId]/actions.ts`: `CreateItemInlineInput` adds `startDate?: string | null` and `estimateDays?: number | null`.

- [ ] **Step 1: Write failing integration tests for schema, date-order cross-validation, and estimate bounds (Review Focus #1)**

In `tests/integration/schedule-estimates.test.ts`, add:

- `creates_and_edits_schedule_dates_and_estimate_days`: creates an item with `startDate: '2026-04-01'`, `dueDate: '2026-04-05'`, `estimateDays: 2.5`; asserts `typeof item.estimateDays === 'number'`, `item.estimateDays === 2.5`, `item.startDate === '2026-04-01'`; edits `estimateDays` to `0` and `0.1`, verifies version increments and `listItemEvents` contains ONLY `'created'` (no extra event kinds); edits `estimateDays: null` and `startDate: null` cleanly.
- `rejects_invalid_date_order_and_estimate_bounds`: asserts `createItem` rejects `startDate: '2026-04-10', dueDate: '2026-04-05'` with `DomainError('invalid')`; creates item with `dueDate: '2026-04-10'`, then `editItem` patching ONLY `{ startDate: '2026-04-12' }` rejects with `DomainError('invalid')` and leaves DB row unchanged; asserts `estimateDays` rejects `-0.5`, `999.01`, `1.234`, `Number.NaN` with `DomainError('invalid')`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/schedule-estimates.test.ts`  
Expected: FAIL (missing columns `start_date` / `estimate_days` and schema fields).

- [ ] **Step 3: Create `db/migrations/009_schedule_estimates.sql` and update `types.ts`, `commands.ts`, `hierarchy.ts`**

- Write exact SQL from Spec Section 4 (阶段 1 · 1.1) in `db/migrations/009_schedule_estimates.sql`.
- Update `WorkItemFields`, `fieldsSchema`, `workItemSelect` (`w.start_date::text as "startDate", w.estimate_days as "estimateDays"`), `WorkItemRow`, and `toWorkItem` in `src/server/work-items/types.ts`.
- In `src/server/work-items/commands.ts`: add helper `assertDateOrder(startDate: string | null, dueDate: string | null)` throwing `new DomainError('invalid', '计划开始日期不能晚于截止日期')` when both non-null and `startDate > dueDate`; call it in `createItem` and `editItem` (on merged effective dates), include `start_date` and `estimate_days` in `INSERT` and `UPDATE`.
- In `src/server/work-items/hierarchy.ts`: select `w.estimate_days as "estimateDays"` in `listItemChildren` and coerce to `number | null`.

- [ ] **Step 4: Wire `startDate` & `estimateDays` into `actions.ts`, `CreateItemDialog`, `ItemDetailEditor`, and `HierarchySection`**

- Update `createItemInline` and `saveItem` in `src/app/projects/[projectId]/actions.ts` to parse optional `startDate` and numeric `estimateDays` (empty string → `null`, non-numeric → invalid error).
- In `src/ui/workspace/create-item-dialog.tsx`: add `<input type="date" name="startDate">` labeled `计划开始日期` and `<input type="number" name="estimateDays" min="0" max="999" step="0.5" placeholder="如 1.5">` labeled `预估人天`.
- In `src/ui/item-detail/item-detail-editor.tsx`: add editable `计划开始日期` and `预估人天` controls in the right metadata sidebar alongside `截止日期`, submitting both via `saveAction` with existing optimistic lock handling.
- In `src/ui/item-detail/hierarchy-section.tsx`: when active children exist, show summed active child estimates badge (e.g. `子任务合计 8.5 人天`) alongside existing `completed/total` progress.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm run test:integration -- tests/integration/schedule-estimates.test.ts tests/integration/bootstrap.test.ts tests/integration/work-items.test.ts`  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add db/migrations/009_schedule_estimates.sql src/server/work-items/ src/app/projects/[projectId]/actions.ts src/ui/workspace/create-item-dialog.tsx src/ui/item-detail/ tests/integration/schedule-estimates.test.ts
git commit -m "feat(p4-1): add start_date and estimate_days migration, commands, and detail/create UI"
```

---

### Task 2: Table Columns, Direction-Aware Cursor Sorting, Inline Edit, CSV Export, Board Cards & Phase 1 API/MCP

**Files:**

- Modify: `src/server/views/queries.ts`, `src/server/views/csv.ts`, `src/ui/table/config.tsx`, `src/ui/table/work-table.tsx`, `src/ui/table/table.css`, `src/ui/board/model.ts`, `src/ui/board/board-toolbar.tsx`, `src/ui/board/board.tsx`, `src/ui/board/board.css`, `src/server/reporting/types.ts`, `src/server/reporting/members.ts`, `src/server/integrations/read-model.ts`, `docs/api/openapi.yaml`, `docs/ai-integration.md`
- Test: `tests/unit/board.test.ts`, `tests/integration/schedule-estimates.test.ts`, `tests/integration/table.test.ts`, `tests/integration/api.test.ts`, `tests/integration/mcp.test.ts`

**Interfaces:**

- Consumes: `WorkItem.startDate`, `WorkItem.estimateDays` from Task 1; `tableMutation` in `src/ui/table/actions.ts`
- Produces:
  - In `src/server/views/queries.ts`: `columnKeys` = `['number', 'title', 'status', 'assignee', 'type', 'priority', 'startDate', 'dueDate', 'estimateDays']`; `defaultView.columns` includes all 9 keys; `sortSql(key: BuiltinColumnKey, direction: 'asc' | 'desc'): { sql: string; cast: 'text' | 'int' }` with direction-aware `NULLS LAST`.
  - In `src/ui/board/model.ts`: `BoardCard` includes `startDate` and `estimateDays`; `CardFieldPrefs` adds `estimateDays: boolean` (default `true`) and `startDate: boolean` (default `false`); `parseCardFieldPrefs` remains backward-compatible with old `localStorage` blobs.
  - In `src/server/reporting/types.ts`: `MemberRow` adds `open: number` and `estimateDays: { total: number; completed: number; open: number }`.
  - In `src/server/reporting/members.ts`: `listMemberItems` accepts `filter?: 'all' | 'completed' | 'open'` (preserving `completedOnly?: boolean` compatibility).
  - In `src/server/integrations/read-model.ts`: `list_items` items include `startDate: string | null` and `estimateDays: number | null`; `get_iteration_member_stats` member rows include `open` and `estimateDays: { total, completed, open }`.

- [ ] **Step 1: Write failing tests for cursor-safe NULLS LAST sorting, CSV export, board field prefs, and API/MCP additions (Review Focus #2)**

- In `tests/integration/schedule-estimates.test.ts`, add:
  - `sorts_and_paginates_by_estimate_days_and_start_date_with_nulls_last`: creates 52 items (mix of `estimateDays: 0`, `0.5`, `12.5`, `null` and `startDate` dates + `null`); queries `layout: 'flat'` with `sort: [{ key: 'estimateDays', direction: 'asc' }]` across page 1 + `nextCursor` page 2 verifying `0` first, `12.5` before `null`, and 52 unique IDs; repeats with `direction: 'desc'` verifying `12.5` first and `null` STILL last; repeats `asc` & `desc` for `startDate` verifying `null` last in both directions.
  - `exports_start_date_and_estimate_days_to_csv`: verifies CSV headers include `"计划开始"` and `"预估人天"` and cells format `2026-04-01` and `2.5` (empty string for `null`).
  - `exposes_schedule_and_estimate_fields_in_api_and_mcp_without_pii`: queries `read('list_items', tokenActor, ...)` and `read('get_iteration_member_stats', tokenActor, ...)`, asserts `startDate`, `estimateDays`, `members[].open`, `members[].estimateDays` match exact DB values (including parent-child single-type parity) and response contains zero `email`, `login`, `description`, or `passwordHash`.
- In `tests/unit/board.test.ts`, add test verifying `parseCardFieldPrefs` defaults `estimateDays: true`, `startDate: false` on legacy stored JSON missing those keys.

- [ ] **Step 2: Run unit & integration tests to verify they fail**

Run: `npm run test:unit -- tests/unit/board.test.ts && npm run test:integration -- tests/integration/schedule-estimates.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement table sorting, CSV, table inline edit, and board card fields**

- In `src/server/views/queries.ts`: add `'startDate'` and `'estimateDays'` to `columnKeys` (`defaultView.columns` inherits `[...columnKeys]`). Replace static `sorts[key]` lookup with `resolveSort(key, direction)`:
  - `startDate`: `asc` → `"coalesce(w.start_date::text,'9999-12-31')"`, `desc` → `"coalesce(w.start_date::text,'0000-01-01')"` (`cast: 'text'`).
  - `estimateDays`: `asc` → `'coalesce(round(w.estimate_days*100)::int,2147483647)'`, `desc` → `'coalesce(round(w.estimate_days*100)::int,-1)'` (`cast: 'int'`).
  - `dueDate`: keep existing `asc` sentinel and use `'0000-01-01'` for `desc` (`NULLS LAST`).
- In `src/server/views/csv.ts`: add `startDate: '计划开始'`, `estimateDays: '预估人天'`, formatting `estimateDays` as `w.estimateDays === null ? '' : String(w.estimateDays)`.
- In `src/ui/table/config.tsx` & `work-table.tsx` & `table.css`: add `startDate` (`<input type="date">`) and `estimateDays` (`<input type="number" min="0" max="999" step="0.5">`, commit on blur/Enter, revert draft and show inline alert on error) cells calling `tableMutation({ kind: 'edit', id, version, patch })`.
- In `src/ui/board/{model.ts,board-toolbar.tsx,board.tsx,board.css}`: add `estimateDays` (default `true`, pill `{formatDays(item.estimateDays)}天`) and `startDate` (default `false`, compact date range) to `BoardCard`, `CardFieldPrefs`, `parseCardFieldPrefs`, `BoardToolbar` options, and card renderer.

- [ ] **Step 4: Implement Phase 1 `members.ts`, `read-model.ts`, OpenAPI & AI docs**

- In `src/server/reporting/types.ts` & `members.ts`: compute `open = total - completed` and `estimateDays: { total, completed, open }` (applying same-scope active child suppression on `days` per Spec Section 3.4); extend `listMemberItems` with `filter?: 'all' | 'completed' | 'open'` (fallback from `completedOnly`).
- In `src/server/integrations/read-model.ts`: add `startDate`, `estimateDays` to `workItem(...)` projection and `open`, `estimateDays` to `get_iteration_member_stats` member mapping.
- Update `docs/api/openapi.yaml` (`WorkItem` and `MemberStats` schemas) and `docs/ai-integration.md`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm run test:unit -- tests/unit/board.test.ts && npm run test:integration -- tests/integration/schedule-estimates.test.ts tests/integration/table.test.ts tests/integration/views.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/server/views/ src/ui/table/ src/ui/board/ src/server/reporting/ src/server/integrations/read-model.ts docs/api/openapi.yaml docs/ai-integration.md tests/unit/board.test.ts tests/integration/schedule-estimates.test.ts
git commit -m "feat(p4-1): wire schedule dates and estimate days into table, board, CSV, and read APIs"
```

---

### Task 3: Pure Analytics Math Engine (Timezone, Interpolation, Leaf-First Dedup & Capacity Math)

**Files:**

- Create: `src/server/reporting/timezone.ts`, `src/server/reporting/interpolation.ts`, `src/server/reporting/capacity-math.ts`, `tests/unit/reporting-interpolation.test.ts`, `tests/unit/reporting-capacity.test.ts`
- Test: `tests/unit/reporting-interpolation.test.ts`, `tests/unit/reporting-capacity.test.ts`

**Interfaces:**

- Consumes: `DomainError`, `Id` from `src/server/contracts.ts`
- Produces:
  - In `src/server/reporting/timezone.ts`:
    - `export const DEFAULT_APP_TIMEZONE = 'Asia/Shanghai'`
    - `resolveTimezone(requested?: string): string` (validates via `Intl.DateTimeFormat`, throws `DomainError('invalid')` if caller passed an invalid `requested` tz)
    - `todayInTimezone(tz: string, now?: Date): string` (`YYYY-MM-DD`)
    - `timestampToLocalDate(isoOrDate: string | Date, tz: string): string`
    - `dateRangeToUtcBounds(startDate: string, endDate: string, tz: string): { fromUtc: Date; toUtc: Date }` (`[startDate 00:00:00, endDate+1day 00:00:00)` in `tz`)
    - `isoWeekBounds(dateStr: string): { weekStart: string; weekEnd: string }` (Monday–Sunday)
    - `monthBounds(month: string): { monthStart: string; monthEnd: string }` (`YYYY-MM` validated)
    - `previousWeek(weekStart: string): { weekStart: string; weekEnd: string }`
    - `previousMonth(month: string): { month: string; monthStart: string; monthEnd: string }`
    - `enumerateDates(startDate: string, endDate: string): string[]`
  - In `src/server/reporting/interpolation.ts`:
    - `type SchedulableItem = { id: Id; parentId: Id | null; startDate: string | null; dueDate: string | null; estimateDays: number | null }`
    - `type WindowAllocation = { overlaps: boolean; days: number; unscheduled: boolean }`
    - `round2(value: number): number`
    - `formatDays(value: number): string` (max 1 decimal, trims `.0`, e.g. `21`, `18.5`, `0.2`)
    - `isWeekday(dateStr: string): boolean`
    - `countWeekdays(startDate: string, endDate: string): number`
    - `interpolateEstimateDays(item: Pick<SchedulableItem, 'startDate' | 'dueDate' | 'estimateDays'>, windowStart: string, windowEnd: string): WindowAllocation`
    - `computeSuppressedParentIds(items: readonly Pick<SchedulableItem, 'id' | 'parentId'>[]): Set<Id>`
  - In `src/server/reporting/capacity-math.ts`:
    - `type LoadStatus = 'available' | 'healthy' | 'overloaded'`
    - `type MonthWeekBucket = { index: number; label: string; weekStart: string; weekEnd: string; clippedStart: string; clippedEnd: string; workdaysInMonth: number }`
    - `type MonthCapacityLookup = (month: string) => { effectiveDays: number; hasOverride: boolean }`
    - `computeMonthWeeks(month: string): MonthWeekBucket[]` (excludes weeks with `workdaysInMonth === 0`)
    - `computeWeekCellCapacity(monthCapacityDays: number, monthTotalWorkdays: number, workdaysInMonth: number): number`
    - `computeWeekPeriodCapacity(weekStart: string, weekEnd: string, defaultWeeklyDays: number, lookup: MonthCapacityLookup): number`
    - `computeIterationCapacityDays(startsOn: string, endsOn: string, lookup: MonthCapacityLookup): number`
    - `classifyLoadStatus(assignedDays: number, capacityDays: number | null): { loadRate: number | null; status: LoadStatus | null }`

- [ ] **Step 1: Write failing unit tests covering all spec formulas and Review Focus #3 boundaries**

- In `tests/unit/reporting-interpolation.test.ts`:
  - `interpolates_cross_month_task_by_weekday_ratio`: task `2026-03-01`–`2026-04-30` (`43` weekdays, `43` days) yields `22` in March (22 weekdays in 2026-03) and `21` in April (21 weekdays in 2026-04), summing to `43`.
  - `handles_weekend_only_overlap_and_weekend_only_task`: weekday task overlapping only Sat–Sun returns `{ overlaps: true, days: 0 }`; Sat–Sun-only task (`2` days) split across month boundary falls back to calendar days (`1` + `1`).
  - `handles_single_sided_and_unscheduled_items`: only `dueDate` inside window allocates full `E`, outside returns `0`; only `startDate` inside window allocates full `E`; both null returns `{ overlaps: false, days: 0, unscheduled: true }`.
  - `sum_of_month_weeks_equals_month_total_after_dedup`: task spanning 3 weeks in `2026-04` has `round2(sum(W1..W5)) === round2(monthAllocation)`.
  - `computeSuppressedParentIds_suppresses_parent_with_in_scope_child_only`: parent with in-scope child (even when child `estimateDays === null`) is suppressed; parent whose child ID is not in the passed scope array is NOT suppressed.
  - `timezone_helpers_normalize_weeks_months_and_reject_invalid_tz`: Monday–Sunday normalization, leap-year Feb (`2024-02` → `29`), invalid tz throws `DomainError('invalid')`.
- In `tests/unit/reporting-capacity.test.ts`:
  - `computes_iteration_and_week_capacities_with_and_without_overrides`: 3 full standard months (`21d/mo`) = `63`; standard week without override = `5`; holiday month `18d` scales week & W1–W5 cells proportionally.
  - `classifies_load_status_safely_including_zero_capacity_and_null_capacity`: `21.5 / 21` → `overloaded`, `21 / 21` → `healthy`, `16.8 / 21` → `healthy`, `16.7 / 21` → `available`; `C = 0, assigned = 1` → `{ loadRate: null, status: 'overloaded' }`; `C = 0, assigned = 0` → `{ loadRate: 0, status: 'available' }`; `C = null` (exited/unassigned) → `{ loadRate: null, status: null }`.

- [ ] **Step 2: Run unit tests to verify they fail**

Run: `npm run test:unit -- tests/unit/reporting-interpolation.test.ts tests/unit/reporting-capacity.test.ts`  
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `timezone.ts`, `interpolation.ts`, and `capacity-math.ts`**

Implement exact formulas from Spec Sections 3.2–3.5 with pure UTC calendar arithmetic (`Date.UTC`) for `YYYY-MM-DD` date strings so tests are 100% host-timezone independent.

- [ ] **Step 4: Run unit tests to verify they pass**

Run: `npm run test:unit -- tests/unit/reporting-interpolation.test.ts tests/unit/reporting-capacity.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/reporting/timezone.ts src/server/reporting/interpolation.ts src/server/reporting/capacity-math.ts tests/unit/reporting-interpolation.test.ts tests/unit/reporting-capacity.test.ts
git commit -m "feat(p4-1): add pure reporting timezone, interpolation, dedup, and capacity math"
```

---

### Task 4: Burndown / Burnup Event Replay & Iteration Analytics Service

**Files:**

- Create: `src/server/reporting/burndown.ts`, `src/server/reporting/analytics.ts`, `tests/integration/analytics.test.ts`
- Test: `tests/integration/analytics.test.ts`

**Interfaces:**

- Consumes: `timezone.ts`, `interpolation.ts`, `capacity-math.ts` (Task 3); `requireReportScope` (`src/server/reporting/queries.ts`); `work_items`, `work_item_events`, `statuses`, `iterations`, `project_members`, `accounts`
- Produces:
  - In `src/server/reporting/burndown.ts`:
    - `type BurndownPoint = { date: string; idealDays: number; idealCount: number; remainingDays: number | null; totalDays: number | null; completedDays: number | null; remainingCount: number | null; totalCount: number | null; completedCount: number | null }`
    - `type DailyTrendPoint = { date: string; completedDays: number; completedCount: number; createdDays: number; createdCount: number }`
    - `computeIterationBurndown(params: { startsOn: string; endsOn: string; today: string; tz: string; iterationId: Id; type: TypeFilter; events: readonly ReplayEvent[]; itemMeta: ReadonlyMap<Id, { parentId: Id | null; estimateDays: number | null }> }): BurndownPoint[]`
    - `computePeriodDelivered(params: { startDate: string; endDate: string; today: string; tz: string; scopeMatcher: (snap: ItemSnapshot) => boolean; type: TypeFilter; events: readonly ReplayEvent[]; itemMeta: ReadonlyMap<Id, { parentId: Id | null; estimateDays: number | null }>; suppressedParentIds: ReadonlySet<Id> }): { deliveredDays: number; deliveredCount: number; daily: DailyTrendPoint[] }`
  - In `src/server/reporting/analytics.ts`:
    - `type AnalyticsPeriod = 'iteration' | 'month' | 'week'`
    - `type AnalyticsUnit = 'days' | 'count'`
    - `type DrilldownFilter = 'all' | 'completed' | 'open' | 'overdue' | 'unscheduled' | 'unestimated'`
    - `type CapacityResolver = { defaultMonthlyDays: number; defaultWeeklyDays: number; lookupForMember: (userId: Id) => MonthCapacityLookup; lookupCompany: MonthCapacityLookup }`
    - `export const defaultCapacityResolver: CapacityResolver` (Phase 1 static 21/5 resolver; Phase 2 replaces default via injected DB-backed resolver)
    - `getIterationAnalytics(actor: Actor, projectId: Id, iterationId: Id, raw?: { period?: AnalyticsPeriod; month?: string; week?: string; type?: TypeFilter; unit?: AnalyticsUnit; tz?: string; now?: Date; capacityResolver?: CapacityResolver }): Promise<IterationAnalytics>`
    - `listAnalyticsDrilldownItems(actor: Actor, projectId: Id, iterationId: Id, raw: { period?: AnalyticsPeriod; month?: string; week?: string; type?: TypeFilter; assigneeId?: Id | null; filter?: DrilldownFilter; tz?: string; now?: Date; cursor?: string }): Promise<Page<AnalyticsDrilldownItem>>`

- [ ] **Step 1: Write failing integration tests for burndown replay, period scoping, delivered reconciliation & alerts (Review Focus #3 & #4)**

In `tests/integration/analytics.test.ts`, add:

- `iteration_period_includes_slipped_and_unscheduled_items_at_full_days`: iteration `2026-04-01`–`2026-04-30` contains a slipped task (`dueDate: '2026-05-05'`, `4d`), an unscheduled task (`3d`), and an in-range task (`2d`); asserts `period: 'iteration'` reports `plannedDays: 9`, matching burndown `totalDays` and `getIterationMemberStats` total.
- `month_and_week_periods_interpolate_and_scope_alerts_without_suppressed_parents`: parent requirement (`10d`, no dates) has 2 active children in April (`3d`, `null` estimate) and 1 future task in June (`null` estimate) plus 1 unscheduled standalone task (`2d`); asserts `period: 'month', month: '2026-04', type: 'all'` suppresses parent (plannedDays `3`), reports `unestimatedCount: 1` (only April child, NOT parent and NOT June task) and `unscheduledCount: 1` (only standalone unscheduled task, NOT suppressed parent).
- `burndown_replays_events_with_weekday_ideal_line_and_future_nulls`: replays `created`, `status` (completed), `moved` (out), and `archived` events across a 10-day iteration with `now` mid-iteration; verifies actual series becomes `null` after `today`, weekend days keep ideal line flat, and `remaining + completed === total` on every observed day.
- `delivered_days_uses_full_estimate_and_reconciles_end_of_period_reopen`: completes an overdue task (`dueDate: '2026-03-31'`, `5d`) on `2026-04-02`, and completes + immediately reopens another task (`3d`) on `2026-04-05`–`2026-04-06`; asserts April `deliveredDays === 5` (overdue task NOT interpolated to 0, reopened task NOT counted), and `period: 'iteration'` returns `previousDeliveredDays: null`.
- `exempts_exited_members_and_unassigned_from_overload`: verifies `active = false` and `assigneeId = null` rows return `capacityDays: null, loadRate: null, status: null`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/analytics.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement `burndown.ts` and `analytics.ts`**

- In `burndown.ts`:
  - Replay `events` sorted by `occurred_at ASC, id ASC` day-by-day over `enumerateDates(startsOn, endsOn)`; for `d > today`, emit `null` for actuals while emitting `idealDays` / `idealCount`.
  - Apply `computeSuppressedParentIds` on each day's active matching set when summing `days`.
  - Compute `idealDays` / `idealCount` from first non-zero scope day (fallback to final observed total) decrementing evenly across weekdays in `[startsOn, endsOn]` (fallback to calendar days if 0 weekdays).
  - For `computePeriodDelivered`: collect distinct items that had a completion transition (`status` non-completed→completed or `created` as completed) inside `[startDate, endDate]`, keep only those whose replayed state at `min(today, endDate)` end-of-day is still `statusCategory === 'completed'`, `archivedAt === null`, and passes `scopeMatcher`, then sum full `estimateDays` (excluding `suppressedParentIds`).
- In `analytics.ts`:
  - Load iteration, active items, project members, and project events up to `max(endsOn, periodEnd)`; compute `suppressedParentIds` ONCE on the full active iteration set matching `type`.
  - Resolve `effectiveUnit`: obey explicit `raw.unit`, else `'days'` iff at least 1 active matching item has `estimateDays !== null`, else `'count'` (returning `autoFallbackToCount: boolean`).
  - Compute mutually exclusive 4-slice `statusBreakdown` (`completed`, `started`, `unstarted`, `overdue` where `overdue` = non-completed & `dueDate < today`), `typeBreakdown` (by `type` when `type === 'all'`, else by `priority`), member rows (preserving `rowheader` order: active alphabetical, exited, unassigned last), and `listAnalyticsDrilldownItems` supporting `all | completed | open | overdue | unscheduled | unestimated` with cursor pagination.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/analytics.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/reporting/burndown.ts src/server/reporting/analytics.ts tests/integration/analytics.test.ts
git commit -m "feat(p4-1): implement event-replayed burndown and iteration analytics service"
```

---

### Task 5: ECharts On-Demand SVG Wrapper (`AGENTS.md` Update) + Upgraded `/projects/[projectId]/stats` UI

**Files:**

- Create: `src/ui/charts/echarts-setup.ts`, `src/ui/charts/echart.tsx`, `src/ui/charts/chart-options.ts`, `src/ui/charts/charts.css`, `src/ui/reporting/project-stats-dashboard.tsx`
- Modify: `AGENTS.md`, `package.json`, `package-lock.json`, `src/app/projects/[projectId]/stats/page.tsx`, `src/ui/reporting/reporting.css`, `src/ui/workspace/model.ts`
- Test: `tests/unit/reporting-summary.test.ts`, `npm run typecheck && npm run build`

**Interfaces:**

- Consumes: `getIterationAnalytics`, `listAnalyticsDrilldownItems` (Task 4); `ItemDetailDrawer` (`src/ui/item-detail/item-detail-drawer.tsx`); `getItemDetailAction`, `saveItemInline`, `changeItemArchiveInline` (`src/app/projects/[projectId]/actions.ts`)
- Produces:
  - In `src/ui/charts/echart.tsx`: `<EChart option={EChartsCoreOption} height={number} ariaLabel={string} exportFilename?: string onDatumClick?: (params: { seriesName?: string; name?: string; dataIndex?: number; data?: unknown }) => void />`
  - In `src/ui/charts/chart-options.ts`: `buildBurndownOption`, `buildBurnupOption`, `buildDailyTrendOption`, `buildStatusDonutOption`, `buildBreakdownDonutOption`, `buildMemberStackedBarOption` (reused in Phase 2 for `/workload`!)
  - Upgraded `/projects/[projectId]/stats` route supporting query params `scope`, `type`, `period`, `month`, `week`, `unit`, `a`, `filter` (legacy `completed=1` mapped to `filter=completed`), `cursor`, `item` (slide-over drawer).

- [ ] **Step 1: Install `echarts` and update `AGENTS.md` dependency rule**

Run: `npm install echarts`  
Edit `AGENTS.md` line `零外部 UI/样式框架：...` to explicitly allow on-demand `echarts/core` + `SVGRenderer` for statistical charts while keeping Tailwind & general UI component libraries prohibited.

- [ ] **Step 2: Create `src/ui/charts/{echarts-setup.ts,echart.tsx,chart-options.ts,charts.css}`**

- `echarts-setup.ts`: register ONLY `LineChart`, `BarChart`, `PieChart`, `GridComponent`, `TooltipComponent`, `LegendComponent`, `MarkLineComponent`, `MarkAreaComponent`, `SVGRenderer` via `echarts.use(...)`.
- `echart.tsx`: `'use client'` component initializing `echarts.init(el, undefined, { renderer: 'svg' })`, attaching `ResizeObserver` + click listener, disposing on unmount, exposing optional `导出图片` button in card header calling `chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' })`, wrapping chart container in `role="img" aria-label={ariaLabel}`.
- `chart-options.ts`: pure option builders using `--ws-*` aligned hex tokens from Spec Section 3.1 (`#2563eb`, `#10b981`, `#3b82f6`, `#94a3b8`, `#e11d48`, `#f59e0b`, and 8-color project palette), with `animation: false` or short transition for crisp test stability and `tabular-nums` formatted labels.

- [ ] **Step 3: Build `ProjectStatsDashboard` and upgrade `src/app/projects/[projectId]/stats/page.tsx` & `reporting.css`**

Follow [`.stitch/designs/p4-project-stats.png`](../../../.stitch/designs/p4-project-stats.png) while keeping all existing P0–P3 contracts intact:

- Keep `/stats?scope=backlog` notice card heading `'待办池不提供成员统计，请选择一个迭代。'` and `'返回待办池'` button unchanged in Phase 1 (the link to `/workload` is added in Phase 2 once `/workload` exists).
- Render global control bar: period segmented switcher (`本周 | 按月 | 整迭代`), month/week stepper (`< 上月 | 2026-04 | 下月 >`), type select (`任务 / 需求 / 缺陷 / 全部（父子防重算）`), unit toggle (`按人天 | 按事项数`), smart-fallback info banner when `autoFallbackToCount`, and clickable alert strip (`未填预估人天 N 项 · 未排日期 M 项`).
- Render 4 KPI cards (`.report-kpi-card`): `当期计划总量` / `已完成` (progress bar + completion rate following `unit` + secondary count/days rate) / `未完成（含已逾期）` (clickable overdue badge) / `当期实际交付` (MoM/WoW delta badge, or remaining workdays & required daily burn rate in `iteration` mode).
- Render 2-column chart grid: Full-width `迭代进度曲线` (`燃尽图 | 燃起图 | 每日趋势` + `导出图片`), Left `已完成 vs 未完成状态分布` 4-slice donut, Right `人力投向结构` donut, Full-width `本项目成员负载与完成分布` horizontal stacked bar + dashed vertical capacity reference line (`markLine`).
- Preserve bottom split section: Left `成员完成情况` table keeping exact `rowheader` names (`<displayName>`, `<displayName>（已退出）`, `未分配`) and `aria-hidden="true"` avatars, columns `负责人 | 已排人天 / 负载率 | 已完成 | 未完成 | 总数 | 完成率` (counts remain clickable integer `<Link>`s, `完成率` remains count-based); Right drilldown card with `全部 | 已完成 | 未完成` segments + alert modes, where clicking an item title opens `?item=<id>` slide-over `ItemDetailDrawer` for inline schedule/estimate/status updates with `router.refresh()`.
- Ensure `390×844` responsiveness (all chart grids collapse to 1 column, member table inside `.ws-scroll-x`, zero page horizontal overflow).

- [ ] **Step 4: Run typecheck, lint, and production build**

Run: `npm run lint && npm run typecheck && npm run build`  
Expected: PASS with zero errors.

- [ ] **Step 5: Commit**

```bash
git add AGENTS.md package.json package-lock.json src/ui/charts/ src/ui/reporting/ src/app/projects/[projectId]/stats/page.tsx src/ui/workspace/model.ts
git commit -m "feat(p4-1): upgrade /stats with ECharts SVG dashboard, period toggles, and drawer drilldown"
```

---

### Task 6: Phase 1 E2E Verification, P2 Test Alignment & Full CI Gate

**Files:**

- Create: `tests/e2e/p4-phase-1.spec.ts`
- Modify: `tests/e2e/p2-pages-style.spec.ts`
- Test: `tests/e2e/p4-phase-1.spec.ts`, `tests/e2e/p2-pages-style.spec.ts`, `tests/e2e/reporting.spec.ts`

**Interfaces:**

- Consumes: Complete Phase 1 app & DB migration `009`
- Produces: Passing Phase 1 E2E coverage and green CI gate

- [ ] **Step 1: Update `tests/e2e/p2-pages-style.spec.ts` `/stats` assertions for intentional P4 KPI upgrade**

Update only the KPI card count (`3` → `4`) and card label assertions in `/stats` test while preserving exact `rowheader` assertions, `aria-hidden` avatar check, click-to-drilldown (`全部` / `已完成`), empty iteration zero-`NaN` check, backlog notice check, and `390×844` zero overflow check.

- [ ] **Step 2: Write `tests/e2e/p4-phase-1.spec.ts` covering full Phase 1 user journeys (Review Focus #5)**

Tests to include:

- `table_create_inline_edit_schedule_and_board_card_toggle`: creates item with `startDate` & `estimateDays` via `CreateItemDialog`; edits `estimateDays` inline in table; attempts setting `startDate > dueDate` inline and asserts alert without overwriting; switches to board and toggles `预估人天` & `计划开始日期` in `卡片字段 ▾`.
- `stats_dashboard_charts_period_switch_drilldown_and_drawer_edit`: seeds iteration with dated & estimated tasks + 1 unestimated task + 1 overdue task; opens `/stats`:
  - asserts default `days` mode renders 4 KPI cards and ECharts `<svg>` elements inside all 4 chart cards;
  - toggles `燃起图` and switches `按月` / `本周` / `按事项数`;
  - clicks `未填预估人天` alert link → clicks item in right drilldown → slide-over `ItemDetailDrawer` opens → fills `estimateDays = 3` and saves → closes drawer and asserts KPI planned days increase by 3 and alert count drops by 1;
  - clicks member's `未完成` count link and verifies only non-completed items appear.
- `stats_responsive_zero_overflow_on_desktop_and_390px`: asserts `document.documentElement.scrollWidth <= window.innerWidth` at `1280×800` and `390×844`.

- [ ] **Step 3: Run Phase 1 E2E suite**

Ensure local `npm run dev` is stopped, `postgres-test` is running, and `.env.example` is loaded.  
Run: `npm run test:e2e -- tests/e2e/p4-phase-1.spec.ts tests/e2e/p2-pages-style.spec.ts tests/e2e/reporting.spec.ts`  
Expected: PASS.

- [ ] **Step 4: Run full Phase 1 CI gate**

Run: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`  
Expected: All checks and tests PASS cleanly.

- [ ] **Step 5: Commit**

```bash
git add tests/e2e/p4-phase-1.spec.ts tests/e2e/p2-pages-style.spec.ts
git commit -m "test(p4-1): add E2E coverage for schedule estimates and /stats analytics dashboard"
```
