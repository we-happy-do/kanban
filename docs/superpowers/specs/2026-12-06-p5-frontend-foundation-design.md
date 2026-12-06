# P5 · 前端底座现代化与核心交互深度升级设计

日期：2026-12-06  
基线：P0–P4 全部交付后的 `dev` 分支（迁移至 `010_workload_capacity.sql`，10 个全局 CSS 文件约 6,977 行，13 套 Playwright E2E 套件）  
视觉基线：严格沿用 [`Team Kanban Light Workspace`](../../../.stitch/DESIGN.md)（Design System `assets/13940144440345971718`）固定浅色工作台视觉体系与 `--ws-*` 令牌  
视觉蓝图：4 张 Stitch 桌面端设计稿（项目 `projects/17780597292398902685`，见 [`.stitch/metadata.json`](../../../.stitch/metadata.json) 中 `p5-table-workspace` / `p5-board-workspace` / `p5-item-sheet-markdown` / `p5-changes-date-range`）

---

## 1. 背景、目标与取舍（Intent & Why）

P0–P4 已经跑通了约 10 人研发团队的项目管理、协作流程、父子拆解、自定义字段、项目度量统计与跨项目人力总览的完整业务闭环，但在进入 P5 及更长期的演进前，前端层已经暴露出明显的**「造轮子税」**与**视觉精致度瓶颈**：

1. **CSS 与样式维护熵增**：10 个未分层全局 CSS 文件已累积约 **6,977 行**（`workspace.css` 1,013 行、`reporting.css` 1,004 行、`workload.css` 1,431 行、`item-detail.css` 907 行等），因为跨大文件维护类名成本高，[toolbar.tsx](../../../src/ui/table/toolbar.tsx)（158 行）与 [create-item-dialog.tsx](../../../src/ui/workspace/create-item-dialog.tsx)（70 行）已退回手写内联 `CSSProperties` 对象。
2. **浮层、抽屉与菜单多头手造**：[popover.tsx](../../../src/ui/workspace/popover.tsx) 仅做水平夹逼且无 Portal/上下翻转；[board.tsx](../../../src/ui/board/board.tsx) 的 `ColumnHeaderMenu` 重复手写外部点击关闭且缺方向键导航；[item-detail-drawer.tsx](../../../src/ui/item-detail/item-detail-drawer.tsx) 缺少 Focus Trap；5 个业务弹窗各自维护原生 `<dialog>` 样板。
3. **视觉细节与高频控件割裂**：全站仅 3 处手写 `<svg>`（顶栏标识与登录页密码显隐），其余大量使用跨平台渲染不一致的 Unicode（`⠿`、`▾`、`⋯`、`×`、`↗`、`↑`、`↓`）与文字操作按钮；[DESIGN.md](../../../.stitch/DESIGN.md) 约定的 `Inter` 字体尚未加载；5 处分散的内联提示条/手写固定 Toast 导致页面跳动；高频工作台的状态、优先级、负责人与日期仍大量依赖观感粗糙的浏览器原生 `<select>` / `<input type="date">` / `title` 提示。
4. **重复前端样板与未用尽的能力**：看板拖拽未启用 `@dnd-kit/core` 自带的 `<DragOverlay>`，清单/状态/列序仍依赖「上移/下移」按钮；前端日期步进与 `URLSearchParams` 拼接在 6+ 个组件间反复复制粘贴（P4-2 `workload-dashboard.tsx` 又复制了一份 `stepMonth`/`stepDateIso`/`buildHref`）。

### Goals（P5 达成目标）

在不引入重型 UI 组件库（AntD / MUI / Chakra）或运行时样式框架的前提下，分 **3 个独立可验收的垂直里程碑（阶段 A / B / C）** 完成前端底座升级与核心交互换血：

- **阶段 A（底座接入、CSS 分层与视觉跃升）**：修订 `AGENTS.md` 边界；通过 `@layer legacy` 统一接管 10 个既有 CSS 并启用完整 **Tailwind CSS v4**（含 Preflight）与 **`shadcn/ui`（Base UI `@base-ui/react` 底座）**；落地离线 `Inter` 字体、`lucide-react` 全站图标、`sonner` 全局轻提示、看板 `<DragOverlay>` 与 `@axe-core/playwright` 自动无障碍扫描门禁。
- **阶段 B（共享外壳重构、核心高频下拉换血与拖拽排序）**：以 `shadcn/ui` 统一替换共享 `WorkspacePopover`、`ItemDetailDrawer`（补 Focus Trap）、看板列菜单、6 个业务弹窗与全站悬浮 `Tooltip`；将高频工作台的状态/优先级/类型/负责人/父项选择器深度升级为带状态色点、成员首字圆标与中文搜索的 `Select` / `Combobox`（同步更新对应 E2E 交互）；引入 `@dnd-kit/sortable` 替代清单/状态/列序/自定义字段「上移/下移」按钮。
- **阶段 C（日历与相对时间、URL 状态收敛与 GFM Markdown 增强）**：引入 `date-fns` v4 + `react-day-picker` v9 打造可键入 `YYYY-MM-DD` 且带快捷日历弹层的 `DatePicker` / `DateRangePicker` 与中文相对时间；引入 `nuqs` 统一工具栏、报表与抽屉的 URL 参数同步；引入 `react-markdown` + `remark-gfm`（带安全契约兼容层）升级工作项描述为完整 GFM 渲染。

### Non-Goals（明确不做）

- **零数据库迁移与后端契约变更**：不新增 `db/migrations/*.sql`，不修改任何后端业务逻辑、权限边界、统计口径、`/api/v1/*` 或 `/api/mcp` 响应格式。
- **不引入重型框架**：继续禁止 Ant Design、MUI、Chakra UI、Arco、Semi、Tiptap/Lexical 富文本编辑器、Framer Motion/GSAP、Redux/Zustand/TanStack Query、Prisma/TypeORM。
- **不做深色模式切换**：全站继续保持 `DESIGN.md` 固定浅色主题（Token 命名天然预留未来扩展，但不新增主题切换器与深色设计稿）。
- **不推倒重写稳定低频页面的整体布局**：`/login`、`/change-password`、`/projects`、`/admin`、`/settings`、`/settings/tokens` 的整体卡片与列表骨架保持不变，仅在阶段 A 接入统一图标与字体、阶段 B 升级公共弹窗/提示。
- **不引入 `@js-temporal/polyfill`**：服务端 [timezone.ts](../../../src/server/reporting/timezone.ts) 维持现有已充分测试的零依赖实现。
- **不引入 `@tanstack/react-table` / `@tanstack/react-virtual`**：表格的排序、筛选、分组与游标分页仍在服务端 PostgreSQL 执行，本轮不重写 [work-table.tsx](../../../src/ui/table/work-table.tsx) 渲染引擎。

### Anti-Goals（绝不可破坏的底线）

- **杜绝双色板与视觉撕裂**：所有 Tailwind 与 `shadcn/ui` 组件颜色、圆角、阴影必须严格由 `--ws-*` 令牌单一驱动，新旧页面肉眼呈现同一产品家族感。
- **100% 离线/内网可用**：`Inter` 字体与所有静态资源必须通过 `@fontsource-variable/inter` 或本地静态文件打包进 Next.js `standalone` 镜像，严禁请求 Google Fonts 或任何外部 CDN。
- **严禁引入 XSS 或弱化 Markdown 安全红线**：`react-markdown` 禁止启用 `rehype-raw` 或 `dangerouslySetInnerHTML`，仅允许 `http://` / `https://` 绝对链接（含屏蔽 `mailto:` 自动链接），原始 HTML 标签与注释必须按转义原文渲染且不被误解析为可执行节点或链接。
- **严禁破坏窄屏零横向溢出**：桌面端 `1280×800` 与窄屏 `390×844` 下所有页面（含打开抽屉/弹窗/浮层态）均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- **严禁破坏领域安全与可访问性底线**：不弱化服务端写操作鉴权与事务锁，不降低键盘可达性；错误提示（表单校验、并发版本冲突、流转拒绝、权限错误）严禁仅用会自动消失的 Toast 替代，必须保留页内持久可见的 `role="alert"`。

---

## 2. 路线方案对比（Approaches）

| 方案                                                                               | 做法                                                                                                                                                                                                                                                                                                                                                                       | 取舍                                                                                                                                                                                                       |
| :--------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **方案 2：`@layer legacy` 全量接管 + Base UI 底座 + 核心高频下拉深度换血（已选）** | 启用完整 `@import "tailwindcss";`（含 Preflight），将现有 10 个旧 CSS 统一收口到全局入口的 `@layer legacy`，使 Tailwind 工具类天然高于旧样式；`shadcn/ui` 采用 `@base-ui/react` 底座；阶段 B 将高频工作台（表格单元格、批量条、看板卡片、新建弹窗、详情抽屉、我的工作台）的原生 `<select>` 一并升级为带状态色点与成员头像的 `Select` / `Combobox`，同步升级对应 E2E 交互。 | 长期架构最干净：新旧混写无优先级打架，核心工作台视觉一致性拉满，一次根治旧 CSS 膨胀；代价是阶段 A 需系统回归 Preflight 对旧页面与 Markdown 的影响，阶段 B 需同步改造约 30+ 处 E2E `.selectOption()` 断言。 |
| 方案 1：无全局 Preflight 隔离 + Base UI + 保留全部原生 `<select>`（未选）          | Tailwind v4 仅导入 `theme` + `utilities`（不注全局 Preflight），旧 CSS 不做 `@layer` 收口，所有既有 `<select>` 保持原生标签以零改 E2E。                                                                                                                                                                                                                                    | 短期回归成本最低，但未分层旧 CSS 优先级高于 Tailwind utilities，长期在旧组件上追加工具类容易踩优先级坑，且工作台状态/优先级弹出面板仍停留在操作系统原生样式。                                              |
| 方案 3：Radix 底座保守渐进路线（未选）                                             | 共存机制与不改原生 `<select>` 同方案 1，底层选 Radix UI，且暂不处理 Markdown 替换。                                                                                                                                                                                                                                                                                        | Radix 历史教程最多，但需维护分散的 `@radix-ui/react-*` 子包，且缺少原语内置的 `Combobox`（需额外拼装 `cmdk`），面向 React 19 的长期整洁度不如 Base UI。                                                    |

---

## 3. 全局架构与约束（Architecture & Constraints）

### 3.1 `AGENTS.md` 规范修订（阶段 A 同步提交）

沿用 P4 放开 `echarts/core` 的先例，将 [AGENTS.md](../../../AGENTS.md) 中「零外部 UI/样式框架」条款修订为：

- **样式与 UI 底座边界**：采用 **Tailwind CSS v4**（`@tailwindcss/postcss`）与 **`shadcn/ui`（`@base-ui/react` 底座，组件源码归属 `src/components/ui/`）**，严格沿用 `--ws-*` 浅色视觉令牌为唯一色板来源；**禁止引入带预设视觉体系的通用组件库**（如 Ant Design、MUI、Chakra UI、Arco、Semi）或运行时 CSS-in-JS 库。
- **新旧样式红线**：既有 10 个 `src/ui/**/*.css` 文件统一在 `src/app/globals.css` 以 `@layer legacy` 导入，**禁止在组件/页面 TSX 中新增或保留零散全局 CSS 导入**；新页面与重构组件优先使用 Tailwind v4 工具类与 `src/components/ui/` 原语，禁止新增百行内联 `CSSProperties` 样式对象。
- **允许的原子工具包**：图标 `lucide-react`、轻提示 `sonner`、拖拽 `@dnd-kit/{core,sortable,utilities}`、图表 `echarts/core + SVGRenderer`、日历/日期 `react-day-picker` + `date-fns`、URL 状态 `nuqs`、安全 Markdown `react-markdown` + `remark-gfm`、离线字体 `@fontsource-variable/inter`、无障碍测试 `@axe-core/playwright`（devDep）。

### 3.2 Tailwind v4 与 10 个既有 CSS 的 `@layer legacy` 分层机制

1. **统一全局入口（`src/app/globals.css`）**：
   - 在 [src/app/layout.tsx](../../../src/app/layout.tsx) 顶部唯一引入 `@fontsource-variable/inter` 与 `./globals.css`。
   - **清理全部 38 处分散 CSS 导入**：移除 `src/app/**` 与 `src/ui/**` 中对 10 个 `.css` 文件的直接 `import`，防止同一文件既被分层又被未分层重复导入导致优先级失控。
   - 在 `src/app/globals.css` 顶部显式声明级联层顺序：
     ```css
     @layer theme, base, legacy, components, utilities;
     @import 'tailwindcss';
     @import 'tw-animate-css';

     @import '../ui/workspace/workspace.css' layer(legacy);
     @import '../ui/shell/app-shell.css' layer(legacy);
     @import '../ui/table/table.css' layer(legacy);
     @import '../ui/board/board.css' layer(legacy);
     @import '../ui/item-detail/item-detail.css' layer(legacy);
     @import '../ui/reporting/reporting.css' layer(legacy);
     @import '../ui/management/management.css' layer(legacy);
     @import '../ui/my-tasks/my-tasks.css' layer(legacy);
     @import '../ui/charts/charts.css' layer(legacy);
     @import '../ui/workload/workload.css' layer(legacy);
     ```
   - **层优先级效果**：
     - `base`（Tailwind Preflight）`< legacy`（10 个既有 CSS）：所有已经显式写了样式的 `.ws-*` / `.app-*` / `.work-*` / `.board-*` / `.wl-*` 规则**自动压过 Preflight**；
     - `legacy < components < utilities`：任何 `shadcn/ui` 组件类与新加的 Tailwind 工具类**自动压过旧 CSS**，实现无缝增量混写。
   - **Preflight 针对性护栏（在 `globals.css` 的 `@layer legacy` 内补充兜底）**：
     - 显式锁定原本依赖浏览器 User-Agent 默认样式的既有区域：
       - `.item-markdown` 内的 `h1`–`h3` 字号/字重/间距、`ul`（`list-style: disc`）、`ol`（`list-style: decimal`）、`li`、`blockquote`、`p`、`pre`、`code`、`hr`、`table`；
       - 原生 `dialog.ws-dialog`（阶段 A 到阶段 B 过渡期内仍在使用）的 `margin: auto` 居中与内边距；
       - `fieldset` / `legend` 与 `<progress>` 元素的默认边框/间距表现；
       - 保留 `.ws-page` 外层 `body` 的浅灰底色 `#f5f6f8` 与无障碍焦点环。
   - **构建配置**：新增 `postcss.config.mjs`（启用 `@tailwindcss/postcss`）。

### 3.3 Token 单一事实源与 Portal 变量可见性

Portal 挂载的浮层（`Popover`、`Sheet`、`Dialog`、`Select`、`Combobox`、`DropdownMenu`、`Tooltip`、`Toaster`）渲染在 `<body>` 根部，位于 `.ws-page` 容器外部。因此：

1. 将 [workspace.css](../../../src/ui/workspace/workspace.css) 中的全部 `--ws-*` 基础与语义令牌提升定义到 `:root`（`.ws-page` 保留容器布局、背景与字体属性，不再独占颜色变量定义），并将 8 组 `[data-status-color='...']` 规则从 `.ws-page [data-status-color=...]` 放宽为全局 `[data-status-color=...]`，确保 Portal 弹出的 `Select` / `Popover` 内的状态色点与胶囊能直接读取同一组色值。
2. 在 `src/app/globals.css` 通过 `@theme inline` 映射 `shadcn/ui` 语义变量（单一映射，不硬编码第二套色值）：
   - `--color-background: var(--ws-bg)`（`#f5f6f8`）
   - `--color-foreground: var(--ws-text)`（`#111827`）
   - `--color-card: var(--ws-surface)`（`#ffffff`）
   - `--color-card-foreground: var(--ws-text)`
   - `--color-popover: var(--ws-surface)`
   - `--color-popover-foreground: var(--ws-text)`
   - `--color-primary: var(--ws-primary)`（`#2563eb`）
   - `--color-primary-foreground: #ffffff`
   - `--color-secondary: var(--ws-surface-subtle)`（`#f8fafc`）
   - `--color-secondary-foreground: var(--ws-text)`
   - `--color-muted: var(--ws-surface-hover)`（`#f1f5f9`）
   - `--color-muted-foreground: var(--ws-text-muted)`（微调校准至 **`#5c6470`**，在 `#f1f5f9` 上对比度 `5.46:1`、在 `#f5f6f8` 上 `5.53:1`、在 `#ffffff` 上 `5.98:1`，全站满足 WCAG 2.0 AA 正文 `≥ 4.50:1` 要求，替代原 `#6b7280` 的 `4.41:1` / `4.47:1` 边界不达标问题，并在阶段 A1 同步更新 [`.stitch/DESIGN.md`](../../../.stitch/DESIGN.md)）
   - `--color-accent: var(--ws-primary-soft)`（`#eff6ff`）
   - `--color-accent-foreground: var(--ws-primary-hover)`（`#1d4ed8`）
   - `--color-destructive: var(--ws-danger-fg)`（`#b91c1c`）
   - `--color-destructive-foreground: #ffffff`
   - `--color-border: var(--ws-border)`（`#e2e5ec`）
   - `--color-input: var(--ws-border-strong)`（`#cbd5e1`）
   - `--color-ring: var(--ws-primary)`
   - `--radius-sm: 6px`、`--radius-md: 8px`、`--radius-lg: 10px`
   - `--font-sans: 'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif`

### 3.4 目录与组件分层约定

- `src/components/ui/`：由 `shadcn` CLI 生成并按本项目 `--ws-*` 轻度微调的无业务原子组件（`button`、`popover`、`sheet`、`dialog`、`dropdown-menu`、`select`、`combobox`、`tooltip`、`calendar`、`sonner`、`badge`、`input` 等），**不含任何业务领域类型**。
- `src/lib/utils.ts`：`cn(...inputs: ClassValue[])` 工具函数（`clsx` + `tailwind-merge`）。
- `src/ui/**`：领域封装组件继续按模块放在 `src/ui/`（如 `src/ui/workspace/status-select.tsx`、`src/ui/workspace/member-combobox.tsx`、`src/ui/date/date-picker.tsx`、`src/ui/date/date-utils.ts`）。

### 3.5 视觉蓝图核验与落地修正（对齐 4 张 Stitch 稿）

4 张定稿蓝图已落盘至 `.stitch/designs/p5-*.{html,png}` 并登记于 [`.stitch/metadata.json`](../../../.stitch/metadata.json)，落地编码时遵守以下 4 条视觉修正（避免照搬 Stitch 自动带出的占位元素）：

1. **保持双行共用项目页头，不新增占位顶栏/图标**：`p5-table-workspace.png` 与 `p5-item-sheet-markdown.png` 顶部自动带出的第三行全局栏（「研发协作工作台 / 全局搜索 / 铃铛 / 帮助 / 头像」），以及 `p5-board-workspace.png` / `p5-changes-date-range.png` 右上角铃铛/帮助图标**均不落地**，严格沿用既有 `ProjectHeader` 双行结构。
2. **浮层一律 Portal 渲染防裁切**：`p5-table-workspace.png` 静态稿中成员 `Combobox` 被表格卡片底边裁切，实际代码通过 Base UI `Portal` 挂载至 `<body>` 并结合自动翻转，彻底避免被 `.work-table-scroll` / `.board-columns` 裁剪。
3. **动态交互互斥与内容自然撑开**：`p5-board-workspace.png` 中列头 `DropdownMenu`、`Tooltip` 与 `<DragOverlay>` 为静态示意同屏展示，运行时天然互斥，且看板最右侧继续保留管理员专属虚线列「`+ 添加状态列`」；`p5-item-sheet-markdown.png` 中 GFM Markdown 预览区按实际内容自然撑开（含完整表格、任务清单与外置复制顶栏的代码块），由 `Sheet` 主体统一纵向滚动。
4. **复用 `p5-changes-date-range.png` 双模日历区间形态**：保持可键入 `YYYY-MM-DD` 的双输入框 + 下方双月历 `DateRangePicker`（窄屏自动降级为单月历，确保 `390×844` 零横向溢出）。

### 3.6 运行环境、构建与离线约束

- `package.json` 仍锁定 `engines.node: 24.x`；[Dockerfile](../../../Dockerfile) 的 `build` 阶段运行 `npm ci && npm run build`（编译期 Tailwind CSS 与 `@fontsource-variable/inter` WOFF2 自动打入 `.next/static`），`web` 最终运行镜像无需安装额外系统工具。
- 全部新依赖须兼容 React `19.3.x`、Next.js `16.4.x` 与原生 ESM（`"type": "module"`）。

---

## 4. 三阶段垂直里程碑详细设计

### 阶段 A · 底座接入、CSS 分层、全站图标/字体/Toast 与看板拖拽增强

**新增依赖**：

- `dependencies`：`@base-ui/react`、`class-variance-authority`、`clsx`、`tailwind-merge`、`lucide-react`、`sonner`、`@fontsource-variable/inter`
- `devDependencies`：`tailwindcss`、`@tailwindcss/postcss`、`tw-animate-css`、`@axe-core/playwright`

#### A1. 规范更新与底座初始化

- 按 3.1–3.3 节更新 [AGENTS.md](../../../AGENTS.md)，新增 `postcss.config.mjs`、`components.json`（`base: "base"`、`rsc: true`、`tsx: true`）、`src/lib/utils.ts`、`src/app/globals.css`，清理全部 38 处分散 CSS 导入，在 [src/app/layout.tsx](../../../src/app/layout.tsx) 导入 `@fontsource-variable/inter` 与 `./globals.css`。
- 将 `--ws-*` 变量提升至 `:root`（同时将 `--ws-text-muted` 校准为 `#5c6470` 并同步更新 [`.stitch/DESIGN.md`](../../../.stitch/DESIGN.md)），解除 `[data-status-color]` 对 `.ws-page` 祖先的强绑定，补齐 Preflight 对 `.item-markdown`、`<dialog>`、`<fieldset>` 等元素的兜底规则。
- 在 `src/components/ui/` 初始化首批基础原语（`sonner.tsx`、`button.tsx` 等），确保 `npm run build` 产出的 `standalone` 镜像零外网请求。

#### A2. 全站图标体系升级（`lucide-react`）

- 统一采用 `lucide-react`（默认 `size={15}` 或 `16`、`strokeWidth={1.75}`、`aria-hidden="true"`）：
  - **替换手写 SVG**：[src/app/login/forms.tsx](../../../src/app/login/forms.tsx#L44-L74) 密码显隐改用 `Eye` / `EyeOff`（保留 `aria-label="切换密码可见性"` 与 `aria-pressed`）；顶栏几何品牌标识（[app-topbar.tsx](../../../src/ui/shell/app-topbar.tsx#L16-L21)）保留定制品牌 Logo。
  - **替换 Unicode 符号与高密度文字按钮**：
    - 浮层与下拉箭头 `▾` → `ChevronDown`；关闭 `×` → `X`；外链 `↗` → `ExternalLink`；看板列菜单 `⋯` → `MoreHorizontal`；拖拽手柄 `⠿` → `GripVertical`；返回/跳转箭头 `←`/`→` → `ArrowLeft`/`ArrowRight`；新建 `+` → `Plus`；
    - 表格/看板工具栏与项目页签补充克制的辅助图标（如 `Table2`、`Kanban`、`BarChart3`、`History`、`Search`、`SlidersHorizontal`、`Layers`、`ArrowUpDown`、`Columns3`、`Download`、`Settings`），**保留原有中文文字与无障碍名称**；
    - 验收清单、排序配置等紧凑行内操作使用清晰图标按钮并保留中文 `aria-label`（确保既有 E2E 按名称定位全部命中）。

#### A3. 全局轻提示收口（`sonner`）

- 在 [src/app/layout.tsx](../../../src/app/layout.tsx) 根部挂载 `<Toaster position="bottom-right" />`（通过 `--ws-*` 令牌对齐浅色卡片边框、阴影与主色链接，启用 `aria-live` / `role="status"`）。
- **明确 Toast vs 页内 Banner 分工（与既有 E2E 对齐）**：
  - **迁入 `sonner` 的瞬态成功提示**：
    - [create-item-dialog.tsx](../../../src/ui/workspace/create-item-dialog.tsx#L55-L98) 删除 45 行手写 `toastStyle` 与本地 `createdToast`，创建成功后调用 `toast.success(...)` 并附带「查看详情」跳转动作；
    - [work-table.tsx](../../../src/ui/table/work-table.tsx)、[board.tsx](../../../src/ui/board/board.tsx)、[workflow-settings-panel.tsx](../../../src/ui/settings/workflow-settings-panel.tsx)、[custom-fields-panel.tsx](../../../src/ui/settings/custom-fields-panel.tsx) 的非阻塞成功提示（已更新、已迁移、已批量更新/归档、状态已更新、已保存配置）迁入 `sonner`，消除页面内容跳动；
  - **保留页内 `role="alert"` 的持久错误提示**：所有表单校验失败、乐观锁版本冲突（`409`）、工作流禁止流转、归档/权限错误继续渲染在所在表单、抽屉或 `region` 内的 `role="alert"` 横幅中（保持上下文可见且不破坏 `region.getByRole('alert')` / `drawer.getByRole('alert')` 断言）；
  - **详情抽屉/独立页保存提示**：[item-detail-editor.tsx](../../../src/ui/item-detail/item-detail-editor.tsx) 成功保存后触发 `sonner` Toast，同时在编辑器顶栏/底栏保留轻量 `role="status"` 同步状态文本（或同步更新 `p3-phase-a.spec.ts` L406 断言——由实现者在计划阶段统一确定，保持单点事实源）。

#### A4. 看板拖拽浮层与键盘无障碍增强（`@dnd-kit/core` 零新增依赖）

- 在 [board.tsx](../../../src/ui/board/board.tsx) 启用 `<DragOverlay>` 与 `KeyboardSensor`：
  - `onDragStart` 记录当前被拖拽卡片状态，渲染独立的浮动预览卡（带 `--ws-shadow-md` 抬起阴影与轻微透明度），原卡片位置渲染柔和虚线占位态（`opacity-40`），彻底消除 `.board-columns` 横向滚动容器内的裁剪与层级错乱问题；
  - 保留卡片底部流转状态控件作为无拖拽环境的兜底入口。

#### A5. 自动无障碍巡检（`@axe-core/playwright`）

- 新增 `tests/e2e/a11y.spec.ts`，在桌面端 `1280×800` 对核心路由与交互态执行 `AxeBuilder`（`withTags(['wcag2a', 'wcag2aa'])`，`.exclude('.chart-canvas')` 排除 ECharts 内部 SVG）：
  - 覆盖 `/login`、`/projects`、`/my-tasks`、`/projects/[id]`（表格、打开筛选浮层、看板、打开详情抽屉）、`/stats`、`/changes`、`/workload`（含打开容量弹窗）、`/settings`、`/admin`；
  - 断言 `critical` 与 `serious` 违规数为 `0`；同步修复巡检暴露出的历史对比度或标签细节问题。

---

### 阶段 B · 共享交互外壳统一、核心高频下拉深度换血与拖拽排序

**新增依赖**：`@dnd-kit/sortable`、`@dnd-kit/utilities`  
**新增 `shadcn/ui` 原语**（Base UI 底座）：`popover`、`sheet`、`dialog`、`dropdown-menu`、`select`、`combobox`、`tooltip`、`checkbox`

#### B1. 共享 `WorkspacePopover` 底层切换与工具栏内联样式清零

- 重构 [src/ui/workspace/popover.tsx](../../../src/ui/workspace/popover.tsx)，内部改用 `shadcn/ui` `Popover`（Base UI + Portal + 自动 `flip`/`shift` 视口避让 + 滚动实时追踪 + 自动还原焦点），对外保持兼容的 `WorkspacePopoverProps`（`label`、`ariaLabel`、`badge`、`align`、`panelClassName`、`onDismiss`、`children(close)`）以及面板 `role="dialog"` 语义。
- 一次升级全站 7+ 处浮层：项目范围切换、表格视图/筛选/分组/排序/列配置/更多、看板筛选/卡片字段。
- 删除 [toolbar.tsx](../../../src/ui/table/toolbar.tsx#L122-L280) 158 行内联 `CSSProperties` 对象，改用 Tailwind 工具类排版。

#### B2. 共享 `ItemDetailDrawer` 切换为 `shadcn/ui` `Sheet`

- 重构 [src/ui/item-detail/item-detail-drawer.tsx](../../../src/ui/item-detail/item-detail-drawer.tsx) 壳层为 `shadcn/ui` `Sheet`（右侧滑出，桌面宽 `min(820px, 64vw)`、窄屏 `100vw`，内置 Focus Trap、打开自动聚焦、关闭自动还原焦点、滚动锁无抖动、平滑滑入滑出动效），完整保留 `?item=` URL 驱动与浏览器后退关闭逻辑、`role="dialog"` 与内部 [ItemDetailEditor](../../../src/ui/item-detail/item-detail-editor.tsx) 复用结构。

#### B3. 菜单、6 个业务弹窗与全站悬浮 `Tooltip` 统一

- **看板列菜单**：将 [board.tsx](../../../src/ui/board/board.tsx#L446-L549) 的 103 行手写 `ColumnHeaderMenu` 替换为 `shadcn/ui` `DropdownMenu`（补全方向键导航、禁用项跳过、视口自动避让与图标）。
- **业务弹窗统一为 `Dialog`**：将以下 6 个原生 `<dialog>` 统一迁至 `shadcn/ui` `Dialog`（内置遮罩、Focus Trap、提交 `pending` 期间拦截 Esc/遮罩关闭、统一标题/内容/操作底栏布局）：
  1. [create-item-dialog.tsx](../../../src/ui/workspace/create-item-dialog.tsx)（顺带清除 70 行内联 `CSSProperties`）
  2. [status-manager-dialog.tsx](../../../src/ui/board/status-manager-dialog.tsx)
  3. [iteration-rollover-dialog.tsx](../../../src/ui/workspace/iteration-rollover-dialog.tsx)
  4. [capacity-modal.tsx](../../../src/ui/workload/capacity-modal.tsx)
  5. [work-table.tsx](../../../src/ui/table/work-table.tsx#L739) 切换类型状态重映射弹窗
  6. [workflow-settings-panel.tsx](../../../src/ui/settings/workflow-settings-panel.tsx#L292) 模板套用确认弹窗
- **全站悬浮 `Tooltip`**：在根布局挂载全局 `TooltipProvider`（合理短延迟 `delay={300}`），将看板卡片日期/预估/进度/自定义字段芯片的 `title` 与 [weekly-heatmap.tsx](../../../src/ui/workload/weekly-heatmap.tsx#L94) 的成员容量备注/周格详情升级为克制浅色/深墨 `Tooltip`。

#### B4. 核心高频下拉深度换血（方案 2 核心视觉与交互升级）

- 在 `src/ui/workspace/` 封装 4 个基于 `shadcn/ui`（Base UI）的高复用领域选择器：
  1. **`StatusSelect`**：触发器与下拉项均展示真实语义状态色点（`data-status-color`）+ 完整中文状态名 + 停用标注 + 选中对勾；支持工作流允许流转列表过滤。
  2. **`PrioritySelect`**：带克制优先级图标/色标（紧急/高/普通/低）的 `Select`。
  3. **`ItemTypeSelect`**：带工作项类型语义徽标（需求/任务/缺陷）的 `Select`。
  4. **`MemberCombobox`**：基于 Base UI `Combobox`，支持按中文姓名即时搜索过滤、成员首字圆标、已退出成员只读回显与一键清空为「未分配」，并支持在表格行内（替代 [assignee-cell.tsx](../../../src/ui/table/assignee-cell.tsx)）与详情/新建弹窗复用。
- **明确替换清单（高频工作台全覆盖，低频管理表单保持原生）**：
  - **纳入升级**：
    - 表格行内编辑单元格（状态、负责人、类型、优先级、单选自定义字段）；
    - 表格批量操作条（批量改状态、批量改负责人、批量改优先级、迁移目标迭代/待办池）；
    - 看板卡片流转状态选择器；
    - 新建工作项弹窗（初始状态、类型、负责人、优先级）；
    - 工作项详情编辑器（活跃编辑态的状态/负责人/类型/优先级/自定义单选，及已归档恢复状态选择器）；
    - 父工作项搜索关联（[hierarchy-section.tsx](../../../src/ui/item-detail/hierarchy-section.tsx) 升级为统一 `Combobox` 异步搜索交互）；
    - 跨项目「我的工作台」（[my-tasks.tsx](../../../src/ui/my-tasks/my-tasks.tsx) 行内状态选择器与项目筛选）。
  - **刻意保留原生 `<select>`（避免低收益改造）**：`/admin` 账户/项目创建表单、`/settings` 流程模板与流转配置表、`toolbar.tsx` 分组/排序规则下拉与 `saved-views.tsx` 视图可见性下拉（后续改到相关模块时按需顺手迁移）。
- **无障碍契约与 E2E 同步策略**：
  - 所有升级后的 `Select` / `Combobox` 严格保留原有可读 `aria-label`（如 `状态 DEV-1`、`批量改状态`、`流转状态 DEV-1`、`优先级`），触发器携带 `role="combobox"`，选项携带 `role="option"` 与完整中文文本。
  - 在 `tests/support/` 新增轻量测试辅助函数（如 `pickOption(scope, label, optionText)`），将受升级影响的 E2E `.selectOption()`（分布在 `table.spec.ts`、`release.spec.ts`、`p2-pages-style.spec.ts`、`p3-phase-a/b/c.spec.ts`）统一迁移至无障碍点击交互，其余保留原生 `<select>` 的测试零改动。

#### B5. 拖拽排序替代「上移 / 下移」按钮（`@dnd-kit/sortable`）

- 引入 `@dnd-kit/sortable` + `@dnd-kit/utilities`，封装轻量 `<SortableList>` 模式，覆盖 4 处高频排序场景：
  1. 验收清单项排序（[checklist-section.tsx](../../../src/ui/item-detail/checklist-section.tsx)）
  2. 看板状态列顺序（[status-manager-dialog.tsx](../../../src/ui/board/status-manager-dialog.tsx)）
  3. 表格列顺序配置（[toolbar.tsx](../../../src/ui/table/toolbar.tsx)）
  4. 自定义字段顺序（[custom-fields-panel.tsx](../../../src/ui/settings/custom-fields-panel.tsx)）
- 交互与无障碍约束：使用 `GripVertical` 拖拽手柄触发排序，内置 `KeyboardSensor`（`sortableKeyboardCoordinates`）支持纯键盘排序；对于依赖既有单步排序 Server Action（`direction: 'up' | 'down'`）的接口，不改后端签名或仅按最小增量补齐按序重排能力（具体在规划阶段确认现有 Server Action 签名，优先不引入新迁移）。

---

### 阶段 C · 日历/相对时间、URL 状态收敛与安全 GFM Markdown 升级

**新增依赖**：`date-fns`（v4）、`react-day-picker`（v9）、`nuqs`；`react-markdown`、`remark-gfm`

#### C1. 统一日历选择器与前端日期工具（`date-fns` + `react-day-picker`）

- **收敛前端日期纯函数**：新建 `src/ui/date/date-utils.ts`（基于 `date-fns` v4 + `zhCN`），统一替代散落在 [range.ts](../../../src/ui/reporting/range.ts)、[project-stats-dashboard.tsx](../../../src/ui/reporting/project-stats-dashboard.tsx#L71-L107)、[workload-dashboard.tsx](../../../src/ui/workload/workload-dashboard.tsx#L87-L120) 与 [iteration-rollover-dialog.tsx](../../../src/ui/workspace/iteration-rollover-dialog.tsx#L26) 中的重复日期步进与短范围格式化逻辑（服务端 [timezone.ts](../../../src/server/reporting/timezone.ts) 保持不变）。
- **双模 `DatePicker` 与 `DateRangePicker`（基于 `shadcn` `Calendar` + `Popover`）**：
  - 控件保留可读写 `YYYY-MM-DD` 文本 `<input>`（保留原有 `aria-label`、支持直接键盘输入、失焦校验与一键清除，**天然兼容既有 E2E `.fill('2026-12-12')` 与 `.toHaveValue(...)` 断言**），输入框右侧配 `Calendar` 图标按钮弹出中文月历与快捷预设（「今天 / 本周五 / 本月末 / 清除」）；
  - 覆盖范围：新建工作项弹窗、表格行内开始/截止日期、工作项详情编辑器、迭代结转弹窗新迭代起止日期，以及变更记录页 [changes-filter-bar.tsx](../../../src/ui/reporting/changes-filter-bar.tsx) 的双日期/区间选择。
- **中文相对时间升级**：升级 [local-time.tsx](../../../src/ui/reporting/local-time.tsx) 支持 `mode?: 'relative' | 'exact'`：
  - 工作项评论与活动动态（[activity-section.tsx](../../../src/ui/item-detail/activity-section.tsx)）默认 `relative`（「刚刚」「5 分钟前」「昨天 14:20」），悬浮 `Tooltip` 展示精确本地时间（完整 `YYYY-MM-DD HH:mm:ss`）；
  - 变更审计表、导出与需精确比对时间处保持 `exact` 格式。

#### C2. 类型安全 URL 查询状态收敛（`nuqs`）

- 在 [src/app/layout.tsx](../../../src/app/layout.tsx) 接入 `NuqsAdapter`（`nuqs/adapters/next/app`）。
- 封装共享查询解析器（`src/ui/workspace/query-parsers.ts`，复用现有 Zod Schema 验证 `config` / `qf` / `period` / `type`），替换以下 6 处重复手写 `URLSearchParams` 拼接逻辑：
  - [toolbar.tsx](../../../src/ui/table/toolbar.tsx) & [board-toolbar.tsx](../../../src/ui/board/board-toolbar.tsx)（含搜索框 250ms 防抖自动同步，同时保留回车提交与清除按钮）；
  - [item-detail-drawer.tsx](../../../src/ui/item-detail/item-detail-drawer.tsx)（`?item=` & `?drawerProject=`）；
  - [project-stats-dashboard.tsx](../../../src/ui/reporting/project-stats-dashboard.tsx)（消除 60 行 `buildStatsHref`）；
  - [workload-dashboard.tsx](../../../src/ui/workload/workload-dashboard.tsx)（消除重复 `buildWorkloadHref`）；
  - [my-tasks.tsx](../../../src/ui/my-tasks/my-tasks.tsx)。
- 保持所有现有 URL 参数名与书签链接 100% 向后兼容（`scope`、`view`、`q`、`qf`、`config`、`archived`、`item`、`drawerProject`、`period`、`month`、`week`、`from`、`to` 等均不改名）。

#### C3. 安全 GFM Markdown 渲染升级（`react-markdown` + `remark-gfm`）

- 用 `react-markdown` + `remark-gfm` 替换 [safe-markdown.tsx](../../../src/ui/item-detail/safe-markdown.tsx) 的 238 行手写正则解析器，支持研发日常高频的 **GFM 表格、任务勾选框（`- [ ]`/`- [x]`）、嵌套列表、嵌套行内格式、分隔线与自动链接**，并通过 `.item-markdown` 样式呈现清晰紧凑的表格与代码块排版；代码块「复制」按钮挂载于 `<pre>` 之外的包裹容器顶部栏中，确保既有 E2E（如 `tests/e2e/p3-phase-b.spec.ts` 对 `drawer.locator('pre').toHaveText('示例代码')` 的断言）零回归。
- **严格安全不变量与单测升级边界**：
  - **100% 守住安全不变量**：绝不引入 `rehype-raw`，绝不使用 `dangerouslySetInnerHTML`；复用 `isSafeMarkdownHref` 作为链接安全白名单（仅允许 `http://` 与 `https://` 绝对 URL，屏蔽 `mailto:` 自动链接，所有合法链接渲染 `target="_blank" rel="noopener noreferrer"`）；原始 HTML 标签与多行注释按转义原文渲染且不被 `remark-gfm` 自动链接误激活；被拒危险链接（`javascript:` / `data:` / `vbscript:` / 协议相对 URL 等）不得渲染为可点击 `<a>`。
  - **同步升级非安全格式断言**：将 [tests/unit/safe-markdown.test.ts](../../../tests/unit/safe-markdown.test.ts) 中属于旧手写正则解析器的非 CommonMark 格式怪癖断言（`<blockquote>` 内嵌 `<p>`、兄弟块间换行、代码块 `language-*` 类名与标准 CommonMark 未闭合围栏行为）更新为标准 CommonMark/GFM 预期，并补充 GFM 表格、任务勾选框、嵌套列表、屏蔽 `mailto:` 与原始 HTML 防误激活新单测。

---

## 5. 留给实施规划者的自由度（What's Left to the Builder）

以下细节无需在本设计稿锁死，由实施计划与实现者在遵循上述硬约束前提下合理决断：

1. `src/components/ui/` 中各 `shadcn/ui` 组件的具体 Tailwind 类名、微动效时长（建议克制在 `150ms–200ms`）与窄屏折叠断点微调。
2. 阶段 B 中 4 个拖拽排序场景调用现有 Server Action 时的具体顺序提交实现（例如直接新增单个批量重排 Action 还是复用既有重排接口，只要保持事务锁与既有权限校验即可）。
3. 阶段 B `tests/support/` 中 Playwright 下拉选择辅助函数的具体签名与重构粒度。
4. 阶段 C `react-markdown` 安全插件（原始 HTML 转义防 autolink 误激活、危险链接退化为非链接纯文本或字面量）的具体 remark/rehype 实现写法，只要满足 4.C3 全部安全不变量与单测要求即可。

---

## 6. 验收标准（Acceptance Criteria）

每个阶段（A / B / C）完成后须**各自独立**满足以下全部验收条件方可合入：

1. **全量 CI 门禁通过**：`npm run format:check && npm run lint && npm run typecheck && npm test && npm run build` 全部零错误通过。
2. **E2E 与无障碍门禁**：既有 13 套 E2E 套件（含 P4-2 `p4-phase-2.spec.ts`）与新增 `tests/e2e/a11y.spec.ts` 全部通过，`critical` / `serious` 无障碍违规数为 `0`。
3. **响应式与零横向溢出**：在 `1280×800` 与 `390×844` 视口下，所有路由与打开浮层/抽屉/弹窗状态均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
4. **离线构建验证**：`npm run build` 产出的 `standalone` 构建物不含外部 Google Fonts / CDN 请求；[DESIGN.md](../../../.stitch/DESIGN.md) 浅色视觉基调与 `--ws-*` 令牌全站一致。
5. **契约零回退**：所有既有 URL 书签参数、`/api/v1/*`、`/api/mcp` 只读契约全部保持兼容；`tests/unit/safe-markdown.test.ts` 全部安全不变量用例及新增 GFM 用例全部通过。
