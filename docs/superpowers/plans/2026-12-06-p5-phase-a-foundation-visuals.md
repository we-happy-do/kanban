# P5 阶段 A · 底座接入、CSS 分层、全站图标/字体/Toast 与看板拖拽增强 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在已完成 P4-2 的基线上零回归接入 Tailwind CSS v4（`@layer legacy` 收口 10 个既有 CSS 并校准 `--ws-text-muted: #5c6470` 满足 WCAG 2 AA）、`shadcn/ui`（`@base-ui/react` 底座）、离线 `Inter` 字体、`lucide-react` 全站图标、`sonner` 全局轻提示、看板 `<DragOverlay>` + `KeyboardSensor` 拖拽增强与 `@axe-core/playwright` 自动无障碍门禁。

**Architecture:** 在 [src/app/layout.tsx](../../../src/app/layout.tsx) 唯一引入 `@fontsource-variable/inter` 与新建的 `src/app/globals.css`，通过显式 `@layer theme, base, legacy, components, utilities;` 将全站 10 个旧 CSS 统一放入 `legacy` 层并移除分散在 `src/` 的 38 处旧 CSS 导入，使 `Preflight < 旧 CSS < Tailwind/shadcn utilities`；将全部 `--ws-*` 令牌提升至 `:root` 并经 `@theme inline` 单一映射给 `shadcn/ui`，确保 Portal 浮层色值一致。前端零新增后端迁移或 API 变更，所有改动围绕视觉与交互基础设施收敛。

**Tech Stack:** Node.js 24 / Next.js 16 (App Router, `output: 'standalone'`) / React 19 / TypeScript 5.9 / Tailwind CSS v4 (`@tailwindcss/postcss`) / `shadcn/ui` (`@base-ui/react`) / `lucide-react` / `sonner` / `@fontsource-variable/inter` / `@dnd-kit/core` / Vitest 5 / Playwright + `@axe-core/playwright`

**Spec:** [`docs/superpowers/specs/2026-12-06-p5-frontend-foundation-design.md`](../specs/2026-12-06-p5-frontend-foundation-design.md)（阶段 A）  
**Visual Blueprints:** [`.stitch/designs/p5-table-workspace.png`](../../../.stitch/designs/p5-table-workspace.png) · [`.stitch/designs/p5-board-workspace.png`](../../../.stitch/designs/p5-board-workspace.png)（修正：不新增第三行全局顶栏与未实现的铃铛/帮助图标，严格保留双行 `ProjectHeader` 与最右侧「`+ 添加状态列`」虚线列）

## Global Constraints

- 零数据库迁移与后端 API/MCP 契约变更；严禁修改 `db/migrations/*.sql`、`/api/v1/*` 或 `/api/mcp` 响应格式。
- 严格使用 `--ws-*` 浅色令牌为唯一色板来源（主色 `#2563eb`、画布 `#f5f6f8`、纯白表面 `#ffffff`、校准后 `--ws-text-muted: #5c6470`）；不做深色模式切换；严禁引入 AntD / MUI / Chakra / Framer Motion / Redux / TanStack Query。
- 100% 离线/内网可用：`Inter` 仅经 `@fontsource-variable/inter` 打包进 `.next/static`，严禁请求 Google Fonts 或外部 CDN。
- 10 个既有 `src/ui/**/*.css` 统一在 `src/app/globals.css` 以 `layer(legacy)` 导入，严禁在任何 `.tsx` 中保留重复的未分层 CSS 导入。
- 错误提示（表单校验、乐观锁 `409` 冲突、流转拒绝、权限错误）必须继续渲染在所在表单、抽屉或 `region` 内的 `role="alert"` 横幅中，禁止仅用会自动消失的 Toast 替代。
- 所有装饰性图标加 `aria-hidden="true"`；纯图标按钮保留中文 `aria-label`；桌面端 `1280×800` 与窄屏 `390×844` 均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- 集成与 E2E 前须启动 `docker compose -f compose.dev.yaml up -d --wait postgres-test` 并 `set -a; . ./.env.example; set +a`；串行运行且先停止本地 `npm run dev`；阶段 A 结束须全量通过 `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`。

## Review Focus

1. **零散未分层 CSS 残留导致级联优先级倒挂**：若任意 `.tsx` 遗留 `import './workspace.css'` 等未分层导入，该文件样式将高于 `@layer utilities`，导致后续 Tailwind 类失效；须通过单测静态断言 `src/app/` 与 `src/ui/` 中零直接 `.css` 导入（除 `src/app/layout.tsx` 的 `./globals.css` 与 `@fontsource-variable/inter`）。→ 见 Task 1。
2. **Tailwind Preflight 冲掉 UA 默认排版与 `<dialog>` 居中**：启用完整 `@import "tailwindcss";` 后，`.item-markdown` 内的 `h1`–`h3` / `ul` / `ol` / `blockquote` 以及过渡期仍使用的 `dialog.ws-dialog` 居中 `margin: auto` 可能被 Preflight 归零，须在 `@layer legacy` 显式锁定并通过 E2E 回归验证。→ 见 Task 1。
3. **Portal 挂载在 `.ws-page` 外部丢失 `--ws-*` 与状态色变量**：`Toaster`、未来 `Popover` / `Sheet` / `Select` 均挂在 `<body>` 根部；若 `--ws-*` 或 `[data-status-color]` 仍挂在 `.ws-page` 下，Portal 元素将取不到颜色变量。→ 见 Task 1、Task 3。
4. **Sonner Toast 与既有限定作用域 `role="status"` / `role="alert"` 断言冲突**：`p3-phase-a.spec.ts` 在 `drawer` 内查 `role="status"`，`p3-phase-b.spec.ts` 在 `region('工作项表格' | '工作项看板')` 内查 `role="alert"`；瞬态成功提示迁入 `sonner` 后须确保 `page.getByRole('status')` 命中、抽屉内状态与区域内 `role="alert"` 零回归。→ 见 Task 3。
5. **ECharts SVG 与 8 套自定义状态色在 `@axe-core/playwright` 下的对比度与误报**：`a11y.spec.ts` 须排除 `.chart-canvas` 避免 ECharts 内部矢量误报，同时实测校验 `--ws-text-muted: #5c6470` 在 `#f1f5f9` / `#f5f6f8` 之上及全部核心页面零 `critical`/`serious` 违规。→ 见 Task 5。

---

## File Structure

- **Create**
  - `postcss.config.mjs` — 注册 `@tailwindcss/postcss`
  - `components.json` — `shadcn/ui` 配置（`base: "base"`、`rsc: true`、`tsx: true`、`tailwind.css: "src/app/globals.css"`、别名 `@/components/ui` 与 `@/lib/utils`）
  - `src/lib/utils.ts` — `cn(...inputs: ClassValue[])` 合并工具
  - `src/app/globals.css` — 唯一全局 CSS 入口（`@layer theme, base, legacy, components, utilities;`、`@import "tailwindcss";`、`@import "tw-animate-css";`、`@theme inline` 映射 `--ws-*`、10 个旧 CSS `layer(legacy)` 导入与 Preflight 兜底）
  - `src/components/ui/button.tsx` — `shadcn/ui`（Base UI）基础按钮原语
  - `src/components/ui/sonner.tsx` — 对齐 `--ws-*` 浅色令牌与 `role="status"` 语义的 `<Toaster />` 封装
  - `tests/unit/css-layers.test.ts` — 静态单测：验证零分散 `.css` 导入、`:root` 令牌、`#5c6470` 对比度与 `standalone` 无外部 CDN 引用
  - `tests/e2e/a11y.spec.ts` — `@axe-core/playwright` 全站核心路由与交互态 WCAG 2 AA 零 `critical`/`serious` 扫描测试
- **Modify**
  - `package.json` & `package-lock.json` — 新增阶段 A 运行依赖与开发依赖
  - `AGENTS.md` — 按设计稿 3.1 节精准更新样式、组件底座与原子工具包规范
  - `.stitch/DESIGN.md` — 将静谧锡灰 `--ws-text-muted` 校准同步为 `#5c6470`
  - `src/app/layout.tsx` — 引入 `@fontsource-variable/inter`、`./globals.css`，挂载 `<Toaster />`
  - `src/ui/workspace/workspace.css` — 将 `--ws-*` 提升至 `:root`、`--ws-text-muted` 更新为 `#5c6470`、`[data-status-color]` 解除 `.ws-page` 祖先限制、`font-family` 加入 `'Inter Variable'`
  - `src/ui/item-detail/item-detail.css` — 显式锁定 `.item-markdown` 内 `h1`–`h3`/`ul`/`ol`/`blockquote`/`pre` 样式防 Preflight 影响
  - 38 处既有页面与组件（移除分散 `import '*.css'`）：`src/app/{admin,change-password,login,my-tasks,projects,workload}/page.tsx`、`src/app/projects/[projectId]/{changes,stats}/page.tsx`、`src/app/projects/[projectId]/items/[itemId]/page.tsx`、`src/app/projects/[projectId]/settings/{page,tokens/page}.tsx`、`src/ui/{board/board,charts/echart,item-detail/item-detail-drawer,item-detail/item-detail-editor,my-tasks/my-tasks,shell/app-topbar,table/work-table,workspace/project-header}.tsx`
  - 图标统一文件：`src/app/login/forms.tsx`、`src/ui/workspace/{project-header,popover,create-item-dialog,iteration-rollover-dialog}.tsx`、`src/ui/table/{toolbar,work-table,assignee-cell}.tsx`、`src/ui/board/{board-toolbar,board,status-manager-dialog}.tsx`、`src/ui/item-detail/{item-detail-drawer,checklist-section,hierarchy-section}.tsx`、`src/ui/charts/echart.tsx`、`src/ui/reporting/changes-filter-bar.tsx`、`src/ui/workload/{workload-dashboard,capacity-modal}.tsx`
  - Toast 收口文件：`src/ui/workspace/create-item-dialog.tsx`、`src/ui/table/work-table.tsx`、`src/ui/board/board.tsx`、`src/ui/item-detail/item-detail-editor.tsx`、`src/ui/settings/{workflow-settings-panel,custom-fields-panel}.tsx`
  - 看板拖拽增强：`src/ui/board/board.tsx`、`src/ui/board/board.css`、`tests/e2e/board.spec.ts`

---

### Task 1: Tailwind CSS v4、`@layer legacy` 统一入口、`:root` 令牌校准、`shadcn/ui` 初始化与离线 `Inter`

**Files:**

- Create: `postcss.config.mjs`, `components.json`, `src/lib/utils.ts`, `src/app/globals.css`, `src/components/ui/button.tsx`, `tests/unit/css-layers.test.ts`
- Modify: `package.json`, `AGENTS.md`, `.stitch/DESIGN.md`, `src/app/layout.tsx`, `src/ui/workspace/workspace.css`, `src/ui/item-detail/item-detail.css`, 以及 38 处分散 `.css` 导入文件
- Test: `tests/unit/css-layers.test.ts`, `tests/e2e/workspace-style.spec.ts`, `tests/e2e/p2-pages-style.spec.ts`, `tests/e2e/p4-phase-2.spec.ts`

**Interfaces:**

- Produces:
  - `cn(...inputs: ClassValue[]): string` in `src/lib/utils.ts`
  - `Button`, `buttonVariants` in `src/components/ui/button.tsx`
  - Global CSS cascade layer order `@layer theme, base, legacy, components, utilities;` and `:root` `--ws-*` tokens (with `--ws-text-muted: #5c6470`) mapped to `@theme inline` in `src/app/globals.css`
  - Global `[data-status-color='slate'|'blue'|'indigo'|'violet'|'emerald'|'amber'|'orange'|'rose']` token selectors usable inside body-level Portals

- [ ] **Step 1: Write the failing unit test pinning CSS layer architecture, token elevation, and WCAG AA contrast (Review Focus #1, #2, #3)**

In `tests/unit/css-layers.test.ts`, write tests:

- `centralizes_all_legacy_css_imports_in_globals_css`: recursively scans `src/app/` and `src/ui/` `.ts`/`.tsx` files and asserts zero relative/aliased `.css` imports except `src/app/layout.tsx` importing `'@fontsource-variable/inter'` and `'./globals.css'`.
- `declares_cascade_layers_and_maps_ws_tokens_in_globals_css`: reads `src/app/globals.css` and asserts it begins with `@layer theme, base, legacy, components, utilities;`, imports all 10 legacy stylesheets with `layer(legacy)`, includes `@theme inline` mapping `--color-primary: var(--ws-primary)` and `--color-muted-foreground: var(--ws-text-muted)`, and contains no external `https://fonts.googleapis.com` URL.
- `exposes_ws_tokens_on_root_with_wcag_aa_muted_contrast`: reads `src/ui/workspace/workspace.css` and asserts `:root` defines `--ws-bg: #f5f6f8`, `--ws-surface-hover: #f1f5f9`, `--ws-text-muted: #5c6470`, that `[data-status-color='blue']` is not scoped under `.ws-page`, and computes WCAG 2.0 contrast ratio verifying `#5c6470` achieves `>= 4.5` on both `#f1f5f9` and `#f5f6f8`.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/css-layers.test.ts`  
Expected: FAIL (`src/app/globals.css` does not exist; 38 scattered `.css` imports exist; `--ws-text-muted` is `#6b7280`).

- [ ] **Step 3: Install Phase A dependencies and configure Tailwind v4 + `shadcn/ui` (Base UI) + offline `Inter`**

- Install dependencies via npm:
  - Runtime: `@base-ui/react`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`, `@fontsource-variable/inter`
  - Dev: `tailwindcss`, `@tailwindcss/postcss`, `tw-animate-css`, `@axe-core/playwright`
- Create `postcss.config.mjs` exporting `{ plugins: { '@tailwindcss/postcss': {} } }`.
- Create `components.json` configured for Next.js App Router RSC + Tailwind v4 + Base UI (`base: "base"`, `aliases: { components: "@/components", ui: "@/components/ui", lib: "@/lib", utils: "@/lib/utils" }`, `tailwind.css: "src/app/globals.css"`).
- Create `src/lib/utils.ts` exporting `cn(...inputs: ClassValue[]): string` (`twMerge(clsx(inputs))`).
- Create `src/components/ui/button.tsx` using Base UI / `cva` variants aligned to `--ws-primary`, `--ws-border`, `--ws-radius-sm` (`6px`).
- Create `src/app/globals.css` with:
  - `@layer theme, base, legacy, components, utilities;`
  - `@import "tailwindcss";` and `@import "tw-animate-css";`
  - `@theme inline { ... }` mapping every token listed in Spec Section 3.3
  - All 10 existing stylesheets imported with `layer(legacy)` in dependency order (`workspace.css` → `app-shell.css` → `table.css` → `board.css` → `item-detail.css` → `reporting.css` → `management.css` → `my-tasks.css` → `charts.css` → `workload.css`)
  - Explicit `@layer legacy` Preflight guardrails for `dialog.ws-dialog { margin: auto; }`, `fieldset`, `legend`, `<progress>`, and `.item-markdown` headings/lists/blockquotes/code.
- Update `src/ui/workspace/workspace.css`: move `--ws-*` custom properties to `:root`, update `--ws-text-muted: #5c6470`, prepend `'Inter Variable'` to `font-family`, remove `.ws-page` ancestor prefix from `[data-status-color='...']` selectors.
- Update `src/ui/item-detail/item-detail.css`: ensure `.item-markdown` explicitly defines `h1`–`h3` sizes/margins, `ul { list-style: disc; padding-left: 1.4em; }`, `ol { list-style: decimal; padding-left: 1.4em; }`, `blockquote`, `p`, `pre`, `code` so Preflight never flattens Markdown rendering.
- Remove all 38 scattered `.css` imports from `src/app/**` and `src/ui/**`; import `'@fontsource-variable/inter'` and `'./globals.css'` in `src/app/layout.tsx`.
- Update `AGENTS.md` (per Spec Section 3.1) and `.stitch/DESIGN.md` (`#6b7280` → `#5c6470`).

- [ ] **Step 4: Run unit tests, typecheck, build, and style E2E regression tests**

Run:
`npm run test:unit -- tests/unit/css-layers.test.ts`  
`npm run typecheck && npm run build`  
`npm run test:e2e -- tests/e2e/workspace-style.spec.ts tests/e2e/p2-pages-style.spec.ts tests/e2e/p4-phase-2.spec.ts`  
Expected: PASS across all unit, build, and desktop/390px E2E checks with zero layout regression.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json postcss.config.mjs components.json AGENTS.md .stitch/DESIGN.md src/ tests/unit/css-layers.test.ts
git commit -m "feat(p5-a): initialize Tailwind v4 @layer legacy, shadcn/ui Base UI, offline Inter, and WCAG token calibration"
```

---

### Task 2: 全站 `lucide-react` 线性图标系统统一

**Files:**

- Modify: `src/app/login/forms.tsx`, `src/ui/workspace/{project-header,popover,create-item-dialog,iteration-rollover-dialog}.tsx`, `src/ui/table/{toolbar,work-table,assignee-cell}.tsx`, `src/ui/board/{board-toolbar,board,status-manager-dialog}.tsx`, `src/ui/item-detail/{item-detail-drawer,checklist-section,hierarchy-section}.tsx`, `src/ui/charts/echart.tsx`, `src/ui/reporting/changes-filter-bar.tsx`, `src/ui/workload/{workload-dashboard,capacity-modal}.tsx`
- Test: `tests/unit/workspace-header.test.ts`, `tests/e2e/workspace-style.spec.ts`, `tests/e2e/p3-phase-a.spec.ts`

**Interfaces:**

- Consumes: `lucide-react` named icon imports (`Eye`, `EyeOff`, `ChevronDown`, `X`, `ExternalLink`, `MoreHorizontal`, `GripVertical`, `Plus`, `ArrowLeft`, `ArrowRight`, `ArrowUp`, `ArrowDown`, `Table2`, `Kanban`, `BarChart3`, `History`, `Search`, `SlidersHorizontal`, `Layers`, `ArrowUpDown`, `Columns3`, `Download`, `Settings`, `Calendar`, `Trash2`, `Globe`, `RefreshCw`)
- Produces: Consistent `size={15 | 16}`, `strokeWidth={1.75}`, `aria-hidden="true"` icon usage across all pages and toolbars while preserving every existing Chinese visible label and accessible `aria-label`

- [ ] **Step 1: Write failing unit assertions for icon accessibility and absence of legacy Unicode chrome**

In `tests/unit/workspace-header.test.ts`, add test `renders_header_tabs_and_scope_trigger_with_decorative_svg_icons_and_preserved_names`:

- Renders `ProjectHeader` via `renderToStaticMarkup` and asserts `<svg` icons carry `aria-hidden="true"`, tab links keep exact accessible text (`表格`、`看板`、`成员统计`、`变更记录`), and trigger no longer renders raw `▾` glyph.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/workspace-header.test.ts`  
Expected: FAIL (`WorkspacePopover` still renders `▾` and tabs have no decorative `<svg>`).

- [ ] **Step 3: Replace hand-written SVGs and Unicode UI glyphs with `lucide-react` icons**

- In `src/app/login/forms.tsx`: replace inline eye/eye-off `<svg>` paths with `Eye` / `EyeOff` (`size={16}`, `strokeWidth={1.75}`, `aria-hidden="true"`), keeping `aria-label="切换密码可见性"` and `aria-pressed`. Keep brand mark `<svg>` in `src/ui/shell/app-topbar.tsx`.
- In `src/ui/workspace/popover.tsx`: replace `▾` with `ChevronDown` (`size={14}`, `aria-hidden="true"`).
- In `src/ui/workspace/project-header.tsx`: add subtle leading icons (`Table2`, `Kanban`, `BarChart3`, `History`, `Settings`, `RefreshCw`) with `aria-hidden="true"`; preserve exact accessible link/button names and double-row structure (no extra global topbar).
- In `src/ui/table/toolbar.tsx`, `src/ui/board/board-toolbar.tsx`, `src/ui/table/work-table.tsx`, `src/ui/table/assignee-cell.tsx`: replace `▾`, `↑`, `↓`, `×`, `+` with Lucide icons and add leading icons to toolbar popover triggers & search input; preserve all Chinese text labels (`视图`, `筛选`, `分组`, `排序`, `列`, `更多`, `管理状态`, `新建工作项`).
- In `src/ui/board/board.tsx`, `src/ui/board/status-manager-dialog.tsx`, `src/ui/workspace/{create-item-dialog,iteration-rollover-dialog}.tsx`, `src/ui/item-detail/{item-detail-drawer,checklist-section,hierarchy-section}.tsx`, `src/ui/charts/echart.tsx`, `src/ui/reporting/changes-filter-bar.tsx`, `src/ui/workload/{workload-dashboard,capacity-modal}.tsx`: replace `⠿`, `⋯`, `×`, `↗`, `←`, `→` with `GripVertical`, `MoreHorizontal`, `X`, `ExternalLink`, `ArrowLeft`, `ArrowRight`, `Download`, `Globe` while keeping every existing `aria-label` intact (e.g., `关闭`, `列操作 <状态名>`, `上移`, `下移`).

- [ ] **Step 4: Run unit tests, typecheck, lint, and workspace E2E tests**

Run:
`npm run test:unit -- tests/unit/workspace-header.test.ts`  
`npm run lint && npm run typecheck`  
`npm run test:e2e -- tests/e2e/workspace-style.spec.ts tests/e2e/p3-phase-a.spec.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ tests/unit/workspace-header.test.ts
git commit -m "feat(p5-a): unify iconography across workspace and auth pages with lucide-react"
```

---

### Task 3: `sonner` 全局轻提示收口（保留页内 `role="alert"` 错误横幅）

**Files:**

- Create: `src/components/ui/sonner.tsx`, `src/ui/workspace/toast.ts`
- Modify: `src/app/layout.tsx`, `src/ui/workspace/create-item-dialog.tsx`, `src/ui/table/work-table.tsx`, `src/ui/board/board.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/settings/{workflow-settings-panel,custom-fields-panel}.tsx`
- Test: `tests/e2e/table.spec.ts`, `tests/e2e/release.spec.ts`, `tests/e2e/p3-phase-a.spec.ts`, `tests/e2e/p3-phase-b.spec.ts`

**Interfaces:**

- Consumes: `sonner` (`Toaster`, `toast`), `lucide-react` (`CheckCircle2`, `AlertCircle`, `Info`), `:root` `--ws-*` tokens (Task 1)
- Produces:
  - `<Toaster />` in `src/components/ui/sonner.tsx` mounted once in `src/app/layout.tsx` (styled via `--ws-surface`, `--ws-border`, `--ws-text`, `--ws-shadow-md`, bottom-right position)
  - `notifySuccess(message: string, options?: { actionLabel?: string; href?: string; onAction?: () => void }): void` in `src/ui/workspace/toast.ts` (renders accessible `role="status"` toast with optional Link/navigation action)

- [ ] **Step 1: Verify existing E2E toast/status/alert assertions baseline (Review Focus #4)**

Run: `npm run test:e2e -- tests/e2e/table.spec.ts tests/e2e/p3-phase-a.spec.ts`  
Expected: PASS before refactor (confirming exact baseline assertions for `getByRole('status')`, `drawer.getByRole('status')`, and `region.getByRole('alert')`).

- [ ] **Step 2: Create `src/components/ui/sonner.tsx` and `src/ui/workspace/toast.ts`, mount in `src/app/layout.tsx`**

- In `src/components/ui/sonner.tsx`: wrap `SonnerToaster` with `position="bottom-right"`, `closeButton`, `richColors={false}`, custom `icons` from `lucide-react`, and `toastOptions` binding `--ws-surface`, `--ws-border`, `--ws-text`, `--ws-shadow-md`, ensuring toast items expose `role="status"` so `page.getByRole('status')` matches cleanly.
- In `src/ui/workspace/toast.ts`: implement `notifySuccess(message, options)` using `toast.custom` or `toast.success` with explicit `role="status"` wrapper and optional `<Link>` / `router.push` 「查看详情」 action so Playwright `getByRole('status').getByRole('link', { name: '查看详情' })` works identically.
- Mount `<Toaster />` inside `<body>` in `src/app/layout.tsx`.

- [ ] **Step 3: Migrate transient success notices to `notifySuccess` while preserving inline `role="alert"` banners**

- In `src/ui/workspace/create-item-dialog.tsx`: delete inline `toastStyle`, `toastTextStyle`, `toastLinkStyle`, `toastCloseStyle` and `createdToast` state; call `notifySuccess(\`已创建 ${project.code}-${res.item.number} · ${res.item.title}\`, { actionLabel: '查看详情', href: \`/projects/${project.id}/items/${res.item.id}\` })`. Keep inline `submitError` `role="alert"`.
- In `src/ui/table/work-table.tsx` & `src/ui/board/board.tsx`: move non-blocking success notices (`已更新`, `已迁移`, `已批量更新`, `已归档`, `已恢复`, `状态已更新`, `已创建`) to `notifySuccess` (with optional `查看详情` href); keep `error` state rendered inline as `role="alert"` inside `<section aria-label="工作项表格">` and `<section aria-label="工作项看板">` so `region.getByRole('alert')` tests stay untouched.
- In `src/ui/settings/workflow-settings-panel.tsx` & `src/ui/settings/custom-fields-panel.tsx`: move success notices to `notifySuccess`, keeping inline `role="alert"` for errors.
- In `src/ui/item-detail/item-detail-editor.tsx`: trigger `notifySuccess` on save/restore AND retain subtle inline `role="status"` sync text inside the editor footer so `drawer.getByRole('status')` in `p3-phase-a.spec.ts` remains 100% compatible without redundant banner jump.

- [ ] **Step 4: Run E2E suites covering all table, board, drawer, and settings feedback paths**

Run: `npm run test:e2e -- tests/e2e/table.spec.ts tests/e2e/release.spec.ts tests/e2e/p3-phase-a.spec.ts tests/e2e/p3-phase-b.spec.ts`  
Expected: PASS with zero layout jump on transient success and all error alerts intact.

- [ ] **Step 5: Commit**

```bash
git add src/components/ui/sonner.tsx src/ui/workspace/toast.ts src/app/layout.tsx src/ui/workspace/create-item-dialog.tsx src/ui/table/work-table.tsx src/ui/board/board.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/settings/
git commit -m "feat(p5-a): consolidate transient notifications into global Sonner toaster"
```

---

### Task 4: 看板 `<DragOverlay>` 悬浮拖拽与 `KeyboardSensor` 增强

**Files:**

- Modify: `src/ui/board/board.tsx`, `src/ui/board/board.css`
- Test: `tests/e2e/board.spec.ts`

**Interfaces:**

- Consumes: `@dnd-kit/core` (`DragOverlay`, `KeyboardSensor`, `PointerSensor`, `type DragStartEvent`), `lucide-react` (`GripVertical`)
- Produces: Elevated floating `<BoardCardOverlay>` rendered inside `<DragOverlay>` during active drags, dashed placeholder card styling (`.board-card-dragging`) at source slot, and keyboard drag sensor alongside `PointerSensor`

- [ ] **Step 1: Add E2E assertion verifying floating drag overlay and no clipping during board drag**

In `tests/e2e/board.spec.ts`, add test `renders_floating_drag_overlay_and_moves_card_between_columns`:

- Starts pointer drag on a card's `[data-testid="drag-<id>"]`, moves pointer mid-way between columns, asserts `[data-testid="board-drag-overlay"]` is visible and source card carries `data-dragging="true"`, then releases on target column and verifies status persists after reload.

- [ ] **Step 2: Run board E2E test to verify the new test fails**

Run: `npm run test:e2e -- tests/e2e/board.spec.ts -g "renders_floating_drag_overlay"`  
Expected: FAIL (`[data-testid="board-drag-overlay"]` not found).

- [ ] **Step 3: Implement `<DragOverlay>`, `activeDrag` state, and `KeyboardSensor` in `src/ui/board/board.tsx`**

- Add `useSensor(KeyboardSensor)` to `useSensors(...)`.
- Track `activeDrag: { item: BoardCard; statusCategory: Status['category'] } | null` via `onDragStart` and clear in `onDragEnd` / `onDragCancel`.
- In `Card`: stop applying inline `transform` directly on the source `<article>` when dragging; instead set `data-dragging={isDragging ? 'true' : undefined}` styled as a subtle dashed outline placeholder (`opacity: 0.4; border-style: dashed;`).
- Render `<DragOverlay dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>` with a crisp elevated read-only preview card (`data-testid="board-drag-overlay"`, subtle `rotate-[1deg]` + `--ws-shadow-md` + `--ws-primary` border tint) aligned to `.stitch/designs/p5-board-workspace.png`.

- [ ] **Step 4: Run board E2E tests**

Run: `npm run test:e2e -- tests/e2e/board.spec.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/board/board.tsx src/ui/board/board.css tests/e2e/board.spec.ts
git commit -m "feat(p5-a): add floating DragOverlay and KeyboardSensor to Kanban board"
```

---

### Task 5: `@axe-core/playwright` 全站 WCAG 2 AA 自动无障碍巡检与阶段 A 全量验收

**Files:**

- Create: `tests/e2e/a11y.spec.ts`
- Modify: 仅修复 `axe-core` 实测暴露的局部对比度或无障碍标签缺陷（如有）
- Test: `tests/e2e/a11y.spec.ts` + 全量 CI 门禁

**Interfaces:**

- Consumes: `@axe-core/playwright` (`AxeBuilder`), `startTestWeb`, `withTestDatabase` (`tests/support/`)
- Produces: Automated WCAG 2.0 A / AA E2E gate covering all 9 core routes and key open-overlay states (excluding `.chart-canvas`)

- [ ] **Step 1: Write `tests/e2e/a11y.spec.ts` scanning all core routes and interactive states (Review Focus #5)**

In `tests/e2e/a11y.spec.ts`:

- Seed a realistic workspace (admin, member, project with active iteration, 4 custom-colored statuses, parent/child items with schedule/estimates, comments/checklist, workload capacity override).
- Helper `expectNoSeriousA11yViolations(page)`: runs `new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('.chart-canvas').analyze()` and asserts `results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')` equals `[]` (printing detailed node selectors + failure summaries on failure).
- Scan at `1280×800`:
  1. `/login`
  2. `/projects`
  3. `/my-tasks`
  4. `/projects/<id>` (表格默认态 + 打开「筛选」浮层态 + 打开右侧详情抽屉 `?item=<id>` 态)
  5. `/projects/<id>?tab=board` (看板态)
  6. `/projects/<id>/stats`
  7. `/projects/<id>/changes`
  8. `/workload` (总览态 + 打开「容量设置」弹窗态)
  9. `/projects/<id>/settings` & `/admin`

- [ ] **Step 2: Run `a11y.spec.ts` and inspect any flagged violations**

Run: `npm run test:e2e -- tests/e2e/a11y.spec.ts`  
Expected: Either PASS immediately or list concrete `critical`/`serious` nodes to fix.

- [ ] **Step 3: Fix any flagged contrast / label / ARIA violations and re-run `a11y.spec.ts`**

- Apply minimal targeted fixes adhering to `--ws-*` tokens without altering domain semantics.
- Re-run `npm run test:e2e -- tests/e2e/a11y.spec.ts` → Expected: PASS (0 `critical`, 0 `serious`).

- [ ] **Step 4: Run full Phase A CI gate (including offline standalone build check)**

Run:
`npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`  
Expected: All unit, integration, 14 E2E suites (13 existing + `a11y.spec.ts`), lint, typecheck, and `next build` PASS.

- [ ] **Step 5: Commit**

```bash
git add tests/e2e/a11y.spec.ts src/
git commit -m "test(p5-a): add axe-core Playwright WCAG 2 AA accessibility gate across core routes"
```
