# P1 Project Workspace Style Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为项目工作台落地「共用横向页头（4 个视图页）+ 单行浮层工具栏与 `<dialog>` 新建弹窗 + 高密度浅色表格与按需行内标题编辑」，把最大横向宽度留给工作项表格并保持全部现有业务规则不变。

**Architecture:** 在 `src/ui/workspace/` 建立零依赖的工作台视觉令牌（固定浅色主题 CSS 变量）、通用浮层原语 `WorkspacePopover`、共用页头 `ProjectHeader` 与新建工作项 `<dialog>` 弹窗 `CreateItemDialog`，接入 `page.tsx`、`stats/page.tsx` 和 `changes/page.tsx`。表格页把平铺的视图／筛选／分组／排序／列设置拆入单行 `TableToolbar`（各浮层显式「应用」写入 URL，放弃则丢弃草稿），同时在 `WorkTable` 中落地上下文批量条、归档返回条、点击 `✎` 原地改标题与按状态语义着色的轻量控件。

**Tech Stack:** Next.js 16 App Router、React 19、TypeScript 5.9、原生 CSS 自定义属性、原生 `<dialog>` 与 `<details>`、Vitest、Playwright（不新增第三方 UI 或样式库依赖）。

**Spec:** [2026-11-30-p1-project-workspace-style-design.md](../specs/2026-11-30-p1-project-workspace-style-design.md)

## Global Constraints

- 方案 A（横向导航），不加侧栏，不展示未实现的树形、甘特等占位入口。
- 仅覆盖项目共用页头（表格、看板、成员统计、变更记录 4 页）、表格工具栏与表格样式、看板精简工具栏的新建衔接；不重做统计／变更正文区，不重做设置、详情、管理或登录页。
- 不改变任何后端工作项规则、权限、统计口径、查询逻辑、数据库迁移或 API／MCP。
- 固定浅色主题，使用统一 CSS 变量替代工作台内的 `Canvas`/`CanvasText` 系统色；状态标签按三类固定语义（`unstarted` 灰、`started` 蓝、`completed` 绿）映射底色并始终显示完整文字。
- 零外部 UI 依赖；窄屏不产生整页横向滚动（外层用 `overflow-x: clip` 而非 `overflow-x: hidden`，避免破坏 `position: sticky` 冻结标题列），仅表格容器与看板列区横向滚动。
- 现有测试命令：`npm run test:unit -- <文件>`、`npm run test:integration -- <文件>`、`npm run test:e2e -- <文件>`；全量门禁为 `npm run lint && npm run typecheck && npm run test:unit && npm run test:integration && npm run build && npm run test:e2e`。
- 仅提交当前任务列出的文件，不修改未追踪文件或无关文档。

## Review Focus

- **浮层未应用草稿泄漏或污染 URL／保存视图／CSV：** 在筛选、分组、排序或列设置浮层中修改选项后按 `Esc` 或点击外部关闭（不点「应用」），URL 不变、重新打开浮层恢复已生效配置，且此时保存视图或导出 CSV 仅反映已生效的 URL 配置（任务 2）。
- **范围选择器键盘浏览误触跳转与历史迭代真折叠：** 用键盘在页头范围选择器中浏览选项不触发意外跳转，按回车或点击才提交；历史归档迭代默认折叠在 `<details>` 内且展开后可切换；`成员统计` 页头切至待办池跳转待办池表格（任务 1）。
- **390px 窄屏整页横向溢出与冻结列失效：** 窄屏下 `document.documentElement.scrollWidth <= window.innerWidth`，工具栏换行且打开浮层不超出视口右边界，仅表格容器滚动，冻结标题列保持 `position: sticky` 与不透明白色底（任务 3、任务 4）。
- **归档模式与看板新建入口一致性：** 历史归档迭代与已归档列表均隐藏「新建工作项」；在「已归档」列表切到看板会清掉 `archived=1` 并恢复「新建工作项」；从「更多」进入已归档列表后顶部直接显示「返回当前工作项」条，无需再次展开「更多」（任务 2、任务 3）。
- **标题行内编辑 `Esc` 取消与并发冲突恢复：** 点 `✎` 原地展开标题输入框，按 `Esc` 取消回到链接且不发请求；提交过时版本产生冲突时展示 `role="alert"` 提示，不静默覆盖也不卡死编辑态（任务 3）。

---

## 文件结构与职责

- `src/ui/workspace/workspace.css`：工作台固定浅色主题令牌（`--ws-*`）、共用页头、页签、单行工具栏、浮层、`<dialog>` 弹窗及上下文操作条样式。
- `src/ui/workspace/model.ts`：纯函数模型（迭代日期格式、有效筛选维度计数、四页范围切换重定向 URL 解析），便于 Vitest 单测。
- `src/ui/workspace/popover.tsx`：零依赖浮层原语 `WorkspacePopover`（触发按钮＋计数徽标、`Esc`／外部点击关闭并回调 `onDismiss`、焦点归还与视口边界防溢出）。
- `src/ui/workspace/project-header.tsx`：共用项目页头 `ProjectHeader`（顶部导航、项目标题与代号、可折叠历史迭代的自定义范围浮层、日期／归档标记、权限控制的项目设置、4 个页签及当前态）。
- `src/ui/workspace/create-item-dialog.tsx`：表格与看板共用的原生 `<dialog>` 新建工作项弹窗 `CreateItemDialog`。
- `src/ui/table/toolbar.tsx`：单行表格工具栏 `TableToolbar`（视图／搜索／筛选／分组／排序／更多［列设置、CSV、已归档］浮层与右侧新建按钮）。
- `src/ui/table/saved-views.tsx`：适配嵌入 `视图` 浮层的视图切换与管理区。
- `src/ui/table/config.tsx`：保留共享中文标签常量（`columnLabels`、`typeLabels`、`priorityLabels`），移除旧的整页平铺配置表单。
- `src/ui/table/work-table.tsx` & `src/ui/table/table.css`：高密度浅色表格、点击 `✎` 原地改标题、语义色状态控件、按需出现的批量迁移条与归档返回条、不透明白底冻结标题列。
- `src/ui/board/board.tsx` & `src/ui/board/board.css`：看板精简工具栏（泳道开关＋状态筛选提示＋右侧 `CreateItemDialog`）与浅色视觉令牌对齐。
- `src/app/projects/[projectId]/{view-actions.ts,page.tsx,stats/page.tsx,changes/page.tsx}`：接入共用页头、四页范围跳转、新工具栏与看板新建弹窗。

---

### Task 1: 工作台视觉令牌、纯函数模型与四页共用 `<ProjectHeader>`

**Files:**

- Create: `src/ui/workspace/workspace.css`
- Create: `src/ui/workspace/model.ts`
- Create: `src/ui/workspace/popover.tsx`
- Create: `src/ui/workspace/project-header.tsx`
- Modify: `src/app/projects/[projectId]/view-actions.ts:1-53`
- Modify: `src/app/projects/[projectId]/page.tsx:1-101`
- Modify: `src/app/projects/[projectId]/stats/page.tsx:1-51`
- Modify: `src/app/projects/[projectId]/changes/page.tsx:1-74`
- Test: `tests/unit/workspace-header.test.ts`
- Test: `tests/e2e/reporting.spec.ts`

**Interfaces:**

- Consumes: `ProjectRef`, `requireProject` (`src/server/projects/access.ts`); `Iteration`, `Scope` (`src/server/work-items/types.ts`, `src/server/contracts.ts`); `Filters`, `ViewConfig` (`src/server/views/queries.ts`); `setScopeAction` (`src/app/projects/[projectId]/view-actions.ts`).
- Produces:
  - `WorkspaceTab = 'table' | 'board' | 'stats' | 'changes'` (`src/ui/workspace/model.ts`)
  - `ScopeRedirectQuery = { q?: string; view?: string; override?: ViewConfig; swimlanes?: boolean; type?: string; from?: string; to?: string }` (`src/ui/workspace/model.ts`)
  - `formatIterationRange(iteration: Pick<Iteration, 'startsOn' | 'endsOn'>): string` (`src/ui/workspace/model.ts`)
  - `countActiveFilters(filters: Filters): number` (`src/ui/workspace/model.ts`)
  - `resolveScopeRedirect(tab: WorkspaceTab, projectId: Id, scopeValue: string, preserved?: ScopeRedirectQuery): string` (`src/ui/workspace/model.ts`)
  - `WorkspacePopover(props: WorkspacePopoverProps)` (`src/ui/workspace/popover.tsx`)，其中 `WorkspacePopoverProps = { label: ReactNode; ariaLabel?: string; badge?: number; align?: 'left' | 'right'; panelClassName?: string; onDismiss?: () => void; children: (close: () => void) => ReactNode }`
  - `ProjectHeader(props: ProjectHeaderProps)` (`src/ui/workspace/project-header.tsx`)，其中 `ProjectHeaderProps = { project: ProjectRef; scope: Scope; iterations: Iteration[]; activeTab: WorkspaceTab; admin: boolean; tabHrefs: { table: string; board: string; stats?: string; changes: string }; switchScope: (form: FormData) => Promise<void> }`；页头 `<h1>` 同时包含项目名称与项目代号徽标（如 `产品研发` + `DEV`），范围浮层触发按钮展示当前范围名（`待办池` 或迭代名）

- [ ] **Step 1: 编写纯函数单测 `tests/unit/workspace-header.test.ts` 与四页共用页头 E2E 断言**

在 `tests/unit/workspace-header.test.ts` 编写断言：

- `formatIterationRange({ startsOn: '2026-11-01', endsOn: '2026-11-10' })` 返回 `'2026-11-01 ~ 2026-11-10'`；
- `countActiveFilters({})` 返回 `0`，`countActiveFilters({ statusIds: ['a', 'b'], types: ['task'] })` 返回 `2`（按非空筛选维度计数）；
- `resolveScopeRedirect('stats', pid, 'backlog', { type: 'task' })` 返回 `/projects/${pid}?scope=backlog`；`resolveScopeRedirect('stats', pid, iterId, { type: 'defect' })` 返回 `/projects/${pid}/stats?scope=${iterId}&type=defect`；`resolveScopeRedirect('changes', pid, 'backlog', { from, to, type: 'all' })` 保留 `from/to/type` 且不含 `cursor`；`resolveScopeRedirect('board', pid, iterId, { q: 'abc', swimlanes: true })` 保留 `tab=board&lanes=1&q=abc` 且清除 `archived`。

在 `tests/e2e/reporting.spec.ts` 补充覆盖：

- 在迭代内检查 4 个页签（`表格`、`看板`、`成员统计`、`变更记录`）均渲染同一共用页头，当前页签带 `aria-current="page"`，且页头显示迭代日期范围 `2026-10-01 ~ 2026-10-10`；
- 普通成员账号不显示「项目设置」链接，项目管理员显示「项目设置」链接；
- 打开页头范围浮层，验证历史归档迭代默认折叠在 `<details>`（「历史迭代」）内，键盘浏览选项不会触发跳转，展开历史迭代并按回车／点击可切换并显示「已归档」标识；
- 在 `成员统计` 页头将范围切换至「待办池」后直接跳转到待办池表格（`/projects/:id?scope=backlog`），而直连 `/projects/:id/stats?scope=backlog` 仍展示「待办池不提供成员统计」提示。

- [ ] **Step 2: 运行新增测试确认红灯**

Run: `npm run test:unit -- tests/unit/workspace-header.test.ts && npm run test:e2e -- tests/e2e/reporting.spec.ts`
Expected: FAIL（`src/ui/workspace/model.ts` 尚不存在，且 `stats`/`changes` 页缺少共用页头与范围浮层）。

- [ ] **Step 3: 实现 `workspace.css`、`model.ts`、`popover.tsx` 与 `project-header.tsx`**

- `src/ui/workspace/workspace.css`：在 `.ws-page` 作用域下固定 `color-scheme: light`，定义浅灰页面底（`--ws-bg: #f5f6f8`）、纯白表面（`--ws-surface: #ffffff`）、细分隔线（`--ws-border: #e2e5ec`）、正文／次要文字、主蓝（`--ws-primary: #2563eb`）、焦点环与三类状态语义色变量（`unstarted` 灰、`started` 蓝、`completed` 绿），外层使用 `overflow-x: clip`。编写共用页头、页签当前态（字重 + 蓝色文字 + 底部 2px 下划线）、浮层容器（最大宽 `min(var(--ws-popover-width, 21rem), calc(100vw - 1.5rem))` 防窄屏溢出）、`<dialog>` 弹窗及上下文条样式。
- `src/ui/workspace/model.ts`：实现上述 3 个纯函数与 `WorkspaceTab`、`ScopeRedirectQuery` 类型。
- `src/ui/workspace/popover.tsx`：实现客户端组件 `WorkspacePopover`，点击触发按钮切换开关，支持 `Escape` 关闭并恢复焦点到触发按钮、点击外部收起，这两种关闭均触发 `onDismiss?.()`；传入 `children(close)` 供内部显式关闭（不触发 `onDismiss`）。
- `src/ui/workspace/project-header.tsx`：实现共用页头，顶部左侧为「我的项目」链接、项目名与代号徽标、基于 `WorkspacePopover` 的自定义范围选择器（内部 `<form action={switchScope}>`，列出「待办池」、未归档迭代，以及用 `<details>` 折叠的「历史迭代」按钮项，每个选项为 `<button type="submit" name="scope" value="...">`），旁侧显示迭代日期范围与归档标识；右侧按 `admin` 显示「项目设置」；下方 `<nav aria-label="项目视图">` 渲染 4 个页签（`tabHrefs.stats` 缺失时不渲染「成员统计」），当前页签设置 `aria-current="page"`。

- [ ] **Step 4: 更新 `view-actions.ts` 并将 `<ProjectHeader>` 接入 4 个视图路由**

- 修改 `src/app/projects/[projectId]/view-actions.ts`：将 `Location.tab` 扩展为 `WorkspaceTab`（含可选 `type/from/to`），`setScopeAction` 使用 `resolveScopeRedirect` 重定向（支持从 `stats` 切待办池跳转待办池表格、在 `changes`/`stats`/`table`/`board` 切迭代保持当前页签）。
- 修改 `src/app/projects/[projectId]/page.tsx`、`src/app/projects/[projectId]/stats/page.tsx`、`src/app/projects/[projectId]/changes/page.tsx`：均用 `<div className="ws-page">` 包裹并挂载 `<ProjectHeader>`；在 `stats/page.tsx` 和 `changes/page.tsx` 补上与 `page.tsx` 相同的 `admin` 布尔查询和完整 `tabHrefs`（含 `board` 链接）。`stats` 和 `changes` 正文区保持原有内容与逻辑不动。

- [ ] **Step 5: 验证通过并提交**

Run: `npm run test:unit -- tests/unit/workspace-header.test.ts && npm run test:e2e -- tests/e2e/reporting.spec.ts && npm run typecheck`
Expected: 全部 PASS，无 TypeScript 错误。

```bash
git add src/ui/workspace/ src/app/projects/[projectId]/view-actions.ts src/app/projects/[projectId]/page.tsx src/app/projects/[projectId]/stats/page.tsx src/app/projects/[projectId]/changes/page.tsx tests/unit/workspace-header.test.ts tests/e2e/reporting.spec.ts
git commit -m "feat(ui): add shared project workspace header and collapsible scope selector"
```

---

### Task 2: 单行表格工具栏（显式应用浮层＋「更多」菜单＋归档提示条）与共用 `<dialog>` 新建弹窗（表格＋看板）

**Files:**

- Create: `src/ui/workspace/create-item-dialog.tsx`
- Create: `src/ui/table/toolbar.tsx`
- Modify: `src/ui/table/config.tsx:1-77`
- Modify: `src/ui/table/saved-views.tsx:1-24`
- Modify: `src/ui/table/work-table.tsx:85-92`（仅移除原 `.work-table-ops` 中重复的「已归档／当前工作项」链接，避免与 `更多` 菜单及归档提示条产生双链接冲突）
- Modify: `src/ui/board/board.tsx:1-74`
- Modify: `src/ui/board/board.css:1-9`
- Modify: `src/app/projects/[projectId]/page.tsx:1-101`
- Test: `tests/e2e/views-export.spec.ts`
- Test: `tests/e2e/board.spec.ts`

**Interfaces:**

- Consumes: `WorkspacePopover` (`src/ui/workspace/popover.tsx`); `countActiveFilters` (`src/ui/workspace/model.ts`); `SavedView` (`src/server/views/preferences.ts`); `ColumnKey`, `Filters`, `GroupKey`, `ViewConfig` (`src/server/views/queries.ts`); `Status` (`src/server/work-items/types.ts`); `ProjectMember` (`src/server/projects/access.ts`); `addItem` (`src/app/projects/[projectId]/actions.ts`).
- Produces:
  - `CreateItemDialog(props: { statuses: Status[]; createAction: (form: FormData) => Promise<void> })` (`src/ui/workspace/create-item-dialog.tsx`)
  - `TableToolbar(props: TableToolbarProps)` (`src/ui/table/toolbar.tsx`)，其中 `TableToolbarProps = { path: string; scopeValue: string; config: ViewConfig; search: string; href: string; exportHref: string; archived: boolean; canCreate: boolean; views: SavedView[]; selectedView?: SavedView; admin: boolean; statuses: Status[]; members: ProjectMember[]; createView: (form: FormData) => Promise<void>; updateView: (form: FormData) => Promise<void>; removeView: (form: FormData) => Promise<void>; createItem: (form: FormData) => Promise<void> }`
  - `columnLabels`, `typeLabels`, `priorityLabels` 保持从 `src/ui/table/config.tsx` 导出，不破坏下游引用。

- [ ] **Step 1: 更新 `tests/e2e/views-export.spec.ts` 与 `tests/e2e/board.spec.ts` 覆盖新工具栏、浮层放弃草稿与 `<dialog>` 新建**

在 `tests/e2e/views-export.spec.ts` 更新并新增断言：

- 通过点击工具栏 `视图` 浮层按钮完成个人／团队视图创建、切换、编辑与删除，保留原有权限隔离与失效导出 404 断言；
- 通过工具栏独立搜索框（回车或点「搜索」）过滤，通过 `更多` 菜单打开「导出 CSV」链接验证跨页全量导出；
- **新增 Review Focus 断言：** 打开 `筛选` 浮层勾选某项后按 `Esc`（不点「应用」），验证 URL 无变化、`筛选` 按钮不显示生效计数、重新打开浮层勾选状态已重置，且此时保存的视图与导出的 CSV 均不含该未应用筛选。

在 `tests/e2e/board.spec.ts` 更新并新增断言：

- 通过工具栏 `筛选` 浮层勾选状态与类型并点击浮层内「应用」生效；
- 通过 `更多` 菜单进入「已归档」，再切到「看板」，验证 `archived` 被清除且看板精简工具栏右侧显示 `新建工作项` 按钮；
- 点击看板右侧 `新建工作项` 按钮打开 `<dialog>` 弹窗（验证「新建标题」「初始状态」字段可见，按 `Esc` 可关闭），在历史归档迭代下验证 `新建工作项` 按钮隐藏；保留全部原有跨列拖拽、切回表格筛选保持与成员统计断言。

- [ ] **Step 2: 运行 E2E 确认红灯**

Run: `npm run test:e2e -- tests/e2e/views-export.spec.ts tests/e2e/board.spec.ts`
Expected: FAIL（单行工具栏浮层、「更多」菜单与 `<dialog>` 弹窗尚未实现）。

- [ ] **Step 3: 实现 `CreateItemDialog`、`TableToolbar` 并调整 `SavedViews`、`config.tsx`、`Board` 与 `page.tsx`**

- `src/ui/workspace/create-item-dialog.tsx`：客户端组件，渲染触发按钮 `<button type="button" className="ws-btn ws-btn-primary">新建工作项</button>` 与原生 `<dialog>`（调用 `showModal()` 打开，支持 `Esc`／点「取消」关闭并恢复焦点）；表单提交到 `createAction`，保留 `新建标题`（`name="title"`, `required`, `maxLength={240}`）与 `初始状态`（`name="statusId"`, 默认选项＋启用状态）。
- `src/ui/table/saved-views.tsx`：精简样式使其适合在 `视图` 浮层内紧凑渲染，保持原有切换／创建／更新／删除表单与权限规则。
- `src/ui/table/config.tsx`：保留 `columnLabels`、`typeLabels`、`priorityLabels` 导出（移除旧的整页平铺 `TableConfig`）。
- `src/ui/table/toolbar.tsx`：客户端组件 `TableToolbar`（单行 `.ws-toolbar`，窄屏换行）：
  - 左侧：`视图` 浮层（内嵌 `SavedViews`）、独立搜索 `<form>`（`input[name="q"]`＋「搜索」按钮，提交只改 URL `q` 并清 `cursor`）、`筛选` 浮层（带 `countActiveFilters(config.filters)` 徽标，草稿含状态／负责人含未分配／类型／优先级多选＋「应用」「清空」「取消」）、`分组` 浮层（带 `config.groupBy.length` 徽标，最多三级＋`↑`/`↓` 按钮＋「应用」「取消」）、`排序` 浮层（带 `config.sort.length` 徽标，升／降序、`优先`、移除、添加字段＋「应用」「取消」）、`更多` 浮层（`align="right"`，含「列设置」［冻结标题列、`←`/`→`/隐藏/显示＋「应用」］、「导出 CSV」链接、「已归档」入口链接）；
  - 每次 `onDismiss`（`Esc` 或点击外部）重置该浮层的本地草稿回当前已生效 `config`，仅点击「应用」才调用 `router.push` 更新 URL `config`（清 `cursor`）并关闭浮层；
  - 右侧：`canCreate` 为真时渲染 `<CreateItemDialog>`；
  - 当 `archived` 为真时，在工具栏下方渲染归档模式提示条（`role="region" aria-label="归档模式"`，标明当前处于已归档列表并提供醒目的「返回当前工作项」链接），并同步移除 `src/ui/table/work-table.tsx` 中原有的重复「已归档」链接。
- `src/ui/board/board.tsx` & `src/ui/board/board.css`：为 `Board` 补充可选 `createButton?: ReactNode` prop，渲染与表格对齐的看板精简工具栏（左侧泳道开关＋状态筛选忽略提示，右侧 `createButton`）；把 `board.css` 中的 `Canvas`/`CanvasText` 替换为 `--ws-*` 浅色令牌。
- `src/app/projects/[projectId]/page.tsx`：移除原位于标签下方的平铺新建表单、旧 `SavedViews`、孤立 `导出 CSV` 链接和旧 `TableConfig`，改为：表格页渲染 `TableToolbar`（`canCreate={!selected?.archivedAt && !archived}`），看板页向 `Board` 传入 `{!selected?.archivedAt && <CreateItemDialog .../>}`。

- [ ] **Step 4: 验证通过并提交**

Run: `npm run test:e2e -- tests/e2e/views-export.spec.ts tests/e2e/board.spec.ts && npm run typecheck`
Expected: 两份 E2E 与 `typecheck` 全部 PASS。

```bash
git add src/ui/workspace/create-item-dialog.tsx src/ui/table/toolbar.tsx src/ui/table/saved-views.tsx src/ui/table/config.tsx src/ui/table/work-table.tsx src/ui/board/board.tsx src/ui/board/board.css src/app/projects/[projectId]/page.tsx tests/e2e/views-export.spec.ts tests/e2e/board.spec.ts
git commit -m "feat(ui): ship workspace toolbar popovers and shared create-item dialog"
```

---

### Task 3: 高密度浅色表格、点击 `✎` 原地改标题与按需批量操作条

**Files:**

- Modify: `src/ui/table/work-table.tsx:1-102`
- Modify: `src/ui/table/table.css:1-13`
- Test: `tests/e2e/table.spec.ts`

**Interfaces:**

- Consumes: `WorkTable` 既有 `Props` 签名不变（`project, scope, statuses, members, iterations, config, result, archived, href, mutate`），视觉令牌来自 `src/ui/workspace/workspace.css`。
- Produces:
  - 标题单元格默认仅显示标题 `<Link>` + `<button type="button" aria-label={`编辑标题 ${short}`}>`（点击后原地切换为输入框 `aria-label={`标题输入 ${short}`}` + `保存` + `取消`）；
  - 状态控件带 `data-status-category={row.statusCategory}` 属性，映射三类语义标签色；
  - 批量迁移条仅在 `!archived && picked.length > 0` 时渲染（`role="region" aria-label="批量操作"`），含「取消选择」。

- [ ] **Step 1: 更新 `tests/e2e/table.spec.ts` 覆盖新表格交互与 Review Focus 场景**

在 `tests/e2e/table.spec.ts` 中调整并新增断言：

- 适配新页头标题结构（匹配项目名与代号）；通过 `分组` 浮层配置三级分组并用 `↑` 调序、点击「应用」；通过 `更多` → 列设置勾选「冻结标题列」并点击「应用」；验证冻结标题列 `position: sticky` 且计算背景色为不透明纯白（`rgb(255, 255, 255)`）；
- 验证默认标题列**不**常驻标题输入框；点击 `编辑标题 BOARD-1` 后出现输入框，按 `Esc` 取消恢复链接且不发请求；再次点开改标题并按 `Enter`（或点「保存」）成功更新并展示 `role="status"` 提示；
- 验证并发冲突（测试后端直接先 `editItem` 递增 `version` 后再在页面提交标题编辑）展示 `role="alert"` 冲突提示且不覆盖新标题；
- 验证未勾选行时「迁移选中项」不可见（批量条不占位）；勾选 `选中 BOARD-1` 后批量迁移条出现，支持「取消选择」收起及正常批量迁移；
- 验证归档后通过 `更多` 进入「已归档」，顶部直接出现「返回当前工作项」条，恢复后再点返回回到正常表格；验证状态控件带 `data-status-category` 且完整显示状态文字。

- [ ] **Step 2: 运行 `tests/e2e/table.spec.ts` 确认红灯**

Run: `npm run test:e2e -- tests/e2e/table.spec.ts`
Expected: FAIL（`WorkTable` 仍常驻标题输入框与批量条，且未应用浅色白底与状态语义色样式）。

- [ ] **Step 3: 改造 `src/ui/table/work-table.tsx` 与 `src/ui/table/table.css`**

- `src/ui/table/work-table.tsx`：
  - 将批量迁移条改为按需渲染：仅当 `!archived && options.length > 0 && picked.length > 0` 时渲染 `.ws-bulk-bar`（`role="region" aria-label="批量操作"`，含 `已选 N 项`、`迁移到` 下拉、`迁移选中项` 按钮、`取消选择` 按钮）。
  - 标题单元格维护 `editingId: Id | null` 状态：默认仅展示 `<Link>` + 轻量编辑按钮（`aria-label={`编辑标题 ${short}`}`，悬停及 `:focus-visible` 清晰可见）；编辑态渲染原地 `<form>`（`input[name="title"]` `autoFocus`，`Enter` 提交、`Esc` 退出编辑，`保存` / `取消` 按钮），提交成功关闭编辑态，失败保留错误提示并允许重试或取消。
  - 状态下拉与归档态状态文本添加 `data-status-category={row.statusCategory}` 属性，确保状态文字始终显示且由语义色着色。
- `src/ui/table/table.css`：
  - 全面切换为 `--ws-*` 浅色令牌，打造白底卡片式表格（细横分隔线、柔和行悬停、清晰的组标题条与三级左缩进线、悬停／聚焦显框的轻量单元格控件）；
  - `.work-table .work-table-pinned` 使用不透明 `background: var(--ws-surface)`（含表头和行悬停态覆盖）与右侧细阴影，避免横向滚动时透底；
  - 保证键盘 `:focus-visible` 轮廓清晰可见。

- [ ] **Step 4: 验证通过并提交**

Run: `npm run test:e2e -- tests/e2e/table.spec.ts && npm run typecheck`
Expected: PASS。

```bash
git add src/ui/table/work-table.tsx src/ui/table/table.css tests/e2e/table.spec.ts
git commit -m "feat(ui): style compact workspace table with inline title edit and contextual bars"
```

---

### Task 4: 全量验收（更新 `release.spec.ts`＋新增窄屏与视觉验收 E2E＋全套门禁）

**Files:**

- Modify: `tests/e2e/release.spec.ts:1-121`
- Create: `tests/e2e/workspace-style.spec.ts`

**Interfaces:**

- Consumes: Task 1–3 完成的 `ProjectHeader`、`TableToolbar`、`CreateItemDialog`、`WorkTable`、`Board`。
- Produces: 覆盖全部 P1 验收标准（含 1280px 桌面宽度、390px 窄屏无横向溢出、浮层视口内展示、冻结标题列滚动验证、待办池／普通迭代／历史迭代＋管理员／普通成员权限矩阵）的独立 E2E 套件。

- [ ] **Step 1: 更新 `tests/e2e/release.spec.ts` 路径并编写 `tests/e2e/workspace-style.spec.ts`**

- `tests/e2e/release.spec.ts`：仅更新范围切换（打开页头范围浮层并点击目标迭代）、分组／筛选（打开对应工具栏浮层并点击「应用」）和导出 CSV（展开「更多」读取链接）的 UI 操作路径，**不削弱任何原有 P0 业务、并发、权限或 MCP 验收断言**。
- `tests/e2e/workspace-style.spec.ts`：编写端到端样式与布局验收用例：
  1. **桌面 1280×800**：验证工作项表格区域占满主内容区无侧栏挤压（表格容器宽 ≥ 视口宽 85%），4 个页签来回切换共用页头连贯存在；
  2. **窄屏 390×844**：验证整页无横向溢出（`document.documentElement.scrollWidth <= window.innerWidth`），工具栏换行且打开 `筛选` 和 `更多` 浮层时其右边界不超出 `window.innerWidth`，表格容器可横向滚动（`scrollWidth > clientWidth`），开启冻结标题列后滚动表格容器时标题单元格 `left` 保持固定；
  3. **入口权限矩阵**：用待办池、普通迭代（校验日期范围）、历史归档迭代（校验「已归档」标识且无「新建工作项」），以及项目管理员与普通成员双账号验证「项目设置」「成员统计」「团队视图保存」权限显隐。

- [ ] **Step 2: 运行新增与更新的 E2E 验证**

Run: `npm run test:e2e -- tests/e2e/workspace-style.spec.ts tests/e2e/release.spec.ts`
Expected: PASS（如发现窄屏浮层溢出或微调样式问题，在对应 CSS 文件中做最小修复后重跑直至全绿）。

- [ ] **Step 3: 运行全仓完整质量门禁**

Run: `npm run lint && npm run typecheck && npm run test:unit && npm run test:integration && npm run build && npm run test:e2e`
Expected: 全部命令退出码为 `0`，0 lint 错误、0 类型错误、全部单元／集成／E2E 测试通过。

- [ ] **Step 4: 提交**

```bash
git add tests/e2e/release.spec.ts tests/e2e/workspace-style.spec.ts
git commit -m "test(e2e): verify p1 workspace layout, narrow viewport, and full acceptance"
```
