---
title: 团队人力、容量配置与撞期预警
category: 分析与负荷
summary: 三级容量优先级与折算公式、负载率分级与已退出/未分配豁免口径、跨项目权限与待办池去噪规则、W1-W5 撞期热力矩阵及请求缓存
---

# 团队人力、容量配置与撞期预警

## 三级容量基准与配置权限

`db/migrations/010_workload_capacity.sql` 建立三级容量数据模型，由 `src/server/reporting/capacity.ts` 与 `src/server/reporting/capacity-math.ts` 统一解析，同时服务 `/workload` 与 [项目统计、燃尽分析与变更记录](./reporting-and-analytics.md)（[2026-12-06 @d9bbd20]）：

| 优先级 | 数据表与字段                                                                               | 适用语义与约束                                                 | 写入权限与事务锁                                             |
| :----: | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------ |
|   1    | `member_month_capacities(user_id, month)`（`available_days`、`note` ≤ 120 字）             | 个人请假/非全职覆盖，允许 `0..31`（含整月休假 `0` 天）；可删除 | 工作区管理员，或与目标成员同属 ≥1 个活跃项目且任该项目管理员 |
|   2    | `workspace_month_capacities(month)`（`working_days`）                                      | 法定节假日月份公司统一工作日覆盖，`(0, 31]`；可删除恢复默认    | 仅工作区管理员（`withWorkspaceAdminTx` / `lockWorkspace`）   |
|   3    | `workspace.default_monthly_capacity`（默认 `21.00`）与 `default_weekly_capacity`（`5.00`） | 公司标准月/周工作日基准（`(0, 31]` 与 `(0, 7]`）               | 仅工作区管理员（`withWorkspaceAdminTx` / `lockWorkspace`）   |

- **多周期产能折算公式**（`src/server/reporting/capacity-math.ts`）：
  - **按月（`month`）**：直接取三级解析值 $C_M(u)$；
  - **按周（`week`）**：若该周涉及月份无个人/月度覆盖，恒取 `default_weekly_capacity`（默认 `5` 天）；存在覆盖时按周内每日所属月份日均产能累加 $\sum C_{M(d)}(u) / \text{Workdays}(M(d))$；
  - **月内 W1–W5 单周格**：设该周落入当月的自然工作日数 $w_k \in [0, 5]$、当月总自然工作日数 $W_M$，单格容量 $= C_M(u) \times w_k / W_M$（仅展示 $w_k > 0$ 的周列，且各周容量之和严格等于 $C_M(u)$）；
  - **整迭代（`iteration`）**：遍历迭代覆盖的各自然月，按重叠自然工作日占比累加 $C_M(u) \times \text{OverlapWorkdays}(I, M) / \text{Workdays}(M)$（[2026-12-06 @d9bbd20]、[2026-12-07 @d9f2e90]）。

## 负载率分级与豁免口径

- **有效成员（`active = true`）分级**（`classifyLoadStatus`）：
  - 当可用容量 $C > 0$：$\text{loadRate} = \text{assignedDays} / C$；`> 1` 判为**超标（`overloaded`，红）**、`0.8 <= loadRate <= 1` 判为**饱和健康（`healthy`，蓝/绿）**、`< 0.8` 判为**有余力（`available`）**；
  - 当 $C = 0$（整月休假）：若 `assignedDays > 0`，`loadRate = null` 且直接判为 **`overloaded`**（UI 显示「超标」，严禁出现 `Infinity%` 或 `NaN`）；若 `assignedDays === 0`，判为 `available`（显示「休假 / 0%」）（[2026-12-06 @d9bbd20]）。
- **已退出/停用成员与「未分配」豁免**：`active = false` 与 `assigneeId = null` 固定返回 `capacityDays: null`、`loadRate: null`、`status: null`——不触发个人超标标红、不计入「人力超标人数」、不被 `onlyOverloaded=1` 筛出，但保留展示与下钻便于转派或认领（[2026-12-06 @d9bbd20]）。
- **团队整体负载率口径**：顶部 KPI 卡片「团队整体负载率」$= \text{当期已排总人天} \div \text{团队总可用人天}$，其中分子**包含未分配与已退出成员名下需求人天**（副标明示「含未分配 X 天」），分母仅汇总有效成员可用产能（分母为 `0` 显示 `—`），真实反映团队总供给能否承接当期全部计划（[2026-12-06 @d9bbd20]）。

## 跨项目数据范围、权限隔离与缓存预算

- **严格成员项目隔离**：Web 路由 `/workload`（`src/server/reporting/workload.ts`）仅聚合 `listVisibleProjects(actor)` 返回的当前用户为有效成员的活跃项目（与 `/my-tasks` 权限模型一致；工作区管理员在 Web 端不绕过项目成员限制；归档项目不纳入默认团队人力）。无成员项目时渲染空状态而不报错（[2026-12-06 @d9bbd20]、[2026-12-08 @2432878]）。
- **活跃迭代 vs 待办池去噪边界**（与 [项目统计、燃尽分析与变更记录](./reporting-and-analytics.md) 共用估分插值与叶优先父子去重）：
  - **活跃迭代项**（`w.archived_at IS NULL AND w.iteration_id IS NOT NULL AND i.archived_at IS NULL`）：全部纳入活跃范围；已排期项按周期插值，未排日期项仅当所属迭代 `[starts_on, ends_on]` 与目标周期有交集（且未被父子去重抑制）时进入「未排日期」预警；
  - **待办池项**（`iteration_id IS NULL`）：**仅纳入已显式排期**（`start_date IS NOT NULL OR due_date IS NOT NULL`）的未归档项参与插值与「未填预估人天」预警；普通无日期的待办池条目绝不进入 `/workload` 或触发「未排日期」预警（[2026-12-06 @d9bbd20]）。
- **成员名单范围**：展示所选可见项目下全部有效成员（含当期 `0` 人天成员以暴露空闲余力，排除内置 `LOCAL_ADMIN_LOGIN`），叠加当期有任务的已退出成员与置底的「未分配」行（[2026-12-06 @d9bbd20]）。
- **单次渲染请求缓存与 SQL 预算**：`src/server/reporting/workload-cache.ts` 通过 `AsyncLocalStorage` 提供 `withWorkloadScopeCache`，在页面渲染中去重 `getTeamWorkload` 与 `listWorkloadDrilldownItems` 重复的 `listVisibleProjects` 和活跃工作项查询，并以单条 SQL `loadWorkloadCapacityBundle` 并行拉取容量解析器与权限快照，受防 N+1 预算 `getTeamWorkload <= 11` 保护（[2026-12-08 @d7d9ca4]）。

## 页面交互、W1–W5 撞期热力与下钻

- **URL 状态契约**（`src/ui/workload/workload-dashboard.tsx`、`src/ui/workload/workload-filter-card.tsx`、`src/ui/workload/workload-kpi-section.tsx`）：支持 `period=month|week`（默认 `month`）、`month`、`week`、`projects`（多选项目；单选即单项目全范围人力视图）、`type=all|task|requirement|defect`（默认 `all`）、`status=active|open`（含已完成 / 仅剩余未完成）、`onlyOverloaded=1`、下钻参数（`member`、`weekIdx`、`projectId`、`alert=unscheduled|unestimated`）与抽屉参数（`drawerProject`、`item`），统一由 `nuqs` 同步（[2026-12-06 @d9bbd20]、[2026-12-07 @a588fc8]）。
- **核心可视化与交互**：
  - **成员负载排行柱状图**（`src/ui/charts/workload-chart-options.ts`、`src/ui/charts/workload-chart-media.ts`）：按负载率降序排列（超标置顶、未分配沉底），按项目 8 色调色板（`src/ui/charts/project-colors.ts`）堆叠，叠加公司标准月/周红色虚线警戒线，点击图例可临时剥离单项目观察负载，支持导出图片；
  - **月内 W1–W5 周撞期热力矩阵**（`src/ui/workload/weekly-heatmap.tsx`，按月视图专属）：行对齐成员顺序、列显示当月各自然周区间与工作日数 + 末列「本月合计 / 负载率」；单周负载 `> 100%` 立即亮红标「撞期」（即使整月合计未超 21 天也能识别单周过载），悬浮 `Tooltip` 展示个人请假备注与周明细，点击周格精准过滤该成员该周重叠任务；
  - **人力投向双环形图与就地下钻**：并排展示按项目与按类型人天占比（附环比）；右侧下钻面板（`src/ui/workload/workload-drilldown-panel.tsx`）同时展示每项任务的总人天与折算至当期人天，点击条目直接打开详情抽屉就地调整排期、人天或负责人；有权管理员通过 `src/ui/workload/capacity-modal.tsx` 维护三级容量配置（[2026-12-06 @d9bbd20]）。

> 演进：[2026-12-18 @85322f1] `getTeamWorkload` 已接入 `tb reports workload`（支持全局工作区令牌跨全部活跃项目聚合，并在成员结果补齐 `assigneeLogin` 供 OpenCode 直连内网 TM 提醒，详见 [CLI、TUI 与远程 tb 执行](./cli-and-tb.md)）。
