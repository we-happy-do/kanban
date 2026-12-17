# 工作台主表格 CSS Grid 底座、自适应列宽与手调持久化设计

> 日期：2026-12-16  
> 适用范围：项目工作台主表格（`WorkTable`）、表格工具栏（`TableToolbar`）及其表内内联编辑控件  
> 关联规范：[网页配色规范](../../../DESIGN.md)、[P1 工作台设计](./2026-11-30-p1-project-workspace-style-design.md)

---

## 1. 意图与背景（Why）

当前项目工作台主表格使用原生 `<table>` + `table-layout: fixed` + [hierarchy-icons.tsx](../../../src/ui/table/hierarchy-icons.tsx) 中写死的固定像素列宽（默认总宽约 `1516px`），同时叠加了三档行高/字号密度切换（`compact` / `comfortable` / `spacious`）以及单元格控件内部的固定宽（如 `DatePicker` 的 `w-[9.5rem]`、`Select` 的 `min-w-*`）。这导致了长期“治标不治本”的连锁问题：

1. **中英文与密度互相打架**：按中文短标签（`任务`/`普通`）收窄列宽后，英文（`Task`/`Normal`/`Requirement`）立刻截断成 `Tas`、`Nor`；按英文拉宽后，中文又显得松散冗长。
2. **标题列不能弹性吸收空间**：`title` 被写死在 `448px`，在 `1280×800` 下直接把截止日期和操作列挤出屏幕产生横向滚动条；在 `1920×1080` 下又无法单独把多余宽度合理分配给标题列。
3. **单元格噪音挤占有效内容**：日期框里的清空 `×` 和日历图标常驻占位，导致 `2026-12-30` 与 `×` 发生视觉碰撞；下拉箭头在非悬停态同样白白占用每列约 `18px`。
4. **缺少手工兜底**：遇到极端自定义字段名、长选项或个人屏幕偏好时，用户无法拖动调节列宽并跨刷新记住。

本次改造的目标不是再次微调硬编码像素，而是**一次性将主表格底座升级为 CSS Grid 行网格 + 集中列宽策略 + 固定枚举列纯图标化 + 单元格轻度减噪 + 60fps 手调列宽与本地持久化**，从根上消除中英文和视口适配矛盾，同时为未来行交互扩展留出干净架构。

---

## 2. 目标、非目标与反目标

### 目标（Goals）

1. **精简为单一紧凑模式**：移除表格三档密度切换器（`DensitySwitcher`、`comfortable`/`spacious`），仅保留打磨到位的紧凑态，彻底消除多套字号/内边距组合的维护复杂度。
2. **CSS Grid 行网格底座**：用 `role="table"` / `rowgroup` / `row` / `columnheader` / `cell` 的 CSS Grid 行网格替换原生 `<table>`，通过表容器级 CSS 变量统一驱动表头、数据行及多分组子表的列轨对齐。
3. **默认态零横向滚动（中英文双语 × 1280/1920）**：在默认 9 个内置列 + 勾选 + 操作列配置下，`1280×800` 与 `1920×1080` 视口的中英文界面均无横向滚动条；**采用 Notion 风格定宽列轨 + 尾随弹性空白画布（`minmax(0, 1fr)`）**，未手调标题列时通过容器查询为标题列提供按视口自适应的默认宽（`1280` 下自动填满余宽、`1920` 下上限 `640px`、窄容器保底 `220px`），仅在并排详情抽屉开启、叠加较多自定义字段或用户手调超出容器宽时才平滑出现横向滚动条。
4. **Notion 风格浅色列分隔线 + 丝滑手工调宽**：列间展示浅色竖向分隔线；所有数据列（含标题列与自定义字段）支持表头右边缘拖拽调宽（60fps 改写 CSS 变量，不重渲染行）、拖拽时显示整表通高高亮参考线、支持双击分隔线恢复/贴合、键盘方向键调宽与列设置面板一键「重置列宽」。
5. **本地持久化**：手调列宽存入浏览器 `localStorage`（刷新页面立即生效），内置列跨项目复用，自定义字段按 `cf:<uuid>` 天然按项目隔离；数据结构保持为纯 `{ [ColumnKey]: number }`，便于未来平滑扩展到服务端「已保存视图」。
6. **固定枚举列纯图标化**：`priority`（Linear 信号格图标）、`type`（任务/需求/缺陷图标）、`actions`（归档/恢复/查看图标按钮）在表格单元格内以纯图标呈现（带 Tooltip、屏幕阅读器文本，下拉菜单仍展示「图标 + 完整文字」），彻底消除这三列的中英文宽度差；非表格场景（详情抽屉/弹窗）不受影响。
7. **单元格轻度减噪与贴合**：`status`、`assignee`、`single_select` 下拉箭头平时隐去、悬停/聚焦/展开时显现；未分配负责人表内默认展示浅色 `—`；`DatePicker` 在表格内平时隐去 `×` 清空按钮和日历图标、悬停/聚焦/展开时显现；`estimateDays` 表头使用短标题（`人天` / `Est.`，Tooltip 显示完整名称）；所有表内控件遵循 `w-full min-w-0` 贴合列宽。
8. **工具栏辅助入口纯图标化**：`TableToolbar` 中的「筛选 / 分组 / 排序 / 更多」改为紧凑纯图标按钮（带悬停 `title`、无障碍名称与生效计数角标/浅蓝高亮），省出约 `200px` 横向空间，避免英文 `1280` 屏或开启并排详情抽屉时工具栏挤压换行；保留「视图 / Views」、快捷筛选胶囊与「+ 新建 / + New Item」文字锚点。

### 非目标（Non-Goals）

- 不引入第三方表格库（如 `@tanstack/react-table`、`ag-grid` 等；零新增外部依赖）。
- 本期不做列宽的服务端/数据库持久化与 `SavedView` Schema 变更。
- 本期不做行虚拟滚动、行拖拽重排、多格框选、多列同时冻结（仅保留现有的「冻结标题列 `titlePinned`」能力）。
- 不改动项目内其他辅助只读小表（`project-stats-dashboard`、`weekly-heatmap`、`capacity-modal`、`iteration-rollover-dialog`、`safe-markdown`）。

### 反目标（Anti-Goals）

- 禁止出现默认态中英文任意列文字被截成 2–3 个残缺字母（如 `Tas`、`Nor`）或日期文字撞上图标。
- 禁止在拖拽列宽 `pointermove` 期间触发 React 整表重渲染或误触行点击/文字选中。
- 禁止破坏现有无障碍角色查询（`getByRole('table'/'row'/'columnheader'/'cell')`）、键盘可达性、冻结标题列、分组对齐或并排详情栏首屏原则。
- 禁止放宽 `tests/arch/ratchet-baseline.json` 中的任何基线阈值（包括 `legacyCssMaxLines`、`cssPropertiesMaxDeclarations`、`sourceFileMaxLines`、`bannedPackages`）。

---

## 3. 工程约束

- **支持视口与语言**：桌面端 `1280×800` 与 `1920×1080`，`zh-CN` 与 `en` 双语全验收；无需适配手机视口。
- **配色红线**：严格遵守 `DESIGN.md` 与 `tests/unit/css-layers.test.ts`，仅允许使用 `--ws-*` 令牌或已映射语义色，禁止硬编码色值及透明度修饰符（如 `border/50`）。浅色列分隔线使用 `var(--ws-border)`，拖拽激活高亮线使用 `var(--ws-primary)`。
- **架构与棘轮守卫**：
  - `src/ui/` 仅 `import type` 引用 `src/server/`，纯算法与存储逻辑可下沉至 `src/ui/table/` 独立模块（单文件 ≤ 500 行）。
  - `src/ui/table/table.css` 行数须严格保持 ≤ 711 行（移除非紧凑密度及旧 `<table>` 规则后预期净减少）。
  - 禁止新增静态 `CSSProperties` 变量声明（允许在 JSX 上使用动态 `style={{ ... }}` 以及拖拽期间直接 `el.style.setProperty(...)`）。
  - `work-table.tsx` 行数不得超过现有上限 `999`（本次应进一步拆分瘦身）。
- **必须完整保留的既有表格功能**：行内编辑标题、悬停/聚焦行内标题操作让出空间（`Pencil`、`MoreHorizontal`）、父子任务折叠/展开与表头全展/全收、单选/分组选/全选/Shift 连选、右键菜单、底部快速新建与统计汇总、最多 3 级分组、分页、并排详情面板、归档/只读模式、必填字段兜底与状态重映射弹窗。

---

## 4. 方案对比与决策（Approaches）

| 维度               | 方案 1：原生 `<table>` + `<colgroup>`                         | **方案 2：CSS Grid 行网格 + 共享 CSS 变量（已选定）**                                                                                                   | 方案 3：原生 `<table>` + `table-layout: auto` |
| ------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| **性能上限**       | 60fps 改变量可行，但受制于浏览器 `<table>` 重排与虚拟滚动限制 | **最优**：纯 Grid 布局 + 容器级 CSS 变量单点改写；未来零阻力接入虚拟滚动                                                                                | 编辑/翻页触发整表重算，列频繁跳动             |
| **自定义与扩展性** | `<tr>` 难以做行动画、多列冻结、多弹性列、跨列汇总栏           | **最优**：每行是独立盒子，原生支持 `minmax(min, 1fr)`、多列冻结、行拖拽/展开动画、通高拖拽参考线                                                        | 分组模式下多表列边界错位，不可控              |
| **依赖策略**       | 零新增三方件                                                  | **零新增三方件**（排序/筛选/分组/分页由服务端 + `nuqs` 承接，列拖拽排序已有 `@dnd-kit`，图标已有 `lucide-react`；`@tanstack/react-table` 属仓库禁用包） | 零新增三方件                                  |
| **改造成本**       | 低                                                            | 中等（集中于 4 个核心源码文件 + 5 个 E2E 测试文件的表格 DOM 选择器更新）                                                                                | 低，但体验缺陷不可接受                        |

**用户决策**：一步到位采用 **方案 2（CSS Grid 行网格底座，零新增三方依赖）**。

---

## 5. 详细设计

### 5.1 精简为单一紧凑模式（移除密度切换）

- **移除文件与导出**：
  - 删除 `src/ui/table/density-switcher.tsx` 与 `tests/unit/table-density.test.ts`。
  - 从 `src/ui/table/table-density.ts` 移除所有密度相关类型、常量与读写函数；将仍被复用的 `getSafeLocalStorage` 与 `shouldIgnoreRowClick` 迁移至职责清晰的新模块 `src/ui/table/table-storage.ts`（或拆为 `table-storage.ts` 与 `row-interaction.ts`）并删除 `table-density.ts`。
- **清理组件与 i18n**：
  - `TableWorkspaceShell` 不再订阅 `kanban:table-density`，不再向外层容器输出 `data-density` 属性，不再向 `TableToolbar` 透传 `density` / `onDensityChange`。
  - `TableToolbar` 移除工具栏右侧及「更多」菜单中的 `DensitySwitcher`。
  - 移除 `src/shared/i18n/table/toolbar.ts` 中 `tbl.tb.density`、`tbl.tb.den.*` 中英文词条（确认无其他引用）。
- **收敛全局与表格 CSS**：
  - 删除 `src/app/globals.css` 中 `[data-density='compact' | 'comfortable' | 'spacious']` 三段变量块，将紧凑态常量直接收敛到 `.work-table-section`（行高 `40px`、表内字号 `13px`、内联控件高 `28px`、控件字号 `12px`、单元格水平内边距 `8px`、垂直内边距 `5px`、图标按钮 `24px`）。
  - 将 `src/app/globals.css` 中原本挂在 `[data-density] .work-table ...` 下的统一控件样式选择器简化为 `.work-table ...`。
  - 删除 `src/ui/table/table.css` 中 `[data-density]:not([data-density='compact'])` 的两行标题截断规则，标题统一保持紧凑单行省略号截断，继续保留行悬停/聚焦时 `.work-title-actions` 由 `position: absolute` 切回 `static` 让出宽度的行为。

### 5.2 CSS Grid 行网格 DOM 与无障碍结构

```text
<section aria-label="工作项列表" class="work-table-section" data-resizing-col?="status"
         style="--wt-base-non-title: 844px; --col-w-number: 92px; --col-w-status: 112px; ...; --wt-grid-cols: ...">
  <!-- 列表模式（或每个分组叶子节点的 .work-group 内） -->
  <div class="work-table-scroll scrollbar-subtle">
    <div role="table" aria-label="..." class="work-table">
      <div role="rowgroup" class="work-table-head">
        <div role="row" class="work-table-row work-table-header-row">
          <div role="columnheader" class="work-table-th work-col-check">...</div>
          <div role="columnheader" class="work-table-th" data-col-key="number">
            <span class="work-table-th-label">编号</span>
            <div role="separator" aria-orientation="vertical" class="work-col-resize-handle" ... />
          </div>
          ...
          <div role="columnheader" class="work-table-th work-col-action">
            <span class="sr-only">操作</span>
          </div>
          <div aria-hidden="true" class="work-table-filler" />
        </div>
      </div>
      <div role="rowgroup" class="work-table-body">
        <div role="row" class="work-table-row" data-depth="0|1" data-row-context-target="...">
          <div role="cell" class="work-table-td work-col-check">...</div>
          <div role="cell" class="work-table-td" data-col-key="number">...</div>
          ...
          <div role="cell" class="work-table-td work-col-action">...</div>
          <div aria-hidden="true" class="work-table-filler" />
        </div>
      </div>
    </div>
  </div>
</section>
```

**关键布局与对齐机制**：

1. **外层共享 CSS 变量 + 容器查询**：`.work-table-section` 声明 `container-type: inline-size`（不触发块级高度隔离，不影响内部纵向 flex 滚动及挂在 `body` 的弹层），并持有全部 `--col-w-<token>`、`--wt-base-non-title` 与 `--wt-grid-cols`。无论平铺视图还是最多 3 级分组视图，所有 `.work-table-row`（含表头行与每一组的数据行）统一声明 `display: grid; grid-template-columns: var(--wt-grid-cols);`——**拖动任意一组的列边界，所有分组的列宽以 60fps 严格同步联动**。
2. **尾随弹性空白画布（`work-table-filler`）**：`--wt-grid-cols` 末尾固定追加一条 `minmax(0, 1fr)` 轨道，配合不带 ARIA cell 角色的 `<div aria-hidden="true" class="work-table-filler" />`；`.work-table` 设置 `width: max-content; min-width: 100%;`。
   - 当所有实列总宽 `< 容器宽`（如 `1920×1080` 默认态）：表格铺满 `100%`，尾随画布将表头底色、行底分隔线与悬停高亮平滑延展至右侧边缘，实列保持精准像素宽不被拉伸；
   - 当所有实列总宽 `>= 容器宽`（如 `1280×800`、开启详情抽屉或手调拉宽）：尾随画布自动收缩为 `0px`，`.work-table-scroll` 平滑启用横向滚动。
3. **表头吸顶**：`.work-table-head` 在桌面端设置 `position: sticky; top: 0; z-index: 3;`（`.work-table-scroll` 内滚动）。
4. **冻结标题列（`config.titlePinned`）**：
   - 保持现有行为：勾选冻结时，`columns` 将 `'title'` 排在数据列首位；标题列表头单元格（`z-index: 4`）与数据单元格（`z-index: 2`）加 `.work-table-pinned`（`position: sticky; left: 0;` + 不透明背景 + 右侧分隔阴影），在普通行、子任务行、悬停态、右键激活态、详情打开态均有明确的不透明背景色，避免底内容穿透。
   - **架构师自主决策（可复核）**：保留现有 `left: 0` 行为（与既有 `table.spec.ts`、`workspace-style.spec.ts` 一致），本期不额外引入“勾选列+标题列双列联合冻结”。
5. **单行对齐与溢出保护**：所有 `.work-table-th` 与 `.work-table-td` 默认 `display: flex; align-items: center; min-width: 0; overflow: hidden;`（表头文字使用单行省略号截断，悬停 `title` 查看全称，防止长自定义字段名撑爆网格）。`.work-table-th` 的拖拽热区采用 `right: 0`（宽度 `7px`，靠右绘制 `2px` 激活竖线），完全落在表头盒内不被 `overflow: hidden` 裁掉。

### 5.3 集中式列宽规格与 Notion 固定列轨模型（`src/ui/table/column-sizing.ts`）

删除 `src/ui/table/hierarchy-icons.tsx` 中的 `BUILTIN_COLUMN_WIDTH_CLASSES` 和 `columnWidthClass`，建立唯一的列宽规格表：

| 列键                          | 角色           | 可手调 |              默认宽 (px) | 最小宽 (px) | 最大宽 (px) | 说明                                                                                             |
| ----------------------------- | -------------- | ------ | -----------------------: | ----------: | ----------: | ------------------------------------------------------------------------------------------------ |
| `_check`（非锁定时）          | `structural`   | 否     |                     `40` |        `40` |        `40` | 居中复选框                                                                                       |
| `number`                      | `fixed`        | 是     |                     `92` |        `72` |       `160` | 等宽数字 `DEMO-1234`                                                                             |
| `title`                       | **`adaptive`** | 是     | **视口自适应 `220–640`** |       `220` |      `1200` | 未手调时按容器宽自适应；手调后固定，双击恢复自适应                                               |
| `status`                      | `intrinsic`    | 是     |                    `112` |        `84` |       `240` | 圆点 + 状态名，下拉箭头悬停显示                                                                  |
| `assignee`                    | `intrinsic`    | 是     |                    `112` |        `84` |       `240` | 首字母头像 + 姓名，未分配显示 `—`                                                                |
| `type`                        | `icon`         | 是     |                     `56` |        `48` |       `120` | 纯图标触发器，表头 `类型`/`Type`                                                                 |
| `priority`                    | `icon`         | 是     |                     `68` |        `52` |       `120` | Linear 信号格纯图标，表头 `优先级`/`Priority`                                                    |
| `startDate`                   | `intrinsic`    | 是     |                    `112` |        `96` |       `180` | `YYYY-MM-DD`，`×` 与日历图标悬停显示                                                             |
| `dueDate`                     | `intrinsic`    | 是     |                    `112` |        `96` |       `180` | `YYYY-MM-DD`，`×` 与日历图标悬停显示                                                             |
| `estimateDays`                | `intrinsic`    | 是     |                     `92` |        `72` |       `160` | 表头短称 `人天`/`Est.`（Tooltip 完整名）；容纳 `4.5 Rollup`/`12.5 汇总` 零截断（架构师自主决策） |
| `cf:<uuid>` (`number`)        | `intrinsic`    | 是     |                    `104` |        `72` |       `220` | 自定义数值字段                                                                                   |
| `cf:<uuid>` (`single_select`) | `intrinsic`    | 是     |                    `132` |        `88` |       `280` | 自定义单选标签                                                                                   |
| `cf:<uuid>` (`multi_select`)  | `intrinsic`    | 是     |                    `156` |        `96` |       `320` | 自定义多选标签 + `+N` 计数                                                                       |
| `_action`                     | `structural`   | 否     |                     `48` |        `48` |        `48` | 居中图标按钮；表头文字 `sr-only` 视觉留白（避免英文 `"Actions"` 截断，架构师自主决策）           |

**默认宽度预算验证（9 个内置列 + 勾选 + 操作）**：

- 非标题列默认总宽 `--wt-base-non-title` = `40 + 92 + 112 + 112 + 56 + 68 + 112 + 112 + 92 + 48 = 844px`（按当前可见非标题列的默认宽动态求和；隐藏列后自动减少）。
- **标题列默认轨道表达式**（未在 `localStorage` 手调 `title` 时）：
  ```css
  clamp(220px, calc(100cqi - var(--wt-base-non-title) - 12px), 640px)
  ```
  （扣除 `12px` 纵向滚动条安全余量，避免长列表出现纵向滚动条时带出 8–12px 幽灵横向滚动条）。
- **`1280×800` 视口**（表格区约 `1184px`）：`title` 自动算得 **`328px`**，总宽 `1172px`，**中英文均零横向滚动条**（右侧留 `12px` 吸收纵向滚动条）。
- **`1920×1080` 视口**（表格区约 `1804px`）：`title` 优雅封顶在 **`640px`**，总宽 `1484px`，右侧由 `minmax(0, 1fr)` 空白画布自然铺满至 `1804px`——既给足长标题阅读空间，又不把状态/日期推到 1000px 之外，**零横向滚动条**。
- **右侧并排详情抽屉打开**（如表格区缩至 `~640px`）：`title` 自动落至保底 **`220px`**，总宽 `1064px`，平滑启用横向滚动条且不挤压任何列。

**为什么选法 B（Notion 固定列轨 + 尾随画布）能彻底做到「1:1 跟手 + 松手零回弹」**：

- `--wt-grid-cols` 中所有数据列轨道都是从左到右独立的确定宽度，且默认 `title` 宽度只依赖容器宽与**默认**非标题预算（`--wt-base-non-title`），**不依赖其他列的手调值**。
- 因此拖动标题右侧任意列（如 `status`、`startDate`）时：该列右边缘与蓝色参考线 **1:1 紧跟鼠标向右移动**，其右侧各列平滑右推，标题列纹丝不动；松手写入 `localStorage` 后 **100% 零回弹、零跳动**，且不会把 `title` 误写死进 `localStorage`。
- 拖动 `title` 列本身时：`pointerdown` 读取表头实测宽度作为起点（位于 `[220, 1200]` 内，起拖零跳变），`title.maxWidth = 1200px`（架构师自主决策，保证宽屏拖拽与 `aria-valuemax` 永不冲突）；松手保存至 `localStorage`，双击标题列分隔线则清除覆盖、立即回到视口自适应。

**CSS 变量名规范**：

- 内置列 token 直接用列名（如 `--col-w-status`）；自定义字段 `cf:<uuid>` 去掉冒号替换为 `--col-w-cf-<uuid>`，确保完全合法的 CSS 自定义属性名且不会与 `--ws-*` 配色令牌守卫冲突。

### 5.4 Notion 风格浅色列分隔线与手工拖拽调宽交互

1. **视觉分隔线**：
   - 所有实列（含最后一列 `_action`，与右侧空白画布分界）的 `.work-table-th` 与 `.work-table-td` 右侧增加 `border-right: 1px solid var(--ws-border)`（当总宽占满视口且尾随画布为 `0px` 时，最右侧实列边线贴合容器边界自然隐藏）；行底保持 `border-bottom: 1px solid var(--ws-border)`。
   - `.work-table-head` 保持 `background: var(--ws-surface-subtle)` 与轻微分隔层次；数据行 hover 时整行（含尾随 `.work-table-filler`）底色变 `var(--ws-surface-hover)`，分隔线保持低调克制。
2. **拖拽手柄与通高参考线**：
   - 每个可调列（除 `_check`、`_action`）的 `.work-table-th` 内部右侧放置 `<div role="separator" className="work-col-resize-handle" ...>`（宽度 `7px`，`right: 0`，`cursor: col-resize`）。
   - 静止态不可见；悬停手柄或拖拽中，在手柄右边缘呈现 `2px` 宽的 `var(--ws-primary)` 竖线。
   - **通高参考线**：拖拽列 `colKey` 时，给 `.work-table-section` 设置 `data-resizing-col={colKey}`（以及 `user-select: none; cursor: col-resize;`），对应列的所有 `.work-table-th[data-col-key]` 与 `.work-table-td[data-col-key]` 右边框统一高亮为 `var(--ws-primary)`（配合 `box-shadow: inset -1px 0 0 var(--ws-primary)` 形成 `2px` 清晰蓝线），贯穿整个表格高度且零额外定位计算、在分组视图下所有子表同步高亮！
3. **60fps Pointer Events 拖拽流程**：
   - `onPointerDown`（仅主按键 `button === 0`）：`preventDefault()` + `stopPropagation()` + `setPointerCapture(pointerId)`；读取当前 `columnheader` 的 `getBoundingClientRect().width` 作为 `startWidth`；记录 `startX = e.clientX`。
   - `onPointerMove`：`next = clamp(Math.round(startWidth + (e.clientX - startX)), spec.minWidth, spec.maxWidth)`，仅通过 `sectionRef.current.style.setProperty(\`--col-w-${token}\`, \`${next}px\`)`更新该列宽度 —— **零 React`setState`，零行重渲染，1:1 紧跟鼠标向右推开后续列**。
   - `onPointerUp` / `onPointerCancel`：释放捕获，将最终宽度写入状态并持久化到 `localStorage`（松手 **100% 零回弹**）；清理 `data-resizing-col`。若 `next === startWidth` 且原本未覆盖，则不写入脏覆盖。
4. **双击分隔线（Smart Fit / Reset）**：
   - **标题列**：双击直接移除 `title` 的手动宽度覆盖，瞬间恢复视口自适应公式 `clamp(220px, calc(100cqi - var(--wt-base-non-title) - 12px), 640px)`。
   - **非标题列**：测量当前表格内该列所有可见表头标签与单元格内容所需的自然宽度（通过遍历同列 `[data-col-key]` 内内容元素 `scrollWidth` + 水平内边距，夹紧到 `[minWidth, maxWidth]`）：
     - 若当前列宽与测得贴合宽差距 > `2px`，则一键贴合到该内容宽并持久化；
     - 若已经处于贴合宽（再次双击），则恢复该列的默认推荐宽（移除覆盖值）。
5. **键盘调宽无障碍**：
   - 每个拖拽手柄 `tabIndex={0}`、`role="separator"`、`aria-orientation="vertical"`、`aria-label={t('tbl.col.resizeAria', { label })}`、`aria-valuemin={min}`、`aria-valuemax={max}`、`aria-valuenow={currentWidth}`。
   - `ArrowLeft` / `ArrowRight`：步进 `16px`（按住 `Shift` 步进 `48px`），立即写入并持久化。
   - `Home` / `Delete` / `Backspace`：重置该列覆盖值恢复默认。
6. **一键重置全部列宽**：
   - 在工具栏「更多」→「列设置」弹出层底部提供「重置列宽 / Reset column widths」按钮（当 `localStorage` 中存在至少 1 条手动列宽记录时可点击，否则禁用或提示已为默认）。点击后清空全部手动列宽并即时恢复默认弹性排布。

### 5.5 本地持久化契约（`localStorage`）

- **Key**：`kanban:table-column-widths`
- **存储结构**：
  ```json
  {
    "v": 1,
    "widths": {
      "status": 136,
      "cf:9a8b7c6d-...": 210
    }
  }
  ```
- **作用域策略**：单一映射存储。内置列键（`status`、`assignee`、`title` 等）跨项目共享同一份个人屏幕习惯；自定义字段键为 `cf:<uuid>`，天然按项目隔离互不干扰。
- **水合与多标签页同步**：沿用现有 `useSyncExternalStore` 模式（服务端快照固定返回空对象 `{}`，客户端读取并校验 `localStorage`，监听 `window` `storage` 事件实现同浏览器多标签页同步）。
- **容错与清洗**：
  - 损坏 JSON、版本号不匹配、非对象、非法列名（既非 `BuiltinColumnKey` 也非合法 `cf:<uuid>`）、非有限数字或 `<= 0` 的条目一律安全忽略。
  - 读入后按对应列规格 `[minWidth, maxWidth]` 夹紧；删除某列覆盖时，若 `widths` 为空直接 `removeItem` 保持干净。
  - 隐私模式/配额异常静默兜底，不影响正常渲染。
- **未来演进预留**：存储的 `widths` 类型即为 `Partial<Record<ColumnKey, number>>`，与 `ViewConfig` 的 `ColumnKey` 体系完全同构，未来若需随「已保存视图」同步至服务端，仅需在 `viewConfigSchema` 中增加可选字段 `columnWidths` 即可无痛衔接。

### 5.6 固定枚举列纯图标化（Priority / Type / Actions）

1. **优先级（`priority`）**：
   - 新增共享展示组件 `PriorityIcon`（如置于 `src/ui/workspace/item-icons.tsx`），14×14px SVG，严格使用现有 `--ws-*` 令牌：
     - `low`：1 格实心信号条（`var(--ws-slate-fg)`）+ 2 格浅底信号条（`var(--ws-border-strong)`）
     - `normal`：2 格实心信号条（`var(--ws-slate-fg)`）+ 1 格浅底信号条（`var(--ws-border-strong)`）
     - `high`：3 格实心信号条（`var(--ws-orange-dot)`）
     - `urgent`：实心/描边警示图标（`AlertOctagon` 或叹号方框，`var(--ws-rose-dot)`）
   - `PrioritySelect` 新增可选属性 `iconOnly?: boolean`（默认 `false`，详情抽屉/新建弹窗/批量编辑完全不变）：
     - `iconOnly` 为 `true` 时，触发按钮居中仅渲染 `<PriorityIcon priority={value} />`（附 `<span className="sr-only">{label}</span>` 与 `title={label}`，不渲染文字与常驻下拉箭头），下拉列表 `SelectContent` 依然渲染 `PriorityIcon + 完整文字`！
     - 锁定/只读态在表格内同样渲染居中 `PriorityIcon` + `sr-only` + `title`。
2. **类型（`type`）**：
   - 在 `src/ui/workspace/item-icons.tsx` 新增 `ItemTypeIcon`（14×14px Lucide 图标 + `--ws-*` 令牌）：
     - `task`：`CheckSquare`（`var(--ws-slate-fg)`）
     - `requirement`：`Bookmark`（`var(--ws-violet-fg)`）
     - `defect`：`Bug`（`var(--ws-rose-fg)`）
   - `ItemTypeSelect` 新增可选属性 `iconOnly?: boolean`（默认 `false`）：
     - `iconOnly` 为 `true` 时，触发按钮居中仅渲染 `<ItemTypeIcon type={value} />` + `<span className="sr-only">{label}</span>` + `title={label}`；下拉列表保留 `ItemTypeIcon + 完整文字`。
     - 锁定/只读态同样渲染居中 `ItemTypeIcon` + `sr-only` + `title`。
3. **操作列（`actions`）**：
   - `WorkTableRow` 尾部操作单元格居中渲染 `28×28` 紧凑图标按钮（Lucide `Archive` / `ArchiveRestore` / `Eye` / 需选恢复状态时 `RotateCcw` 链接），保留完全一致的 `aria-label`（`归档`/`Archive`、`恢复`/`Restore`、`查看`/`View` 等）和 `title` 悬停提示。
   - 表头文字改用 `<span className="sr-only">{t('tbl.row.actions')}</span>`（与勾选列一致，视觉留白，避免 `48px` 列宽下英文 `"Actions"` 截断，同时完整保留 `getByRole('columnheader', { name: ... })`）。
   - **架构师自主决策（可复核）**：`type` / `priority` / `actions` 三列的表头与单元格内容均采用居中对齐，使窄图标列视觉更工整。

### 5.7 单元格控件轻度减噪与贴合规则

1. **统一步调（列宽驱动控件）**：
   - `.work-table-td` 内的所有内联编辑触发器（`StatusSelect`、`MemberCombobox`、`DatePicker`、`LazyCustomSingleSelect`、`MultiSelectCell`、数值 `<input>`）均采用 `w-full min-w-0 max-w-full`，移除在表格紧凑态下与列宽冲突的固定 `w-[9.5rem]` / `min-w-[6rem]` / `min-w-[5.5rem]` 约束。
2. **下拉箭头按需显现（Status / Assignee / Single Select）**：
   - 在 `.work-table` 单元格内，给触发器右侧下拉箭头标记统一属性（如 `data-slot="select-caret"`），静止态 `opacity: 0` 且采用绝对定位叠于触发器右缘（不占文本流宽度，悬停显现时文字不会左右抖动）；行悬停、控件悬停、键盘聚焦或下拉打开时渐显（带与当前背景匹配的轻微遮罩底色，防止盖字花屏）。
3. **未分配负责人减噪（Assignee）**：
   - 在 `MemberCombobox` 的 `compact`（表内）模式下，当 `selected?.isUnassigned` 时，视觉显示浅色 `<span aria-hidden="true" className="text-muted-foreground">—</span>` + `<span className="sr-only">{selected.label}</span>`（`title={selected.label}`）；下拉菜单选项内仍完整显示「未分配 / Unassigned」。
4. **日期选择器减噪（Start date / Due date）**：
   - `DatePicker` 在 `compact` 模式下，外壳改为 `w-full min-w-0`（不再硬编码 `w-[9.5rem]`）。
   - 表格单元格内，静止态隐藏边框、隐藏 `×` 清空按钮与日历图标，输入框采用 `px-1.5` 展示纯净的 `2026-12-30`（`tabular-nums`）；仅当单元格/行悬停、输入框聚焦或日历弹窗打开时显示边框、`×` 清空按钮和日历图标（按钮定位在右侧并带不透明控件底色，确保点击不误触且静止态绝不与日期文字碰撞）。
5. **预估人天表头与汇总标签（Estimate）**：
   - 表格表头显示短标签：中文 `人天`、英文 `Est.`（新增独立表头短标签键或复用于表头，同时 `title` 保留完整 `预估人天` / `Estimate (days)`；列设置弹出层、筛选/排序下拉仍显示完整名称，避免信息丢失）。
   - 父任务汇总只读态（`.work-cell-estimate-text`）移除多余左缩进并保持 `92px` 默认宽，确保 `4.5 Rollup` 与 `12.5 汇总` 完整显示不裁切且不改动既有 E2E 文本断言。
6. **子任务缩进与自定义多选**：
   - 保持 `.work-title-child` 缩进及 `.work-cf-chips` / `MultiSelectCell` 单行标签截断 + `+N` 溢出提示，使其平滑响应所在列被拖宽或拖窄。

### 5.8 工具栏辅助按钮纯图标化（筛选 / 分组 / 排序 / 更多）

- **组件扩展（`src/ui/workspace/popover.tsx`）**：
  - `WorkspacePopover` 新增可选属性 `iconOnly?: boolean`（默认 `false`，确保看板工具栏、时间线工具栏、项目页头及「视图 / Views」按钮均不受影响）。
  - `iconOnly` 为 `true` 时：
    - 视觉隐藏文字标签，改为 `<span className="sr-only">{label}</span>`（保留与现有 `getByRole('button', { name: ... })` 完全一致的可访问名称），并自动挂载 `title` Tooltip；
    - 隐藏尾部 `ChevronDown` 下拉箭头；
    - 当 `badge > 0` 时保留数字角标并用 `bg-[var(--ws-primary-soft)] text-[var(--ws-primary)]` 提示当前已有生效条件；无角标时为紧凑方形图标按钮。
- **表格工具栏应用（`src/ui/table/toolbar.tsx`）**：
  - 「筛选」（图标由 `SlidersHorizontal` 升级为更直观的 `ListFilter`）、「分组」（`Layers`）、「排序」（`ArrowUpDown`）、「更多」（`MoreHorizontal`）启用 `iconOnly`。
  - 「视图 / Views」、快捷筛选胶囊（`QuickFilterBar`）及「+ 新建 / + New Item」保留文字展示。
  - 调整工具栏窄容器规则，确保不会在窄宽度下隐藏 `iconOnly` 按钮自身的 `<svg>` 图标（原 `@max-[1060px]:[&_.ws-popover-trigger>svg]:hidden` 仅限非 `iconOnly` 按钮或随空间释放一并简化）。

---

## 6. 留给实现阶段决定的细节（Left to Builder）

- 新建模块的具体文件切分方式（推荐在 `src/ui/table/` 下拆分 `column-sizing.ts`、`use-column-resize.ts`、`table-storage.ts`、`work-table-header.tsx` 等，确保单文件 ≤ 500 行且 `work-table.tsx` 显著瘦身）。
- `table.css` 中遗留规则哪些顺手转为 Tailwind 工具类、哪些留在 `table.css`（只要严格守住 `≤ 711` 行棘轮及 `--ws-*` 配色规范即可）。
- 双击自动贴合宽度时的精确 DOM 测量实现（例如是否用隐藏测量或克隆/遍历单元格 `scrollWidth`，只要对当前页可见行在 `[minWidth, maxWidth]` 内表现准确且无布局抖动即可）。
- 现有 E2E 测试中旧 `table.work-table tbody tr` / `thead th` 选择器的逐文件迁移细节（优先改为语义化 `getByRole('row')` / `getByRole('columnheader')` 或 `.work-table-row` / `.work-table-th`）。

---

## 7. 验证与验收策略

本改动涉及核心 UI 架构重构、无障碍语义与双语布局，属于中高风险 UI 改动，验收须覆盖：

1. **静态与单元门禁**：`npm run check` 全绿，新增 `tests/unit/column-sizing.test.ts`（覆盖列宽默认值、1280 预算和、夹紧边界、`localStorage` 序列化/损坏容错/清空逻辑、弹性/手调两种网格轨道生成）。
2. **E2E 全量与新增用例**：
   - 迁移受 DOM 结构变化影响的 5 个既有 E2E 文件，并更新原密度切换测试为紧凑态校验 + 列宽拖拽/持久化测试。
   - 新增 E2E 覆盖：
     - `1280×800` 与 `1920×1080` 下中英文默认零横向滚动条、无列文字异常截断；
     - 拖拽非标题列与标题列改变宽度，刷新页面后宽度保持生效；
     - 双击标题列分隔线恢复弹性自适应、双击普通列贴合/重置、点击「重置列宽」清空持久化；
     - 分组视图下拖动列宽，多组列边界同步对齐；
     - 冻结标题列 + 并排详情抽屉打开时横向滚动平滑且无视觉穿透；
     - 纯图标优先级/类型下拉修改与操作列图标按钮归档正常生效；
     - 工具栏纯图标「筛选 / 分组 / 排序 / 更多」在 1280 英文及并排详情抽屉态下图标清晰可见、Tooltip 与计数角标正确且弹窗交互正常。
3. **双视口视觉巡检**：按 `AGENTS.md` 要求产出 `1280×800` 与 `1920×1080`（涵盖中英文）真实浏览器截图并逐张巡检，确认无截断、无重叠、Notion 浅色分隔线与图标风格统一。
