# 表格与详情如何共享一块屏幕

**先定任务，再分空间。** 从表格连续分派工作时，最重要的是确认选中了哪条任务、谁负责、何时到期。验收时，最重要的是能对照描述逐条打勾。这两种操作需要同时保留不同的信息。

这份调研把公开的设计方法翻译成工作台的取舍建议。正式约定见[工作台首屏原则](../superpowers/specs/2026-11-30-p1-project-workspace-style-design.md)。下文的候选方案不代表已上线功能。

## 从其他产品和设计系统借鉴什么

| 方法               | 原始资料                                                                                                                                                                                                      | 放到我们的工作台                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 主从分栏           | [Material 自适应布局](https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts)、[Apple 分栏视图](https://developer.apple.com/design/human-interface-guidelines/split-views)              | 打开任务时，左侧保留选中行和列表位置，右侧显示同一编号。连续处理任务时保留筛选与排序。                                           |
| 按可用空间重排     | [Microsoft 响应式布局](https://learn.microsoft.com/en-us/windows/apps/design/layout/layouts-with-xaml)、[MDN 容器查询](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment/Container_queries) | 宽度决定每行能排几个属性，高度决定描述能展开几行。表格工具栏看表格自身的剩余宽度。特别检查宽而矮的窗口。                         |
| 保持工具栏稳定     | [Fluent 2 工具栏](https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/)、[Carbon 数据表](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)       | 优先收窄间距、去掉与文字重复的图标，再把低频动作收入已有的「更多」。筛选生效状态、主要动作和用户选定的数据列都应保留。           |
| 按字段用途分区     | [Jira 工作项布局](https://support.atlassian.com/jira-cloud-administration/docs/configure-issue-layout)                                                                                                        | 标题、负责人和日期供快速核对，描述和清单供持续阅读。空附件保留上传入口。必填项、阻塞原因和错误提示不能因为空值或空间紧张而消失。 |
| 渐进披露           | [Nielsen Norman Group](https://www.nngroup.com/articles/progressive-disclosure/)                                                                                                                              | 子任务、关联和历史记录可以按需打开，页签显示数量。验收清单和描述要同屏，避免用户在两个页签间记忆验收条件。                       |
| 区分扫读和深读     | [Linear 快速预览](https://linear.app/docs/custom-views)、[Asana 任务详情](https://help.asana.com/s/article/task-fields)                                                                                       | 短任务在侧栏完成，超长规格用已有的独立页。只有用户频繁打开又立即关闭任务时，才值得增加临时预览。                                 |
| 让滚动有边界       | [W3C 内容重排](https://www.w3.org/WAI/WCAG22/Understanding/reflow)                                                                                                                                            | 宽表可以独立横滚，描述按可用宽度换行。长描述局部滚动时保留清单，避免用户来回找验收项。                                           |
| 给键盘和鼠标留空间 | [W3C 焦点无遮挡](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum)、[目标尺寸](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum)                                         | 缩减装饰和重复标签优先。检查日期清除、删除清单项等小按钮的可点击范围，以及固定保存栏是否遮挡键盘焦点。                           |

## 如何判断下一次修改值不值得做

借鉴 [GOV.UK 可用性基准测试](https://www.gov.uk/service-manual/measuring-success/usability-benchmarking-a-website-or-whole-service)，用相同任务比较改动前后。先记录能否独立完成、耗时和误操作，再记录为寻找控件而发生的滚动或返回。阅读长文时的自然滚动单独记录。

| 试用任务                                                 | 观察什么                                         | 如果表现不好                             |
| -------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------- |
| 在两条前半段同名的任务中，找到正确的一条并改负责人和日期 | 能否看清标题结尾，是否在保存前来回滚动           | 调整标题和属性位置，保留选中行           |
| 对照长描述核验两项，打勾后继续阅读                       | 描述和验收项能否同时看到，打勾后阅读位置是否丢失 | 优先保留清单，按剩余高度展开描述         |
| 打开详情，查看表格靠右的自定义列，再关闭详情             | 列、冻结设置和滚动位置是否仍在                   | 限定表格滚动范围，保留用户配置           |
| 放大浏览器或缩短窗口，连续切换任务                       | 导航是否跳行，操作栏是否挡住输入框，草稿是否保留 | 先减少固定区域高度，再考虑次要操作的收纳 |

## 反馈时只需要描述场景

可以直接说「我正在做什么、想同时看到什么、现在要多做哪一步」。比如「我在对照验收标准勾第二项，每勾一项都要滚回去找描述」。如果方便，再附上整个浏览器窗口截图。设计和开发人员负责判断是内容顺序、固定区域、窗口大小还是交互问题。
