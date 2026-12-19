---
title: 工作区导航壳层、视觉令牌与前端底座
category: 工作台与视图
summary: 桌面双视口边界、76px 窄侧栏与默认首页、项目共用页头、--ws-* 令牌与 Tailwind v4/@layer legacy 前端底座
---

# 工作区导航壳层、视觉令牌与前端底座

## 桌面视口边界与导航壳层

- **桌面双视口唯一口径**：全站 UI 设计、实现、E2E 与视觉验收仅支持桌面浏览器，以 **`1280×800`** 与 **`1920×1080`** 为唯一基线，支持中英文双语，无需适配或验收手机视口（[2026-12-13 @34d1193]、[2026-12-17 @08b9687]）。
  > 演进：[2026-12-13 @34d1193] P0–P8 早期设计中要求的 `390×844` 手机窄屏适配与防溢出条款已随 V2 桌面体验收敛正式废止。
- **76px 窄侧栏统一壳层**（`src/app/workspace-frame.tsx`、`src/ui/shell/workspace-rail.tsx`）：
  - 所有登录后受保护业务页统一采用左侧 `76px` 窄侧栏 + `minmax(0, 1fr)` 主内容区；主入口依次为「工作台」「当前项目」「项目库」「人力」，底部仅对工作区管理员显示「工作区管理」，账号区保留「退出登录」（[2026-12-13 @34d1193]）。
  - **「当前项目」会话记忆与失权回退**：按 `userId` 隔离在 `sessionStorage` 记录本次会话最近成功进入的项目 ID；优先打开当前项目，其次核对服务端传入的 `visibleIds`（含已归档可见项目），首次进入、失权或切换账号时安全回退 `/projects`，杜绝跨账号闪现旧项目（[2026-12-13 @34d1193]）。
  - **统一默认落点**：登录、首次改密成功、已登录访问 `/login` 及访问根路径 `/` 统一进入 `/my-tasks`（含工作区管理员），有效深链接仍直达目标路由（[2026-12-13 @34d1193]）。
  > 演进：[2026-12-13 @34d1193] 取代 P1–P3「无左侧栏、仅顶部栏且默认落 `/projects`（工作区管理员落 `/admin`）」的早期壳层方案。

### 全站页面壳层分布

| 壳层形态                      | 覆盖路由                                                        | 关键布局约束（[2026-12-04 @e14d626]、[2026-12-13 @34d1193]）    |
| ----------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------- |
| 居中认证单卡（`≤ 420px`）     | `/login`、`/change-password`                                    | 不挂侧栏导航，高对比 `role="alert"` 报错，登录页保留密码显隐    |
| 窄侧栏 + 定宽/仪表盘主区      | `/my-tasks`、`/projects`、`/workload`、`/admin`                 | 统一 `WorkspaceFrame` 装配，`/admin` 含账户/项目/全局令牌三标签 |
| 窄侧栏 + 单行 `ProjectHeader` | `/projects/[projectId]`（表/看板/时间线）、`/stats`、`/changes` | 共享项目范围、搜索与筛选上下文，主区全宽避免挤压表格与画布      |
| 窄侧栏 + 返回子顶栏           | `/items/[itemId]`、`/settings`、`/settings/tokens`              | 设置页采用左侧 `240px` sticky 锚点导航 + 右侧全量挂载卡片区     |

## 项目共用页头与跨视图状态同步

- **单行桌面项目页头**（`src/ui/workspace/project-header.tsx`、`src/shared/workspace-model.ts`）：
  - 展示项目名称、不可变代号、范围选择器（待办池、活跃迭代、`<details>` 折叠的历史归档迭代）、当前迭代起止日期与归档徽标；右侧按权限提供迭代结转与项目设置入口；桌面端严格保持单行不跳行（[2026-12-16 @7dc8f51]、[2026-12-10 @1b2804a]、[2026-12-13 @34d1193]）。
  - 5 个项目页签依次为 `表格 | 看板 | 时间线 | 成员统计 | 变更记录`；`成员统计` 仅在选定具体迭代时有效，在统计页切到待办池时自动跳转待办池表格（直连 `/stats?scope=backlog` 仍展示提示页）（[2026-12-16 @7dc8f51]）。
- **三视图 URL 状态共享**（`src/ui/workspace/query-parsers.ts` + `nuqs`）：
  - `表格 / 看板 / 时间线` 共享 `scope`、`q`（搜索词，250ms 防抖同步）、`qf`（快捷筛选）、`view`、`config` 与 `item`；切换视图清除失效游标与原视图临时多选，表格专属 `archived=1` 不带入看板与时间线（[2026-12-07 @a588fc8]、[2026-12-13 @34d1193]）。

## 视觉令牌与 CSS 分层机制

- **固定浅色视觉系统**：全站严格遵守 [网页配色规范](../../DESIGN.md)，不提供深色模式切换；全部色值、圆角与阴影由 `--ws-*` 单一驱动，状态、优先级与风险始终配文字或符号而非单靠颜色（[2026-12-04 @e14d626]、[2026-12-07 @a588fc8]）。
- **Portal 变量可见性与对比度**：全部 `--ws-*` 令牌定义于 `:root`，且 8 组 `[data-status-color="..."]` 不绑定 `.ws-page` 祖先，确保挂载至 `<body>` 的 Base UI 浮层读取同一色板；次级正文色 `--ws-text-muted: #5c6470` 在全站浅灰/白底满足 WCAG 2.0 AA `≥ 4.5:1`（[2026-12-07 @a588fc8]）。
- **`@layer legacy` 级联分层**（`src/app/globals.css`、`src/app/layout.tsx`）：
  - 显式声明 `@layer theme, base, legacy, components, utilities;`：10 个既有 `src/ui/**/*.css` 文件统一在 `src/app/globals.css` 以 `layer(legacy)` 导入（优先级 `base < legacy < components < utilities`），**严禁在任何 TSX 中零散导入 `.css`**，且不增加 legacy CSS 棘轮行数（[2026-12-07 @a588fc8]）。
  - **100% 离线打包**：字体通过 `@fontsource-variable/inter` 随 Next.js `standalone` 镜像打包，严禁请求 Google Fonts 或任何外网 CDN（[2026-12-07 @a588fc8]）。

## 前端底座与共享交互原语

- **允许与禁止边界**（[2026-12-07 @a588fc8]）：
  - 采用 **Tailwind CSS v4** + **`shadcn/ui`（`@base-ui/react` 底座）** 原子组件（`src/components/ui/`，零业务领域依赖），辅以 `lucide-react`、`sonner`、`@dnd-kit/{core,sortable,utilities}`、`echarts/core`、`date-fns` v4 + `react-day-picker` v9、`nuqs`、`react-markdown` + `remark-gfm`。
  - **严禁引入** Ant Design、MUI、Chakra、Arco、Semi、Tiptap/Lexical、Framer Motion、Redux/Zustand、TanStack Table/Query 或运行时 CSS-in-JS 库。
- **Toast vs 页内错误分工**：瞬态成功提示与阻塞软提醒统一使用全局 `sonner`（`src/components/ui/sonner.tsx`）；表单校验失败、乐观锁冲突（`409`）、工作流禁止流转与权限错误**必须保留上下文内持久 `role="alert"` 横幅**，不得仅靠自动消失的 Toast 提示（[2026-12-07 @a588fc8]）。
- **高频领域控件复用**：
  - `WorkspacePopover`（`src/ui/workspace/popover.tsx`）：Portal 自动翻转避让，支持 `iconOnly` 紧凑图标按钮；
  - `StatusSelect` / `PrioritySelect` / `ItemTypeSelect` / `MemberCombobox`（`src/ui/workspace/`）：带语义色点/图标与中文搜索，保留可读 `aria-label` 与 `role="combobox"`/`option`；
  - `DatePicker` / `DateRangePicker` / `SchedulePicker`（`src/ui/date/`）：保留可键入 `YYYY-MM-DD` 文本输入与中文月历双模体验；
  - `SortableList`（`src/ui/workspace/sortable-list.tsx`）：覆盖验收清单、看板状态列、表格列序与自定义字段排序，内置键盘拖拽无障碍（[2026-12-07 @a588fc8]、[2026-12-12 @d6a4bce]）。

## 表格与并排详情首屏原则与项目设置壳层

- **表格与并排详情四条首屏原则**（[2026-12-16 @7dc8f51]）：
  1. **先核对，再阅读**：并排详情优先展示可换行完整标题、负责人、状态与排期，再展示描述、验收清单与附件；空内容保留直接操作入口，避免大面积占位；
  2. **保留用户选择**：打开并排详情时不隐藏用户已选列、列序或冻结设置，空间不足时由表格内部独立横向滚动，关闭后恢复滚动位置与原行焦点；
  3. **滚动限于内容**：表格与详情均不撑出页面级滚动条，也不用裁切或缩字替代可读性；吸底保存栏始终可达且不遮挡键盘焦点；
  4. **宽度管重排，高度管阅读**：表格工具栏按剩余宽度精简；详情优先保障验收清单、附件与保存栏占位，再将全部剩余高度分给描述区。
- **项目设置页壳层**（`src/ui/settings/settings-nav-shell.tsx`）：`/projects/[projectId]/settings` 采用左侧 `240px` sticky 锚点分组导航（Scroll-Spy 高亮：基本信息、迭代管理、状态与工作流、自定义字段、工作项模板、项目成员、只读 API 令牌、审计日志及底部分隔的危险操作）+ 右侧全量挂载分组卡片区，兼容 `?statusType=` 回跳、浏览器 `Ctrl+F` 搜索与表单提交（[2026-12-10 @9c73b7f]）。
