---
title: 表格视图与批量操作
category: 工作台与视图
summary: CSS Grid 行网格与手调列宽持久化、筛选/分组/排序/保存视图、折叠记忆、右键菜单与原地批量操作栏
---

# 表格视图与批量操作

## CSS Grid 行网格与自适应列宽

- **单一精简紧凑模式**：表格统一采用紧凑态（行高 `40px`、表内字号 `13px`、内联控件 `28px`、单行标题省略截断，行悬停/聚焦时标题右侧操作按钮切回流内让出宽度），集中维护于 `src/ui/table/table.css` 与 `src/app/globals.css`（[2026-12-17 @08b9687]）。
  > 演进：[2026-12-17 @08b9687] 已移除 `2026-12-10 @9c73b7f` 引入的「紧凑 / 舒适 / 宽松」三档密度切换器，消除中英文与多密度叠加导致的列宽截断冲突。
- **CSS Grid 行网格底座**（`src/ui/table/work-table.tsx`、`src/ui/table/work-table-header.tsx`、`src/ui/table/work-table-row.tsx`）：
  - 以带完整 ARIA 语义（`role="table"` / `rowgroup` / `row` / `columnheader` / `cell`）的 CSS Grid 行网格替换原生 `<table>`；外层 `.work-table-section` 声明 `container-type: inline-size` 并持有共享 `--col-w-*` 与 `--wt-grid-cols`，使表头、平铺行与最多 3 级分组子表列轨 60fps 严格同步对齐（[2026-12-17 @08b9687]）。
  - **Notion 风格定宽列轨 + 尾随空白画布**：`--wt-grid-cols` 末尾追加 `minmax(0, 1fr)`（`<div aria-hidden="true" class="work-table-filler" />`）；未手调标题列时轨道公式为 `clamp(220px, calc(100cqi - var(--wt-base-non-title) - 12px), 640px)`，在 `1280×800`（标题约 `328px`）与 `1920×1080`（标题封顶 `640px`）的中英文默认 9 列配置下均满足**零横向滚动条**；开启并排详情或叠加自定义列时平滑启用表格内部横向滚动（[2026-12-17 @08b9687]）。
- **集中列宽规格与 60fps 手调持久化**（`src/ui/table/column-sizing.ts`、`src/ui/table/use-column-resize.ts`、`src/ui/table/table-storage.ts`）（[2026-12-17 @08b9687]）：

| 列键                           | 默认宽 (px)       | 最小 / 最大 (px)    | 单元格与表头减噪规则                                              |
| ------------------------------ | ----------------- | ------------------- | ----------------------------------------------------------------- |
| `_check` / `_action`（不可调） | `40` / `48`       | 固定                | 居中复选框 / 居中操作图标按钮（表头 `sr-only`）                   |
| `title`（自适应）              | `220–640` 自适应  | `220` / `1200`      | 未手调时随容器弹性伸展；双击分隔线恢复自适应                      |
| `number` / `estimateDays`      | `92` / `92`       | `72` / `160`        | 等宽数字；人天表头短称 `人天 / Est.`（Tooltip 全称）              |
| `status` / `assignee`          | `112` / `112`     | `84` / `240`        | 下拉箭头悬停显现；未分配显示浅色 `—`                              |
| `type` / `priority`（纯图标）  | `56` / `68`       | `48\|52` / `120`    | 表内纯图标触发器（`src/ui/workspace/item-icons.tsx`），菜单含全文 |
| `startDate` / `dueDate`        | `112` / `112`     | `96` / `180`        | 表内静止隐藏边框、`×` 与日历图标防文字碰撞                        |
| `cf:<uuid>`（数值/单选/多选）  | `104 / 132 / 156` | `72–96` / `220–320` | 8 色标签胶囊；多选支持点击弹层就地编辑（`multi-select-cell.tsx`） |

- **拖拽、双击与键盘调宽**：`pointermove` 期间仅直写容器 CSS 变量（零 React 重渲染），`data-resizing-col` 点亮整表通高主蓝参考线，松手 1:1 零回弹写入 `localStorage`（键 `kanban:table-column-widths`，`{ v: 1, widths }`，内置列跨项目复用、`cf:<uuid>` 按项目隔离）；非标题列双击智能贴合内容/再双击回默认；`role="separator"` 支持 `ArrowLeft/Right`（16px / Shift 48px）与 `Home/Delete` 重置，列设置面板提供一键「重置列宽」（[2026-12-17 @08b9687]）。
- **工具栏纯图标化**：`TableToolbar` 的「筛选 / 分组 / 排序 / 更多」采用 `WorkspacePopover` 的 `iconOnly` 紧凑图标按钮（带计数角标与无障碍名），保留「视图」、快捷筛选胶囊与 `+ 新建工作项` 文字锚点（[2026-12-17 @08b9687]）。

## 筛选、分组、排序、保存视图与导出

- **筛选与快捷筛选**（`src/shared/view-config.ts`、`src/shared/quick-filters.ts`、`src/server/views/queries.ts`）：
  - 跨字段取 **AND**、同字段内多选取 **OR**；持久化稳定 ID，停用自定义字段自动静默忽略；支持 `unassigned` 与自定义标签未填写 `'__empty__'`，筛选浮层将自定义标签区块置顶并展示 8 色色点（[2026-12-01 @f5c33e3]、[2026-12-10 @943ae39]）。
  - 快捷筛选 `qf` 支持 `mine`、`open`、`overdue`、`high`、`blocked`，与已保存视图取交集不污染视图配置；工具栏下方 `ActiveFilterBar`（`src/ui/workspace/active-filter-bar.tsx`）展示生效条件胶囊并支持单项 `×` 与一键清空（[2026-12-05 @cb15ad5]、[2026-12-10 @1b2804a]、[2026-12-10 @943ae39]）。
- **分组、排序、分页与冻结**：
  - 支持按内置列与启用 `single_select` 自定义字段做最多 **3 级分组**；隐藏空组、组计数不受折叠影响；超 1,000 项安全上限提示收窄筛选或切平铺，不静默截断；仅在**同一叶子分组内**缩进嵌套子任务，跨组子项留在自身分组并标 `↳ CODE-N`（[2026-12-01 @f5c33e3]、[2026-12-05 @cb15ad5]）。
  - 平铺模式按**顶层行**（根项 + 孤立子项）每页 50 条游标分页并单次批查挂接子项；`config.sort` 仅限内置列（按 `estimateDays` 排序使用含子任务汇总的有效值表达式）；支持冻结标题列（`titlePinned`，`position: sticky; left: 0` + 不透明背景防穿透）与 `@dnd-kit/sortable` 列序拖拽（[2026-12-05 @cb15ad5]、[2026-12-07 @a588fc8]、[2026-12-10 @cfe73ac]）。
- **分组与表尾汇总**（`src/shared/table-summary.ts`、`src/server/views/table-summary.ts`、`src/ui/table/table-summary-row.tsx`）：分组标题行与分组底部总计条零额外 SQL 计算；平铺模式经单条 CTE SQL 聚合翻页前的全量命中集（维持 `queryCountMax.queryTable <= 9`）；人天合计按 **Leaf-First 父子去重口径**计算（[2026-12-10 @943ae39]）。
- **保存视图、行内快建与 CSV 导出**：项目管理员管理团队共享视图（`owner_id IS NULL`），成员仅可维护个人视图，视图被删时提示回退默认视图；可写范围下平铺表底与顶层状态分组尾提供回车快建（有必填字段时自动拉起预填 `CreateItemDialog`）；CSV 导出（`src/server/views/csv.ts`、`src/app/projects/[projectId]/export/route.ts`）按可见列导出全量命中行并做公式注入安全转义（[2026-12-01 @f5c33e3]、[2026-12-10 @943ae39]）。

## 默认折叠与内存态切页记忆

- **默认全折叠 + SPA 内存记忆**（`src/ui/table/table-collapse-store.ts`、`src/ui/table/collapse-toggles.tsx`）（[2026-12-16 @49ac1a9]）：
  - 首次进入或浏览器整页刷新（F5）时，分组与父子任务均**默认折叠**；模块级内存 `Map<"${projectId}:${scopeKey}", { expandedParents, expandedGroups }>` 采用「已展开集合」语义，应用内切看板/时间线/统计/其他项目或改筛选后再切回保持展开态（不写 `localStorage` 或服务端）。
  - 多级分组用 `\0` 拼接路径键防同名冲突；收起分组同步清理被隐藏行的选中态与标题编辑态；勾选折叠态父项时自动展开并连带选中子项。
  - 提供分组级「全部展开 / 全部收起」与表头父子级「全部展开 / 全部收起」；分组弹窗支持「清空」，排序弹窗支持「重置」恢复默认编号升序（[2026-12-16 @49ac1a9]）。

## 便捷多选、原地批量操作栏与批量命令

- **多选与单选建子项**（`src/shared/table-selection.ts`、`src/ui/table/table-workspace-shell.tsx`）：支持 `Shift` 范围连选、分组与表头三态全选、`Esc` 清空；单选 1 个未归档根工作项时，主按钮切换为「新建子任务」（预填 `defaultParent`）（[2026-12-10 @cfe73ac]）。
- **工具栏原地互斥替换（零纵向跳动）**（`src/ui/table/toolbar.tsx`、`src/ui/table/bulk-action-bar.tsx`、`src/ui/table/table-bulk-bar.tsx`）：
  - 选中 ≥ 1 项且非锁定态时，`.ws-toolbar`（`min-h-[60px]`）原地替换为等高浅蓝批量操作栏，在 `1280×800` 与 `1920×1080` 下切换选择前后表格顶边与首行垂直位移 **`≤ 1px`**（由 `tests/e2e/table.spec.ts` 自动守卫）（[2026-12-11 @7ca70d5]）。
  > 演进：[2026-12-11 @7ca70d5] 取代 `2026-12-10 @cfe73ac` 的底部居中 `fixed` 悬浮批量条与早期行内插入条，消除底部遮挡与表格纵向跳动。
- **原子批量命令矩阵**（`src/server/work-items/bulk-commands.ts`、`src/actions/table.ts`、`src/shared/custom-field-bulk.ts`）：所有批量写操作在单事务内按 `ORDER BY w.id FOR UPDATE` 加锁并校验 `versions` 与未归档态，任一项失败整批回滚（[2026-12-01 @f5c33e3]、[2026-12-10 @943ae39]、[2026-12-10 @cfe73ac]）：
  - **快捷改列与 `BulkEditDialog`**：覆盖全部可编辑内置列（类型含条件状态重映射、状态、负责人、优先级、开始/截止日期、预估人天）与启用自定义字段（单选 `set/clear`、多选 `set/add/clear`、数值设值/清空），严守必填防清空与活跃父项人天锁定；
  - **`BulkMoveDialog` 三模式**：迁至同项目迭代/待办池、同项目跨范围迁至目标父任务（默认同步目标父项所在范围，目标父项迭代已归档时自动禁同步）、批量解除父任务关联；以及批量归档。

## 行右键菜单与高频交互

- **单实例受控菜单**（`src/ui/table/row-context-menu.tsx`、`src/ui/table/row-context-menu-model.ts`、`src/ui/table/use-row-context-menu.ts`）：整表仅挂载 1 个 `modal={false}` 的 `DropdownMenu`，由右键虚拟锚点与标题列 `⋯` DOM 锚点共用；跨行右键一次重定位，输入框内放行浏览器原生菜单，表格滚动自动收起，打开期间按 `Esc` 仅关菜单不清空勾选；点击行非交互区域打开右侧并排详情并高亮当前行（[2026-12-10 @9c73b7f]、[2026-12-11 @e53f8b7]、[2026-12-13 @34d1193]）。

| 当前勾选状态         | 触发方式与目标行        | 菜单模式  | 顶部标签    | 关键语义（[2026-12-11 @e53f8b7]）                      |
| -------------------- | ----------------------- | --------- | ----------- | ------------------------------------------------------ |
| `0` 项或 `1` 项      | 右击任意行 `R`          | 单行模式  | `CODE-N`    | 仅操作 `R`                                             |
| `≥ 2` 项             | 右击已选中行 `R`        | 批量模式  | `已选 N 项` | 对全部已选 `N` 项执行批量操作                          |
| `≥ 2` 项             | 右击未选中行 `R`        | 单行模式  | `CODE-N`    | 仅操作 `R`，保留原有多选状态不被误清                   |
| 任意数量             | 点击某行 `R` 标题列 `⋯` | 单行模式  | `CODE-N`    | 显式锚定单行 `R`；单行归档/迁移仅从选中集剔除该行      |
| 锁定态（只读或归档） | 任意触发                | 只读/恢复 | `CODE-N`    | 仅保留打开/复制/展开（非只读归档列表额外提供恢复入口） |
