# P5 阶段 C · 日历与相对时间、URL 状态收敛与安全 GFM Markdown 升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在阶段 B 验收通过的基础上，落地双模中文 `DatePicker` / `DateRangePicker`（`date-fns` v4 + `react-day-picker` v9）并收敛全站前端重复日期逻辑与中文相对时间，接入 `nuqs` 统一工具栏/抽屉/报表 6 处 URL 查询参数，并以 `react-markdown` + `remark-gfm` 升级工作项描述为支持表格、任务清单与外置复制代码块的完整安全 GFM 渲染器。

**Architecture:** 前端日期计算收口到 `src/ui/date/date-utils.ts`（基于 `date-fns` v4 + `zhCN`），服务端 [timezone.ts](../../../src/server/reporting/timezone.ts) 保持零改动；`DatePicker` / `DateRangePicker` 基于阶段 B 的 `Popover` 与新增 `src/components/ui/calendar.tsx` 封装，保留可读写 `YYYY-MM-DD` 文本 `<input>` 以天然兼容键盘输入与 E2E `.fill()`；根布局接入 `NuqsAdapter` 并用 `src/ui/workspace/query-parsers.ts` 复用既有 Zod Schema 驱动 URL 同步（参数名 100% 向后兼容）；`SafeMarkdown` 升级为 `react-markdown` + `remark-gfm` + 轻量安全 remark 插件，守住全部 XSS/白名单/原文转义不变量并将代码块复制栏置于 `<pre>` 之外。

**Tech Stack:** Node.js 24 / Next.js 16 (App Router) / React 19 / TypeScript 5.9 / Tailwind CSS v4 / `shadcn/ui` (`@base-ui/react`) / `date-fns` v4 / `react-day-picker` v9 / `nuqs` / `react-markdown` / `remark-gfm` / Zod 4 / Vitest 5 / Playwright + `@axe-core/playwright`

**Spec:** [`docs/superpowers/specs/2026-12-06-p5-frontend-foundation-design.md`](../specs/2026-12-06-p5-frontend-foundation-design.md)（阶段 C）  
**Visual Blueprints:** [`.stitch/designs/p5-item-sheet-markdown.png`](../../../.stitch/designs/p5-item-sheet-markdown.png) · [`.stitch/designs/p5-changes-date-range.png`](../../../.stitch/designs/p5-changes-date-range.png)（修正：不新增占位顶栏/铃铛图标；变更页双月历在窄屏 `390×844` 自动降级为单月历，详情页 Markdown 预览区自然撑开不裁切）

## Global Constraints

- 执行前须确保阶段 A 与阶段 B 均已全量通过并合入；零数据库迁移，严禁修改 `db/migrations/*.sql`、服务端 [timezone.ts](../../../src/server/reporting/timezone.ts)、`/api/v1/*` 或 `/api/mcp` 响应格式。
- URL 参数名与书签链接 100% 向后兼容（`scope`、`view`、`q`、`qf`、`config`、`archived`、`item`、`drawerProject`、`period`、`month`、`week`、`projects`、`type`、`status`、`onlyOverloaded`、`member`、`weekIdx`、`projectId`、`alert`、`from`、`to`、`category`、`order`、`overdue`、`cursor` 等均不改名）。
- `react-markdown` 严禁引入 `rehype-raw` 或使用 `dangerouslySetInnerHTML`；链接白名单严格沿用 `isSafeMarkdownHref`（仅 `http://`/`https://` 绝对 URL，屏蔽 `mailto:` 自动链接），原始 HTML 标签与多行注释按转义原文渲染且不被 `remark-gfm` 自动链接误激活；代码块复制按钮须置于 `<pre>` 元素之外。
- 桌面端 `1280×800` 与窄屏 `390×844` 下所有页面及打开日历浮层态均满足 `document.documentElement.scrollWidth <= window.innerWidth`（`DateRangePicker` 在窄屏自动切换为单月历）。
- 阶段 C 结束须全量通过 `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`（含 `tests/e2e/a11y.spec.ts` 零 `critical`/`serious`）。

## Review Focus

1. **双模 `DatePicker` 输入非法日期字符串与失焦回滚**：用户在表格行内或表单手动输入非法日期（如 `2026-02-30` 或 `abc`）后失焦或回车，必须拒绝提交非法值并回滚至原值或报错，不得向 Server Action 发送无效日期；且 `getByLabel('截止日期').fill('2026-12-12')` 与 `.toHaveValue('2026-12-12')` 须与原 `<input type="date">` 完全兼容。→ 见 Task 1。
2. **变更页双月历 `DateRangePicker` 在 `390×844` 窄屏下不溢出**：桌面端展示并排双月历（`numberOfMonths={2}`），窄屏（`< 640px`）必须切换为单月历（`numberOfMonths={1}`），且打开态不得导致 `scrollWidth > innerWidth`。→ 见 Task 1。
3. **`nuqs` 切换筛选/搜索时必须自动清零 `cursor` 并保持 SSR 首屏同步**：修改 `q` / `qf` / `config` / `period` / `month` / `week` / `type` 时须一并清空分页 `cursor` 且触发服务端组件重新渲染（`shallow: false`）；输入搜索框后 250ms 防抖同步不丢失中文输入法（IME composition）未上屏内容。→ 见 Task 2。
4. **`remark-gfm` 自动链接误激活转义 HTML 内的 URL 及 `mailto:` 泄露**：输入 `<!-- [注释](https://example.com) -->`、`<span title="https://evil.com">text</span>` 或 `user@example.com` 时，不得生成 `<a href="https://...">` 或 `<a href="mailto:...">`；被拒链接 `[**标签**](javascript:alert(1))` 不得渲染可点击 `<a>`。→ 见 Task 3。
5. **相对时间 `LocalTime` 的 SSR 水合一致性**：`LocalTime` 在 `mode="relative"` 下服务端与浏览器首帧渲染不得触发 React hydration mismatch，且悬浮 `Tooltip` 与 `<time dateTime={...}>` 须暴露精确时间。→ 见 Task 1。

---

## File Structure

- **Create**
  - `src/components/ui/calendar.tsx` — 基于 `react-day-picker` v9 与 `--ws-*` CSS 变量的 `shadcn/ui` `Calendar` 原语（中文本地化 `zhCN`，周一为每周起始日）
  - `src/ui/date/date-utils.ts` — 基于 `date-fns` v4 的共享前端日期纯函数（`parseIsoDateStrict`、`stepIsoMonth`、`stepIsoDate`、`formatShortWeekRange`、`formatItemDateRange`、`formatRelativeZh`、`quickDatePresets`）
  - `src/ui/date/date-picker.tsx` — 双模单日期选择器（可键入 `YYYY-MM-DD` 的 `<input>` + `Calendar` 弹层 + 「今天 / 本周五 / 本月末 / 清除」快捷预设）
  - `src/ui/date/date-range-picker.tsx` — 双模日期区间选择器（开始/结束双 `<input>` + 响应式双月/单月 `Calendar` 区间浮层 + 「今天 / 近 7 天 / 本周 / 当前迭代 / 清除 / 应用」）
  - `src/ui/workspace/query-parsers.ts` — 基于 `nuqs` + 既有 Zod Schema 的共享 URL 查询参数解析器
  - `tests/unit/date-utils.test.ts` — 前端日期步进、严格 `YYYY-MM-DD` 校验、快捷预设与中文相对时间单测
  - `tests/unit/query-parsers.test.ts` — `nuqs` 解析器往返序列化、非法值降级与 `cursor` 重置单测
- **Modify**
  - `package.json` & `package-lock.json` — 新增 `date-fns`、`react-day-picker`、`nuqs`、`react-markdown`、`remark-gfm`
  - `src/app/layout.tsx` — 包裹 `NuqsAdapter`（`nuqs/adapters/next/app`）
  - `src/ui/reporting/range.ts` — 复用 `src/ui/date/date-utils.ts` 消除手写日期偏移
  - `src/ui/reporting/local-time.tsx` — 新增 `mode?: 'relative' | 'exact'`（默认 `'exact'`，评论/动态传 `'relative'` + `Tooltip` 展示精确本地时间）
  - `src/ui/item-detail/activity-section.tsx` — 评论与活动流改用 `<LocalTime value={...} mode="relative" />`
  - `src/ui/workspace/{create-item-dialog,iteration-rollover-dialog}.tsx`、`src/ui/table/work-table.tsx`、`src/ui/item-detail/item-detail-editor.tsx` — 排期日期字段替换为 `DatePicker`
  - `src/ui/reporting/changes-filter-bar.tsx` — 日期起止选择升级为 `DateRangePicker`
  - `src/ui/table/toolbar.tsx`、`src/ui/board/board-toolbar.tsx`、`src/ui/item-detail/item-detail-drawer.tsx`、`src/ui/reporting/project-stats-dashboard.tsx`、`src/ui/workload/workload-dashboard.tsx`、`src/ui/my-tasks/my-tasks.tsx` — 切换为 `nuqs` 共享解析器与 `src/ui/date/date-utils.ts`
  - `src/ui/item-detail/safe-markdown.tsx` & `src/ui/item-detail/item-detail.css` — 切换为 `react-markdown` + `remark-gfm` + 安全插件 + 外置复制顶栏代码块 + GFM 表格/勾选框样式
  - `tests/unit/safe-markdown.test.ts` — 保留 100% 安全不变量断言、升级非安全 DOM 格式断言为标准 CommonMark/GFM 并新增 GFM 表格/勾选框/嵌套列表/防 `mailto:` 与防 HTML 内 autolink 单测
  - `tests/e2e/{p3-phase-a,p3-phase-b,p4-phase-1,reporting,a11y}.spec.ts` — 补充日历弹层选择、窄屏单月历不溢出、实时搜索防抖与 GFM 表格/复制按钮 E2E 断言

---

### Task 1: `date-fns` + `react-day-picker` 双模日历选择器、前端日期收口与中文相对时间

**Files:**

- Create: `src/components/ui/calendar.tsx`, `src/ui/date/date-utils.ts`, `src/ui/date/date-picker.tsx`, `src/ui/date/date-range-picker.tsx`, `tests/unit/date-utils.test.ts`
- Modify: `package.json`, `src/ui/reporting/range.ts`, `src/ui/reporting/local-time.tsx`, `src/ui/reporting/changes-filter-bar.tsx`, `src/ui/item-detail/{activity-section,item-detail-editor}.tsx`, `src/ui/workspace/{create-item-dialog,iteration-rollover-dialog}.tsx`, `src/ui/table/work-table.tsx`, `src/ui/reporting/project-stats-dashboard.tsx`, `src/ui/workload/workload-dashboard.tsx`
- Test: `tests/unit/date-utils.test.ts`, `tests/unit/changes-range.test.ts`, `tests/e2e/{p2-pages-style,p3-phase-a,p4-phase-1,reporting,a11y}.spec.ts`

**Interfaces:**

- Consumes: `Popover*` (`src/components/ui/popover.tsx`), `Tooltip*` (`src/components/ui/tooltip.tsx`), `date-fns` v4 (`zhCN`), `react-day-picker` v9
- Produces:
  - In `src/ui/date/date-utils.ts`:
    - `parseIsoDateStrict(raw: string): Date | null` (rejects invalid calendar dates like `'2026-02-30'`)
    - `formatIsoDate(date: Date): string` (`YYYY-MM-DD`)
    - `stepIsoMonth(month: string, delta: -1 | 1): string`
    - `stepIsoDate(iso: string, deltaDays: number): string`
    - `formatShortWeekRange(startIso: string, endIso: string): string`
    - `formatItemDateRange(startDate: string | null, dueDate: string | null): string | null`
    - `formatRelativeZh(value: string, now?: Date): string`（`<60s → '刚刚'`、分钟/小时/昨天/前天/日期）
    - `quickDatePresets(now?: Date): readonly { label: string; value: string }[]`（今天、本周五、本月末）
  - In `src/ui/date/date-picker.tsx`:
    - `DatePicker(props: { id?: string; name?: string; value?: string; defaultValue?: string; onChange?: (value: string) => void; onCommit?: (value: string) => void; ariaLabel?: string; placeholder?: string; disabled?: boolean; compact?: boolean; className?: string })`
  - In `src/ui/date/date-range-picker.tsx`:
    - `DateRangePicker(props: { startId?: string; endId?: string; startDate: string; endDate: string; onChange: (next: { startDate: string; endDate: string }) => void; onApply?: (next: { startDate: string; endDate: string }) => void; presets?: readonly { label: string; startDate: string; endDate: string }[]; disabled?: boolean })`
  - In `src/ui/reporting/local-time.tsx`:
    - `LocalTime(props: { value: string; mode?: 'relative' | 'exact' })`

- [ ] **Step 1: Write failing unit tests for strict date parsing, presets, stepping, and Chinese relative time (Review Focus #1, #5)**

In `tests/unit/date-utils.test.ts`, add tests:

- `rejects_impossible_calendar_dates_and_non_iso_strings` (`'2026-02-30'`, `'2026-13-01'`, `'abc'` → `null`; `'2026-12-06'` → valid Date)
- `steps_months_and_dates_across_year_and_leap_boundaries` (`stepIsoMonth('2026-01', -1) === '2025-12'`, `stepIsoDate('2024-02-28', 1) === '2024-02-29'`)
- `formats_chinese_relative_timestamps_deterministically` (`30s` → `'刚刚'`, `5m` → `'5 分钟前'`, `yesterday 14:20` → `'昨天 14:20'`)

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/date-utils.test.ts`  
Expected: FAIL (`src/ui/date/date-utils.ts` does not exist).

- [ ] **Step 3: Install `date-fns` & `react-day-picker`, build `Calendar`, `DatePicker`, `DateRangePicker`, and upgrade `LocalTime`**

- Install `date-fns` and `react-day-picker`.
- Implement `src/ui/date/date-utils.ts` and refactor `src/ui/reporting/range.ts`, `src/ui/reporting/project-stats-dashboard.tsx`, `src/ui/workload/workload-dashboard.tsx`, `src/ui/workspace/iteration-rollover-dialog.tsx` to import shared helpers instead of duplicating `stepMonth` / `stepDateIso` / `formatShortWeekRange`.
- Create `src/components/ui/calendar.tsx` wrapping `DayPicker` (`locale={zhCN}`, `weekStartsOn={1}`, styled via `--ws-primary`, `--ws-primary-soft`, `--ws-border`, `--ws-radius-sm`).
- Create `src/ui/date/date-picker.tsx`: renders text `<input type="text" inputMode="numeric" placeholder="YYYY-MM-DD" ... />` (validating via `parseIsoDateStrict` on blur/Enter and rolling back invalid text to last valid value) paired with a trailing `Calendar` icon `PopoverTrigger` opening `Calendar` + preset pills (`今天`, `本周五`, `本月末`, `清除`).
- Create `src/ui/date/date-range-picker.tsx`: renders linked `开始日期` & `结束日期` text inputs with calendar popover using `useMediaQuery('(min-width: 640px)')` to show `numberOfMonths={2}` on desktop and `numberOfMonths={1}` on narrow viewports (aligned to `.stitch/designs/p5-changes-date-range.png`), plus preset shortcuts and `应用` button.
- Wire `DatePicker` into `CreateItemDialog`, `WorkTable` (inline `startDate` & `dueDate`), `ItemDetailEditor`, and `IterationRolloverDialog`; wire `DateRangePicker` into `ChangesFilterBar`.
- Upgrade `src/ui/reporting/local-time.tsx`: keep `useSyncExternalStore` SSR guard so server & first client render match (zero hydration warnings); when `mode === 'relative'`, display `formatRelativeZh(value)` wrapped in `<Tooltip>` showing exact `toLocaleString('zh-CN', ...)` timestamp. Pass `mode="relative"` in `src/ui/item-detail/activity-section.tsx`.

- [ ] **Step 4: Add E2E checks for calendar popover selection and `390×844` single-month non-overflow (Review Focus #1, #2)**

- In `tests/e2e/p3-phase-a.spec.ts` (or `reporting.spec.ts`): open the changes page date-range calendar popover at `390×844`, verify single-month layout and `document.documentElement.scrollWidth <= window.innerWidth`, select a range, and verify URL `from`/`to` updates.
- Run:
  `npm run test:unit -- tests/unit/date-utils.test.ts tests/unit/changes-range.test.ts`  
  `npm run test:e2e -- tests/e2e/p2-pages-style.spec.ts tests/e2e/p3-phase-a.spec.ts tests/e2e/p4-phase-1.spec.ts tests/e2e/reporting.spec.ts tests/e2e/a11y.spec.ts`  
  Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/components/ui/calendar.tsx src/ui/date/ src/ui/reporting/ src/ui/item-detail/ src/ui/workspace/ src/ui/table/work-table.tsx src/ui/workload/workload-dashboard.tsx tests/
git commit -m "feat(p5-c): add dual-mode DatePicker/DateRangePicker, unify frontend date utils, and add relative timestamps"
```

---

### Task 2: `nuqs` 统一 URL 查询状态与搜索防抖同步

**Files:**

- Create: `src/ui/workspace/query-parsers.ts`, `tests/unit/query-parsers.test.ts`
- Modify: `package.json`, `src/app/layout.tsx`, `src/ui/table/toolbar.tsx`, `src/ui/board/board-toolbar.tsx`, `src/ui/item-detail/item-detail-drawer.tsx`, `src/ui/reporting/project-stats-dashboard.tsx`, `src/ui/workload/workload-dashboard.tsx`, `src/ui/my-tasks/my-tasks.tsx`
- Test: `tests/unit/query-parsers.test.ts`, `tests/e2e/{table,board,views-export,p3-phase-a,p3-phase-c,p4-phase-1,p4-phase-2}.spec.ts`

**Interfaces:**

- Consumes: `nuqs` (`createParser`, `parseAsString`, `parseAsBoolean`, `parseAsInteger`, `parseAsStringEnum`, `useQueryState`, `useQueryStates`), `NuqsAdapter` (`nuqs/adapters/next/app`), `viewConfigSchema` (`src/server/views/queries.ts`)
- Produces:
  - In `src/ui/workspace/query-parsers.ts`:
    - `parseAsViewConfig`: JSON + `viewConfigSchema` parser preserving exact `?config=` format
    - `workspaceQueryParsers`: `{ q, config, cursor, item, drawerProject }`
    - `statsQueryParsers`: `{ scope, type, period, month, week, unit, a, filter, cursor, item }`
    - `workloadQueryParsers`: `{ period, month, week, projects, type, status, onlyOverloaded, member, weekIdx, projectId, alert, item, drawerProject }`
    - `myTasksQueryParsers`: `{ project, category, overdue, q, order, item, drawerProject }`

- [ ] **Step 1: Write failing unit tests for `nuqs` query parsers and invalid-value fallback (Review Focus #3)**

In `tests/unit/query-parsers.test.ts`, add tests:

- `round_trips_view_config_and_rejects_corrupted_json` (`parseAsViewConfig.parse('{"invalid":1}') === null`)
- `preserves_exact_legacy_url_parameter_names_for_stats_workload_and_my_tasks`

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/query-parsers.test.ts`  
Expected: FAIL (`src/ui/workspace/query-parsers.ts` does not exist).

- [ ] **Step 3: Install `nuqs`, mount `NuqsAdapter`, implement parsers, and refactor the 6 URL-sync components**

- Install `nuqs` and wrap root `{children}` in `src/app/layout.tsx` with `<NuqsAdapter>`.
- Create `src/ui/workspace/query-parsers.ts` with `shallow: false` server-refresh defaults for filter/scope/period/search transitions and `scroll: false` for `?item=` / `?drawerProject=` drawer transitions.
- Refactor `toolbar.tsx` & `board-toolbar.tsx`:
  - Replace manual `applyConfig` / `submitSearch` `URLSearchParams` code with `useQueryStates(workspaceQueryParsers, { shallow: false })`, always clearing `cursor: null` on filter/search changes;
  - Add 250ms debounced live search syncing that pauses during IME composition (`isComposing`) and keeps explicit Enter submit + inline `X` clear icon button.
- Refactor `item-detail-drawer.tsx`, `project-stats-dashboard.tsx` (removing 60-line `buildStatsHref`), `workload-dashboard.tsx` (removing duplicated `buildWorkloadHref`), and `my-tasks.tsx` (removing `buildFilterUrl`) to use `query-parsers.ts`.

- [ ] **Step 4: Run unit tests and all URL-driven E2E suites**

Run:
`npm run test:unit -- tests/unit/query-parsers.test.ts`  
`npm run test:e2e -- tests/e2e/table.spec.ts tests/e2e/board.spec.ts tests/e2e/views-export.spec.ts tests/e2e/p3-phase-a.spec.ts tests/e2e/p3-phase-c.spec.ts tests/e2e/p4-phase-1.spec.ts tests/e2e/p4-phase-2.spec.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/app/layout.tsx src/ui/ tests/unit/query-parsers.test.ts
git commit -m "feat(p5-c): adopt nuqs for type-safe URL query state and debounced workspace search"
```

---

### Task 3: `react-markdown` + `remark-gfm` 安全 GFM 渲染升级与阶段 C 全量验收

**Files:**

- Modify: `package.json`, `src/ui/item-detail/safe-markdown.tsx`, `src/ui/item-detail/item-detail.css`, `tests/unit/safe-markdown.test.ts`, `tests/e2e/p3-phase-b.spec.ts`
- Test: `tests/unit/safe-markdown.test.ts`, `tests/e2e/p3-phase-b.spec.ts`, `tests/e2e/a11y.spec.ts` + 全量 CI 门禁

**Interfaces:**

- Consumes: `react-markdown`, `remark-gfm`, `lucide-react` (`Copy`, `Check`)
- Produces:
  - `isSafeMarkdownHref(raw: string): boolean` (unchanged strict `http://`/`https://` allowlist exported from `src/ui/item-detail/safe-markdown.tsx`)
  - `SafeMarkdown({ source, className }: { source: string; className?: string }): ReactElement` supporting CommonMark + GFM (tables, strikethrough, task checkboxes, nested lists, autolinks for `http://`/`https://` only) with zero `rehype-raw`, zero `dangerouslySetInnerHTML`, escaped raw HTML/comments protected from GFM autolinks, rejected dangerous links rendered non-clickable, and fenced code blocks wrapped in a container whose copy button sits outside `<pre>`

- [ ] **Step 1: Update `tests/unit/safe-markdown.test.ts` with GFM feature assertions and all security invariants (Review Focus #4)**

In `tests/unit/safe-markdown.test.ts`:

- Keep **100% of security invariants**:
  - `isSafeMarkdownHref` allow/reject matrix unchanged;
  - Raw HTML tags (`<script>`, `<img onerror=...>`, `<span title="...">`, `<data_tag ...>`) and single/multiline HTML comments (`<!-- ... -->`) render as escaped literal text (`&lt;...&gt;`), NEVER executable tags, and URLs inside them are NOT turned into `<a>` links by `remark-gfm`;
  - Rejected links (`javascript:alert(1)`, `data:text/html,<script>`, `[**标签**](javascript:void(...))`) NEVER render an `<a>` tag or `javascript:`/`data:` `href`;
  - Email addresses (`user@example.com`) do NOT become `mailto:` links (`remark-gfm` autolink filtering);
  - Safe `http://`/`https://` links always render `target="_blank" rel="noopener noreferrer"`.
- Update non-security CommonMark/GFM DOM-shape expectations (e.g. `<blockquote><p>引用</p></blockquote>`, standard inter-block whitespace, `language-ts` on `<code>`, external code-block copy header placed outside `<pre>`).
- Add new unit tests:
  - `renders_gfm_tables_task_lists_and_nested_lists`
  - `blocks_mailto_autolinks_and_urls_inside_escaped_html`
  - `renders_code_block_copy_button_outside_pre_element`

- [ ] **Step 2: Run unit test to verify the new GFM & security tests fail on the old regex parser**

Run: `npm run test:unit -- tests/unit/safe-markdown.test.ts`  
Expected: FAIL (old regex parser does not render `<table>` or task checkboxes or code-block copy wrapper).

- [ ] **Step 3: Install `react-markdown` & `remark-gfm` and implement upgraded `src/ui/item-detail/safe-markdown.tsx`**

- Install `react-markdown` and `remark-gfm`.
- Implement `SafeMarkdown` in `src/ui/item-detail/safe-markdown.tsx` (add `'use client'` or place `<CopyCodeButton />` in a small `'use client'` helper so both `ItemDetailEditor` and Vitest `renderToStaticMarkup` work cleanly):
  - Never install or pass `rehype-raw` and never use `dangerouslySetInnerHTML`.
  - Add a focused `remark` plugin (`remarkSafeHtmlAndLinks`) running after `remarkGfm`:
    1. Converts every `html` AST node (raw HTML tags and single/multiline HTML comments parsed by CommonMark) into a literal `text` node so it renders escaped verbatim without executable markup;
    2. Inspects every `link` AST node (`url`): if `!isSafeMarkdownHref(node.url)` (covering `javascript:`, `data:`, `vbscript:`, `mailto:` autolinks from `remark-gfm`, relative/malformed URLs), replaces the link node with non-clickable plain text (emitting zero `<a>` elements).
  - Pre-escape raw tag syntax with underscore names (e.g. `<data_tag ...>`) only if needed so embedded URLs inside raw non-standard HTML tags are not linkified by `remark-gfm`.
  - Pass `urlTransform={(url) => (isSafeMarkdownHref(url) ? url : '')}` as defense-in-depth.
  - Custom `components`:
    - `a`: renders `<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>` only when `href && isSafeMarkdownHref(href)`, else `<span>{children}</span>`.
    - `pre`: wraps `<pre>{children}</pre>` inside `<div className="item-md-code-wrap">` with an external `<div className="item-md-code-bar">` header showing language label and `<CopyCodeButton text={codeText} />` (Client subcomponent using `navigator.clipboard.writeText`), ensuring `<pre>` itself contains ONLY the code text (`drawer.locator('pre').toHaveText('示例代码')` passes untouched!).
    - `table`: wraps `<table>` inside `<div className="item-md-table-scroll">` so wide GFM tables scroll locally without causing page overflow at `390×844`.
- Update `.item-markdown` rules in `src/ui/item-detail/item-detail.css` for crisp GFM tables, task list checkboxes, nested lists, and code-block wrapper header aligned to `.stitch/designs/p5-item-sheet-markdown.png`.

- [ ] **Step 4: Add E2E check for GFM table rendering & code copy button and run full Phase C CI gate**

- In `tests/e2e/p3-phase-b.spec.ts`: verify existing `drawer.locator('pre').toHaveText('示例代码')` still passes, and verify a GFM table + task list renders cleanly inside the detail drawer preview without `390×844` horizontal overflow.
- Run full Phase C CI gate:
  `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`  
  Expected: All unit, integration, all 14 E2E suites (including `a11y.spec.ts`), lint, typecheck, and `next build` (`standalone`) PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/ui/item-detail/safe-markdown.tsx src/ui/item-detail/item-detail.css tests/unit/safe-markdown.test.ts tests/e2e/p3-phase-b.spec.ts
git commit -m "feat(p5-c): upgrade SafeMarkdown to react-markdown + remark-gfm with strict XSS safety and code copy bar"
```
