# P2 App Pages Style Unification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按 Stitch 定稿蓝图统一剩余 9 个 P0 裸页面（登录、改密、我的项目、工作项详情、成员统计正文、变更记录正文、项目设置、AI 只读令牌、工作区管理）的浅色工作台视觉样式，同时零改动后端规则并保持全部测试通过。

**Architecture:** 在 `src/ui/shell/` 建立基于 P1 `--ws-*` 令牌的零依赖共用壳层样式（`app-shell.css`）与全局顶栏组件（`app-topbar.tsx`），再按页面职责拆分为 `src/ui/item-detail/item-detail.css`、`src/ui/reporting/{summary.ts,reporting.css}` 与 `src/ui/management/management.css`。每个页面均包裹在 `.ws-page` 中确保固定浅色主题与统一焦点环；工作项详情页使用 CSS Grid + `<form style="display: contents">` 在不嵌套 `<form>` 的前提下将保存表单覆盖左右两栏，报表页通过纯函数从现有 `report.members` 派生汇总卡片。

**Tech Stack:** Next.js 16 App Router、React 19、TypeScript 5.9、原生 CSS 自定义属性、Vitest、Playwright（零新增第三方 UI 或样式框架）。

**Spec:** [2026-12-03-p2-app-pages-style-design.md](../specs/2026-12-03-p2-app-pages-style-design.md)（参考 Stitch 蓝图 `.stitch/DESIGN.md` 与 `.stitch/designs/*.{html,png}`）

## Global Constraints

- 零外部 UI 组件库或 CSS 框架；严禁修改 `src/server/**`、`db/**` 或 `src/app/api/**` 中的任何业务逻辑、数据库查询或接口契约。
- 所有 P2 页面根容器均使用 `.ws-page` 并导入 `@/ui/workspace/workspace.css`，继承固定浅色主题（`color-scheme: light`、`--ws-bg: #f5f6f8`、`--ws-surface: #ffffff`、`--ws-primary: #2563eb`、`--ws-border: #e2e5ec`、`--ws-radius-sm: 6px`、`--ws-radius-md: 8px`）。
- 严禁在页面中添加后端未实现的占位入口或伪数据（不加自助注册、社交登录、头像上传、工时估计、PR 链接、全局搜索栏或版权页脚）。
- 保持所有现有 E2E 无障碍定位器不变：`getByLabel('登录名')`、`getByLabel('密码或临时凭据')`、`getByLabel('新密码')`、`getByTestId('temporary-credential')`、成员统计精确 `rowheader` 名称（装饰首字圆标必须 `aria-hidden="true"`）、工作项详情 `<h1>` 包含 `{code}-{number} · {title}`、项目设置成员项保留 `<li>` 且文本包含 `{displayName} · {roleLabel}`、统计与变更表格保持包裹在 `.ws-scroll-x` 内。
- 窄屏（`390×844`）下所有 9 个路由均不得出现整页横向滚动（`document.documentElement.scrollWidth <= window.innerWidth`）；宽表格仅在 `.ws-scroll-x` 内部横向滚动，长凭据／令牌文本在卡片内自动折行（`overflow-wrap: anywhere`）。
- 全量验收门禁：`npm run lint && npm run typecheck && npm run test:unit && npm run test:integration && npm run build && npm run test:e2e`。
- 每个任务仅 `git add` 与提交该任务列出的文件，不误提交 `.stitch/` 或无关未追踪文件。

## Review Focus

- **详情页双栏单表单提交与禁止嵌套 `<form>`：** 在 `/projects/[projectId]/items/[itemId]` 同时修改左栏「标题」「详情描述」和右栏「状态」「优先级」「截止日期」并点击「保存工作项」，全部字段在同一次提交中持久化；点击「归档工作项」仅触发归档且页面 DOM 中不存在嵌套 `<form>`（Task 2）。
- **已归档工作项且原状态已停用时的恢复表单：** 打开原状态已停用的已归档工作项详情页，页面展示琥珀色归档横幅、只读描述与必选的「恢复后状态」下拉框，选择启用状态点击「恢复工作项」可正常恢复（Task 2）。
- **成员统计精确 `rowheader` 名称与零工作项边界：** 装饰首字徽章标记 `aria-hidden="true"`，使 `getByRole('rowheader', { name: '统计负责人', exact: true })`、`历史成员（已退出）`、`未分配` 保持精确匹配；当迭代内总事项为 `0` 时汇总卡与表格展示 `0` / `—` 且进度条宽 `0%`，无 `NaN%`（Task 3）。
- **390px 窄屏全路由无整页横向溢出：** 全部 9 个 P2 路由在 `390×844` 视口下满足 `scrollWidth <= innerWidth`，双栏布局自动单栏堆叠、表单换行、宽表仅在 `.ws-scroll-x` 内滚动（Tasks 1–4）。
- **长凭据／只读令牌与错误提示防溢出：** `/admin` 发放的临时凭据（`data-testid="temporary-credential"`）与 `/settings/tokens` 签发的只读令牌在窄屏 `.app-secret-box` 中正常断行不撑破容器；登录错误、详情冲突、设置冲突与变更记录非法时间区间均以高对比 `role="alert"` 展示（Tasks 1–4）。

---

## 文件结构与职责

- `src/ui/shell/app-shell.css`：P2 共用壳层样式（全局顶栏 `.app-topbar`、子页返回栏 `.app-subbar`、认证居中卡 `.app-auth-shell`、定宽容器 `.app-container`、卡片 `.app-card`、表单控件 `.app-input`/`.app-select`/`.app-textarea`/`.app-inline-form`、状态与角色徽章 `.app-chip*`、通用表格 `.app-table`、一次性凭据框 `.app-secret-box` 及响应断点）。
- `src/ui/shell/app-topbar.tsx`：`/projects` 与 `/admin` 共用的全局顶栏组件 `AppTopBar`（几何图标 + 标题 + 右侧操作槽）。
- `src/ui/item-detail/item-detail.css`：工作项详情页双栏网格（含 `.item-detail-form { display: contents; }`）、标题输入强调态、只读范围块、归档横幅与窄屏单栏堆叠样式。
- `src/ui/reporting/summary.ts`：成员统计纯函数（`summarizeMemberStats`、`formatCompletionRate`、`changeCategoryTone`），供服务端页面与 Vitest 单测共用。
- `src/ui/reporting/reporting.css`：成员统计（筛选条、3 列 KPI 汇总卡、主从双栏、进度条、装饰首字徽章、分段明细切换）与变更记录（筛选卡、完整摘要子集缩进、事件审计表与语义徽章）样式。
- `src/ui/management/management.css`：我的项目 2 列卡片网格、项目设置（迭代／状态／成员三卡片与行内编辑条）、AI 只读令牌页与工作区管理页样式。
- `src/app/{login,change-password,projects,admin}/**` 与 `src/app/projects/[projectId]/{items/[itemId],stats,changes,settings}/**`：各路由 JSX 结构接入上述样式与组件。
- `tests/unit/reporting-summary.test.ts` 与 `tests/e2e/p2-pages-style.spec.ts`：新增单测与 P2 全路由视觉/布局/边界 E2E 测试。

---

### Task 1: 共用应用壳层、身份认证页（`/login`、`/change-password`）与我的项目（`/projects`）

**Files:**

- Create: `src/ui/shell/app-shell.css`
- Create: `src/ui/shell/app-topbar.tsx`
- Create: `src/ui/management/management.css`
- Modify: `src/app/login/page.tsx:1-9`
- Modify: `src/app/login/forms.tsx:1-23`
- Modify: `src/app/change-password/page.tsx:1-13`
- Modify: `src/app/projects/page.tsx:1-15`
- Test: `tests/e2e/access.spec.ts`
- Test: `tests/e2e/p2-pages-style.spec.ts`

**Interfaces:**

- Consumes: `workspace.css`（`.ws-page`、`--ws-*`、`.ws-btn`、`.ws-btn-primary`、`.ws-alert`）；`signIn`、`changePasswordAction`、`signOut`（`src/app/auth-actions.ts`）；`listVisibleProjects`（`src/server/projects/access.ts`）；`canAdministerWorkspace`（`src/server/accounts/admin.ts`）。
- Produces:
  - `AppTopBar(props: { title: string; actions: ReactNode })`（`src/ui/shell/app-topbar.tsx`）：渲染 `.app-topbar`，左侧为几何四宫格 SVG 标识（`aria-hidden="true"`）与标题文本（`<span>` 或 `<a>`），右侧为 `.app-topbar-actions`。
  - `src/ui/shell/app-shell.css`：供 Tasks 2–4 直接复用的全部 `.app-*` 基础样式类（`.app-subbar`、`.app-container`、`.app-card`、`.app-card-header`、`.app-card-body`、`.app-card-footer`、`.app-field`、`.app-label`、`.app-input`、`.app-select`、`.app-textarea`、`.app-inline-form`、`.app-btn-danger`、`.app-chip` 及语义变体、`.app-table`、`.app-status-banner`、`.app-secret-box`）。

- [ ] **Step 1: 编写 Task 1 E2E 断言 `tests/e2e/p2-pages-style.spec.ts`（登录、改密与我的项目）**

创建 `tests/e2e/p2-pages-style.spec.ts`，使用独立 `withTestDatabase` + `startTestWeb` 套件覆盖：

- `/login` 在 `1280×800` 与 `390×844` 下渲染 `.ws-page` 与 `.app-auth-card`（桌面卡片宽 `<= 440px`），提交错误密码展示高对比 `role="alert"`，密码可见性切换按钮（`aria-label="切换密码可见性"`）可切换 `input[name="password"]` 的 `type` 为 `text`/`password`，且窄屏无整页横向溢出；
- 临时凭据登录后跳转到 `/change-password`，展示 `.app-auth-card`、新密码表单与「退出登录」按钮，窄屏无整页横向溢出；
- 普通成员与工作区管理员访问 `/projects`：展示 `.app-topbar` 与 `.projects-grid` 项目卡片（含项目代号与名称链接），工作区管理员可见「工作区管理」入口而普通成员不可见，无项目成员可见空状态提示「暂无项目。请联系管理员。」；窄屏 `390×844` 下无整页横向溢出。

- [ ] **Step 2: 运行测试确认红灯**

Run: `npm run test:e2e -- tests/e2e/p2-pages-style.spec.ts`
Expected: FAIL（`.app-auth-card`、`.app-topbar`、`.projects-grid` 与密码可见性按钮尚未实现）。

- [ ] **Step 3: 实现 `app-shell.css`、`app-topbar.tsx`、`management.css`（项目网格部分）并改造登录／改密／我的项目页**

- `src/ui/shell/app-shell.css`：编写全部 `.app-*` 共用壳层、卡片、表单、表格、徽章、状态提示与一次性凭据框样式，严格引用 `workspace.css` 的 `--ws-*` 变量；`<= 640px` 断点压缩外边距并确保所有表单控件 `min-width: 0; max-width: 100%`。
- `src/ui/shell/app-topbar.tsx`：导出 `AppTopBar`，左侧渲染蓝色圆角几何四宫格图标与 `title`，右侧渲染 `actions`。
- `src/ui/management/management.css`：编写 `.projects-grid`（桌面 2 列 `repeat(2, minmax(0, 1fr))`、窄屏 1 列）、`.project-card`（顶部 3px 钴蓝细强调条、代号徽标、标题与「进入工作台 →」）、`.projects-empty` 与 `.projects-footnote`。
- `src/app/login/forms.tsx`：美化 `SignInForm` 与 `ChangePasswordForm` 的表单结构（`.app-field` + `.app-label` + `.app-input` + 满宽 `.ws-btn.ws-btn-primary` + `.ws-alert`）；为 `SignInForm` 密码框添加轻量可见性切换 `<button type="button" aria-label="切换密码可见性">`，确保 `<label>` 与输入框通过 `htmlFor`/`id` 关联且不改变 `登录名`、`密码或临时凭据`、`新密码`、`登录`、`保存密码` 的无障碍名称。
- `src/app/login/page.tsx` 与 `src/app/change-password/page.tsx`：包裹 `<div className="ws-page app-auth-shell">`，在 `.app-auth-card` 内展示品牌标识、`<h1>`、副标题、表单与温和引导文案（改密页底部放次级「退出登录」表单）。
- `src/app/projects/page.tsx`：包裹 `<div className="ws-page">`，顶部挂载 `<AppTopBar title="团队项目管理" ...>`（含管理员「工作区管理」与「退出登录」），主区 `.app-container` 渲染 `<h1>我的项目</h1>`、数量副标题、`<ul className="projects-grid">` 项目卡片列表（每个 `<li>` 含 `<Link>` 展示代号徽标、项目名称与「进入工作台 →」）或空状态卡片，工作区管理员底部显示管理引导文案。

- [ ] **Step 4: 运行单元测试与 E2E 验证通过**

Run: `npm run typecheck && npm run test:e2e -- tests/e2e/access.spec.ts tests/e2e/p2-pages-style.spec.ts`
Expected: 全部 PASS，无 TypeScript 错误。

- [ ] **Step 5: 提交 Task 1**

```bash
git add src/ui/shell/app-shell.css src/ui/shell/app-topbar.tsx src/ui/management/management.css src/app/login/page.tsx src/app/login/forms.tsx src/app/change-password/page.tsx src/app/projects/page.tsx tests/e2e/p2-pages-style.spec.ts
git commit -m "feat(ui): style login, change-password, and projects home with shared app shell"
```

---

### Task 2: 工作项详情页（`/projects/[projectId]/items/[itemId]`）

**Files:**

- Create: `src/ui/item-detail/item-detail.css`
- Modify: `src/app/projects/[projectId]/items/[itemId]/page.tsx:1-53`
- Test: `tests/e2e/p2-pages-style.spec.ts`
- Test: `tests/e2e/release.spec.ts`

**Interfaces:**

- Consumes: `workspace.css`（`.ws-page`、`.ws-status-pill`、`.ws-badge-archived`、`.ws-btn`、`.ws-btn-primary`、`.ws-alert`）；`app-shell.css`（`.app-subbar`、`.app-container-wide`、`.app-card`、`.app-field`、`.app-input`、`.app-select`、`.app-textarea`）；`saveItem`、`changeArchive`（`src/app/projects/[projectId]/actions.ts`）。
- Produces:
  - `src/ui/item-detail/item-detail.css`：双栏详情网格（`.item-detail-grid`、`.item-detail-form` 使用 `display: contents`、`.item-detail-main`、`.item-detail-props`、`.item-detail-archive`、`.item-archived-banner`、`.item-readonly-desc` 及 `<= 900px` 单栏断点）。

- [ ] **Step 1: 在 `tests/e2e/p2-pages-style.spec.ts` 补充工作项详情页 E2E 断言**

追加测试覆盖 Review Focus 1、2、4、5：

- 活跃工作项详情页：验证 `<h1>` 包含 `{CODE}-{N} · {title}`，DOM 中不存在嵌套 `<form>`（`page.locator('form form')` 计数为 `0`），同时修改左栏「标题」「详情描述」与右栏「状态」「优先级」「截止日期」后点击「保存工作项」，刷新后全部 5 项修改均持久化；
- 并发冲突态：后端先递增版本再提交保存，页面展示 `role="alert"` 冲突横幅；
- 归档与停用状态恢复态：点击「归档工作项」后展示归档提示条与只读描述；在后端停用该工作项原状态后刷新，页面展示必选「恢复后状态」下拉框，选择启用状态点击「恢复工作项」后回到可编辑状态；
- `390×844` 窄屏下活跃态与归档态均无整页横向溢出。

- [ ] **Step 2: 运行新增测试确认红灯**

Run: `npm run test:e2e -- tests/e2e/p2-pages-style.spec.ts`
Expected: FAIL（`.item-detail-grid`、`.item-archived-banner` 样式壳层尚未落地）。

- [ ] **Step 3: 实现 `src/ui/item-detail/item-detail.css` 并重构 `src/app/projects/[projectId]/items/[itemId]/page.tsx`**

- `src/ui/item-detail/item-detail.css`：桌面端 `.item-detail-grid` 为 `grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: start;`，`.item-detail-form { display: contents; }` 使左栏主编辑卡片（`grid-column: 1; grid-row: 1 / span 2`）与右栏属性卡片（`grid-column: 2; grid-row: 1`）共属同一 `<form>`，而独立归档 `<form>` 卡片占据 `grid-column: 2; grid-row: 2`；`<= 900px` 切换单栏按「主内容 → 属性 → 归档」顺序堆叠。
- `src/app/projects/[projectId]/items/[itemId]/page.tsx`：
  - 外层包裹 `<div className="ws-page">`，顶部渲染 `.app-subbar`：左侧为返回链接 `← 返回{scopeLabel}` 与项目代号面包屑，右侧展示版本徽标 `版本 v{item.version}`；
  - 主容器 `.app-container-wide` 内渲染紧凑页眉 `<h1>{project.code}-{item.number} · {item.title}</h1>`（同时展示 `.ws-status-pill[data-category={stage?.category}]`）与错误 `.ws-alert`；
  - 活跃态按 `.item-detail-grid` 组织左栏编辑卡（`标题`、`详情描述` 宽敞纯文本 `<textarea>`、底部提示与唯一蓝色主按钮 `保存工作项`）、右栏 `工作项属性` 卡（`状态`、`负责人`、`类型`、`优先级`、`截止日期` 及只读 `所属范围`）和右栏下方独立 `归档操作` 卡（`归档工作项`）；
  - 归档态渲染琥珀色 `.item-archived-banner`、左侧只读详情描述卡与右侧恢复卡（若 `!stage?.enabled` 则展示必选 `恢复后状态` 下拉，配 `恢复工作项` 按钮）。

- [ ] **Step 4: 运行详情与发布验收 E2E 确认通过**

Run: `npm run typecheck && npm run test:e2e -- tests/e2e/p2-pages-style.spec.ts tests/e2e/release.spec.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 提交 Task 2**

```bash
git add src/ui/item-detail/item-detail.css src/app/projects/[projectId]/items/[itemId]/page.tsx tests/e2e/p2-pages-style.spec.ts
git commit -m "feat(ui): style work item detail page with two-column layout and archive view"
```

---

### Task 3: 报表正文区 — 成员统计（`/stats`）与变更记录（`/changes`）

**Files:**

- Create: `src/ui/reporting/summary.ts`
- Create: `src/ui/reporting/reporting.css`
- Modify: `src/app/projects/[projectId]/stats/page.tsx:1-66`
- Modify: `src/app/projects/[projectId]/changes/page.tsx:1-94`
- Test: `tests/unit/reporting-summary.test.ts`
- Test: `tests/e2e/reporting.spec.ts`
- Test: `tests/e2e/workspace-style.spec.ts`
- Test: `tests/e2e/p2-pages-style.spec.ts`

**Interfaces:**

- Consumes: `ProjectHeader`（`src/ui/workspace/project-header.tsx`）；`workspace.css`（`.ws-page`、`.ws-main`、`.ws-scroll-x`、`.ws-status-pill`、`.ws-alert`）；`app-shell.css`；`MemberRow`、`ChangeCategory`（`src/server/reporting/types.ts`）；`listStatuses`（`src/server/work-items/settings.ts`）。
- Produces:
  - `MemberSummary = { total: number; completed: number; rate: number | null; ratePercent: number }`（`src/ui/reporting/summary.ts`）
  - `summarizeMemberStats(members: Pick<MemberRow, 'total' | 'completed'>[]): MemberSummary`（`src/ui/reporting/summary.ts`）
  - `formatCompletionRate(rate: number | null): string`（`src/ui/reporting/summary.ts`）
  - `changeCategoryTone(category: ChangeCategory | 'created_completed' | 'other'): 'primary' | 'success' | 'warn' | 'danger' | 'muted'`（`src/ui/reporting/summary.ts`）

- [ ] **Step 1: 编写单测 `tests/unit/reporting-summary.test.ts` 与报表样式 E2E 断言**

在 `tests/unit/reporting-summary.test.ts` 断言：

- `summarizeMemberStats([])` 返回 `{ total: 0, completed: 0, rate: null, ratePercent: 0 }`；
- `summarizeMemberStats([{ total: 8, completed: 6 }, { total: 4, completed: 3 }])` 返回 `{ total: 12, completed: 9, rate: 0.75, ratePercent: 75 }`；
- `formatCompletionRate(null)` 返回 `'—'`，`formatCompletionRate(0.625)` 返回 `'62.5%'`，`formatCompletionRate(1)` 返回 `'100%'`；
- `changeCategoryTone('completed')` 返回 `'success'`、`changeCategoryTone('archived')` 返回 `'danger'`、`changeCategoryTone('moved_in')` 返回 `'primary'`、`changeCategoryTone('created')` 返回 `'muted'`。

在 `tests/e2e/p2-pages-style.spec.ts` 追加断言：

- `/stats`：验证 3 张汇总卡（统计事项总数、已完成事项、整体完成率，无 `NaN`）、空迭代时显示 `0` / `—`、选中成员后右侧明细卡显示 `全部` / `已完成` 切换链接与带 `data-category` 的语义状态胶囊，且精确 `rowheader` 匹配不被装饰首字徽章破坏；`/stats?scope=backlog` 渲染 `.ws-page` 居中提示卡；
- `/changes`：验证筛选卡、「完整摘要」表中 `新建即完成` 子集标记、「事件来源」表语义变更徽章与非法时间区间 `role="alert"`；
- `390×844` 下 `/stats`、`/stats?scope=backlog`、`/changes` 均无整页横向溢出且宽表保留在 `.ws-scroll-x` 内。

- [ ] **Step 2: 运行新增测试确认红灯**

Run: `npm run test:unit -- tests/unit/reporting-summary.test.ts && npm run test:e2e -- tests/e2e/p2-pages-style.spec.ts`
Expected: FAIL（`src/ui/reporting/summary.ts` 与 `reporting.css` 尚不存在）。

- [ ] **Step 3: 实现 `summary.ts`、`reporting.css` 并改造 `stats/page.tsx` 与 `changes/page.tsx`**

- `src/ui/reporting/summary.ts`：实现上述 3 个纯函数；`ratePercent` 限制在 `0..100` 区间。
- `src/ui/reporting/reporting.css`：编写筛选条卡片（`.report-filter-bar`）、3 列 KPI 汇总条（`.report-kpi-grid`）、主从双栏（`.report-split` 桌面 `minmax(0, 1.35fr) minmax(300px, 1fr)`、窄屏单栏）、完成率进度条（`.report-progress` / `.report-progress-fill`）、装饰首字圆标（`.report-avatar`）、成员选中行高亮（`tr[data-selected="true"]`）、分段切换（`.report-segment`）、明细项列表（`.report-detail-list`）以及变更记录摘要缩进（`tr[data-subset="true"]`）与审计快照单元格样式。
- `src/app/projects/[projectId]/stats/page.tsx`：
  - 待办池分支包裹 `<div className="ws-page app-auth-shell">` + `.app-card` 保留 `<h1>待办池不提供成员统计，请选择一个迭代。</h1>` 与 `返回待办池` 链接；
  - 迭代分支补充 `listStatuses(actor, projectId)`（加入现有 `Promise.all`）以映射状态名称与 `category`；渲染筛选条卡片（`统计类型` + `应用` + 口径说明）、3 列 KPI 卡片、`.report-split` 主从双栏：左侧卡片内保留 `.ws-scroll-x` 成员表（`<th scope="row">` 内装饰首字圆标严格带 `aria-hidden="true"`，保持 `rowheader` 无障碍名称与原先一字不差），右侧卡片在选中成员时展示分段 `全部` / `已完成` 链接、明细工作项链接 + `.ws-status-pill` 与 `下一页明细`，未选中成员时展示轻量引导空态。
- `src/app/projects/[projectId]/changes/page.tsx`：
  - 保留 `ProjectHeader`；正文依次渲染 `.report-filter-bar` 筛选表单卡、非法区间 `.ws-alert`、「完整摘要」`.app-card`（`.ws-scroll-x` 内表格，`created_completed` 行加 `data-subset="true"` 缩进）与「事件来源」`.app-card`（`.ws-scroll-x` 内表格，变更列带语义 `.app-chip`，工作项列带链接，底部带 `下一页事件`）。

- [ ] **Step 4: 运行单测与报表 E2E 确认通过**

Run: `npm run typecheck && npm run test:unit -- tests/unit/reporting-summary.test.ts && npm run test:e2e -- tests/e2e/reporting.spec.ts tests/e2e/workspace-style.spec.ts tests/e2e/p2-pages-style.spec.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 提交 Task 3**

```bash
git add src/ui/reporting/summary.ts src/ui/reporting/reporting.css src/app/projects/[projectId]/stats/page.tsx src/app/projects/[projectId]/changes/page.tsx tests/unit/reporting-summary.test.ts tests/e2e/p2-pages-style.spec.ts
git commit -m "feat(ui): style member stats and changes reporting pages"
```

---

### Task 4: 项目设置（`/settings`）、AI 只读令牌（`/settings/tokens`）与工作区管理（`/admin`）及全量门禁验收

**Files:**

- Modify: `src/ui/management/management.css`
- Modify: `src/app/projects/[projectId]/settings/page.tsx:1-62`
- Modify: `src/app/projects/[projectId]/settings/tokens/page.tsx:1-28`
- Modify: `src/app/projects/[projectId]/settings/tokens/form.tsx:1-21`
- Modify: `src/app/admin/page.tsx:1-46`
- Modify: `src/app/admin/form.tsx:1-14`
- Test: `tests/e2e/access.spec.ts`
- Test: `tests/e2e/p2-pages-style.spec.ts`

**Interfaces:**

- Consumes: `workspace.css`；`app-shell.css`（`.app-subbar`、`.app-container`、`.app-card`、`.app-inline-form`、`.app-chip*`、`.app-table`、`.app-secret-box`、`.app-status-banner`）；`AppTopBar`（`src/ui/shell/app-topbar.tsx`）；现有 Server Actions（`changeSettings`、`issueProjectToken`、`revokeProjectToken`、`administerWorkspace`、`signOut`）。
- Produces:
  - 完整 `src/ui/management/management.css`（覆盖项目卡片、设置三区卡片行内编辑条、状态行排序/启停操作组、成员列表、令牌页与工作区管理页）。

- [ ] **Step 1: 在 `tests/e2e/p2-pages-style.spec.ts` 补充设置、令牌与工作区管理 E2E 断言**

追加测试覆盖 Review Focus 4、5：

- `/projects/[projectId]/settings`：验证返回子顶栏与「管理 AI 只读令牌」链接、三张卡片（`迭代`、`状态`、`成员`），执行新建迭代、归档迭代与状态改名正常生效；`390×844` 无整页横向溢出；
- `/projects/[projectId]/settings/tokens`：验证签发只读令牌后 `.app-secret-box` 显示一次性密钥且窄屏不产生横向溢出，点击「隐藏」收起密钥，点击「撤销令牌」后状态更新为「已撤销」；
- `/admin`：验证 `.app-topbar`、「账户」与「项目」两张卡片，发放临时凭据后 `data-testid="temporary-credential"` 位于 `.app-secret-box` 且在 `390×844` 窄屏下无整页横向溢出。

- [ ] **Step 2: 运行新增测试确认红灯**

Run: `npm run test:e2e -- tests/e2e/p2-pages-style.spec.ts`
Expected: FAIL（`/settings`、`/settings/tokens`、`/admin` 尚未接入 `.ws-page` 与 `.mgmt-*` 样式）。

- [ ] **Step 3: 完善 `management.css` 并改造 `settings/page.tsx`、`tokens/{page,form}.tsx` 与 `admin/{page,form}.tsx`**

- `src/ui/management/management.css`：补充 `.mgmt-stack`（分区卡片间距 `20px`）、`.mgmt-create-strip`（雾白底行内新建表单栏，窄屏自动换行）、`.mgmt-list`（无圆点分隔列表）、`.mgmt-row`（左右对齐弹性行，窄屏自动换行）、`.mgmt-row-muted`（已停用/已归档弱化样式）、`.mgmt-actions`（紧凑按钮组）。
- `src/app/projects/[projectId]/settings/page.tsx`：
  - 外层 `<div className="ws-page">`，顶部 `.app-subbar` 含 `← 返回项目`、`<h1>{project.name} · 项目设置</h1>` + 代号徽标与右侧 `管理 AI 只读令牌` 按钮；
  - 冲突提示使用 `.ws-alert`；
  - 「迭代」「状态」「成员」分别渲染为 `.app-card`；其中「成员」保留 `<ul className="mgmt-list">` 与 `<li>`，且每个 `<li>` 文本保留 `{m.displayName} · {m.active ? (m.role === 'admin' ? '项目管理员' : '成员') : '已退出'}`（`·` 可弱化样式但保留在 DOM 文本中，确保 `tests/e2e/access.spec.ts` 的 `hasText: '共同管理员 · 项目管理员'` 精确通过）。
- `src/app/projects/[projectId]/settings/tokens/page.tsx` & `form.tsx`：
  - 外层 `<div className="ws-page">`，顶部 `.app-subbar` 含 `← 返回项目设置` 与 `<h1>{project.code} · AI 只读令牌</h1>`；
  - 安全交付提示使用琥珀色提示条，签发表单渲染在 `.app-card` 中，一次性密钥渲染在 `.app-secret-box`（`overflow-wrap: anywhere`）配「隐藏」按钮；令牌审计表包裹在 `.ws-scroll-x` 中，撤销按钮采用 `.ws-btn.app-btn-danger`。
- `src/app/admin/page.tsx` & `form.tsx`：
  - 外层 `<div className="ws-page">`，顶部挂载 `<AppTopBar title="工作区管理" ...>`（右侧「我的项目」与「退出登录」），主容器保留 `<h1>工作区管理</h1>`；
  - `AdminForm` 支持可选 `className` 与 `variant?: 'primary' | 'default' | 'danger'` 以便创建表单使用 `.ws-btn-primary`、停用按钮使用 `.app-btn-danger`，`state.credential` 使用 `.app-secret-box` 并保留 `data-testid="temporary-credential"` 与 `role="status"`；
  - 「账户」与「项目」各自渲染为 `.app-card`，顶部为 `.mgmt-create-strip`，下方为 `.mgmt-list` 行项（含 `工作区管理员`、`待设置密码`、`已停用` 徽标与行内补位管理员表单）。

- [ ] **Step 4: 运行全量验证门禁**

Run: `npm run lint && npm run typecheck && npm run test:unit && npm run test:integration && npm run build && npm run test:e2e`
Expected: Lint、Typecheck、全部 Unit、Integration、Next.js Production Build 与全部 Playwright E2E 测试 100% PASS。

- [ ] **Step 5: 提交 Task 4**

```bash
git add src/ui/management/management.css src/app/projects/[projectId]/settings/page.tsx src/app/projects/[projectId]/settings/tokens/page.tsx src/app/projects/[projectId]/settings/tokens/form.tsx src/app/admin/page.tsx src/app/admin/form.tsx tests/e2e/p2-pages-style.spec.ts
git commit -m "feat(ui): style project settings, ai tokens, and workspace admin pages"
```
