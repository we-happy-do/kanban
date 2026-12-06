# P4 · 项目统计图表与跨项目团队人力负载设计

日期：2026-12-05  
目标版本：P4（分 2 个独立可验收垂直里程碑：阶段 1 数据底座与项目内统计看板 → 阶段 2 跨项目团队人力总览与容量配置）  
视觉蓝图：3 张 Stitch 桌面端设计稿（[`.stitch/metadata.json`](../../../.stitch/metadata.json) 中 `p4-project-stats` / `p4-team-workload` / `p4-capacity-modal`，沿用 [`Team Kanban Light Workspace`](../../../.stitch/DESIGN.md) 设计系统）

---

## 1. 背景、目标与取舍（Intent & Why）

P0–P3 已经建立了约 10 人研发团队的工作项管理、协作流程、父子拆解、自定义字段与跨项目「我的工作台」，但在**进度可视化与人力负荷管控**上仍存在明显缺口：

1. **缺乏可视化进度图表与周期视角**：`/projects/[projectId]/stats` 目前只有「单迭代 + 3 张纯数字 KPI 卡 + 成员完成率表格」，无法直观查看迭代燃尽/燃起趋势、无法一键切换「本周 / 指定月 / 整迭代」的已完成与未完成对比，也缺少「未完成」明细下钻。
2. **缺少人天评估与人力超标预警**：团队以「**一个 2–3 个月大迭代创建一个项目**」为主要节奏，平时按周追踪工作推进、按月结合公司标准工作日（默认 **21 人天/月**）做回顾并检查人力是否超标；由于成员会跨多个并行项目协作，仅看单项目任务条数既无法反映真实工作量，也抓不出跨项目过载和单周撞期风险。

### Goals（本轮达成目标）

借鉴飞书项目「度量与分析 / 产研迭代仪表盘 / 人员排期」中最贴合小团队的 4 项核心能力（**估分插值、负载率 %、月内周撞期识别、人力投向结构与环比**），分两个垂直里程碑连续交付：

- **阶段 1（迁移 `009_schedule_estimates.sql`）：工作项排期/预估人天底座 + 项目内统计看板升级**
  - 为工作项新增内置可选字段：**计划开始日期**（`start_date`）与 **预估人天**（`estimate_days`），贯通新建、表格、看板、详情抽屉/独立页、CSV 导出与只读 API/MCP。
  - 引入按需打包的官方 `echarts`（SVG 渲染器）轻量图表组件（同步更新 `AGENTS.md` 放开图表库限制），将 `/projects/[projectId]/stats` 升级为支持「本周 / 按月 / 整迭代」与「人天 / 事项数」切换的完整统计看板（含燃尽/燃起图、状态分布与每日完成趋势、人力投向、成员负载与未完成下钻）。
- **阶段 2（迁移 `010_workload_capacity.sql`）：跨项目「团队人力」总览 + W1–W5 撞期热力 + 容量配置**
  - 在全站顶栏新增 `/workload`（「团队人力」），跨当前用户有权访问的所有活跃项目聚合个人人天负载（权限模型与 `/my-tasks` 严格一致）。
  - 提供按项目堆叠的成员负载排行柱状图（含 21 天红色警戒线与负载率 %）、月内 **W1–W5 周撞期热力矩阵**、按项目/按类型人力投向双环形图、未排期/未估分一键补填抽屉，以及月度公司工作日与个人请假容量微调配置。
  - 增量扩展项目级只读 API 与 MCP 迭代分析工具，保持向后兼容。

### Non-Goals（明确不做）

- **实际工时填报 / 每日工时打卡 / 预估 vs 实际工时偏差统计**（本轮仅保留「预估人天」，保持录入轻量，后续可平滑扩展）。
- **可拖拽重排日期的完整甘特图 / WBS 自动排期 / 节点级多角色估分拆解**。
- **自定义 BI 拖拽仪表盘构建器、MQL 公式引擎、定时邮件/机器人周报推送**。
- **引入 Tailwind CSS 或全站通用组件库（AntD / shadcn/ui 等）**——页面壳层、KPI 卡、表单、表格与热力矩阵继续沿用现有 `.ws-*` / `.app-*` 原生 CSS 令牌体系。
- **后台定时快照任务（Cron / 消息队列）**——历史燃尽与交付趋势完全基于既有 `work_item_events` 实时计算，维持单机部署零额外基础设施。

### Anti-Goals（绝不可破坏的底线）

- **不破坏既有完成语义与变更审计口径**：`statuses.category` 仍严格限定 `unstarted | started | completed`；不新增 `work_item_events.kind` 枚举值，不污染 `/changes` 事件流与既有变更摘要计数。
- **杜绝父子工作项重复计入人天**：按「全部类型」或跨项目统计人天时，绝不把父需求人天和其子任务人天重复累加。
- **不静默隐藏数据缺失**：未排日期或未填预估人天的工作项绝不在图表中静默消失，必须在页面显眼位置提示数量并提供一键下钻补填。
- **严格隔离跨项目权限**：`/workload` 仅聚合 `listVisibleProjects(actor)` 返回的有效成员项目（工作区管理员不因此绕过项目成员限制）；项目只读 Bearer Token 仍严格锁定单项目，不暴露跨项目数据；所有 API/MCP 响应继续严禁返回账户邮箱、登录名、任务描述与凭据。
- **无 `NaN` / `Infinity` 与零横向溢出**：空迭代、0 任务、全月 0 天休假等边界均安全展示；桌面端 `1280×800` 与窄屏 `390×844` 下均满足 `document.documentElement.scrollWidth <= window.innerWidth`。

---

## 2. 路线方案对比（Approaches）

| 方案                                                                               | 做法                                                                                                                                                                                                                                                                                                                                                       | 取舍                                                                                                                                                                           |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **路线 A：官方 `echarts`（按需 + SVG）+ 原生 HTML 热力格 + 分 2 阶段交付（已选）** | 通过 `echarts/core` 按需引入折线/柱状/环形图与 `SVGRenderer`，自写轻量 `<EChart />` Client Component 封装；W1–W5 撞期矩阵、KPI 与明细表沿用原生 HTML/CSS；拆分为阶段 1（数据底座 + `/stats`）与阶段 2（`/workload` + 容量配置）依次交付。同步在 `AGENTS.md` 中将零外部依赖条款精准修订为「禁止引入外部样式/通用组件框架，允许按需使用图表库（ECharts）」。 | 图表精细度、警戒线（`markLine`）、十字准星联动提示、图例过滤与导出图片能力一步到位；无第三方 React wrapper 兼容隐患，SVG 渲染清晰可测；两阶段各自独立可验收、回归隔离清晰。    |
| 路线 B：纯原生手写 SVG 图表 + 分 2 阶段交付（放弃）                                | 在 `src/ui/charts/` 零依赖手写折线、堆叠柱状、环形图与交互提示，分两阶段交付。                                                                                                                                                                                                                                                                             | 彻底零新增依赖，但长标签布局、悬浮联动提示、多项目图例显隐与导出图片维护成本高，视觉精致度不及 ECharts。                                                                       |
| 路线 C：引入 `recharts` / `chart.js` 或单次大变更全量交付（放弃）                  | 使用 Recharts/Chart.js，或将两阶段合并为单次大迁移一次性交付全部 7 个模块改动。                                                                                                                                                                                                                                                                            | Recharts 在复杂多项目堆叠柱状图排版与 `ResponsiveContainer` 首帧稳定性上不如 ECharts；Chart.js 纯 Canvas 不利于精准下钻与 DOM 自动化测试；单次全量改动面过大，回归定位成本高。 |

---

## 3. 全局架构、权限与核心算法口径（Constraints & Formulas）

### 3.1 技术栈、依赖与视觉约束

1. **依赖策略**：阶段 1 在 `package.json` 仅新增官方 `echarts`（不安装 `echarts-for-react` 等第三方包装器），并同步更新 `AGENTS.md`：明确保留「禁止引入 Tailwind 或通用 UI 组件库，沿用 `.ws-*` 令牌」，新增「统计图表允许按需使用 `echarts/core` + `SVGRenderer`」。
2. **视觉与配色统一**：ECharts 主题色、坐标轴线、文字与提示框统一对齐 `workspace.css` 浅色令牌（主蓝 `#2563eb`、完成绿 `#10b981`、进行中蓝 `#3b82f6`、未开始灰 `#94a3b8`、警示/超标红 `#e11d48`、逾期橙 `#f59e0b`，多项目堆叠使用固定高区分度 8 色调色板并循环复用）。
3. **并发与事务**：所有写操作（编辑工作项排期/人天、配置月度/成员容量）均经 `requireBusinessActor` + `requireSameOrigin()`，在事务内持锁校验（工作项操作持 `lockProject` + 乐观锁 `version`；容量配置持 `lockWorkspace`）。

### 3.2 日期、时区与统计周期定义

- **日期存储**：`work_items.start_date`、`work_items.due_date`、`iterations.starts_on`、`iterations.ends_on` 均为 PostgreSQL `date`（`YYYY-MM-DD`）。
- **时区口径（设计决策：我方敲定）**：新增可选环境变量 `APP_TIMEZONE`（默认 `'Asia/Shanghai'`，由服务端用 `Intl.DateTimeFormat` 校验合法性）。所有服务端「今天」日期判定、`work_item_events.occurred_at` 按日分桶（燃尽图 / 每日交付趋势 / 当期实际完成）均按有效时区转换；API/MCP 接受可选 `tz` 参数覆盖默认时区。
- **自然周期边界**：
  - **自然周（`week`）**：ISO 周，**周一至周日**（7 天），URL 参数 `week=YYYY-MM-DD`（传入任意一天均规范化为其所在周的周一）。
  - **自然月（`month`）**：该月 **1 日至月末最后一日**，URL 参数 `month=YYYY-MM`。
  - **整迭代（`iteration`）**：`[iter.startsOn, iter.endsOn]`。
  - **环比上一周期**：`week` 对比前 7 天（上一自然周）；`month` 对比上一自然月；`iteration` 不显示周期环比（改为展示迭代进度百分比与剩余工作日）。

### 3.3 飞书同款「估分插值（Estimate Interpolation）」精确公式

首先明确**周期分界（设计决策：我方敲定）**：

- **整迭代视图（`period = iteration`，含 `/stats` 与 `get_iteration_analytics`）不执行日期窗口裁剪**：凡属于该迭代且未归档的工作项（无论其 `start_date`/`due_date` 为空、落在迭代内，还是因延期/结转落在 `[iter.startsOn, iter.endsOn]` 之外），均按**完整 `estimate_days`** 全额计入。这保证了与燃尽图、既有 `get_iteration_member_stats` 的 100% 口径一致，绝不会让延期任务在整迭代统计中「神秘消失」。
- **自然周期视图（`period = week | month` 及月内 W1–W5 热力格）执行下述估分插值公式**：

对工作项 $w$（预估人天 $E = \text{estimate\_days}$，计划开始 $S = \text{start\_date}$，截止 $D = \text{due\_date}$）与闭区间统计窗口 $[W_{\text{start}}, W_{\text{end}}]$：

1. **未填或 0 人天**：若 $E$ 为 `null` 或 $E = 0$，折算人天为 $0$。其中 $E$ 为 `null` 且未被父子去重抑制、且排期命中当期窗口的工作项，记入「未填预估人天」预警清单（仍正常参与「事项数」统计）。
2. **起止日期齐全（$S \neq \text{null}$ 且 $D \neq \text{null}$）**：
   - 交集区间 $[O_{\text{start}}, O_{\text{end}}] = [\max(S, W_{\text{start}}), \min(D, W_{\text{end}})]$；若 $O_{\text{start}} > O_{\text{end}}$，该任务不落入当期（贡献 $0$ 人天、不计入当期排期事项）。
   - 计 $[S, D]$ 内自然工作日（周一至周五）数为 $T_{\text{wd}}$，交集内自然工作日数 $O_{\text{wd}}$：
     - 若 $T_{\text{wd}} > 0$：当期分摊人天 $= E \times \frac{O_{\text{wd}}}{T_{\text{wd}}}$（若交集仅含周末致 $O_{\text{wd}} = 0$，分摊人天为 $0$）。
     - 若 $T_{\text{wd}} = 0$（任务整个起止全在周末）：退化为按自然日占比 $E \times \frac{O_{\text{cal}}}{T_{\text{cal}}}$。
3. **单边日期（仅填 $D$ 或仅填 $S$）**：
   - 仅填截止日期 $D$：当 $W_{\text{start}} \le D \le W_{\text{end}}$ 时归入当期并全额计 $E$，否则不落入当期。
   - 仅填计划开始日期 $S$：当 $W_{\text{start}} \le S \le W_{\text{end}}$ 时归入当期并全额计 $E$，否则不落入当期。
4. **未排日期（$S = \text{null}$ 且 $D = \text{null}$）**：
   - 在按周 / 按月视图下，不计入成员当期分摊人天（避免凭空猜测归属哪个月），统一汇总到页面顶部「**未排日期：N 项 / X 人天**」提醒条并可一键下钻补填（具体纳入范围见 3.4 与阶段 2 · 2.2 节，排除普通未排期待办池项与被父子去重抑制的父项）。
5. **数值精度与舍入（设计决策：我方敲定）**：数据库以 `numeric(6,2)` 存储（支持 `0.1` 粒度、前端输入框步长 `0.5`）；聚合求和在内存中以精确小数累加后再按需四舍五入，API 返回保留最多 2 位小数（`Math.round(v * 100) / 100`），UI 展示保留最多 1 位小数并去尾零（如 `21`、`18.5`、`0.2`）。

### 3.4 父子工作项防重复统计规则（Leaf-First Deduplication）

为保证月度合计等于各周之和（$\sum \text{W1..W5} \equiv \text{本月合计}$）、切「仅看未完成」时父项不会因某个子任务完成而突然复活、以及实际交付不重复计数，**父子抑制集合必须在按周期、周格、状态（`status=open`）或交付事件切片之前，基于完整的活跃范围数据集一次性计算（设计决策：我方敲定）**：

- **完整活跃范围数据集定义**：
  - 项目内 `/stats`：当前迭代内全部未归档工作项（匹配当前 `type` 筛选）。
  - 跨项目 `/workload`：所选可见项目下、符合阶段 2（2.2 节）基础范围的全部活跃工作项（匹配当前 `type` 筛选）。
- **抑制判定规则**：
  - 在该完整活跃范围数据集内，只要某工作项 $w$ 存在至少 1 条未归档子项（`child.parentId === w.id`），无论该子项当前是否已填人天/已完成/落在哪一周，均将父项 $w$ 标记为 **`suppressedByChildren = true`**（**设计决策：我方敲定**——一旦将需求拆分为子任务，即统一以子任务作为排期、人天估分与预警的计量单元，避免子任务填到一半时总人天发生跳变）。
  - 若父项的子项全部位于其他迭代或已归档（即不在当前活跃范围数据集内），则 `suppressedByChildren = false`，保留父项自身人天避免漏算。
- **应用效果**：
  - **人天汇总与燃尽/交付人天**：排除所有 `suppressedByChildren = true` 的父项（单类型筛选下若存在同类型父子如任务拆子任务同样防重算；跨类型父子在单选 `task` 时天然无父项参与，100% 保留 P0–P3 既有口径）。
  - **预警排除**：`suppressedByChildren = true` 的父项**不计入** `未填预估人天`（`unestimatedCount`）和 `未排日期`（`unscheduledCount`），避免引导用户去给系统已忽略的父需求补填人天或日期；其未估分/未排期的子任务会正常进入预警清单。
  - **事项数表格与明细透明度**：既有成员表「已完成 / 未完成 / 总数」列继续按工作项逐条计数（与 P0–P3 保持一致）；详情下钻中对 `suppressedByChildren = true` 的父项展示灰色标注「已拆分 N 个子任务，按子任务统计人天（不重复累加）」。

### 3.5 产能基准、折算与超标判定规则

- **三级月度产能解析优先级**（针对成员 $u$ 与自然月 $M$）：
  1. `member_month_capacities(u, M).available_days`（个人请假/非全职覆盖，允许为 `0`）；
  2. 否则取 `workspace_month_capacities(M).working_days`（法定节假日月份公司统一覆盖）；
  3. 否则取 `workspace.default_monthly_capacity`（默认 `21.00` 人天）。
- **不同周期的成员可用产能 $C$**：
  - **按月（`month`）**：直接取上述三级解析值 $C_M(u)$。
  - **按周（`week`）**：若该周完全落在一个月内且成员无个人覆盖，取 `workspace.default_weekly_capacity`（默认 `5.00` 天）；若成员在周所属月份有月度/个人覆盖，按比例缩放：$C_{\text{week}} = \sum_{d \in \text{周内工作日}} \frac{C_{M(d)}(u)}{\text{Workdays}(M(d))}$（未覆盖普通 21 天月份里，5 天工作日折算为精确 `5` 天：为保证不配置覆盖时周上限恒等于 `default_weekly_capacity`（5 天），无个人/月度覆盖时直接使用 `default_weekly_capacity`；存在覆盖时按上述日均折算，保证直觉一致——**设计决策：我方敲定**）。
  - **月内 W1–W5 热力矩阵单周容量**：对当月第 $k$ 周，设该周落在当月内的自然工作日数为 $w_k \in [0, 5]$（首尾不完整周可能为 $1 \sim 4$ 天），该月自然工作日总数为 $W_M$；该格基准容量 $= C_M(u) \times \frac{w_k}{W_M}$（当 $C_M(u)$ 与 $W_M$ 均为标准月时接近 $w_k$ 天；若 $w_k = 0$ 则该周不显示在矩阵中）。
  - **整迭代（`iteration`）**：遍历迭代 $[I_{\text{start}}, I_{\text{end}}]$ 覆盖的每个自然月 $M$，累加 $C_M(u) \times \frac{\text{OverlapWorkdays}(I, M)}{\text{Workdays}(M)}$（不设覆盖时，一个完整月精确等于 `21` 天，三个完整月精确等于 `63` 天）。
- **负载率与超标阈值**：
  - **已退出/已停用成员（`active = false`）与「未分配」（`assigneeId = null`）豁免过载判定（设计决策：我方敲定）**：这两类统计行固定返回 `capacityDays: null`、`loadRate: null`、`status: null`；UI 在容量/负载率列显示 `—`，不触发红色超标标记，不计入「人力超标人数」，也不被 `onlyOverloaded=1` 误筛出（其名下人天仍正常显示并可下钻，方便管理员尽快转派或分派）。
  - **有效成员（`active = true`）**：
    - 当 $C > 0$：$\text{loadRate} = \frac{\text{assignedDays}}{C}$；
      - `loadRate > 1`（严格超过容量，例如 `21.5 > 21`）：**超标（`overloaded`，红）**；
      - `0.8 <= loadRate <= 1`：**饱和健康（`healthy`，蓝/绿）**；
      - `loadRate < 0.8`：**有余力（`available`，浅灰/浅绿）**。
    - 当 $C = 0$（例如成员整月休假）：若 `assignedDays > 0`，`loadRate = null` 且状态直接判为 **`overloaded`（UI 显示「超标」，严禁出现 `Infinity%` 或 `NaN`）**；若 `assignedDays === 0`，状态为 `available`（UI 显示「休假 / 0%」）。

### 3.6 迭代燃尽 / 燃起图与当期实际完成回放算法

- **数据源**：复用 `work_item_events` + `work_items` 当前 `estimate_days`（**设计决策：我方敲定**——不新增 `work_item_events.kind` 枚举值，历史事件按工作项当前 `estimate_days` 折算，既保证 `/changes` 审计流零污染，也让迭代中途补填预估人天后整条燃尽曲线平滑准确、不出现异常阶跃）。
- **时间轴**：从 `iter.startsOn` 到 `iter.endsOn` 按自然日生成序列；实际曲线与总范围线仅绘制到 `min(today, iter.endsOn)`，未来日期仅绘制**理想燃尽参考线**。
- **逐日状态回放**：
  - 加载该项目 `occurred_at < (iter.endsOn + 1 day) 00:00:00`（按 `APP_TIMEZONE`）的全部 `work_item_events`，按 `(item_id, occurred_at ASC, id ASC)` 顺序推进，得到每个工作项在每一天结束时刻 `d 23:59:59.999` 的最新快照。
  - 某日 $d$ 计入本迭代活跃集合的条件：`snapshot.scope.iterationId === iterationId && snapshot.archivedAt === null` 且匹配当前类型筛选（并在 `days` 口径下排除当日该活跃集合内存在子项的父项）。
  - 统计该日 `total`（总范围）、`completed`（`statusCategory === 'completed'`）、`remaining = total - completed`（同时算 `days` 与 `count` 两套序列）。
- **理想燃尽线**：以 `iter.startsOn` 当日结束的总工作量（若首日为 0 则取首条非零范围日或当前总范围作为起点）为初始值，仅在 `[iter.startsOn, iter.endsOn]` 内的**工作日（周一至周五）**等步长递减至 `iter.endsOn` 为 `0`（周末持平；若区间全在周末则按自然日线性递减）。
- **当期实际交付（`deliveredDays` / `deliveredCount`）与环比（设计决策：我方敲定）**：
  - **人天口径**：统一使用工作项的**完整 `estimate_days`**（不按 3.3 做排期插值，确保延期或未排日期但在当期完成的任务正常计入实际产出），并沿用 3.4 的活跃范围父子去重集合。
  - **重开/归档/迁出对账**：在 `[periodStart, periodEnd + 1 day)`（按 `APP_TIMEZONE`）区间内至少发生过一次流转完成（`kind='status'` 且 `before.statusCategory !== 'completed'` 且 `after.statusCategory === 'completed'`）或新建即完成（`kind='created'` 且 `after.statusCategory === 'completed'`）的工作项，按 `item_id` 去重，且校验其在**周期结束时刻 `min(today, periodEnd) 23:59:59.999`** 仍处于 `statusCategory === 'completed'`、`archivedAt === null` 且归属目标范围（`/stats` 仍在当前迭代，`/workload` 仍在可见项目），避免误操作完成又立刻重开造成虚高；跨周期之后才归档的事项不影响历史周期交付数。
  - **周期返回规范**：`week` 与 `month` 视图计算 `deliveredDays` 及同口径 `previousDeliveredDays`；`iteration` 视图同样计算整迭代内 `[iter.startsOn, min(today, iter.endsOn)]` 的 `deliveredDays`，但 `previousDeliveredDays` 固定返回 `null`（UI 在整迭代视图下该卡改为展示剩余工作日与日均需完成速率）。

---

## 4. 详细设计

### 阶段 1 · 排期与预估人天底座 + 项目内统计看板升级（迁移 `009_schedule_estimates.sql`）

#### 1.1 数据库变更（`db/migrations/009_schedule_estimates.sql`）

```sql
-- Up Migration
ALTER TABLE work_items
  ADD COLUMN start_date date,
  ADD COLUMN estimate_days numeric(6,2),
  ADD CONSTRAINT work_items_estimate_days_range
    CHECK (estimate_days IS NULL OR (estimate_days >= 0 AND estimate_days <= 999)),
  ADD CONSTRAINT work_items_date_order
    CHECK (start_date IS NULL OR due_date IS NULL OR due_date >= start_date);

CREATE INDEX work_items_schedule_idx
  ON work_items (project_id, assignee_id, start_date, due_date)
  WHERE archived_at IS NULL;

-- Down Migration
DROP INDEX work_items_schedule_idx;
ALTER TABLE work_items
  DROP CONSTRAINT work_items_date_order,
  DROP CONSTRAINT work_items_estimate_days_range,
  DROP COLUMN estimate_days,
  DROP COLUMN start_date;
```

- **Zod 与服务层校验**：
  - `fieldsSchema`（`src/server/work-items/types.ts`）新增 `startDate: z.iso.date().nullable()` 与 `estimateDays: z.number().finite().min(0).max(999).refine((n) => Math.round(n * 100) === n * 100).nullable()`。
  - `createItem` 与 `editItem` 在事务内合并现有值与补丁后校验 `startDate <= dueDate`（任一为空则合法），违反返回 `DomainError('invalid')` 并给出清晰中文提示「计划开始日期不能晚于截止日期」。
  - `pg` 读取 `numeric` 列会返回字符串，在 `toWorkItem` 中统一转为 `number | null`（`row.estimateDays === null ? null : Number(row.estimateDays)`）。

#### 1.2 全站工作项录入、展示与导出贯通

- **新建弹窗（`CreateItemDialog`）**：在「截止日期」旁补充可选的「计划开始日期（`<input type="date">`）」与「预估人天（`<input type="number" min="0" max="999" step="0.5" placeholder="如 1.5">`）」，保留原有必填项与标签语义。
- **表格视图（`src/server/views/queries.ts` & `src/ui/table/`）**：
  - `columnKeys` 扩展增加 `'startDate'`（计划开始）与 `'estimateDays'`（预估人天），支持列显示开关、排序（`NULLS LAST`）与已保存视图持久化。
  - **默认视图兼容性（设计决策：我方敲定）**：`defaultView.columns` 新增 `'startDate'` 与 `'estimateDays'`（排在 `dueDate` 相邻位置），让用户打开工作台立即可见并直接行内录入排期和人天，表格支持横向滚动不影响 390px 整页宽度。
  - 表格单元格支持对 `startDate`（日期输入）和 `estimateDays`（数字输入，失焦/回车提交，走工作项 `version` 乐观锁校验）直接行内编辑；若编辑导致 `startDate > dueDate` 返回内联错误提示且不覆盖原值。
  - CSV 导出（`src/server/views/csv.ts`）同步支持 `计划开始` 与 `预估人天` 列（沿用安全转义）。
- **看板视图（`src/ui/board/`）**：`卡片字段 ▾` 浮层新增 `预估人天`（默认开启，显示紧凑徽章如 `2.5天`）与 `计划开始日期`（默认关闭，开启后以 `04-01 ~ 04-05` 紧凑区间展示）。
- **详情抽屉与独立详情页（`src/ui/item-detail/`）**：右侧属性栏补充「计划开始日期」和「预估人天（人天）」编辑控件，随表单一次保存校验乐观锁；抽屉头部/子工作项区若存在子任务，顺带汇总展示子任务总人天。
- **批量编辑**：暂不加入批量改日期/批量改人天（人天和排期通常逐项评估），保持批量操作条简洁。

#### 1.3 `echarts` 轻量按需封装（`src/ui/charts/`）

- 安装 `echarts` 官方包；新建 `src/ui/charts/echarts-setup.ts` 仅注册所需模块：
  - Charts：`LineChart`, `BarChart`, `PieChart`
  - Components：`GridComponent`, `TooltipComponent`, `LegendComponent`, `MarkLineComponent`, `TitleComponent`, `ToolboxComponent`（仅用于可选导出 PNG/SVG 按钮）
  - Renderer：`SVGRenderer`
- 新建 `'use client'` 组件 `src/ui/charts/echart.tsx`：
  - Props：`option: EChartsCoreOption`、`height: number`、`ariaLabel: string`、`onDatumClick?: (params) => void`、`className?: string`。
  - 挂载时 `echarts.init(container, undefined, { renderer: 'svg' })`，使用 `ResizeObserver` 监听容器宽度变化自动 `resize()`，卸载时安全 `dispose()`。
  - 外层容器附带 `role="img"` 与 `aria-label={ariaLabel}`，并提供 `exportImage()` 或卡片右上角「导出图片」按钮（调用 `chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' })` 触发本地下载，方便月度汇报贴入文档）。

#### 1.4 升级项目内统计看板（`/projects/[projectId]/stats`）

- **URL 参数契约（全部向后兼容）**：
  - `scope=<iterationId>`（必需；`scope=backlog` 继续保留既有提示卡片「待办池不提供成员统计，请选择一个迭代。」并在阶段 2 落地 `/workload` 后新增次要链接「查看团队人力总览 → `/workload?projects=<projectId>`」）。
  - `type=task|requirement|defect|all`（默认 `task`，完全兼容既有默认口径）。
  - `period=iteration|month|week`（默认 `iteration`，兼容既有迭代统计链接）。
  - `month=YYYY-MM`（`period=month` 时生效，默认当前月或若迭代已结束则默认迭代结束所在月）。
  - `week=YYYY-MM-DD`（`period=week` 时生效，规范化为周一，默认当前周或迭代最后一周）。
  - `unit=days|count`（**智能默认策略，设计决策：我方敲定**：若 URL 显式传入 `unit=days` 或 `unit=count` 则严格遵守；若 URL 未传 `unit`，当该迭代匹配类型的活跃工作项中至少有 1 项填写了 `estimate_days` 时默认 `days`，否则自动默认 `count` 并在顶部提示「当前迭代尚未填写预估人天，已暂按事项数展示；补填人天后将自动按人天统计」，确保老项目升级第一天和既有无估分测试均展示充实图表而非全 0 空白）。
  - 下钻参数：沿用 `a=<userId|unassigned>`，扩展 `filter=all|completed|open|overdue|unscheduled|unestimated`（兼容旧参数 `completed=1` 等价于 `filter=completed`）与 `cursor`。
- **预警口径与完成率口径（设计决策：我方敲定）**：
  - **预警口径**：`unscheduledCount` 仅统计当前迭代内（排除 `suppressedByChildren`）`start_date IS NULL AND due_date IS NULL` 的未归档项；`unestimatedCount` 在 `period=iteration` 下统计迭代内全部（排除 `suppressedByChildren`）`estimate_days IS NULL` 的未归档项，在 `period=week|month` 下仅统计**排期与当期窗口重叠**（排除 `suppressedByChildren`）且 `estimate_days IS NULL` 的未归档项，避免远期月份的任务干扰当前周期预警。
  - **完成率口径**：KPI 卡 2「已完成」与状态分布环形图中心百分比跟随当前 `unit`（`days` 模式显示人天加权完成率 `completedDays ÷ plannedDays`，同时在副标展示事项完成率；`count` 模式显示事项完成率 `completedCount ÷ totalCount`；分母为 `0` 时统一显示 `—`）；底部「成员完成情况」表的 `完成率` 列始终与该表相邻的 `已完成 / 未完成 / 总数` 件数列保持一致（按事项数计算），确保 P0–P3 既有语义清晰不混乱。
- **页面布局结构（自上而下，对齐 `.ws-page` / `.app-card` 视觉体系）**：
  1. **顶部全局控制条**：
     - 左侧：周期分段开关 `本周 | 按月 | 整迭代`（切到 `本周` 显示 `< 上周 | 4/06–4/12 | 下周 >`，切到 `按月` 显示 `< 上月 | 2026-04 | 下月 >`）、统计类型下拉（`任务 / 需求 / 缺陷 / 全部（父子防重算）`）。
     - 右侧：图表度量单位分段 `按人天 | 按事项数`；若存在未排日期或未填人天的活跃工作项，在控制条下方显示可点击的轻量警示条（`未填预估人天 N 项 · 未排日期 M 项（X 人天）`，点开右侧下钻直接补填）。
  2. **KPI 概览区（4 张卡，自适应 4 列 / 2 列 / 1 列）**：
     - **当期计划总量**：主值显示人天（或件数）+ 副标显示另一口径（如 `48.5 人天 · 16 项`）；
     - **已完成**：当期已完成人天与件数 + 整体完成率进度条；
     - **未完成（含已逾期）**：未完成总量 + 红色逾期徽标（`其中已逾期 N 项`，点击直接下钻逾期明细）；
     - **当期实际交付**（`本周 / 按月` 展示历史流转完成量 + 较上周/上月环比徽标；`整迭代` 展示剩余工作日与日均需完成速率）。
  3. **核心图表区（桌面端 2 列网格，窄屏单列）**：
     - **卡 1（宽卡，跨 2 列）：迭代进度曲线（ECharts 折线图）**
       - 右上角提供 `燃尽图 | 燃起图` 切换与「导出图片」按钮。
       - 燃尽图：理想剩余虚线（跳过周末）+ 实际剩余实线；燃起图：总范围虚线 + 累计完成实线。
       - 在 `本周 / 按月` 视图下，同步在时间轴上高亮当期窗口区间，或提供一键切换为「当期每日完成与新增趋势柱状图」（周视图 7 天 / 月视图按日或 W1–W5 周）。
     - **卡 2（左列）：已完成 vs 未完成状态分布（ECharts 环形图）**
       - 拆分为 `已完成` / `进行中` / `未开始` / `已逾期（未完成子集独立色块，避免与进行中/未开始重复计总数：即分为 已完成、进行中(正常)、未开始(正常)、已逾期 四块互斥）`；中心显示完成率 %；点击任意扇区联动右侧明细筛选。
     - **卡 3（右列）：人力投向结构 / 类型分布（ECharts 环形图或分组条形图）**
       - `type = all` 时按 `需求 / 任务 / 缺陷` 展示人天占比；单选类型时按 `紧急 / 高 / 普通 / 低` 优先级展示人天占比，让月度回顾更有业务洞察。
     - **卡 4（宽卡，跨 2 列）：本项目成员负载与完成分布（ECharts 横向堆叠柱状图 + 警戒线）**
       - 按成员展示 `已完成` + `进行中` + `未开始` 堆叠条，按人天查看时叠加**周期基准容量红色虚线警戒线**（整迭代按跨月容量折算、按月默认 21 天、按周默认 5 天），末尾标注 `已排 / 上限 (负载率%)`，超标标红。
       - 点击任意成员柱子联动下方成员明细区。
  4. **成员完成与明细双栏区（保留既有 P0–P2 核心交互与无障碍定位）**：
     - 左侧「成员完成情况」表：保留精确 `rowheader`（成员姓名、`历史成员（已退出）`、`未分配`）和 `aria-hidden` 装饰头像，列为：`负责人 | 已排人天 / 负载率 | 已完成 | 未完成 | 总数 | 完成率`（其中已完成/未完成/总数均保留可点击数字链接）。
     - 右侧「成员 / 专项明细」卡：保留 `全部 | 已完成` 分段并新增 **`未完成`**（以及从预警条/图表点入时的 `已逾期` / `未排日期` / `未填人天` 模式），点击工作项标题可直接滑出既有右侧 **工作项详情抽屉**（`ItemDetailDrawer`）就地修改排期、预估人天或状态，关闭保存后整页统计实时刷新！

#### 1.5 阶段 1 只读 API / MCP 增量扩展

- `list_items`（`GET /api/v1/projects/:projectId/items` 与 MCP `list_items`）：每条工作项向后兼容地追加 `startDate: string | null`、`estimateDays: number | null`。
- `get_iteration_member_stats`（`GET /api/v1/projects/:projectId/iterations/:iterationId/member-stats` 与 MCP `get_iteration_member_stats`）：完整保留既有字段，每行成员追加 `open: number`（未完成数）、`estimateDays: { total: number; completed: number; open: number }`，同步更新 `docs/api/openapi.yaml`。

---

### 阶段 2 · 跨项目「团队人力」总览 + W1–W5 撞期热力 + 容量配置（迁移 `010_workload_capacity.sql`）

#### 2.1 数据库变更（`db/migrations/010_workload_capacity.sql`）

```sql
-- Up Migration
ALTER TABLE workspace
  ADD COLUMN default_monthly_capacity numeric(5,2) NOT NULL DEFAULT 21.00
    CHECK (default_monthly_capacity > 0 AND default_monthly_capacity <= 31),
  ADD COLUMN default_weekly_capacity numeric(4,2) NOT NULL DEFAULT 5.00
    CHECK (default_weekly_capacity > 0 AND default_weekly_capacity <= 7);

CREATE TABLE workspace_month_capacities (
  month char(7) PRIMARY KEY CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  working_days numeric(5,2) NOT NULL CHECK (working_days > 0 AND working_days <= 31),
  updated_by uuid REFERENCES accounts(id),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE member_month_capacities (
  user_id uuid NOT NULL REFERENCES accounts(id),
  month char(7) NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  available_days numeric(5,2) NOT NULL CHECK (available_days >= 0 AND available_days <= 31),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 120),
  updated_by uuid REFERENCES accounts(id),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, month)
);
CREATE INDEX member_month_capacities_month_idx ON member_month_capacities(month, user_id);

-- Down Migration
DROP TABLE member_month_capacities, workspace_month_capacities;
ALTER TABLE workspace
  DROP COLUMN default_weekly_capacity,
  DROP COLUMN default_monthly_capacity;
```

- **容量配置权限规则**：
  - `updateWorkspaceCapacityDefaults`（改默认 21 天/月、5 天/周）与 `upsertWorkspaceMonthCapacity`（改某月公司法定工作日，或删除恢复默认）：**仅工作区管理员**可写，事务内持 `lockWorkspace`。
  - `upsertMemberMonthCapacity`（改某成员某月可用人天及请假备注，或删除恢复继承月标准）：**工作区管理员**，或**与目标成员同属至少一个项目且担任该项目管理员的账号**可写（设计决策：我方敲定——这样不具备工作区管理员权限的研发/项目主管也能在 `/workload` 里直接为自己团队成员记录请假天数，同时普通成员无法修改他人容量）。
  - 所有已登录用户在 `/stats` 和 `/workload` 计算时自动读取上述容量配置（阶段 1 的 `/stats` 在阶段 2 落地后无缝接入同一容量解析器，之前在阶段 1 使用常量默认值 `21` / `5`）。

#### 2.2 全站导航与 `/workload` 路由权限口径

- **顶栏导航**：在 `/projects`、`/my-tasks`、`/workload`、`/admin` 的 `AppTopBar` 中统一提供导航按钮：`我的工作台`、`我的项目`、`团队人力`（`href="/workload"`），工作区管理员额外显示 `工作区管理`。
- **数据聚合与权限边界**：
  - 新建服务模块 `src/server/reporting/workload.ts`，调用 `listVisibleProjects(actor)` 获取当前登录用户为**有效成员**的全部项目（若用户未加入任何项目，返回空状态提示而不报错）。
  - 查询基础范围（**设计决策：我方敲定**）：严格区分「活跃迭代项」与「待办池项」，避免把未排期的待办池需求池误报进人力预警：
    - **活跃迭代项**：`w.archived_at IS NULL AND w.iteration_id IS NOT NULL AND i.archived_at IS NULL` —— 全部纳入活跃范围；在按月/按周视角下，已排期项按 3.3 做估分插值，未排日期项仅在所属迭代的 `[i.starts_on, i.ends_on]` 与目标周期有交集（且未被 3.4 抑制）时计入顶部 `未排日期` 预警；排期与目标周期重叠且 `estimate_days IS NULL`（且未被 3.4 抑制）时计入 `未填预估人天` 预警。
    - **待办池项**：`w.archived_at IS NULL AND w.iteration_id IS NULL AND (w.start_date IS NOT NULL OR w.due_date IS NOT NULL)` —— 仅纳入**已显式排期**的待办池任务（参与 3.3 估分插值，若重叠当期且未填人天则计入 `未填预估人天`），普通无日期的待办池条目**绝不进入** `/workload` 或 `未排日期` 预警。
  - 成员名单范围：汇集所选可见项目下的所有有效成员（哪怕当期排期为 0 人天也列出，方便发现谁有空闲可分担任务），以及当期仍有任务的已退出成员（标注「已退出」，`capacityDays = null` 不判超标）与「未分配」行（`capacityDays = null` 置底不判超标）。

#### 2.3 `/workload` 页面结构与交互

- **URL 参数**：
  - `period=month|week`（默认 `month`，直击月度回顾主场景）
  - `month=YYYY-MM`（默认当前月） / `week=YYYY-MM-DD`（默认当前周周一）
  - `projects=<id1,id2>`（可选，空表示全部可见项目；选单个项目时即成为单项目全范围人力看板）
  - `type=all|task|requirement|defect`（默认 `all`，启用 3.4 父子防重算）
  - `status=active|open`（默认 `active` 统计当期全部已排任务含已完成，用于衡量整月总投入；可切 `open` 仅看当期剩余未完成负载）
  - `onlyOverloaded=1`（快捷只看超标成员）
  - `member=<userId|unassigned>`、`weekIdx=<0..5>`、`projectId=<id>`、`alert=unscheduled|unestimated`（下钻联动参数）
  - `drawerProject=<projectId>&item=<itemId>`（右侧滑出详情抽屉就地编辑）
- **核心模块布局**：
  1. **顶部筛选与容量入口条**：
     - 周期切换 `按月 | 按周` + 翻月/翻周按钮（`< 上月 | 2026-04（标准 21 天） | 下月 >`）、项目多选筛选浮层、类型下拉、`含已完成 / 仅未完成` 切换、`仅看超标` 胶囊。
     - 有配置权限的管理员在右侧可见 **`容量设置`** 按钮，打开弹窗维护：公司默认月/周工作日、当前查看月份的公司法定工作日覆盖、以及当前可见成员列表的个人可用天数与备注（如「年假 3 天」）。
  2. **KPI 环比概览卡（4 张）+ 数据完整度提醒条**：
     - `团队总可用人天`（所有有效成员当期有效容量之和，不含已退出与未分配）
     - `当期已排总人天`（所选范围内全部当期分摊需求人天之和，含未分配与已退出成员名下任务；若存在未分配/已退出人天，卡片副标明示「含未分配 X 天」，并附较上月/上周环比变化）
     - `团队整体负载率`（`当期已排总人天 ÷ 团队总可用人天`，直观衡量团队总人力供给是否承接得住当期全部计划工作量；总可用为 0 时显示 `—`）
     - `人力超标人数`（仅统计有效成员中 `status === 'overloaded'` 的人数，超标 > 0 时标红，点击一键筛选超标成员）
     - 提醒条：展示符合阶段 2（2.2 节）范围口径的 `未排日期（N 项 / X 人天）` 与 `未填预估人天（M 项）`，点击在右侧面板列出并可直接滑出详情抽屉补填。
  3. **核心图表 1：团队成员人力负载排行（ECharts 横向堆叠柱状图 + 警戒线）**：
     - 按**负载率 % 降序**排列（超标成员自动置顶，未分配置于底部）；
     - 每人一根横向柱子，按**所属项目**分色堆叠；图例列出涉及项目，支持点击图例开关临时剥离某项目观察负载变化；
     - 叠加当月公司标准工作日红色虚线警戒线（如 `21 天`）；对于设置了个人容量覆盖的成员（如 `18 天`），在标签末端醒目显示 `19.5 / 18 天 (108% · 超标)` 并在名称旁带个人上限徽标（悬停展示请假备注）；
     - 卡片右上角支持「导出图片」；点击成员柱子或项目色块即锁定右侧明细面板。
  4. **核心图表 2（按月视图专属）：月内 W1–W5 周撞期热力矩阵（原生 HTML/CSS Grid）**：
     - 行 = 成员（顺序与上方柱状图一致），列 = 当月包含的自然周（列头显示周区间与该周当月工作日数，如 `W1 (4/1–4/3 · 3天)`、`W2 (4/6–4/12 · 5天)`…）+ 末列 `本月合计 / 负载率`；
     - 单元格展示该周折算人天（如 `6.5天`）并按周负载率着色：`< 80%` 浅绿、`80%–100%` 浅蓝、`> 100%` 警示红并附 `撞期` 标记；即使某成员本月总计 `18 / 21 天` 未超标，只要某一周 `6.5 / 5 天`，该格立即亮红预警；
     - 点击任意周单元格，右侧明细面板精准过滤出**该成员在该周内重叠的任务与折算人天**；窄屏下容器内独立横向滚动（`.ws-scroll-x`），整页无横向溢出。
  5. **核心图表 3：月度回顾人力投向双环形图（ECharts 并排 2 卡）**：
     - 左卡：**按项目人天占比**（点击某项目扇区快速过滤项目明细）；
     - 右卡：**按工作项类型人天占比**（需求 / 任务 / 缺陷，卡片副标展示较上月占比或人天环比）。
  6. **右侧 / 下方联动下钻明细面板 + 详情抽屉**：
     - 展示所选成员（或所选周格 / 项目色块 / 预警类别）对应的任务明细：项目代号徽章、短编号与标题（点击滑出 `ItemDetailDrawer` 就地改日期、人天、负责人或状态）、状态胶囊、排期区间（`04-01 ~ 04-15`）、总人天与**折算至当期人天**（例如 `总 10 天 · 当期 6 天`），支持直接跳转对应项目工作台。

#### 2.4 阶段 2 只读 API / MCP 增量扩展

- 新增单项目只读分析端点与 MCP 工具（均严格受项目读权限 / 单项目 Bearer Token 隔离，绝不暴露跨项目数据、邮箱、登录名、描述或凭据）：
  - `GET /api/v1/projects/:projectId/iterations/:iterationId/analytics?period=iteration|month|week&month=YYYY-MM&week=YYYY-MM-DD&type=task|requirement|defect|all&tz=Asia/Shanghai`
  - MCP 只读工具：`get_iteration_analytics`
  - 返回结构化 JSON：包含查询范围与口径元数据（`projectId, iterationId, period, range, type, timezone, url`）、KPI 汇总（`plannedDays: number, completedDays: number, openDays: number, overdueDays: number, deliveredDays: number, previousDeliveredDays: number | null, unscheduledCount: number, unestimatedCount: number`）、`statusBreakdown`、`typeBreakdown`、`burndown`（按日 `date, idealDays, remainingDays, totalDays, completedDays, remainingCount, totalCount, completedCount`）、`members`（`assigneeId: Id | null, displayName: string, active: boolean, assignedDays: number, capacityDays: number | null, loadRate: number | null, status: 'available' | 'healthy' | 'overloaded' | null, completedCount: number, openCount: number, totalCount: number`）。
- 同步更新 `docs/api/openapi.yaml` 与 `docs/ai-integration.md`。

---

## 5. 留给实施者的裁量空间（Left to the Builder）

- 服务端模块拆分方式（例如 `src/server/reporting/interpolation.ts`、`burndown.ts`、`analytics.ts`、`capacity.ts`、`workload.ts`）。
- `src/ui/charts/` 下的 ECharts option 工厂函数拆分与响应式断点高度微调（桌面端与 390px 窄屏）。
- 表格行内编辑 `startDate` / `estimateDays` 的键盘交互细节与防抖策略。
- 既有 P2 E2E 样式测试（`tests/e2e/p2-pages-style.spec.ts` 中针对旧版 `/stats` 仅 3 张 KPI 卡的断言）随阶段 1 UI 升级同步调整的具体组织方式。
- 各阶段单元测试、集成测试与 Playwright E2E 夹具拆分方式。

---

## 6. 本稿中由我方拍板的设计决策清单（供审阅核对）

1. **时区默认值**：引入可选环境变量 `APP_TIMEZONE`（默认 `Asia/Shanghai`）统一服务端按日分桶与「今天」判定，API/MCP 允许通过可选 `tz` 参数覆盖。
2. **燃尽图不污染 `/changes` 审计流**：不新增 `work_item_events.kind` 枚举值；事件按日回放使用工作项当前 `estimate_days` 折算，既保持历史变更表纯净，也确保补填人天后燃尽线平滑连续。
3. **整迭代视图不做日期窗口裁剪**：`/stats` 在 `period=iteration` 下全额统计迭代内全部未归档工作项（含延期或未排日期项），保证与燃尽图及既有 `get_iteration_member_stats` 完全一致；估分插值仅应用于「本周 / 按月」和 W1–W5 热力格。
4. **父子去重在完整活跃范围一次性计算**：只要父项在当前活跃范围内存在未归档子项，即统一由子项承载人天汇总与缺失预警（父项不再重复计人天，也不再触发「未填人天/未排日期」提示），确保 $\sum \text{W1..W5} \equiv \text{本月合计}$ 且切「仅未完成」不会复活父项人天。
5. **当期实际交付按完整人天 + 期末状态对账**：实际交付统计当期完成流转项的完整 `estimate_days`（避免延期完成被插值算成 0 天），并校验其在周期结束时刻仍保持完成态，过滤误点完成又立刻重开的噪点。
6. **待办池与跨期预警降噪**：普通未排期待办池任务不进入 `/workload` 也不触发 `未排日期` 预警（仅显式填了日期的待办池任务才计入）；按周/按月视图下的 `未填预估人天` 仅统计排期与当期重叠的工作项。
7. **已退出成员与未分配的容量/超标处理**：`active = false` 与「未分配」行不设个人产能、不触发个人超标；但 `/workload` 顶部「团队整体负载率」分子包含未分配需求（并标明「含未分配 X 天」），以真实反映团队总供给是否承接得住全部当期计划。
8. **`/stats` 首日无估分时的智能默认单位**：未显式传 `unit` 参数时，若迭代内已有任意项填了预估人天则默认 `days`，否则自动回退 `count` 并附轻量提示；KPI 与环形图中心完成率跟随 `unit`，成员表「完成率」列始终与相邻的件数列保持一致。
9. **表格默认显示新列 & 个人容量权限**：`startDate` 与 `estimateDays` 默认加入表格 `defaultView.columns`；公司默认容量与法定节假日月份仅工作区管理员可改，成员个人请假容量允许「工作区管理员」或「共同项目的项目管理员」修改；无覆盖时周容量恒定 5 天。
10. **待办池访问 `/stats?scope=backlog` 保持兼容**：沿用既有提示卡以保持 P0 约束和既有测试稳定，同时在阶段 2 补充一键跳转 `/workload?projects=<projectId>` 的入口。

---

## 7. 分阶段验收标准

每个阶段（阶段 1 / 阶段 2）完成时均须满足：

1. `npm run db:migrate` 在干净测试库与从前一迁移升级的库上均通过（含 `Down Migration` 可逆核对）。
2. `npm run format:check && npm run lint && npm run typecheck && npm run build` 全部通过。
3. 全量测试 `npm run test:unit && npm run test:integration && npm run test:e2e` 全部通过：
   - **单元测试**：估分插值（完整跨月、仅截止、仅开始、纯周末区间、未排期、浮点舍入）、父子防重算（同迭代子项 vs 跨迭代子项）、三级容量解析与 0 天休假边界、工作日理想燃尽线生成。
   - **集成测试**：`start_date` / `estimate_days` 约束与乐观锁、`/stats` 周期切换与历史事件燃尽回放、`/workload` 跨项目权限隔离（验证工作区管理员未加入项目时不可见其任务、项目管理员仅能改共同项目成员容量）、`list_items` / `get_iteration_member_stats` / `get_iteration_analytics` 及 MCP 响应字段白名单校验。
   - **Playwright E2E 测试**：表格行内录入起止日期与人天 → `/stats` 切换本周/按月/整迭代并验证 ECharts SVG 渲染、点击图例/成员下钻与抽屉补填 → `/workload` 跨项目验证超标置顶、W1–W5 撞期红格下钻与容量配置生效；全部新增与改造页面通过 `1280×800` 与 `390×844` 零横向溢出检查。
4. 原有 P0–P3 链路（权限边界、工作流流转、父子拆解、自定义字段、结转、CSV 防公式注入、只读 API 与 MCP）零回归。
