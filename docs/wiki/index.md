<!-- 由 npm run wiki:index 自动生成，勿手改；不收录日期与统计数以消除多人 PR 冲突 -->

# TraceBoard 项目知识索引

## 产品与领域

- [父子层级、工作项关联与附件安全](./attachments-and-links.md)：严格两层父子树与人天动态汇总、同项目关联与 DAG 防环软提醒、以及 PostgreSQL 分表附件上传与安全渲染
- [领域模型、权限边界与只读契约](./domain-and-permissions.md)：工作项/迭代/状态/自定义字段/必填校验的核心不变量、四层角色与令牌权限边界、以及 /api/v1/* 冻结只读契约
- [项目生命周期、模板与配置复用](./project-lifecycle-and-templates.md)：项目基本信息与收藏、只读归档与物理删除、迭代收口结转、流程模板防死锁套用、配置克隆与描述模板

## 工作台与视图

- [看板视图](./board-view.md)：状态列与负责人泳道规则、表格状态筛选隔离、卡片字段与快捷过滤、列内拖拽与就地状态管理
- [工作项详情、编辑器与协作区](./item-detail.md)：并排分栏与覆盖抽屉双形态、未保存保护、共享排期日历、安全 GFM Markdown、评论/清单与乐观锁保存
- [我的工作台](./my-tasks.md)：默认登录后首页、跨项目个人待办查询边界、KPI 概览与七天日程、快速完成流转与跨项目快捷新建
- [表格视图与批量操作](./table-view.md)：CSS Grid 行网格与手调列宽持久化、筛选/分组/排序/保存视图、折叠记忆、右键菜单与原地批量操作栏
- [时间线排期视图](./timeline-view.md)：自研 React + SVG 时间轴、日/周刻度与自适应窗口、父子包络条、拖拽调期、未排期一键落点与依赖倒挂连线
- [工作区导航壳层、视觉令牌与前端底座](./workspace-shell-and-style.md)：桌面双视口边界、76px 窄侧栏与默认首页、项目共用页头、--ws-* 令牌与 Tailwind v4/@layer legacy 前端底座

## 分析与负荷

- [项目统计、燃尽分析与变更记录](./reporting-and-analytics.md)：时区与自然周期口径、估分插值与父子防重算公式、迭代燃尽/燃起与实际交付回放、ECharts 图表封装及变更审计查询
- [团队人力、容量配置与撞期预警](./workload-and-capacity.md)：三级容量优先级与折算公式、负载率分级与已退出/未分配豁免口径、跨项目权限与待办池去噪规则、W1-W5 撞期热力矩阵及请求缓存

## 工程与运维

- [分层架构、机器守卫与棘轮基线](./architecture-and-guards.md)：信任倒金字塔治理原则、6 层单向依赖 DAG 与零运行时环、受控写事务与 Action 鉴权边界、以及全仓静态守卫与棘轮基线清单
- [CLI、TUI 与远程 tb 执行](./cli-and-tb.md)：运维 CLI/TUI 与业务 tb 分工、内网私有 HTTP 安全开关、测试/业务库隔离、进程探测自愈、双令牌 POST /api/tb 策略、幂等导入及独立客户端
- [分级验证、测试锁、CI 编排与 Wiki 门禁](./verification-and-ci.md)：风险分级验证流、DB 不变量/状态机/SQL 预算/变异测试、跨 Worktree 测试排队锁、预构建 CI 分片、Git Hooks 及 LLM Wiki 零残留门禁

## 常青契约与操作手册

- [网页配色规范](../../DESIGN.md)：全站可选颜色与用途令牌
- [只读 JSON API 契约](../api/openapi.yaml)：OpenAPI 只读端点与字段白名单
- [AI 集成与只读 API 说明](../ai-integration.md)：只读令牌与外部消费规范
- [生产部署与恢复手册](../deployment.md)：Docker Compose + Caddy HTTPS 与恢复演练
- [风险分级验证工作流](../verification-workflow.md)：内循环门禁与 Verifier 验收模板
- [TypeScript AI 工程指南](../ts_ai_engineering_guide.md)：信任倒金字塔与机器守卫设计原则
