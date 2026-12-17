# WorkTable CSS Grid 底座、自适应列宽与手调持久化实现计划

> **执行指引：** 请使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 按任务逐步实施本计划，并使用复选框（`- [ ]`）跟踪进度。

**目标：** 将 `WorkTable` 重构为零新增三方依赖的 CSS Grid 行网格底座，锁定单一紧凑模式，支持 Notion 风格浅色列分隔线与 60fps `localStorage` 持久化列宽手调，将优先级 / 类型 / 操作列及工具栏筛选 / 分组 / 排序 / 更多按钮纯图标化，并对行内单元格控件完成静息态轻度减噪，全面适配 `zh-CN` / `en` 与 `1280×800` / `1920×1080` 桌面视口。

**架构：** 以语义化 WAI-ARIA `role="table"` / `rowgroup` / `row` / `columnheader` / `cell` 替换原生 HTML `<table>`，使所有表头与数据行共享容器 `.work-table-section`（`container-type: inline-size`）上的 `--wt-grid-cols` 网格轨道模板与 `--col-w-*` CSS 自定义属性。所有数据列使用显式像素轨道（未手调的 `title` 列由 `clamp(220px, calc(100cqi - var(--wt-base-non-title) - 12px), 640px)` 驱动），末尾追加 `minmax(0, 1fr)` 留白画布轨道，实现 1:1 跟手拖拽、松手零回弹且无 `ResizeObserver` 闪烁。

**技术栈：** Next.js 16、React 19、TypeScript、Tailwind CSS v4（`--ws-*` 令牌）、`@base-ui/react`、`lucide-react`、Vitest、Playwright；零新增三方依赖。

**设计文档：** [docs/superpowers/specs/2026-12-16-table-grid-column-sizing-design.md](../specs/2026-12-16-table-grid-column-sizing-design.md)

## 全局约束

- Node 24（`engines.node: 24.x`）；统一运行 `npm run check`（`format:check`、`lint`、`typecheck`、`test:unit`），不要裸跑 `tsc`。
- 禁止引入禁用三方包（`tests/arch/ratchet-baseline.json` 中已禁止 `@tanstack/react-table` 等重型 UI 套件）。
- 严格遵循调色板令牌（仅用 `--ws-*` 或已映射主题工具类；禁止裸 hex / rgb 或 `border/50` 等透明度修饰符，由 `tests/unit/css-layers.test.ts` 守卫强制）。
- 不得放宽 `tests/arch/ratchet-baseline.json`：`src/ui/table/table.css` ≤ 711 行、`src/ui/table/work-table.tsx` ≤ 999 行、新建 `.ts` / `.tsx` 文件 ≤ 500 行、零新增静态 `CSSProperties` 变量声明。
- 仅支持桌面视口：`1280×800` 与 `1920×1080`，须在 `zh-CN` 与 `en` 双语下验收。
- `src/ui/` 引用 `src/server/` 仅限 `import type`。
- 非主表场景（`ItemDetailEditor`、`CreateItemDialog`、`BulkEditDialog`、`BoardToolbar`、`TimelineToolbar`、`ProjectHeader` 及其他辅助表格）的视觉与功能须保持不变。

## 审查重点

1. **损坏/过期 `localStorage` 与已删除自定义字段 UUID**：当 `kanban:table-column-widths` 含非法 JSON、错误版本号、`NaN` / 负数 / 超大值或已删除的 `cf:<uuid>` 时，必须绝不抛错、绝不输出非法 CSS Grid 语法，并将合法项钳制至 `[minWidth, maxWidth]`。（见任务 1）
2. **拖拽未手调 `title` 右侧列（如 `status`、`startDate`）**：该列右边框必须 1:1 紧随指针移动，拖拽期间与 `pointerup` 后 `title` 渲染宽度保持不变（零回弹），且绝不向 `localStorage` 写入 `title`。（见任务 6）
3. **拖拽手柄零位移点击或 `pointercancel`（尤其是 `title`）**：不得向 `localStorage` 写入脏宽度覆盖，不得触发文字选中或行/表头点击；双击 `title` 分隔线必须清除 `widths.title` 并恢复视口自适应宽度。（见任务 3 与任务 6）
4. **非表格场景隔离与表格减噪**：`PrioritySelect`、`ItemTypeSelect`、`MemberCombobox`、`DatePicker` 与 `WorkspacePopover` 在 `WorkTable` / `TableToolbar` 之外必须保持完整文案与控件外观；在主表内自适应 `w-full min-w-0`，静息态隐藏下拉箭头与日期按钮，并保留完整无障碍名称（`sr-only` + `title`）。（见任务 2 与任务 6）
5. **隐藏列与冻结标题列叠加自定义列宽**：`--wt-base-non-title` 须仅按当前可见非标题列重新计算，隐藏列的已存宽度须保留于 `localStorage`，且 `titlePinned` 在默认、子行、悬停、右键菜单激活与详情打开态下均须保持不透明背景。（见任务 1 与任务 6）

---

## 文件清单

- **新增：**
  - `src/ui/table/column-sizing.ts` — 列宽规格表、CSS 变量名、网格模板与 `--wt-base-non-title` 构建函数、`localStorage` 解析/序列化/钳制工具。
  - `src/ui/table/table-storage.ts` — 安全 `localStorage` 封装、`kanban:table-column-widths` 外部状态源，以及自 `table-density.ts` 迁移的 `shouldIgnoreRowClick`。
  - `src/ui/workspace/item-icons.tsx` — 基于 `--ws-*` 令牌的 `PriorityIcon`（Linear 信号柱 + 紧急警示 SVG）与 `ItemTypeIcon`（`CheckSquare` / `Bookmark` / `Bug`）。
  - `src/ui/table/use-column-resize.ts` — 60fps 指针拖拽 Hook（命令式改写 CSS 变量）、双击智能适配/重置、键盘调节处理器。
  - `src/ui/table/work-table-header.tsx` — CSS Grid `role="rowgroup"` 表头行，含列宽拖拽分隔条、`estimateDays` 短标签、`sr-only` 操作列表头与父子项展开/收起控制。
  - `tests/unit/column-sizing.test.ts` — 列宽规格、预算、网格模板、存储容错与 `shouldIgnoreRowClick` 单元测试。
  - `tests/unit/table-icons-and-popover.test.ts` — `PriorityIcon`、`ItemTypeIcon`、`iconOnly` 下拉与浮层、紧凑未分配 `MemberCombobox` 以及 `WorkTableHeader` ARIA / 键盘调节单元测试。
  - `tests/e2e/table-column-sizing.spec.ts` — 双语 `1280` / `1920` 零横向溢出、拖拽持久化、零回弹、双击适配/重置、键盘调节、分组对齐、重置列宽与图标化控件 E2E 套件。
- **修改：**
  - `src/shared/i18n/table/toolbar.ts` — 删除密度相关文案键；新增 `tbl.tb.col.estimateDaysShort`、`tbl.tb.cols.resetWidths`、`tbl.tb.cols.resizeAria`。
  - `src/ui/table/config.tsx` — 导出 `getColumnHeaderLabels(t)`（`estimateDays` 使用短标签，其余列保持完整名称）。
  - `src/ui/workspace/priority-select.tsx`、`src/ui/workspace/item-type-select.tsx`、`src/ui/workspace/status-select.tsx`、`src/ui/workspace/member-combobox.tsx`、`src/ui/date/date-picker.tsx`、`src/ui/table/custom-field-cell.tsx`、`src/ui/table/multi-select-cell.tsx`、`src/ui/workspace/popover.tsx` — 图标化、`data-slot` 悬停显隐钩子、`w-full min-w-0` 与 `iconOnly` 模式。
  - `src/ui/table/hierarchy-icons.tsx` — 移除 `BUILTIN_COLUMN_WIDTH_CLASSES` 与 `columnWidthClass`。
  - `src/ui/table/work-table-cell.tsx`、`src/ui/table/work-table-row.tsx`、`src/ui/table/work-table.tsx`、`src/ui/table/table-workspace-shell.tsx`、`src/ui/table/toolbar.tsx` — 迁移至 CSS Grid 行网格、图标化单元格/操作列/工具栏、接入列宽手调并移除密度切换器。
  - `src/app/globals.css`、`src/ui/table/table.css` — 单一紧凑模式令牌、CSS Grid 布局、Notion 风格列分隔线、拖拽手柄与 `[data-resizing-col]` 高亮参考线、单元格悬停显态样式。
  - `tests/e2e/table.spec.ts`、`tests/e2e/workspace-style.spec.ts`、`tests/e2e/p3-phase-a.spec.ts`、`tests/e2e/p4-phase-1.spec.ts`、`tests/e2e/p8-phase-b.spec.ts`、`tests/e2e/subtask-rollup-bulk.spec.ts`、`tests/e2e/evidence.capture.ts` — 迁移旧 `<table>` / `tbody tr` / `thead th` / `data-density` 选择器。
- **删除：**
  - `src/ui/table/density-switcher.tsx`
  - `src/ui/table/table-density.ts`
  - `tests/unit/table-density.test.ts`

---

### 任务 1：列宽规格模型、`localStorage` 状态源与国际化文案

**涉及文件：**

- 新增：`src/ui/table/column-sizing.ts`
- 新增：`src/ui/table/table-storage.ts`
- 修改：`src/shared/i18n/table/toolbar.ts:1-161`
- 修改：`src/ui/table/config.tsx:1-54`
- 测试：`tests/unit/column-sizing.test.ts`

**接口约定：**

- 依赖：`@/shared/view-config` 的 `BuiltinColumnKey`、`ColumnKey`、`columnKeys`、`parseCustomFieldKey`；`@/shared/work-item-types` 的 `CustomFieldDef`；`@/shared/contracts` 的 `Id`。
- 产出：
  - `src/ui/table/column-sizing.ts`：
    - `COLUMN_WIDTHS_STORAGE_KEY = 'kanban:table-column-widths'`
    - `CHECK_COLUMN_WIDTH = 40`、`ACTION_COLUMN_WIDTH = 48`、`TITLE_ADAPTIVE_MAX_WIDTH = 640`、`SCROLLBAR_RESERVE_PX = 12`
    - `type ColumnWidthRole = 'structural' | 'fixed' | 'adaptive' | 'intrinsic' | 'icon'`
    - `type ColumnWidthSpec = { role: ColumnWidthRole; resizable: boolean; defaultWidth: number; minWidth: number; maxWidth: number }`
    - `type ColumnWidthsMap = Partial<Record<ColumnKey, number>>`
    - `getColumnWidthSpec(column: ColumnKey, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): ColumnWidthSpec`
    - `columnCssVarName(column: ColumnKey): string`（如 `'--col-w-status'`、`'--col-w-cf-<uuid>'`）
    - `clampColumnWidth(column: ColumnKey, raw: number, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): number`
    - `computeBaseNonTitleBudget(columns: readonly ColumnKey[], includeCheck: boolean, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): number`
    - `buildGridColumnsTemplate(columns: readonly ColumnKey[], includeCheck: boolean, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): string`
    - `buildColumnWidthCssVars(columns: readonly ColumnKey[], widths: ColumnWidthsMap, includeCheck: boolean, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): Record<string, string>`
    - `parseStoredColumnWidths(raw: string | null): ColumnWidthsMap`
    - `serializeStoredColumnWidths(widths: ColumnWidthsMap): string | null`
  - `src/ui/table/table-storage.ts`：
    - `getSafeLocalStorage(host?: { localStorage?: Storage } | null): Storage | null`
    - `readStoredColumnWidths(storage?: Pick<Storage, 'getItem'> | null): ColumnWidthsMap`
    - `writeStoredColumnWidths(widths: ColumnWidthsMap, storage?: Pick<Storage, 'setItem' | 'removeItem'> | null): void`
    - `subscribeColumnWidths(listener: () => void): () => void`
    - `getColumnWidthsSnapshot(): ColumnWidthsMap`
    - `getServerColumnWidthsSnapshot(): ColumnWidthsMap`
    - `updateStoredColumnWidth(column: ColumnKey, width: number | null, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): void`
    - `resetAllStoredColumnWidths(): void`
    - `shouldIgnoreRowClick(target: EventTarget | null, hasTextSelection?: boolean, currentTarget?: Pick<Node, 'contains'> | null): boolean`
  - `src/ui/table/config.tsx`：
    - `getColumnHeaderLabels(t: T): Record<BuiltinColumnKey, string>`（`estimateDays` 返回短标签 `t('tbl.tb.col.estimateDaysShort')`，其余内置列返回完整标签）。

- [ ] **步骤 1：在 `tests/unit/column-sizing.test.ts` 编写红灯单元测试**

创建 `tests/unit/column-sizing.test.ts`，覆盖以下断言：

1. 所有内置列默认规格（`number: 92/72/160`、`title: 340/220/1200` 角色 `adaptive`、`status: 112/84/240`、`assignee: 112/84/240`、`type: 56/48/120` 角色 `icon`、`priority: 68/52/120` 角色 `icon`、`startDate: 112/96/180`、`dueDate: 112/96/180`、`estimateDays: 92/72/160`）以及自定义字段类型规格（`number: 104/72/220`、`single_select: 132/88/280`、`multi_select: 156/96/320`，未知自定义字段回退 `132/80/320`）。
2. `computeBaseNonTitleBudget(columnKeys, true)` 等于 `844`（确保 `844 + 220 + 12 = 1076 <= 1184`，在 `1280` 视口零横向滚动）；隐藏 `startDate` 与 `dueDate` 后降至 `620`；`includeCheck: false` 时减少 `40`。
3. `columnCssVarName('status') === '--col-w-status'`，且 `columnCssVarName('cf:11111111-2222-3333-4444-555555555555') === '--col-w-cf-11111111-2222-3333-4444-555555555555'`（不含冒号，且绝不以 `--ws-` 开头）。
4. `buildGridColumnsTemplate` 在 `includeCheck` 时输出 `40px` 前缀，`title` 输出 `var(--col-w-title, clamp(220px, calc(100cqi - var(--wt-base-non-title) - 12px), 640px))`，非标题列输出 `var(--col-w-status, 112px)`，操作列输出 `48px`，末尾追加 `minmax(0, 1fr)`。
5. `buildColumnWidthCssVars` 仅依据可见非标题列默认值计算 `--wt-base-non-title`（不受 `status` 手调值影响），覆盖时输出 `--col-w-status: '150px'`，未手调时省略 `--col-w-title`，且忽略无关已存键而不报错。
6. `parseStoredColumnWidths` 与 `serializeStoredColumnWidths`：正确往返序列化合法内置列与 `cf:<uuid>` 键；过滤损坏 JSON、错误 `v`、非对象结构、未知键及 `NaN` / `Infinity` / `<= 0`；越界值正确钳制（`status: 9999 -> 240`、`title: 50 -> 220`、`title: 1500 -> 1200`）；`serializeStoredColumnWidths({}) === null` 以便空映射时清空存储。
7. `readStoredColumnWidths` / `writeStoredColumnWidths` / `getSafeLocalStorage` 在存储异常时不抛错，写入 `{}` 时调用 `removeItem`。
8. 将 `tests/unit/table-density.test.ts` 中原有全部 `shouldIgnoreRowClick` 断言原样迁移至此。
9. `getColumnHeaderLabels` 对 `estimateDays` 返回 `'人天'`（zh-CN）/ `'Est.'`（en），而 `getColumnLabels` 仍返回 `'预估人天'` / `'Estimate (days)'`。

- [ ] **步骤 2：运行单元测试确认红灯**

运行：`npm run test:unit -- tests/unit/column-sizing.test.ts`
预期：失败（目标模块尚未创建）。

- [ ] **步骤 3：更新 `src/shared/i18n/table/toolbar.ts` 文案键并在 `src/ui/table/config.tsx` 新增 `getColumnHeaderLabels`**

- 在 `src/shared/i18n/table/toolbar.ts` 中：
  - 新增 `'tbl.tb.col.estimateDaysShort': '人天'`（zh）/ `'Est.'`（en）。
  - 新增 `'tbl.tb.cols.resetWidths': '重置列宽'`（zh）/ `'Reset column widths'`（en）。
  - 新增 `'tbl.tb.cols.resizeAria': '调整{label}列宽'`（zh）/ `'Resize {label} column'`（en）。
  - 注：先暂留 `tbl.tb.density` / `tbl.tb.den.*` 以保证中间步骤类型检查全绿，待任务 4 删除 `density-switcher.tsx` 时一并清理。
- 在 `src/ui/table/config.tsx` 中：导出 `getColumnHeaderLabels(t: T)`，仅将 `estimateDays` 覆写为 `t('tbl.tb.col.estimateDaysShort')`。

- [ ] **步骤 4：实现 `src/ui/table/column-sizing.ts` 与 `src/ui/table/table-storage.ts`**

- 按上方**接口约定**完整实现导出函数与类型。
- `getColumnWidthsSnapshot()` 须按原始 JSON 字符串缓存解析结果，确保 `useSyncExternalStore` 返回引用稳定的快照（避免 React 19 无限重渲染）。
- 两个文件均控制在 250 行以内，且零静态 `CSSProperties` 声明。

- [ ] **步骤 5：运行单元测试确认转绿**

运行：`npm run test:unit -- tests/unit/column-sizing.test.ts`
预期：全部用例通过。

- [ ] **步骤 6：提交任务 1**

```bash
git add src/shared/i18n/table/toolbar.ts src/ui/table/config.tsx src/ui/table/column-sizing.ts src/ui/table/table-storage.ts tests/unit/column-sizing.test.ts
git commit -m "feat(table): add column sizing specs and localStorage width store"
```

---

### 任务 2：优先级/类型纯图标化、单元格减噪与 `iconOnly` 浮层触发器

**涉及文件：**

- 新增：`src/ui/workspace/item-icons.tsx`
- 修改：`src/ui/workspace/priority-select.tsx:1-151`
- 修改：`src/ui/workspace/item-type-select.tsx:1-151`
- 修改：`src/ui/workspace/status-select.tsx:125-244`
- 修改：`src/ui/workspace/member-combobox.tsx:215-330`
- 修改：`src/ui/date/date-picker.tsx:180-278`
- 修改：`src/ui/table/custom-field-cell.tsx:15-165,230-255`
- 修改：`src/ui/table/multi-select-cell.tsx:210-241`
- 修改：`src/ui/workspace/popover.tsx:1-84`
- 测试：`tests/unit/table-icons-and-popover.test.ts`

**接口约定：**

- 产出：
  - `src/ui/workspace/item-icons.tsx`：
    - `PriorityIcon({ priority, className }: { priority: Priority; className?: string }): ReactElement` — 14×14 SVG：`low`（1 根激活 `text-[var(--ws-slate-fg)]` + 2 根弱化 `text-[var(--ws-border-strong)]`）、`normal`（2 根激活 + 1 根弱化）、`high`（3 根激活 `text-[var(--ws-orange-dot)]`）、`urgent`（`AlertOctagon` 警示图标 `text-[var(--ws-rose-dot)]`），均带 `aria-hidden="true"`。
    - `ItemTypeIcon({ type, className }: { type: ItemType; className?: string }): ReactElement` — 14×14 Lucide 图标（`CheckSquare` 用 `text-[var(--ws-slate-fg)]`、`Bookmark` 用 `text-[var(--ws-violet-fg)]`、`Bug` 用 `text-[var(--ws-rose-fg)]`），带 `aria-hidden="true"`。
  - `PrioritySelectProps` 与 `ItemTypeSelectProps` 均新增 `iconOnly?: boolean`（默认 `false`）。
  - `WorkspacePopoverProps` 新增 `iconOnly?: boolean`（默认 `false`）。
  - 统一用于主表悬停显态 CSS（任务 5）的 `data-slot` 钩子：
    - 在 `StatusSelect`、`MemberCombobox`、`LazyCustomSingleSelect`（以及 `!iconOnly` 时的 `PrioritySelect` / `ItemTypeSelect`）的尾部下拉箭头上标注 `data-slot="select-caret"`。
    - 在 `DatePicker` 行内清除按钮标注 `data-slot="date-clear"`，日历触发按钮标注 `data-slot="date-calendar"`。

- [ ] **步骤 1：在 `tests/unit/table-icons-and-popover.test.ts` 编写红灯单元测试**

使用 `renderToStaticMarkup`（参考 `tests/unit/p8-table-summary-ui.test.ts`）验证：

1. `PrioritySelect` 传入 `compact lazy iconOnly value="urgent"` 时输出 `data-priority-icon="urgent"`、`title="紧急"`（zh）/ `"Urgent"`（en）、`<span class="sr-only">紧急</span>`，且省略 `data-slot="select-caret"` 与可见文字；未传 `iconOnly` 时保持原有文本与下拉箭头。
2. `ItemTypeSelect` 传入 `compact lazy iconOnly value="defect"` 时输出 `data-item-type-icon="defect"`、`title="缺陷"` / `"Bug"`、`<span class="sr-only">缺陷</span>`，且省略 `data-slot="select-caret"`；未传 `iconOnly` 时保持原有文本与下拉箭头。
3. `MemberCombobox` 传入 `compact lazy value={null}` 时渲染 `<span aria-hidden="true">—</span>`、`<span class="sr-only">未分配</span>`、`title="未分配"`、`data-slot="select-caret"` 与 `w-full min-w-0`（移除 `min-w-[6rem]`）；非 `compact` 场景维持原有可见「未分配」文案。
4. `StatusSelect` 传入 `compact lazy` 时使用 `w-full min-w-0`（移除 `min-w-[5.5rem]`）并在尾部箭头标注 `data-slot="select-caret"`。
5. `DatePicker` 传入 `compact` 与 `schedule` 时外壳使用 `w-full min-w-0`（移除 `w-[9.5rem]`），清除按钮带 `data-slot="date-clear"`，日历按钮带 `data-slot="date-calendar"`。
6. `WorkspacePopover` 传入 `iconOnly label="筛选" badge={2}` 时渲染 `<span class="sr-only">筛选</span>`、`title="筛选"`、`data-icon-only="true"`、含 `2` 的 `.ws-popover-badge`，并省略 `.ws-popover-caret`；非 `iconOnly` 时保留可见 `.ws-popover-trigger-label` 与 `.ws-popover-caret`。

- [ ] **步骤 2：运行单元测试确认红灯**

运行：`npm run test:unit -- tests/unit/table-icons-and-popover.test.ts`
预期：失败（`item-icons` 缺失、属性尚未实现）。

- [ ] **步骤 3：实现 `src/ui/workspace/item-icons.tsx` 并更新下拉、日期、自定义字段与浮层组件**

- 在 `src/ui/workspace/item-icons.tsx` 中仅使用 `--ws-*` 令牌实现 `PriorityIcon` 与 `ItemTypeIcon`（零裸色值或 Tailwind 默认色板）。
- 更新 `PrioritySelect` 与 `ItemTypeSelect`：
  - 在 `iconOnly` 模式下触发器使用 `h-7 w-7 justify-center px-0`、省略箭头、渲染图标 + `<span className="sr-only">{label}</span>` + `title={label}`，并在下拉项中展示对应图标。
  - 在 `!iconOnly` 模式下保持原有非表格外观；`compact` 时使用 `h-7 w-full min-w-0 max-w-full px-1.5 text-xs` 并给箭头容器加 `data-slot="select-caret"`。
- 更新 `StatusSelect`（`compact` 改为 `h-7 w-full min-w-0 max-w-full px-1.5 text-xs`，懒加载按钮与展开态 `SelectTrigger` 均标注 `data-slot="select-caret"`）。
- 更新 `MemberCombobox`：
  - `compact` 改为 `h-7 w-full min-w-0 max-w-full px-1.5 text-xs` 并标注 `data-slot="select-caret"`；当 `compact && selected?.isUnassigned` 时渲染弱化 `<span aria-hidden="true" className="text-muted-foreground">—</span>` + `<span className="sr-only">{selected.label}</span>`，触发器设置 `title={selected.label}`。
- 更新 `DatePicker`：
  - `compact` 模式下外壳使用 `h-7 w-full min-w-0 max-w-full` 替代固定宽度；输入框在 `showInlineClear` 时用 `pl-1.5 pr-11 text-xs`，否则 `pl-1.5 pr-7 text-xs`（主表 CSS 在静息态将其收窄为 `padding-inline: 6px`）；为清除与日历按钮分别标注 `data-slot="date-clear"` 和 `data-slot="date-calendar"`。
- 更新 `CustomFieldCell`（`LazyCustomSingleSelect` 改为 `w-full min-w-0 max-w-full px-1.5` 并加 `data-slot="select-caret"`，数值输入框加 `w-full min-w-0`）与 `MultiSelectCell`（`w-full min-w-0 max-w-full`）。
- 更新 `WorkspacePopover`：
  - `iconOnly` 模式下添加 `data-icon-only="true"`、`title={typeof label === 'string' ? label : ariaLabel}`，以 `<span className="sr-only">{label}</span>` 替代可见文字，省略 `.ws-popover-caret`，当 `typeof badge === 'number' && badge > 0` 时附加 `bg-[var(--ws-primary-soft)] text-[var(--ws-primary)]` 软高亮并使用紧凑内边距。

- [ ] **步骤 4：统一 `src/components/ui/select.tsx` 的箭头 `data-slot`**

检查 `src/components/ui/select.tsx`，为 `SelectTrigger` 内置的尾部箭头容器标注 `data-slot="select-caret"`（并支持在 `data-icon-only="true"` 时隐藏），保证懒加载按钮与激活态 `SelectTrigger` 行为完全一致。

- [ ] **步骤 5：运行单测与 CSS 守卫确认转绿**

运行：`npm run test:unit -- tests/unit/table-icons-and-popover.test.ts tests/unit/css-layers.test.ts`
预期：单测与调色板守卫全部通过。

- [ ] **步骤 6：提交任务 2**

```bash
git add src/ui/workspace/item-icons.tsx src/ui/workspace/priority-select.tsx src/ui/workspace/item-type-select.tsx src/ui/workspace/status-select.tsx src/ui/workspace/member-combobox.tsx src/ui/date/date-picker.tsx src/ui/table/custom-field-cell.tsx src/ui/table/multi-select-cell.tsx src/ui/workspace/popover.tsx src/components/ui/select.tsx tests/unit/table-icons-and-popover.test.ts
git commit -m "feat(table): iconify enum triggers, declutter cell controls, and add iconOnly popover"
```

---

### 任务 3：列宽拖拽 Hook（`use-column-resize.ts`）与 Grid 表头组件（`work-table-header.tsx`）

**涉及文件：**

- 新增：`src/ui/table/use-column-resize.ts`
- 新增：`src/ui/table/work-table-header.tsx`
- 修改：`tests/unit/table-icons-and-popover.test.ts`

**接口约定：**

- 依赖：`ColumnKey`、`CustomFieldDef`、`Id`；`./column-sizing` 的 `columnCssVarName`、`clampColumnWidth`、`getColumnWidthSpec`、`type ColumnWidthsMap`。
- 产出：
  - `src/ui/table/use-column-resize.ts`：
    - `KEYBOARD_RESIZE_STEP = 16`、`KEYBOARD_RESIZE_SHIFT_STEP = 48`
    - `computeKeyboardNextWidth(column: ColumnKey, currentWidth: number, key: string, shiftKey: boolean, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): number | 'reset' | null`
    - `measureColumnFitWidth(sectionEl: HTMLElement, column: ColumnKey, customFieldById?: ReadonlyMap<Id, CustomFieldDef>): number`
    - `useColumnResize({ sectionRef, widths, customFieldById, onCommitWidth, onResetWidth }): { resizingCol: ColumnKey | null; getResizeHandleProps(column: ColumnKey, label: string): ResizeHandleBindings }`
  - `src/ui/table/work-table-header.tsx`：
    - `WorkTableHeader` 组件，渲染 `<div role="rowgroup" className="work-table-head">` → `<div role="row" className="work-table-row work-table-header-row">`，包含：
      - 非只读/归档态的勾选列 `<div role="columnheader" className="work-table-th work-col-check">`
      - 每个可见列对应一个 `<div role="columnheader" className="work-table-th ...">`，附带 `data-col-key={c}`、`data-resizing-target={resizingCol === c ? 'true' : undefined}`、`title={fullLabel}`、短表头标签（`estimateDays` 显示 `人天` / `Est.`），以及 `<div role="separator" className="work-col-resize-handle" ... />`
      - 操作列表头 `<div role="columnheader" className="work-table-th work-col-action"><span className="sr-only">{t('tbl.row.actions')}</span></div>`
      - 末尾留白画布 `<div aria-hidden="true" className="work-table-filler" />`

- [ ] **步骤 1：在 `tests/unit/table-icons-and-popover.test.ts` 追加红灯单元测试**

覆盖以下测试点：

1. `computeKeyboardNextWidth`：`ArrowRight` 加 `16px`、`ArrowLeft` 减 `16px`、`Shift+ArrowRight` 加 `48px`，边界钳制到 `[minWidth, maxWidth]`（含 `title` 上限 `1200`），`Home` / `Backspace` / `Delete` 返回 `'reset'`，无关按键（`Enter`、`Tab`）返回 `null`。
2. `WorkTableHeader` 静态渲染：输出 `role="rowgroup"`、`role="row"`、`role="columnheader"`；`estimateDays` 展示 `人天`（zh）/ `Est.`（en）；操作列表头渲染 `<span class="sr-only">操作</span>` / `Actions`；每个数据列渲染带 `aria-orientation="vertical"`、`aria-valuemin`、`aria-valuemax`、`tabindex="0"` 的 `role="separator"`；勾选列与操作列不渲染拖拽手柄；末尾留白带 `aria-hidden="true"` 且无 `role`。

- [ ] **步骤 2：运行单元测试确认红灯**

运行：`npm run test:unit -- tests/unit/table-icons-and-popover.test.ts`
预期：失败（模块尚未创建）。

- [ ] **步骤 3：实现 `src/ui/table/use-column-resize.ts` 与 `src/ui/table/work-table-header.tsx`**

- 在 `use-column-resize.ts` 中：
  - `onPointerDown`：仅响应主键（`e.button === 0`）；`e.preventDefault(); e.stopPropagation();`；调用 `setPointerCapture`；读取父 `[role="columnheader"]` 的 `getBoundingClientRect().width` 作为 `startWidth`；记录 `lastWidth = startWidth` 并设置 `resizingCol`。
  - `onPointerMove`：计算 `next = clampColumnWidth(column, Math.round(startWidth + (e.clientX - startX)), customFieldById)`；若宽度有变化则更新 `lastWidth` 并命令式执行 `sectionRef.current?.style.setProperty(columnCssVarName(column), `${next}px`)`。
  - `onPointerUp` / `onPointerCancel` / `onLostPointerCapture`：释放指针捕获、清空 `resizingCol`；取消或丢失捕获时恢复原 CSS 变量而不提交；`pointerup` 仅在 `lastWidth !== startWidth` 时提交 `onCommitWidth(column, lastWidth)`，否则还原 CSS 变量（零位移点击或拖回原点均不写脏覆盖）。
  - `onDoubleClick`：`title` 列直接清除 `--col-w-title` 并调用 `onResetWidth('title')` 恢复自适应宽度；非标题列调用 `measureColumnFitWidth(sectionEl, column, customFieldById)`，若与当前宽度相差超过 `2px` 则提交适配宽度，否则调用 `onResetWidth(column)` 恢复默认宽度。
  - `onKeyDown`：调用 `computeKeyboardNextWidth`，返回 `'reset'` 时重置，返回数值时 `preventDefault()` 并提交新宽度。
- 在 `work-table-header.tsx` 中：简洁实现 `WorkTableHeader`（≤ 180 行），为居中列（`type`、`priority`）标记 `work-col-center`，为冻结标题列标记 `work-table-pinned`。

- [ ] **步骤 4：运行单元测试确认转绿**

运行：`npm run test:unit -- tests/unit/table-icons-and-popover.test.ts`
预期：全部通过。

- [ ] **步骤 5：提交任务 3**

```bash
git add src/ui/table/use-column-resize.ts src/ui/table/work-table-header.tsx tests/unit/table-icons-and-popover.test.ts
git commit -m "feat(table): add 60fps column resize hook and CSS Grid header component"
```

---

### 任务 4：重写 `WorkTable` 与 `WorkTableRow` 为 CSS Grid + 操作列与工具栏图标化 + 移除密度切换

**涉及文件：**

- 修改：`src/ui/table/hierarchy-icons.tsx:1-61`
- 修改：`src/ui/table/work-table-cell.tsx:260-435`
- 修改：`src/ui/table/work-table-row.tsx:1-226`
- 修改：`src/ui/table/work-table.tsx:1-877`
- 修改：`src/ui/table/table-workspace-shell.tsx:1-116`
- 修改：`src/ui/table/toolbar.tsx:1-801`
- 修改：`src/shared/i18n/table/toolbar.ts:44,72-75,125,153-156`
- 删除：`src/ui/table/density-switcher.tsx`
- 删除：`src/ui/table/table-density.ts`
- 删除：`tests/unit/table-density.test.ts`

**接口约定：**

- 依赖：`column-sizing.ts`、`table-storage.ts`、`use-column-resize.ts`、`work-table-header.tsx`、`item-icons.tsx`、`WorkspacePopover`（`iconOnly`）。
- 产出：
  - `WorkTableProps` 新增可选的 `columnWidths?: ColumnWidthsMap`、`onCommitColumnWidth?: (col: ColumnKey, width: number) => void`、`onResetColumnWidth?: (col: ColumnKey) => void`（均提供内部安全回退，保证既有单测直接渲染 `<WorkTable />` 时向后兼容）。
  - `TableToolbarProps` 移除 `density` / `onDensityChange`，新增可选的 `hasCustomColumnWidths?: boolean`、`onResetColumnWidths?: () => void`。

- [ ] **步骤 1：清理 `hierarchy-icons.tsx` 并更新 `work-table-cell.tsx`**

- 删除 `src/ui/table/hierarchy-icons.tsx` 中的 `BUILTIN_COLUMN_WIDTH_CLASSES` 与 `columnWidthClass`。
- 在 `src/ui/table/work-table-cell.tsx` 中：
  - 向 `PrioritySelect` 与 `ItemTypeSelect` 传入 `iconOnly`。
  - 只读/归档态的 `type` 与 `priority` 列渲染居中 `<ItemTypeIcon>` / `<PriorityIcon>`，外包 `<span className="inline-flex items-center justify-center" title={label}>...<span className="sr-only">{label}</span></span>`。
  - `estimateDays` 汇总态只读标签保持紧凑间距（`work-cell-estimate-text` + `data-rolled-up="true"`），确保 `4.5 Rollup` / `12.5 汇总` 在 `92px` 内不裁切。

- [ ] **步骤 2：将 `src/ui/table/work-table-row.tsx` 重写为 CSS Grid `<div role="row">` / `<div role="cell">` 并图标化操作列**

- 将 `<tr>` / `<td>` 替换为 `<div role="row" ...>` 与 `<div role="cell" ...>`（事件泛型同步更新为 `HTMLDivElement`）。
- 为每个数据单元格附加 `data-col-key={c}`、`data-resizing-target={resizingCol === c ? 'true' : undefined}`，对 `type` / `priority` 附加 `work-col-center`，行尾追加 `<div aria-hidden="true" className="work-table-filler" />`。
- 将 `shouldIgnoreRowClick` 导入切换至 `./table-storage`。
- 将 `.work-col-action` 单元格改为 `28×28` 图标按钮/链接（`Archive`、`ArchiveRestore`、`Eye`、`RotateCcw`，`size={15} strokeWidth={1.75}`），完整保留 `aria-label`（`t('tbl.row.archive')`、`t('tbl.row.restore')`、`t('tbl.row.view')`、`t('tbl.row.chooseRestoreStatus')`）与 `title`。

- [ ] **步骤 3：将 `src/ui/table/work-table.tsx` 重写为 CSS Grid `<div role="table">`**

- 将 `sectionRef` 绑定到 `<section className="work-table-section ...">`，附加 `data-resizing-col={resizingCol ?? undefined}`，并以 `buildColumnWidthCssVars(columns, effectiveWidths, !locked, customFieldById)` 注入内联 CSS 变量（直接使用 JSX 内联对象，不声明静态 `CSSProperties` 变量）。
- 将 `<table><thead>...</thead><tbody>...</tbody></table>` 替换为：
  ```tsx
  <div className="work-table-scroll scrollbar-subtle md:min-h-0 md:overflow-y-auto">
    <div role="table" aria-label={t('tbl.row.tableAria')} className="work-table">
      <WorkTableHeader ... />
      <div role="rowgroup" className="work-table-body">
        {displayed.map((w) => <WorkTableRow ... />)}
      </div>
    </div>
  </div>
  ```
- 将 `useColumnResize` 接入 `sectionRef` 与 `onCommitColumnWidth` / `onResetColumnWidth`（无壳层注入时回退本地 state）。
- 移除 `columnWidthClass` 调用，精简 `cellClass`（仅负责 `work-table-td`、`work-title`、`work-table-pinned`、`work-col-center`）。

- [ ] **步骤 4：更新 `src/ui/table/table-workspace-shell.tsx` 与 `src/ui/table/toolbar.tsx` 并删除密度切换文件与文案**

- 在 `TableWorkspaceShell` 中：
  - 将密度 `useSyncExternalStore` 替换为 `./table-storage` 的 `subscribeColumnWidths`、`getColumnWidthsSnapshot`、`getServerColumnWidthsSnapshot`。
  - 移除外层 `<div>` 的 `data-density={density}` 属性。
  - 向 `WorkTable` 传递 `columnWidths`、`onCommitColumnWidth`、`onResetColumnWidth`。
  - 向 `TableToolbar` 传递 `hasCustomColumnWidths={Object.keys(columnWidths).length > 0}` 与 `onResetColumnWidths={resetAllStoredColumnWidths}`。
- 在 `TableToolbar` 中：
  - 移除 `DensitySwitcher` 及 `density` / `onDensityChange` 属性。
  - 筛选按钮图标换为 `ListFilter`；筛选、分组、排序与更多四个 `WorkspacePopover` 统一开启 `iconOnly`。
  - 调整窄容器响应式选择器，确保 `@max-[1060px]` 不隐藏 `[data-icon-only='true']` 内的图标（`[&_.ws-popover-trigger:not([data-icon-only='true'])>svg]:hidden`）。
  - 在「更多 → 显示列」底部操作栏增加次按钮 `t('tbl.tb.cols.resetWidths')`（`disabled={!hasCustomColumnWidths}`），点击后调用 `onResetColumnWidths?.()`。
- 删除 `src/ui/table/density-switcher.tsx`、`src/ui/table/table-density.ts`、`tests/unit/table-density.test.ts`，并清理 `src/shared/i18n/table/toolbar.ts` 中的 `tbl.tb.density` / `tbl.tb.den.*`。

- [ ] **步骤 5：运行类型检查与全量单测**

运行：`npm run typecheck && npm run test:unit`
预期：全部通过（含 `p8-required-ui.test.ts`、`p8-table-summary-ui.test.ts`、`column-sizing.test.ts`、`table-icons-and-popover.test.ts` 与 `architecture-guards.test.ts`）。

- [ ] **步骤 6：提交任务 4**

```bash
git add -A src/ui/table src/shared/i18n/table/toolbar.ts tests/unit/table-density.test.ts
git commit -m "feat(table): migrate WorkTable to CSS Grid rows, iconify toolbar/actions, remove density switcher"
```

---

### 任务 5：CSS Grid 样式、Notion 列分隔线与悬停显态减噪（`globals.css`、`table.css`）

**涉及文件：**

- 修改：`src/app/globals.css:213-348`
- 修改：`src/ui/table/table.css:1-670`

**接口约定：**

- 依赖：`.work-table-section`、`.work-table-scroll`、`.work-table`、`.work-table-head`、`.work-table-body`、`.work-table-row`、`.work-table-header-row`、`.work-table-th`、`.work-table-td`、`.work-table-filler`、`.work-col-resize-handle`、`[data-resizing-col]`、`[data-slot="select-caret"]`、`[data-slot="date-clear"]`、`[data-slot="date-calendar"]`、`[data-icon-only="true"]`。
- 产出：严格遵循 `--ws-*` 令牌与 `table.css <= 711` 行棘轮的紧凑 CSS Grid 样式。

- [ ] **步骤 1：更新 `src/app/globals.css`（第 213–348 行）**

- 删除 `[data-density='compact']`、`[data-density='comfortable']`、`[data-density='spacious']` 分支块。
- 在 `.work-table-section` 上直接定义紧凑模式布局令牌：
  - `--ws-density-row-height: 40px;`
  - `--ws-density-font-size: 13px;`
  - `--ws-density-cell-py: 5px;`
  - `--ws-density-cell-px: 8px;`
  - `--ws-density-control-h: 28px;`
  - `--ws-density-control-font: 12px;`
  - `--ws-density-toggle-size: 24px;`
- 去除 `.work-table` 内联控件样式规则前的 `[data-density]` 前缀，使其在主表内无条件生效。
- 在 `@layer utilities` 中补充仅作用于主表的悬停显态减噪规则：
  1. **下拉 / 组合框箭头（`.work-table-td` 内的 `[data-slot='select-caret']`）**：
     - 绝对定位至触发器右侧（`position: absolute; right: 4px; opacity: 0; pointer-events: none; transition: opacity 120ms ease;`），父触发器设 `position: relative;`。
     - 在 `.work-table-row:hover`、`:focus-visible`、`[aria-expanded='true']`、`[data-popup-open]` 时显出并覆盖对应背景色。
  2. **日期控件图标（`.work-table-td` 内的 `[data-slot='date-clear']`、`[data-slot='date-calendar']`）**：
     - 静息态（未悬停、未聚焦且弹层关闭）将两按钮置为 `opacity: 0`，并将 `.ws-date-trigger input` 收窄为 `padding-inline: 6px;`，确保日期完整展示不与 `×` 碰撞。
     - 悬停、聚焦或弹层打开时显出按钮并赋予 `var(--ws-surface)` 背景。
- 将桌面端吸顶表头规则从 `.work-table thead th` 更新为 `.work-table-head { position: sticky; top: 0; z-index: 3; }` 及 `.work-table-head .work-table-pinned { z-index: 4; }`。

- [ ] **步骤 2：重写 `src/ui/table/table.css` 表格布局段落**

- `.work-table-section`：添加 `container-type: inline-size;`；当存在 `[data-resizing-col]` 时设 `user-select: none; cursor: col-resize;`。
- `.work-table`：`display: flex; flex-direction: column; width: max-content; min-width: 100%; background: var(--ws-surface); color: var(--ws-text); font-size: var(--ws-density-font-size, 13px);`。
- `.work-table-row`：`display: grid; grid-template-columns: var(--wt-grid-cols); align-items: stretch;`。
- `.work-table-th`：
  - `position: relative; display: flex; align-items: center; min-width: 0; overflow: hidden; height: 36px; padding: 0 var(--ws-density-cell-px, 8px); border-right: 1px solid var(--ws-border); border-bottom: 1px solid var(--ws-border); background: var(--ws-surface-subtle); color: var(--ws-text-secondary); font-size: 12.5px; font-weight: 600; white-space: nowrap;`
- `.work-table-td`：
  - `display: flex; align-items: center; min-width: 0; overflow: hidden; height: var(--ws-density-row-height, 40px); padding: var(--ws-density-cell-py, 5px) var(--ws-density-cell-px, 8px); border-right: 1px solid var(--ws-border); border-bottom: 1px solid var(--ws-border); background: var(--ws-surface); color: var(--ws-text);`
  - 末行 `.work-table-td` 与 `.work-table-filler` 去掉底边框。
- `.work-table-filler`：表头沿用 `var(--ws-surface-subtle)`，表体沿用 `var(--ws-surface)` 并同步继承悬停、子行、右键菜单激活与详情打开态背景色。
- 居中列（`.work-col-check`、`.work-col-action`、`.work-col-center`）：`justify-content: center; padding-inline: 4px;`。
- Notion 风格拖拽手柄 `.work-col-resize-handle`：位于列右缘 `7px` 热区，`z-index: 2`（低于冻结表头 `z-index: 4`），`::after` 渲染 `2px` 指示条并在悬停/聚焦时高亮为 `var(--ws-primary)`。
- 全高拖拽参考线：`.work-table-section[data-resizing-col] .work-table-th[data-resizing-target='true']` 与 `.work-table-td[data-resizing-target='true']` 同步高亮右边框为 `var(--ws-primary)`，平铺与分组视图一致生效。
- 冻结标题列（`.work-table-pinned`）：将选择器由 `thead th` / `tbody td` / `tbody tr` 迁移至 `.work-table-head` / `.work-table-body .work-table-row`，保持所有行态不透明背景。
- 标题列悬停动作按钮与汇总人天单元格：移除旧 `[data-density]` 分支，调整 `.work-cell-estimate-text` 汇总态内边距防止 `92px` 内裁切。
- 确认 `table.css` 严格低于 `711` 行且零非法色值。

- [ ] **步骤 3：运行全量 `npm run check` 验证格式、Lint、类型与架构/CSS 守卫**

运行：`npm run check`
预期：全部通过（0 错误，`architecture-guards.test.ts` 与 `css-layers.test.ts` 全绿）。

- [ ] **步骤 4：提交任务 5**

```bash
git add src/app/globals.css src/ui/table/table.css
git commit -m "style(table): add CSS Grid layout, Notion dividers, resize guide, and hover decluttering"
```

---

### 任务 6：迁移既有 E2E 选择器并新增列宽自适应 / 双语 / 拖拽 E2E 套件

**涉及文件：**

- 修改：`tests/e2e/table.spec.ts`
- 修改：`tests/e2e/workspace-style.spec.ts`
- 修改：`tests/e2e/p3-phase-a.spec.ts:165-175`
- 修改：`tests/e2e/p4-phase-1.spec.ts:200-300`
- 修改：`tests/e2e/p8-phase-b.spec.ts:315-335`
- 修改：`tests/e2e/subtask-rollup-bulk.spec.ts:130-140`
- 修改：`tests/e2e/evidence.capture.ts:80-90,190-205`
- 新增：`tests/e2e/table-column-sizing.spec.ts`

**接口约定：**

- 依赖：CSS Grid 类名与 ARIA 角色（`.work-table` / `.work-table-body` / `.work-table-row` / `.work-table-th` / `.work-table-td` / `.work-col-resize-handle` / `role="table"` / `role="row"` / `role="columnheader"` / `role="cell"`）与 `kanban:table-column-widths`。

- [ ] **步骤 1：迁移既有 E2E 文件中的主表选择器**

- 将指向 `WorkTable` 的 `.work-table tbody tr` / `table.work-table tbody tr` / `tbody tr` 替换为 `.work-table-body .work-table-row`（日历与热力图原生 `<table>` 保持不动）。
- 将 `.work-table thead th` 替换为 `.work-table-head .work-table-th`。
- 将 `tbody td.work-table-pinned` 替换为 `.work-table-body .work-table-td.work-table-pinned`。
- 将 `.work-table-scroll table` 替换为 `.work-table-scroll .work-table`。
- 同步更新 `tests/e2e/evidence.capture.ts` 中针对主表输入框与勾选框的选择器。
- 在 `tests/e2e/table.spec.ts` 中移除已废弃的三档密度切换断言（`data-density`、`kanban:table-density`），改为校验单一紧凑行高（约 `40px`）及工具栏/更多菜单中无密度切换项，其余纵向稳定、批量栏、快捷建子任务、行内详情与右键菜单断言全部保留。

- [ ] **步骤 2：编写 `tests/e2e/table-column-sizing.spec.ts`**

在一个聚焦且快速的 Playwright 用例中覆盖全部验收标准：

1. **双语（`zh-CN` & `en`）与双视口（`1280×800` & `1920×1080`）默认零横向滚动且无裁切**：
   - 断言 `.work-table-scroll` 在两种视口与两种语言下均满足 `scrollWidth <= clientWidth`。
   - 断言优先级（`data-priority-icon`）、类型（`data-item-type-icon`）与操作列图标按钮可见无裁切，`estimateDays` 显示 `"人天"` / `"Est."` 与汇总标签 `"4.5 汇总"` / `"4.5 Rollup"`，`startDate` / `dueDate` 静息态完整展示 `YYYY-MM-DD` 且不与 `×` 重叠。
2. **指针拖拽调宽 + 1:1 零回弹 + 刷新持久化**：
   - 将 `status` 手柄右拖 `+60px`：断言 `status` 列宽增加约 `60px`，`title` 宽度在拖拽与 `pointerup` 后均未变化，`localStorage['kanban:table-column-widths']` 仅记录 `status` 而不记录 `title`；刷新页面后 `status` 宽度仍保持生效。
   - 零位移点击或拖回原点释放 `title` 手柄：断言 `localStorage` 不写入 `title`。
   - 将 `title` 手柄右拖 `+80px`：断言平滑加宽并跨刷新保留；双击 `title` 手柄后清除 `widths.title` 并恢复视口自适应宽度。
3. **非标题列双击智能适配/重置、键盘调宽与重置全部列宽**：
   - 双击加宽后的 `status` 列自动收缩贴合，再次双击恢复默认宽度；双击日期列后悬停态输入框无裁切（`scrollWidth - clientWidth <= 1`）；归档行纯文本负责人列双击贴合无裁切。
   - 聚焦 `assignee` 分隔条，依次按 `ArrowRight`（`+16px`）、`Shift+ArrowRight`（`+48px`）与 `Home`（重置）。
   - 打开「更多」浮层点击「重置列宽」/「Reset column widths」，断言 `localStorage` 清空且列宽恢复默认。
4. **分组视图跨组对齐与工具栏图标化控件**：
   - 按 `type` 分组后拖拽列宽，断言多个分组表格中同列的 `x` 与 `width` 完全一致。
   - 断言筛选 / 分组 / 排序 / 更多按钮以纯图标形态展示并保留无障碍名称、提示与激活计数徽章。
5. **冻结标题列 + 并排详情面板**：
   - 开启 `titlePinned` 并打开行内详情面板，验证常规宽度下吸顶冻结正常、超宽标题被详情挤压时自动解除吸顶以免遮挡右侧控件。

- [ ] **步骤 3：启动测试库并运行迁移及新增的 E2E 测试**

```bash
docker compose -f compose.dev.yaml up -d --wait postgres-test
set -a; . ./.env.example; set +a
npm run test:e2e -- tests/e2e/table-column-sizing.spec.ts tests/e2e/table.spec.ts tests/e2e/workspace-style.spec.ts tests/e2e/subtask-rollup-bulk.spec.ts tests/e2e/p3-phase-a.spec.ts tests/e2e/p4-phase-1.spec.ts tests/e2e/p8-phase-b.spec.ts
```

预期：全部通过（0 失败、0 超时）。

- [ ] **步骤 4：提交任务 6**

```bash
git add tests/e2e/table.spec.ts tests/e2e/workspace-style.spec.ts tests/e2e/p3-phase-a.spec.ts tests/e2e/p4-phase-1.spec.ts tests/e2e/p8-phase-b.spec.ts tests/e2e/subtask-rollup-bulk.spec.ts tests/e2e/evidence.capture.ts tests/e2e/table-column-sizing.spec.ts
git commit -m "test(e2e): migrate WorkTable grid selectors and add column sizing/resizing coverage"
```

---

### 任务 7：全量门禁验证与双视口视觉巡检

**涉及文件：**

- 仅验收（如视觉巡检或门禁发现问题，修复后再做最终提交）。

- [ ] **步骤 1：运行全量验证套件**

运行：`npm run verify`
预期：`check` + `build` + `test:integration` + 全量 `test:e2e` 全绿通过。

- [ ] **步骤 2：采集双视口（`1280×800` 与 `1920×1080`）截图并逐张视觉巡检**

运行：`npm run verify:evidence -- --screenshots-only`（并补充采集英文界面主表在 `1280×800` 与 `1920×1080` 下的截图）。
逐张打开截图核验：

- 默认内置列在 `1280×800` 与 `1920×1080`（`zh-CN` 与 `en`）下零横向滚动；
- Notion 风格浅色列分隔线（`--ws-border`）清晰对齐，`1920×1080` 右侧留白画布自然；
- 优先级信号柱、类型图标与操作列图标按钮居中清晰、配色合规；
- 状态、负责人（未分配显示 `—`）、开始/截止日期（静息态无 `×` 碰撞）与汇总人天完整无截断；
- 工具栏纯图标筛选 / 分组 / 排序 / 更多按钮单行对齐且徽章清晰可见。

- [ ] **步骤 3：检查 Git 卫生（`npm run check:pr-commits` 与 `git status`）**

运行：`npm run check:pr-commits && git status`
预期：提交历史整洁合规，无 `.next`、`playwright-report`、`test-results`、`reports/` 等临时产物残留。
