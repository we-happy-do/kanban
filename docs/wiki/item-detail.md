---
title: 工作项详情、编辑器与协作区
category: 工作台与视图
summary: 并排分栏与覆盖抽屉双形态、未保存保护、共享排期日历、安全 GFM Markdown、评论/清单与乐观锁保存
---

# 工作项详情、编辑器与协作区

## 三种呈现形态与未保存保护

所有入口统一复用同一编辑内核 `ItemDetailEditor`（`src/ui/item-detail/item-detail-editor.tsx`）与服务端载荷 `loadItemDetailPayload`（`src/server/work-items/detail.ts`），确保权限、校验、并发锁与协作区零漂移（[2026-12-05 @cb15ad5]、[2026-12-07 @a588fc8]、[2026-12-13 @34d1193]）：

| 呈现形态     | 适用视图 / 路由                                         | 核心布局与交互规则                                                                         |
| ------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 右侧并排分栏 | 表格视图、我的工作台（`item-detail-panel-surface.tsx`） | `1280` 参考 `375px`、`1920` 参考 `440px`；左侧保持选中行高亮与可切换；关闭恢复焦点或日程栏 |
| 右侧覆盖抽屉 | 看板视图、时间线视图（`item-detail-drawer.tsx`）        | 基于 `shadcn/ui Sheet`（Focus Trap），保留画布横向宽度；支持 `Esc`/后退关闭                |
| 独立详情页   | `/projects/[projectId]/items/[itemId]`                  | 桌面双栏宽页，适合超长规格深读；并排与覆盖顶栏均提供「独立页打开 ↗」直达                   |

- **未保存修改保护**（`src/ui/item-detail/detail-dirty.ts`、`src/ui/item-detail/detail-navigation-guard.ts`）：
  - 当编辑器存在未提交修改时，切换任务、关闭详情、会卸载编辑器的筛选变更或站内导航（含浏览器返回）均先弹出确认（「继续编辑」默认保留原任务与输入 /「放弃修改」）（[2026-12-13 @34d1193]）。
  - 保存提交期间等待结果、失败留在当前任务不丢草稿；刷新页面或关闭标签页触发浏览器原生提醒，不持久化未提交草稿（[2026-12-13 @34d1193]）。

## 内容分区、首屏顺序与属性编辑

- **首屏顺序与渐进披露**（对齐 [工作区导航壳层、视觉令牌与前端底座](./workspace-shell-and-style.md) 首屏原则）：
  - 顶部展示短编号、版本与未完成前置阻塞条（`src/ui/item-detail/blocked-banner.tsx`），随后依次为可换行完整标题 → 状态、负责人、优先级、类型、范围、排期、预估人天与自定义字段 → 描述编辑/预览、验收清单与附件（空内容保留直接操作入口，描述区优先占满留给清单、附件与吸底保存栏之后的全部剩余高度）（[2026-12-16 @7dc8f51]、[2026-12-13 @34d1193]）。
  - 子工作项、关联依赖、评论与操作动态通过带计数的 `ItemDetailTabs`（`src/ui/item-detail/item-detail-tabs.tsx`）渐进披露；验收清单与描述保持同屏以便对照核验（[2026-12-16 @7dc8f51]）。
- **双字段共享排期日历**（`src/ui/date/schedule-picker.tsx`）：新建弹窗与详情编辑器共用单一共享日历，保留「计划开始日期」与「截止日期」独立键盘输入与各自必填规则（[2026-12-12 @d6a4bce]）：
  - 从开始侧选日且截止为空时自动切至截止侧，点击外部保留已选单边日期；直接选截止或修改完整排期任一侧后自动收起；
  - 允许起止同日，日历禁选倒序日期并悬停预览区间；单独清除保持展开、全部清除后收起；必填项不提供清除按钮。
- **字段联动与只读展示**：
  - 切换 `type` 且原状态不适用新类型时，自动同步状态下拉列表并预选同语义分类首个启用状态（无则选新类型默认状态）（[2026-12-05 @cb15ad5]）。
  - 存在未归档子任务（`estimateRolledUp = true`）时，`estimateDays` 锁定只读展示子任务汇总值且表单提交时不发送该字段（[2026-12-10 @cfe73ac]）。
  - 存在 `externalKey` 或 `externalUrl` 时，由 `src/ui/item-detail/external-source-field.tsx` 展示紧凑只读「外部编号」（带链接时以 `target="_blank" rel="noopener noreferrer"` 打开），无则不占位（[2026-12-18 @85322f1]）。

## 乐观锁保存、归档恢复与必填校验

- **整单提交与必填强校验**：点击保存调用 `saveItemInlineAction`（位于 `src/actions/project.ts`；而 `src/actions/item-detail.ts` 负责导出快速加载详情的 `getItemDetailFastAction`），传 `enforceRequired: true` 联合校验全部必填内置与自定义字段（存量已选但后被软停用的选项视为已填，除非主动清空），同时校验乐观锁 `version`；遇 `409` 并发冲突、权限或流转错误时在表单内持久渲染 `role="alert"` 并保留用户输入（[2026-12-01 @f5c33e3]、[2026-12-10 @943ae39]）。
- **阻塞软提醒**：存在未完成前置依赖且本次保存使状态跨入不同语义的 `started` / `completed` 时，直接放行保存并弹出 `sonner` 警告 Toast（[2026-12-10 @1b2804a]）。
- **归档与恢复**：归档操作与活跃子项提示（`role="note"`）保留在属性区底部单一入口（不在顶栏重复渲染）；已归档项全区只读并展示琥珀色归档横幅与恢复卡片，原状态停用或不适用时必须重选启用状态方可恢复（[2026-12-01 @f5c33e3]、[2026-12-10 @9c73b7f]）。

## 安全 GFM Markdown 与外部来源

- **渲染与安全红线**（`src/ui/item-detail/safe-markdown.tsx`）（[2026-12-07 @a588fc8]、[2026-12-09 @f4927a7]）：
  - 基于 `react-markdown` + `remark-gfm`，支持 GFM 表格、任务勾选框、嵌套列表与代码块（代码块「复制」按钮置于 `<pre>` 外部包裹顶栏，不污染 `<pre>` 文本内容）。
  - **绝不启用 `rehype-raw` 或 `dangerouslySetInnerHTML`**；链接白名单 `isSafeMarkdownHref` 仅允许 `http://` 与 `https://`（屏蔽 `mailto:`、`javascript:`、`data:`、`vbscript:` 与协议相对 URL），合法链接带 `target="_blank" rel="noopener noreferrer"`；原始 HTML 标签与注释按转义原文输出且不被 autolink 误激活。
  - 传入 `attachmentProjectId` 时仅经 `parseSameProjectAttachmentUrl` 放行同项目站内附件图片（支持灯箱放大），外链与跨项目图片一律降级为纯文本占位，详见 [父子层级、工作项关联与附件安全](./attachments-and-links.md)。

## 评论、验收清单与活动时间线

| 子资源类型                   | 并发 `version` 递增 | 写 `work_item_events` | 归档项 / 归档项目权限                     | 核心能力与入口（[2026-12-05 @cb15ad5]、[2026-12-09 @f4927a7]、[2026-12-10 @1b2804a]） |
| ---------------------------- | :-----------------: | :-------------------: | ----------------------------------------- | ------------------------------------------------------------------------------------- |
| 工作项内置字段               |         ✅          |          ✅           | 只读                                      | 乐观锁整单提交；支持描述框粘贴/拖拽截图                                               |
| 自定义字段值                 |         ✅          |          ❌           | 只读（停用字段历史值只读保留）            | 随 `saveItem` 一并校验必填与乐观锁写入                                                |
| 评论（`work_item_comments`） |         ❌          |          ❌           | 只读                                      | `activity-section.tsx` / `comment-body.tsx`：`@成员` 提及、贴图、作者/管理员编辑软删  |
| 验收清单（`checklists`）     |         ❌          |          ❌           | 只读                                      | `checklist-section.tsx`：≤ 240 字、进度条、`@dnd-kit/sortable` 拖拽排序               |
| 附件与关联                   |         ❌          |          ❌           | 只读浏览/下载（关联允许活跃侧删归档目标） | `attachments-section.tsx` / `links-section.tsx` / `hierarchy-section.tsx`             |

- **活动混排与相对时间**：`activity-section.tsx` 支持 `全部 | 评论 | 操作记录` 切换，混排评论与 `work_item_events` 历史快照，默认以中文相对时间展示并悬浮 `Tooltip` 显示完整本地时间（`src/ui/reporting/local-time.tsx`）；刷新动态时保留正在编写的评论草稿（[2026-12-05 @cb15ad5]、[2026-12-07 @a588fc8]、[2026-12-13 @34d1193]）。
- **子工作项创建联动**：`hierarchy-section.tsx` 支持行内快速添加子任务；项目含必填内置字段时自动拉起预填 `parentId` 与父项必填自定义字段的 `CreateItemDialog`，仅含必填自定义字段时服务端自动继承父项有效标签（[2026-12-10 @943ae39]）。
