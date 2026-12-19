---
title: 时间线排期视图
category: 工作台与视图
summary: 自研 React + SVG 时间轴、日/周刻度与自适应窗口、父子包络条、拖拽调期、未排期一键落点与依赖倒挂连线
---

# 时间线排期视图

## 路由、查询边界与数据预算

- **路由与参数共享**：挂载于 `/projects/[projectId]?tab=timeline`（位于 `表格 | 看板 | 时间线 | 成员统计 | 变更记录`），支持 `scale=day|week`（默认 `week`）与 `group=hierarchy|assignee`（默认 `hierarchy`）；与表格、看板共享 `scope`、搜索 `q`、快捷筛选 `qf`（含 `blocked`）、筛选条件与 `?item=<id>` 覆盖式详情抽屉，切范围时由 `resolveScopeRedirect` 完整透传（[2026-12-10 @1b2804a]、[2026-12-13 @34d1193]）。
- **查询上限与并发聚合**（`src/server/views/timeline.ts`、`src/shared/timeline-model.ts`）：
  - 仅加载未归档工作项（切至时间线自动忽略 `archived=1`），按 `coalesce(start_date, due_date, '9999-12-31') ASC, number ASC, id ASC` 排序，单次上限 **`TIMELINE_MAX_ITEMS = 500`**，超限时返回 `truncated = true` 并提示通过筛选缩小范围（[2026-12-10 @1b2804a]）。
  - 并行批量拉取 `loadHierarchySummaries` 与同屏项之间的 `blocks` 边（`listBlocksEdgesAmongItems`），并在主查询内联标量子查询计算 `blockedByCount` 与 `hasActiveChildInScope`（0 额外 SQL 往返）；`todayIso` 由服务端按 `APP_TIMEZONE` 计算透传，保证今日线与全站业务时区一致（[2026-12-10 @1b2804a]）。

## 刻度、窗口自适应与分组模式

- **自研零三方甘特实现**：使用 React + Tailwind v4 + SVG 浮层实现（`src/ui/timeline/`），不引入第三方甘特库，不增加 legacy CSS 行数（[2026-12-10 @1b2804a]）。

| 刻度模式 | 像素密度    | 双行表头格式               | 左右时间窗口缓冲   | 对齐与视觉标记（[2026-12-10 @1b2804a]）              |
| -------- | ----------- | -------------------------- | ------------------ | ---------------------------------------------------- |
| `day`    | `36px / 天` | `YYYY年M月` + `日（周几）` | 左 7 天 / 右 14 天 | 周末列浅灰底色；蓝色今日竖线；迭代起止垂直虚线       |
| `week`   | `18px / 天` | `YYYY年M月` + `W周/周一`   | 左 7 天 / 右 21 天 | 左侧对齐周一；周末列浅灰底色；工具栏支持「定位今天」 |

- **窗口计算规则**：迭代范围取 `[iteration.startsOn, iteration.endsOn]` 与所有已排期项日期的并集；待办池取已排期项日期区间（无排期项时默认 `[today - 7d, today + 35d]`）；空迭代仍支持按权限新建工作项（[2026-12-10 @1b2804a]、[2026-12-13 @34d1193]）。
- **两种分组模式**（`src/ui/timeline/timeline-grid.tsx`）：
  - **`hierarchy`（层级树，默认）**：顶层行包含根工作项与父项不在当前结果集内的孤立子项（带 `↳ CODE-N` 标签），子项缩进挂在父项下方支持展开/折叠（[2026-12-10 @1b2804a]）。
  - **`assignee`（按负责人）**：有效成员按姓名排序，已退出/停用成员随后，「未分配」置底；分组头显示已排期项数与预估人天合计，汇总人天严格跳过 `hasActiveChildInScope === true` 的父项，沿用 Leaf-First 去重口径杜绝父子重复累加（[2026-12-10 @1b2804a]）。

## 横道条、单边日期与父需求包络

`resolveItemBar`（`src/shared/timeline-model.ts`）与 `TimelineBar`（`src/ui/timeline/timeline-bar.tsx`）统一定义 4 类时间条与拖拽语义，切至「按负责人」分组时沿用同一判定，保证已排期与未排期集合不因切换分组而跳变（[2026-12-10 @1b2804a]、[2026-12-13 @34d1193]）：

| 条类型         | 判定条件                                          | 视觉与点击行为                | 拖拽平移（`move`）与拉手调期（`resize`）规则                             |
| -------------- | ------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------ |
| `explicit`     | `startDate` 与 `dueDate` 均非空                   | 状态语义色实心条 + 阻塞小图标 | 平移保持原跨度；左右拉手调边并钳制 `startDate <= dueDate`                |
| `single_start` | 仅 `startDate` 非空（不推测截止日）               | 虚线边框单日短条（`≥ 20px`）  | 平移保留单边仅改 `startDate`；拉动左右拉手补齐完整区间                   |
| `single_due`   | 仅 `dueDate` 非空（**绝不根据截止日推测开始日**） | 虚线边框单日短条（`≥ 20px`）  | 平移保留单边仅改 `dueDate`；拉动左右拉手补齐完整区间                     |
| `envelope`     | 父项无自身日期且存在 ≥ 1 个当前范围已排期子项     | 半透明带端点三角只读包络条    | 只读不可拖拽；拖动子任务时按 `[min(childStart), max(childEnd)]` 实时随动 |

- **未排期工作项与一键落点**（`src/ui/timeline/timeline-unscheduled.tsx`）：
  - 既无自身日期又无子任务包络的工作项不占空时间轴行，收口在底部可折叠「未排期工作项」区（当已排期项为 0 时自动展开，否则默认折叠）（[2026-12-10 @1b2804a]）。
  - 非只读态提供「一键排期」（`computeQuickScheduleDates`）：迭代范围起点取 `max(todayIso, iteration.startsOn)`（若 `todayIso > iteration.endsOn` 则取 `iteration.startsOn`），待办池取 `todayIso`；持续自然日数取 `max(1, ceil(estimateDays ?? 1))`，迭代内尽量不越过 `iteration.endsOn` 且保证 `dueDate >= startDate`（[2026-12-10 @1b2804a]）。

## 拖拽排期与只读约束

- **交互与乐观保存**（`src/actions/timeline.ts`、`src/ui/timeline/timeline-view.tsx`）：
  - 点击条身（位移 `< 4px`）打开右侧覆盖式 `?item=<id>` 详情抽屉，不触发写库；拖拽过程实时显示目标日期浮标，松手若日期有变即乐观更新并调用 `updateTimelineScheduleAction`（直接复用 `editItem` 与乐观锁 `version`），成功刷新并失效 `/stats`、`/workload`，冲突或校验失败即刻回滚并弹出错误 Toast（[2026-12-10 @1b2804a]）。
- **只读边界**：仅在**项目已归档**或**工作项已归档**时禁用拖拽、改期与一键排期；历史已归档迭代遵循全站既有语义，仅禁用工具栏 `+ 新建工作项`，仍允许微调存量项排期（[2026-12-10 @1b2804a]）。

## 前置依赖连线与排期倒挂预警

- **SVG Finish-to-Start 折线**（`src/ui/timeline/timeline-connectors.tsx`、`computeDependencyConnectors`）：
  - 工具栏「依赖连线」开关默认开启；仅当 `source` 与 `target` 同处于当前展开可见行且均有有效时间条（含父包络条）时绘制正交折线箭头，并在拖拽任务条时随乐观坐标实时重绘（[2026-12-10 @1b2804a]）。
  - **排期倒挂高亮**：当 `source.statusCategory !== 'completed'` 且 `targetBar.effectiveStart < sourceBar.effectiveEnd`（前置未完成但后置计划提前开工）时，连线标记 `conflict = true` 并以玫瑰红高亮，悬浮提示具体冲突日期；悬停关联行或连线时加粗高亮（[2026-12-10 @1b2804a]）。
  - **禁止自动级联改期**：拖动前置项绝不自动推后下游工作项日期，避免静默误改他人跨迭代排期与大面积乐观锁冲突（[2026-12-10 @1b2804a]）。
