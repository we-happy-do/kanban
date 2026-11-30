# 飞书项目对标与开源竞品调研

调研日期：2026-11-30。对标对象：**飞书项目（Feishu Project / Meegle）**，不是飞书多维表格。团队场景：约 10 人，以表格管理工作，按迭代查看成员的完成情况，用 AI 跟踪项目进展。

## 结论

1. **先对齐行为，再谈完整还原。** 对标基线用官方 [2026 飞书项目版本说明][F01]，区分商业版、旗舰版、行业专版及飞书生态依赖；不能只用当前帮助中心的目录推断所有客户都可用。以独立品牌和实现复现可观察行为，不复制飞书品牌、素材或私有实现。每项定义数据结果、边界条件和权限，不把页面相似视为完成。
2. **最适合本团队的主线是「迭代 → 分组表格 → 个人完成统计 → AI 查变化」**。飞书的产研迭代管理是可组合的轻应用示例，不只是项目页加一个固定统计标签。官方示例是「完成需求数 ÷ 需求总数」，不能冒充已经确认的「所有任务按员工完成率」同款报表。后者是本项目自己的默认模板，口径须公开。
3. **建议继续独立实现 + PostgreSQL，不直接 fork 某一个竞品。** 借鉴 Plane/Taiga 的迭代与待办池、OpenProject 的可保存工作项表格和排期、Baserow 的类型化字段与 API 优先思路、WeKan/Kanboard 的轻量看板、Leantime 的复盘。下面列的是产品设计借鉴，不是已选入依赖或已复用代码。

本次为官方产品手册、开发者手册及各开源项目官方文档／仓库的桌面调研。读取了具体章节正文；未登录飞书租户，也未启动竞品实例。下文「文档」代表可引用，不代表已实测；限制、权限组合及交互细节仍需在可访问的版本中复核。不是全量已验收清单。

## 一、开源竞品：借什么，不借什么

| 项目／许可线索 | 已核实的做法 | 对本项目的取舍 |
| --- | --- | --- |
| [Plane][O01] · AGPL-3.0 | [Cycles][O02] 用时间段组织工作项，显示燃尽及状态、负责人、标签分布；文档也介绍未完成项自动结转。[Views][O03] 将筛选、排序、布局等作为可保存配置，应用于同一批工作项；[Analytics][O04] 有工作区、项目、迭代等层次，部分能力标记付费。 | 借「迭代进度侧栏」和「共享视图不复制工作项」。结转要保留迁出事件，避免历史报表看不见范围变化。不把产品文档中付费特性误当社区版功能。 |
| [OpenProject][O05] · GPL-3.0（仓库根许可） | [工作包表格][O06] 可配置列、筛选、排序、分组，并可在平铺、树形、分组展示间切换、保存视图。[排期][O07] 区分手动与自动，并可在项目内混用。[基线][O08] 的「昨天」比较在社区版可用，自定义范围属于企业附加功能。 | 借「视图配置是可命名对象」和「人工排期与依赖自动排期明确区分」。不为 10 人团队默认开启完整企业项目组合／成本模块。 |
| [Taiga][O09] · 后端 MPL-2.0（前端及附属仓库单独核） | [Scrum 指南][O10] 区分 Backlog、用户故事和 Sprint；可批量选中从待办池进入迭代；用状态的 Closed 标志驱动完成统计；燃尽按故事点，不等同于任务计数。[API][O11] 独立发布。 | 保留未排期任务池，支持批量纳入迭代；完成口径识别语义，不用状态名称字符串判断。任务数与估分报表单列，不混算。 |
| [Baserow][O12] · open-core，[分区域许可][O13] | 官方仓库将其定位为表格与数据库结合、API 优先，发布 OpenAPI；底层使用 PostgreSQL。核心、文档、付费目录分别适用不同许可。 | 借字段定义、数据与视图分离及类型化 API，支持 AI 按稳定字段标识提问。不把项目管理做成用户每次都要从空白数据库拼装的低代码系统。本轮公开用户文档未成功获取，不据此声称其分组或付费能力细节已验证。 |
| [WeKan][O14] · MIT | 官方仓库列出实时界面、泳道／列表、卡片字段、清单、评论和附件，并支持模板和多来源导入。 | 借卡片层的即时反馈与清单；独立看板不是数据源。同步失败时回滚并提示，不保留看似成功的拖拽。 |
| [Kanboard][O15] · MIT，维护模式 | [看板][O16] 到列的任务上限时显示提示；[自动动作][O17] 用事件、动作及参数配置；[分析][O18] 通过每日计数支持累积流，用状态转换计算停留时间。 | 借 WIP 提示和轻量规则模板。先从历史计算状态变化，不从当前状态反推过去。WIP 是开源增强建议，不宣称来自飞书。 |
| [Leantime][O19] · AGPL-3.0（仓库根许可） | 仓库 README 列出迭代、里程碑、回顾、时间跟踪，以及表格、列表、甘特等视图。 | 借「结束迭代后直接进入复盘」和非项目经理友好的入口；暂不把商业画布、工时和风险模块绑进日常表格。 |

版本说明：以上是查阅当日公开资料，不代表所有版本或安装方式都有所列功能。若后续拟引入具体代码，要先锁定提交和文件、检查组件及第三方许可；本仓库目前是 MIT，这次未复制竞品代码。

## 二、飞书项目一比一对标清单（第一轮）

优先级是本项目建议，不是飞书版型映射：**P0** 为小团队核心工作流；**P1** 为通用管理能力补齐；**P2** 为企业、行业或生态扩展。阶段不等于剔除。除标为「建议」的行为外，功能项须在基准版本实测后才可标为对齐。

| ID／阶段 | 能力与官方证据 | 对齐时应验收的行为／仍需核实的点 |
| --- | --- | --- |
| F-01 · P0 | [空间与工作项概念][F02]、[工作项配置][F03]：空间下是可配置的工作项类型；文档列出需求、缺陷、版本、迭代及自定义类型。另有[项目管理][F04]概念。 | 区分空间、项目型工作项、迭代、需求、缺陷、任务；不能用一个刚性的 `project → iteration → task` 表示所有关系。实测模板中任务是独立工作项、节点任务还是两者并用，以及迭代关联的基数。 |
| F-02 · P0 | [工作项字段配置][F05]：文本、选择、人员、日期、投票、关联等字段，含默认值、有效性等配置。 | 管理员新增一个单选字段后，在详情和表格可编辑，并能被筛选、排序、分组；字段改名不影响已有视图。核对按字段类型支撑的具体操作。 |
| F-03 · P0 | [视图介绍][F06]：条件视图动态匹配；固定视图可通过勾选、实例链接等维护；视图协作者与浏览者权限不同。 | 新工作项命中条件后动态出现、不自动进入固定视图；浏览者修改自己的筛选后不影响他人；协作者保存、浏览者重置／另存与基准匹配。固定视图不会复制工作项。 |
| F-04 · P0 | [表格视图][F07]：行内编辑、关键字查找高亮／过滤、行高、列显示及顺序、冻结、列别名和一级标题、视图汇总；单元格键盘及复制粘贴被标为「待全量上线」。 | 冻结标题列后横向滚动仍可识别行；双击编辑遵守字段权限；列别名不改变其他视图。键盘、复制粘贴具体范围与开关待实测。视图汇总和迭代完成率不是同一口径。 |
| F-05 · P0 | [筛选／排序／分组][F08]：最多三级分组，分组顺序可拖动；组合筛选组、动态时间、快捷筛选；快捷筛选与视图筛选取交集。 | 设置「状态 → 负责人 → 优先级」并拖动改层级；验证多人字段与同字段筛选的交互、空值／空组、排序同值、工作区时区与自然周边界；前两者的具体呈现待实测。 |
| F-06 · P0 | [看板][F09]：纵向栏＋横向泳道，最多三级分组；可配置卡片字段、筛选和排序。允许的拖拽写入遵守字段／流转权限。 | 按状态列与负责人泳道显示；不允许一次斜向改两个维度；有固定排序时不能拖动重排同栏。需求节点流的派生状态不能像缺陷状态那样直接拖动；必填未满足或权限不足时退回。 |
| F-07 · P0 | [产研迭代轻应用][F10]：选择迭代后联动详情、时间、需求列表及进度；包含仪表盘、人力投入、复盘。 | 用两个迭代验证切换不会串数据。核对默认模板的迭代切换、进入／结束动作及历史口径；本项目额外提供团队直接可用的按负责人任务统计，不假定飞书已有完全一致的默认卡片。 |
| F-08 · P0/P1 | [度量图表配置][F11]、[图表类型][F12]：可按工作项、视图、实例取数；维度和指标、图表或数据表、透视表、计算／聚合字段。跨空间及高级能力参照 [版本说明][F01]。 | P0 先让负责人计数、图表下钻及 API 使用同一数据集；P1 做可配维度、指标和显示。完成率、进度趋势与历史快照分别验证，不把全量图表标作 P0 完成。 |
| F-09 · P0/P1 | [状态流程][F13]、[节点流程][F14]：状态、可流转目标、角色与流转表单；节点图、负责人、排期、估分、条件和发布。 | P0 支持可配状态及一致的后端流转校验；P1 支持节点、派生状态和模板演进。实测并行节点、回退、转交、模板更新对既有实例的影响。 |
| F-10 · P0/P1 | [权限管理][F15] 有数据查看、操作、字段、附件、批量及功能权限；系统／自定义用户组。 | P0 空间隔离、成员／管理员和最小权限；P1 细化到工作项、字段和动作。用两类账号对比网页、统计、导出、API 和 AI，防止经汇总或历史暴露无权数据。 |
| F-11 · P0/P1 | [批量操作][F16]、[Excel 导入][F17]、[Jira 导入][F18]：批量分享为固定视图，Excel 导出、附件下载、模板升级、导入角色及时间等。 | P0 支持选择工作项后批处理与表格导入／导出基础流程；P1 复核字段和人员映射、错误行提示、导入原始日期、权限和回滚、Jira 工作流迁移。是否部分成功需参考真实界面，不能由文档猜定。 |
| F-12 · P0/P1 | [开发者手册][F19]、[获取工作项操作记录][F20]、[获取视图配置][F21]；[MCP 介绍][F22]和[工具功能列表][F23]说明按授权查询及写入，工具支持有边界。 | P0 提供授权范围内的稳定 ID、任务、成员统计、变更记录与只读接入；P1 补 MCP 和写能力对照。写操作若纳入，需单独授权、留痕并视场景要求确认。不把本项目接口当飞书原接口兼容。 |
| F-13 · P1 | [树形视图][F24]、[工作项关联][F25]、[依赖][F26]：父子／普通／跨空间关系、层级呈现、依赖完成约束。 | 按父子呈现和展开，验证父项汇总不重复计数；前置未完成不得进行受约束流转。普通关联不能误判为依赖。跨空间权限和模板绑定条件需实测。 |
| F-14 · P1 | [甘特][F27]、[人员排期][F28]：时间轴、工作日／节假日、拖拽改排期、人员与工时负荷。 | 用一个有并行任务的迭代，验证拖动更新日期、人员负荷维度可核对。普通甘特排期不是行业版 WBS 自动排期。 |
| F-15 · P1/P2 | [自动化][F29]、[通知中心][F30]、[飞书群][F31]：状态等事件、定时／延期、创建工作项、通知、Webhook 与协同入口。 | 先测规则、内部通知和 Webhook；重试不重复执行，错误可追踪。群绑定、云文档、消息快捷建单及任务中心同步需要真实飞书应用及权限，通用通知不能冒充这些集成。 |
| F-16 · P1/P2 | [模板中心][F32]、[回收站][F33]：模板复制配置与选定数据，企业市场与版本有关；回收站支持工作项恢复，不涵盖所有单独删除的子资源。 | 模板发布后与来源空间解耦；恢复关系及记录需验证。本项目现有「归档」设计不是删除和回收站，也不可与飞书表格汇总使用的「已归档」直接视作同义。 |
| F-17 · P1/P2 | [MQL][F34] 与[全景视图][F35]：筛选／分组／排序的结构化表达；跨团队或跨项目聚合。 | 先定义能让界面、API、AI 共用的类型化查询模型；后续按基准验证与 MQL 的表达等价性，不把原始 SQL 执行暴露给用户或 AI。跨空间视图不自动授权源数据。 |
| F-18 · P2 | [AI 功能汇总][F36]：助手、AI 字段、节点、操作、分析、周报等，高级能力有版本和计费限制。 | 区分可确定的任务统计、可追溯的摘要与模型写入；摘要应能返回查询时间、范围和任务来源。字段自动填写、节点执行、图表／公式生成分别列验收，不以“可连 AI”代替。 |
| F-19 · P2 | [旗舰版][F37]、[行业专版][F38]、[WBS 自动排期][F39]、[基线][F40]；含计划表、泳道、父子流程、评审、交付物、基线；另有企业互联、日历等范围。 | 企业与行业按各版本独立拆分，不能从简单父子任务推定 WBS 已对齐。测计划／实际／基线差异，工期规则和发布权限；没有目标席位时保留「待基准验证」。 |
| F-20 · P2 | [产品手册总目录][F00]还有主页／我的任务、搜索、关注／收藏、移动端、快捷键、工作移交、空间门户、轻应用组件与联动、官方插件等。 | 后续拆成独立条目：个人入口、系统管理、轻应用组件、官方及三方插件分别核对。此行仅覆盖目录级别，不声明细节已经盘点。 |

## 三、这次调研对原设计的影响（建议，尚未替换原设计）

- **模型：**区分工作项类型与实例、人员字段、带类型的关联、状态与节点、已保存视图和迭代归属。待办池允许未排期。保留当前状态和追加的变更历史；状态、归属、迁移、恢复等更新与事件一并保存，给迭代报告和 AI 留来源。原设计的三级实体加三个写死状态不足以承接对标。
- **默认团队统计：**先约定明确的业务口径：所选迭代的有效任务，以当前主负责人计数，分别显示完成与总数；零任务用「—」，未分配单列，不重复计数，不用任务数量当绩效。另做「发生于区间」的完成、重新打开、改派、迁入／迁出统计，使用事件发生时的归属；实时完成率不等于一段时间内的完成量。若迭代关闭后需保留结算视图，单独保存快照，不从现有任务倒算。
- **AI：**首选结构化、可分页的只读工具：查迭代、查任务、查成员汇总、查某段时间的变化。网页和工具共用授权及统计；根据历史事件返回稳定工作项 ID 和来源链接。首阶段不把原始数据库连接给模型；后续对标 MCP 写入，单列权限、确认和审计。
- **实施顺序：**先把表格、迭代、负责人统计、只读 AI 连成完整流程；再补节点模板、树形、甘特和可配度量；最后按确认版本补跨空间、插件、行业功能。P0 的实现范围依修订设计签字，不能拿下面的测试样例代替全量验收。

## 四、下一轮：可执行的基准核验

建议固定「软件研发空间」模板和版型，用公开文档、授权的演示工作区或团队提供的脱敏录屏。不需要提供账号密码，也不使用真实任务或成员数据。每条增加：`基准版型 / 入口 / 操作角色 / 前置数据 / 操作 / 期望结果 / 证据 / 实现状态`。状态为「公开文档确认」「已实测」「版本受限」「需要飞书生态」「本项目增强」，另记录日期与访问限制。

| 基准场景 | 验证重点 |
| --- | --- |
| 三层分组 + 快捷筛选 | 同一字段能否同时用于筛选和分组；多人值、空值、分组计数；保存前后分别用编辑者与浏览者核对。 |
| 同一工作项在表格、看板、统计变更 | 缺陷跨状态栏、需求派生状态拖动被拒、只读字段的提示、入列计数，不复制工作项。 |
| 两个迭代、三位成员与未分配任务 | 需求与任务是否分别计算；在改派、重开、迁移和归档后检查实时值及历史。业务统计同时给出简明口径。 |
| 浏览者、字段受限成员、空间管理员、AI 客户端 | 相同权限的表格、导出、统计、搜索和 AI 不泄漏额外字段；记录角色、授权类型与界面提示。 |
| 计划表与飞书生态 | 分别记录具有行业版权限、已授权飞书应用时看到的行为；无权限时明确「未实测」，不当成不支持。 |

**需确定的最终对标边界：**以商业版为完整验收基线，还是把旗舰版与行业专版也列为最终承诺（软件研发核心仍先验收）？涉及组织、账号、云文档、消息、插件市场的能力，还需区分对接已有飞书生态，还是在本系统中做功能等价物。

[F00]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/1afedyby
[F01]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/epjgdgdd
[F02]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/4s6lajl6
[F03]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/2yegb9wz
[F04]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/2jwuo1fq
[F05]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/17mi85qv
[F06]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/4w2iz8d8
[F07]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/1nknz2nf
[F08]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/5a8efb1i
[F09]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/4fhcqhom
[F10]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/4hqioh0f
[F11]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/4k58o604
[F12]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/htp9cd6j
[F13]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/2lgf2cd8
[F14]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/3bv61iew
[F15]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/mage1r9o
[F16]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/1j1aowmc
[F17]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/3ncyixdu
[F18]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/3v7xdh86
[F19]: https://project.feishu.cn/b/helpcenter/1p8d7djs/nh4exbsn
[F20]: https://project.feishu.cn/b/helpcenter/1p8d7djs/swels3ca
[F21]: https://project.feishu.cn/b/helpcenter/1p8d7djs/36ugg5au
[F22]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/qaq5d7ru
[F23]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/19wmvt8b
[F24]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/6bd19mpn
[F25]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/m1r3jxd0
[F26]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/1bw8ldtn
[F27]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/3d0ibdtq
[F28]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/13x7g84k
[F29]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/61y8fqwv
[F30]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/3wjpjvaj
[F31]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/55tqfakx
[F32]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/59yc04on
[F33]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/xjqpqcmz
[F34]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/007rjbbm
[F35]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/2itxzzn2
[F36]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/9tfykdek
[F37]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/j2cz19za
[F38]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/hd98lfgo
[F39]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/hqzulqdc
[F40]: https://project.feishu.cn/b/helpcenter/1ykiuvvj/0xtdyh0l
[O01]: https://github.com/makeplane/plane
[O02]: https://docs.plane.so/core-concepts/cycles
[O03]: https://docs.plane.so/core-concepts/views
[O04]: https://docs.plane.so/core-concepts/analytics
[O05]: https://github.com/opf/openproject
[O06]: https://www.openproject.org/docs/user-guide/work-packages/work-package-table-configuration/
[O07]: https://www.openproject.org/docs/user-guide/gantt-chart/scheduling/
[O08]: https://www.openproject.org/docs/user-guide/work-packages/baseline-comparison/
[O09]: https://github.com/taigaio/taiga-back
[O10]: https://community.taiga.io/t/quick-intro-to-scrum-module/124
[O11]: https://docs.taiga.io/api.html
[O12]: https://github.com/baserow/baserow
[O13]: https://raw.githubusercontent.com/baserow/baserow/develop/LICENSE
[O14]: https://github.com/wekan/wekan
[O15]: https://github.com/kanboard/kanboard
[O16]: https://docs.kanboard.org/v1/user/boards/
[O17]: https://docs.kanboard.org/v1/user/automatic_actions/
[O18]: https://docs.kanboard.org/v1/user/analytics/
[O19]: https://github.com/Leantime/leantime
