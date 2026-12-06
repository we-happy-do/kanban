# P5 阶段 B · 共享交互外壳统一、核心高频下拉深度换血与拖拽排序 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在阶段 A 验收通过的 Tailwind v4 + `shadcn/ui`（Base UI）底座上，全面重构共享 `WorkspacePopover`、`ItemDetailDrawer`（补 Focus Trap）、看板列菜单、6 个业务弹窗与全站悬浮 `Tooltip`；将高频工作台的状态/优先级/类型/负责人/父项选择器深度升级为带状态色点、成员首字圆标与中文检索的 `Select`/`Combobox` 并同步迁移 E2E；引入 `@dnd-kit/sortable` 与原子批量排序接口替代验收清单/状态/列序/自定义字段「上移/下移」按钮。

**Architecture:** 在 `src/components/ui/` 按需补齐基于 `@base-ui/react` 的 8 个无业务原语（`popover`、`sheet`、`dialog`、`dropdown-menu`、`select`、`combobox`、`tooltip`、`checkbox`），全部通过 Base UI Portal 挂至 `<body>` 避免被 `.work-table-scroll` / `.board-columns` 裁剪；在 `src/ui/workspace/` 封装 4 个领域选择器（`StatusSelect`、`PrioritySelect`、`ItemTypeSelect`、`MemberCombobox`）与 `<SortableList>`；服务端为清单、状态、自定义字段各自追加原子整序重排命令（同事务持 `lockProject`，严校验全排列，保留既有单步 `reorder*` 接口向后兼容，零 DB 迁移）。

**Tech Stack:** Node.js 24 / Next.js 16 (App Router) / React 19 / TypeScript 5.9 / Tailwind CSS v4 / `shadcn/ui` (`@base-ui/react`) / `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities` / `lucide-react` / Vitest 5 / Playwright + `@axe-core/playwright`

**Spec:** [`docs/superpowers/specs/2026-12-06-p5-frontend-foundation-design.md`](../specs/2026-12-06-p5-frontend-foundation-design.md)（阶段 B）  
**Visual Blueprints:** [`.stitch/designs/p5-table-workspace.png`](../../../.stitch/designs/p5-table-workspace.png) · [`.stitch/designs/p5-board-workspace.png`](../../../.stitch/designs/p5-board-workspace.png) · [`.stitch/designs/p5-item-sheet-markdown.png`](../../../.stitch/designs/p5-item-sheet-markdown.png)（修正：所有浮层经 Portal 挂载不裁切；列菜单、Tooltip 与 DragOverlay 运行时互斥）

## Global Constraints

- 执行前须确保阶段 A 已全量通过并合入；零数据库迁移，严禁修改 `db/migrations/*.sql`、`/api/v1/*` 或 `/api/mcp` 只读契约。
- `src/components/ui/` 仅存放无业务领域类型的 `shadcn/ui`（Base UI）原子组件；领域封装组件放在 `src/ui/**`；严禁在 `.tsx` 中新增全局 `.css` 导入或百行内联 `CSSProperties`。
- 升级 `Select`/`Combobox` 时，严格保留原有可读 `aria-label`、`role="combobox"` 触发器与 `role="option"` 选项文本；低频表单（`/admin`、`/settings` 流程模板与流转表、`toolbar.tsx` 分组/排序规则、`saved-views.tsx`）保持原生 `<select>` 不动。
- 新增原子重排命令须经 `requirePageActor()` + `requireSameOrigin()` + 项目权限校验，在事务内持 `lockProject`，拒绝重复 ID、缺项或跨项目 ID；保留原有单步 `reorderChecklistItem` / `reorderStatus` / `reorderCustomField` 以维持集成测试与列菜单左右移兼容。
- 桌面端 `1280×800` 与窄屏 `390×844` 下所有页面及打开抽屉/弹窗/浮层态均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- 阶段 B 结束须全量通过 `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`（含 `tests/e2e/a11y.spec.ts` 零 `critical`/`serious`）。

## Review Focus

1. **`WorkspacePopover` 关闭时草稿复位与 Portal 外部点击兼容**：表格筛选/分组/排序浮层通过 `onDismiss` 丢弃未点击「应用」的草稿；当浮层内部包含嵌套 Portal（如 `Select`）或外部点击/按 `Escape` 关闭时，须准确触发 `onDismiss` 且不因点击子 Portal 误关父浮层。→ 见 Task 1。
2. **`ItemDetailDrawer`（`Sheet`）的焦点陷阱、关闭焦归与 `?item=` 后退同步**：按 `Tab` / `Shift+Tab` 焦点必须锁定在抽屉内不得逃逸至背景表格；关闭抽屉（点遮罩 / 按 `Escape` / 浏览器后退）须清除 `?item=` & `?drawerProject=` 且不丢失背景筛选和滚动位置。→ 见 Task 2。
3. **业务 `Dialog` 在提交 `pending` 期间拦截误关**：`CreateItemDialog`、`StatusManagerDialog`、`IterationRolloverDialog`、`CapacityModal`、类型重映射弹窗与模板套用弹窗在异步提交未完成时按 `Escape` 或点击遮罩必须阻止关闭。→ 见 Task 3。
4. **表格行内 `StatusSelect` / `MemberCombobox` 对已停用状态与已退出成员的只读回显**：当工作项当前指向已停用状态或已退出成员时，选择器触发器与选项列表中须完整展示「状态名（已停用）」/「姓名（已退出）」，同时禁止将其他工作项新指派给已停用状态或已退出成员；`MemberCombobox` 须支持空结果提示与清空为「未分配」。→ 见 Task 4。
5. **拖拽排序的原子全排列校验与纯键盘可达性**：原子重排接口遇重复 ID、遗漏项或他项目 ID 时必须抛 `DomainError('invalid')` 整事务回滚；清单/状态/列序/自定义字段必须同时支持拖拽手柄指针拖动与 `KeyboardSensor`（`Space` + `ArrowUp/ArrowDown` + `Space`）无障碍排序。→ 见 Task 5。

---

## File Structure

- **Create**
  - `src/components/ui/popover.tsx` — Base UI `Popover` 原语（带 Portal、自动 `flip`/`shift`、面板 `role="dialog"`）
  - `src/components/ui/sheet.tsx` — Base UI `Dialog` 侧滑抽屉变体（右侧滑出、Focus Trap、遮罩与平滑过渡）
  - `src/components/ui/dialog.tsx` — Base UI `Dialog` 居中弹窗原语（统一头/体/底操作区与 `disableDismiss` 守卫）
  - `src/components/ui/dropdown-menu.tsx` — Base UI `Menu` 下拉菜单原语（方向键导航、分隔线、危险项变体）
  - `src/components/ui/select.tsx` — Base UI `Select` 原语（Portal 防裁切、`role="combobox"` 触发器、`role="option"` 选项）
  - `src/components/ui/combobox.tsx` — Base UI `Combobox` 可检索下拉原语（输入框过滤、空状态、清除按钮）
  - `src/components/ui/tooltip.tsx` — Base UI `Tooltip` + `TooltipProvider` 原语
  - `src/components/ui/checkbox.tsx` — Base UI `Checkbox` 原语
  - `src/ui/workspace/status-select.tsx` — 带语义色点（`data-status-color`）、停用标注与工作流过滤的 `StatusSelect`
  - `src/ui/workspace/priority-select.tsx` — 带语义图标的 `PrioritySelect`
  - `src/ui/workspace/item-type-select.tsx` — 带类型徽标的 `ItemTypeSelect`
  - `src/ui/workspace/member-combobox.tsx` — 带中文姓名搜索、首字圆标、已退出只读回显与「未分配」的 `MemberCombobox`
  - `src/ui/workspace/sortable-list.tsx` — 基于 `@dnd-kit/sortable` + `KeyboardSensor` 的轻量 `<SortableList>` 容器与 `<SortableItem>` 手柄封装
  - `tests/support/ui-helpers.ts` — Playwright 共享测试辅助：`pickOption(scope, label, optionText)`、`searchAndPickMember(scope, label, query, optionText)`
  - `tests/unit/selectors.test.ts` — 领域选择器过滤/已停用与已退出回显逻辑单测
- **Modify**
  - `package.json` & `package-lock.json` — 新增 `@dnd-kit/sortable`、`@dnd-kit/utilities`
  - `src/app/layout.tsx` — 包裹根级 `<TooltipProvider delay={300}>`
  - `src/ui/workspace/popover.tsx` — 内部切换为 `src/components/ui/popover.tsx`
  - `src/ui/table/toolbar.tsx` — 删除 158 行内联 `CSSProperties` 改用 Tailwind 类；列顺序区接入 `<SortableList>`
  - `src/ui/item-detail/item-detail-drawer.tsx` — 壳层切换为 `src/components/ui/sheet.tsx`
  - `src/ui/board/board.tsx` — `ColumnHeaderMenu` 换为 `DropdownMenu`；卡片芯片 `title` 换为 `Tooltip`；卡片状态选择换为 `StatusSelect`
  - `src/ui/workload/weekly-heatmap.tsx` — 成员备注与周格 `title` 升级为 `Tooltip`
  - `src/ui/workspace/{create-item-dialog,iteration-rollover-dialog}.tsx`、`src/ui/board/status-manager-dialog.tsx`、`src/ui/workload/capacity-modal.tsx`、`src/ui/settings/workflow-settings-panel.tsx` — 6 个原生 `<dialog>` 统一迁至 `src/components/ui/dialog.tsx`（并清零 `create-item-dialog.tsx` 内联 `CSSProperties`）
  - `src/ui/table/work-table.tsx`、`src/ui/table/assignee-cell.tsx`、`src/ui/item-detail/item-detail-editor.tsx`、`src/ui/item-detail/hierarchy-section.tsx`、`src/ui/my-tasks/my-tasks.tsx` — 接入 `StatusSelect`、`PrioritySelect`、`ItemTypeSelect`、`MemberCombobox` 与异步父项 `Combobox`
  - `src/server/work-items/{comments,settings,custom-fields}.ts` & `src/ui/item-detail/collaboration-actions.ts` & `src/app/projects/[projectId]/actions.ts` & `src/app/projects/[projectId]/settings/custom-field-actions.ts` — 追加原子整序重排命令 `reorderChecklists` / `reorderStatuses` / `reorderCustomFields`
  - `src/ui/item-detail/checklist-section.tsx`、`src/ui/board/status-manager-dialog.tsx`、`src/ui/settings/custom-fields-panel.tsx` — 接入 `<SortableList>` 替换「上移/下移」按钮
  - `tests/integration/{comments-checklists,work-items,custom-fields}.test.ts` — 原子批量重排与非法排列拦截集成测试
  - `tests/e2e/{table,release,p2-pages-style,p3-phase-a,p3-phase-b,p3-phase-c,a11y}.spec.ts` — 迁移高频下拉与排序交互断言

---

### Task 1: Phase B `shadcn/ui` 原语落盘、共享 `WorkspacePopover` 升级与 `toolbar.tsx` 内联样式清零

**Files:**

- Create: `src/components/ui/{popover,sheet,dialog,dropdown-menu,select,combobox,tooltip,checkbox}.tsx`
- Modify: `src/app/layout.tsx`, `src/ui/workspace/popover.tsx`, `src/ui/table/toolbar.tsx`
- Test: `tests/e2e/workspace-style.spec.ts`, `tests/e2e/table.spec.ts`, `tests/e2e/views-export.spec.ts`

**Interfaces:**

- Consumes: `@base-ui/react`, `cn` (`src/lib/utils.ts`), `:root` `--ws-*` tokens & `@theme inline` (Phase A Task 1)
- Produces:
  - Atomic UI primitives in `src/components/ui/{popover,sheet,dialog,dropdown-menu,select,combobox,tooltip,checkbox}.tsx`
  - Upgraded `WorkspacePopover` (`src/ui/workspace/popover.tsx`) preserving exact `WorkspacePopoverProps` (`label`, `ariaLabel`, `badge`, `align`, `panelClassName`, `onDismiss`, `children(close)`) with Base UI Portal + flip/shift positioning and `role="dialog"` panel semantics

- [ ] **Step 1: Add E2E regression check for popover draft reset and viewport flipping (Review Focus #1)**

In `tests/e2e/workspace-style.spec.ts`, verify existing draft-discard check (`open filter dialog → toggle checkbox → Escape/click outside → reopen → checkbox unchecked`) and add an assertion that the open popover bounding box stays within `[0, viewportWidth]` and `[0, viewportHeight]` at both `1280×800` and `390×844` even when scrolled.

- [ ] **Step 2: Add the 8 Base UI `shadcn/ui` primitives to `src/components/ui/` and mount `<TooltipProvider>` in `src/app/layout.tsx`**

- Author clean `@base-ui/react`-backed primitives in `src/components/ui/`:
  - `popover.tsx` (`Popover`, `PopoverTrigger`, `PopoverContent` with Portal, `sideOffset={6}`, `collisionPadding={12}`, `role="dialog"`)
  - `sheet.tsx` (`Sheet`, `SheetContent` anchored right with `w-[min(820px,64vw)] max-w-[100vw]`, translucent scrim, smooth slide animation, built-in Focus Trap)
  - `dialog.tsx` (`Dialog`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogFooter`, supporting `preventClose?: boolean` to block Escape/backdrop dismissal during pending async submits)
  - `dropdown-menu.tsx` (`DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuSeparator`, supporting `variant="destructive"`)
  - `select.tsx` (`Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem`, Portal-mounted, styled with `--ws-surface` / `--ws-border` / `--ws-shadow-md`)
  - `combobox.tsx` (`Combobox`, `ComboboxTrigger`, `ComboboxInput`, `ComboboxContent`, `ComboboxList`, `ComboboxItem`, `ComboboxEmpty`)
  - `tooltip.tsx` (`TooltipProvider`, `Tooltip`, `TooltipTrigger`, `TooltipContent`)
  - `checkbox.tsx` (`Checkbox`)
- Wrap `{children}` in `src/app/layout.tsx` with `<TooltipProvider delay={300}>`.

- [ ] **Step 3: Refactor `src/ui/workspace/popover.tsx` onto `shadcn/ui` `Popover` and replace inline `CSSProperties` in `src/ui/table/toolbar.tsx`**

- In `src/ui/workspace/popover.tsx`: replace manual `shiftX`, `getBoundingClientRect`, `pointerdown`/`focusin`/`keydown` listeners with controlled `Popover` (`open`, `onOpenChange`); invoke `onDismiss?.()` whenever closed via Escape or outside click (not via explicit `close()` callback); keep trigger button `aria-label={ariaLabel}` and badge count display.
- In `src/ui/table/toolbar.tsx`: remove all 158 lines of inline `const *Style: CSSProperties` objects and replace with equivalent Tailwind utility classes aligned to `.stitch/designs/p5-table-workspace.png`.

- [ ] **Step 4: Run typecheck, lint, and popover/table E2E tests**

Run:
`npm run lint && npm run typecheck`  
`npm run test:e2e -- tests/e2e/workspace-style.spec.ts tests/e2e/table.spec.ts tests/e2e/views-export.spec.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/ui/ src/app/layout.tsx src/ui/workspace/popover.tsx src/ui/table/toolbar.tsx tests/e2e/workspace-style.spec.ts
git commit -m "feat(p5-b): add Base UI shadcn primitives, upgrade WorkspacePopover, and replace toolbar inline styles"
```

---

### Task 2: `ItemDetailDrawer`（`Sheet` 焦点陷阱）、看板列 `DropdownMenu` 与全站 `Tooltip`

**Files:**

- Modify: `src/ui/item-detail/item-detail-drawer.tsx`, `src/ui/board/board.tsx`, `src/ui/workload/weekly-heatmap.tsx`
- Test: `tests/e2e/p3-phase-a.spec.ts`, `tests/e2e/board.spec.ts`, `tests/e2e/p4-phase-2.spec.ts`

**Interfaces:**

- Consumes: `Sheet`, `SheetContent` (`src/components/ui/sheet.tsx`); `DropdownMenu*` (`src/components/ui/dropdown-menu.tsx`); `Tooltip*` (`src/components/ui/tooltip.tsx`)
- Produces: Focus-trapped `ItemDetailDrawer` preserving `?item=` URL synchronization; accessible arrow-navigable `ColumnHeaderMenu`; instant styled tooltips on board metadata chips and W1–W5 heatmap capacity cells

- [ ] **Step 1: Add failing E2E assertions for drawer focus trap and board column menu keyboard navigation (Review Focus #2)**

- In `tests/e2e/p3-phase-a.spec.ts`: inside the drawer test, press `Tab` repeatedly (e.g. 25 times) while the drawer is open and assert `document.activeElement` always remains inside `page.getByRole('dialog')`; press `Escape` and verify `?item=` is removed from URL and dialog closes.
- In `tests/e2e/board.spec.ts`: open a column's `列操作` menu, press `ArrowDown`, verify focus moves to a `menuitem`, and press `Escape` to close and restore focus to the menu trigger.

- [ ] **Step 2: Run targeted E2E tests to verify they fail**

Run: `npm run test:e2e -- tests/e2e/p3-phase-a.spec.ts tests/e2e/board.spec.ts`  
Expected: FAIL (drawer currently leaks focus outside dialog; `ColumnHeaderMenu` has no `ArrowDown` roving focus).

- [ ] **Step 3: Implement `Sheet` drawer, `DropdownMenu` column menu, and `Tooltip` upgrades**

- In `src/ui/item-detail/item-detail-drawer.tsx`: replace manual `document.body.style.overflow = 'hidden'`, manual `Escape` listener, and `<div className="item-drawer-layer">` with `<Sheet open={Boolean(detail)} onOpenChange={(open) => { if (!open) onClose(); }}>` + `<SheetContent>` preserving `role="dialog"`, `aria-modal="true"`, `aria-labelledby={headingId}`, sticky header (`PAY-101`, type chip, version badge, `独立页打开` + `X` close), and `<ItemDetailEditor />`.
- In `src/ui/board/board.tsx`: replace the 103-line `ColumnHeaderMenu` with `DropdownMenu` (`编辑状态`, `左移`, `右移`, separator, destructive `停用`, each with Lucide icons, preserving `aria-label="列操作 <statusName>"` and `role="menu"`/`role="menuitem"`). Wrap card estimate, schedule, child-progress, and custom-field chips in `<Tooltip>` (removing raw `title` attributes).
- In `src/ui/workload/weekly-heatmap.tsx`: replace native `title` attributes on member capacity notes and weekly spike cells with `<Tooltip>` showing formatted assigned/capacity days and personal override notes.

- [ ] **Step 4: Run E2E tests and a11y scan**

Run: `npm run test:e2e -- tests/e2e/p3-phase-a.spec.ts tests/e2e/board.spec.ts tests/e2e/p4-phase-2.spec.ts tests/e2e/a11y.spec.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/item-detail/item-detail-drawer.tsx src/ui/board/board.tsx src/ui/workload/weekly-heatmap.tsx tests/e2e/p3-phase-a.spec.ts tests/e2e/board.spec.ts
git commit -m "feat(p5-b): migrate ItemDetailDrawer to Sheet with focus trap, ColumnHeaderMenu to DropdownMenu, and add Tooltips"
```

---

### Task 3: 统一 6 个业务弹窗到 `shadcn/ui` `Dialog`（含 `pending` 防误关）

**Files:**

- Modify: `src/ui/workspace/create-item-dialog.tsx`, `src/ui/board/status-manager-dialog.tsx`, `src/ui/workspace/iteration-rollover-dialog.tsx`, `src/ui/workload/capacity-modal.tsx`, `src/ui/table/work-table.tsx`, `src/ui/settings/workflow-settings-panel.tsx`
- Test: `tests/e2e/p3-phase-a.spec.ts`, `tests/e2e/p3-phase-b.spec.ts`, `tests/e2e/p3-phase-c.spec.ts`, `tests/e2e/p4-phase-2.spec.ts`

**Interfaces:**

- Consumes: `Dialog`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogFooter` (`src/components/ui/dialog.tsx`, Task 1)
- Produces: All 6 modal dialogs migrated off raw `<dialog>` onto accessible Focus-Trapped `Dialog` with `preventClose={pending}`, zero inline `CSSProperties` in `CreateItemDialog`, and preserved `role="dialog"` + `aria-labelledby` titles

- [ ] **Step 1: Add E2E assertions verifying `Dialog` `preventClose` during pending submits and clean state reset on reopen (Review Focus #3)**

In `tests/e2e/p3-phase-a.spec.ts`, extend the `CreateItemDialog` and `StatusManagerDialog` test cases to assert:

- Dialog opens with `role="dialog"` and valid `aria-labelledby`, traps keyboard focus on `Tab`, clears stale validation error banners on close + reopen, and ignores `Escape` while an intercepted submit action is pending.

- [ ] **Step 2: Migrate all 6 dialogs to `src/components/ui/dialog.tsx`**

- `src/ui/workspace/create-item-dialog.tsx`: replace `dialogRef`/`showModal()` + delete 70 lines of inline `fieldStyle`/`gridStyle`/`controlStyle` `CSSProperties`, moving layout to Tailwind classes; keep `新建工作项` trigger, `新建标题` input, `初始状态`, `类型`, `负责人`, `优先级`, `计划开始日期`, `截止日期`, `预估人天`.
- `src/ui/board/status-manager-dialog.tsx`: replace `<dialog>` + `showModal()` with controlled `Dialog` (`open={open}`, `preventClose={pending}`), keeping `focusAdd` auto-focus on `新状态名称`.
- `src/ui/workspace/iteration-rollover-dialog.tsx`: replace `<dialog>` with controlled `Dialog` (`preventClose={pending}`).
- `src/ui/workload/capacity-modal.tsx`: replace `<dialog>` with controlled `Dialog` (`max-w-[640px]`, `preventClose={submitting}`).
- `src/ui/table/work-table.tsx` (type-remap dialog) & `src/ui/settings/workflow-settings-panel.tsx` (template apply confirmation dialog): replace `<dialog>` with controlled `Dialog` (`preventClose={pending}`).

- [ ] **Step 3: Run E2E suites exercising all 6 dialogs + `a11y.spec.ts`**

Run: `npm run test:e2e -- tests/e2e/p3-phase-a.spec.ts tests/e2e/p3-phase-b.spec.ts tests/e2e/p3-phase-c.spec.ts tests/e2e/p4-phase-2.spec.ts tests/e2e/a11y.spec.ts`  
Expected: PASS across all dialog workflows and WCAG checks.

- [ ] **Step 4: Commit**

```bash
git add src/ui/workspace/create-item-dialog.tsx src/ui/workspace/iteration-rollover-dialog.tsx src/ui/board/status-manager-dialog.tsx src/ui/workload/capacity-modal.tsx src/ui/table/work-table.tsx src/ui/settings/workflow-settings-panel.tsx
git commit -m "feat(p5-b): unify all 6 modal dialogs onto Base UI shadcn Dialog"
```

---

### Task 4: 核心高频下拉深度换血（`StatusSelect` / `PrioritySelect` / `ItemTypeSelect` / `MemberCombobox` + E2E 同步）

**Files:**

- Create: `src/ui/workspace/{status-select,priority-select,item-type-select,member-combobox}.tsx`, `tests/support/ui-helpers.ts`, `tests/unit/selectors.test.ts`
- Modify: `src/ui/table/work-table.tsx`, `src/ui/table/assignee-cell.tsx`, `src/ui/board/board.tsx`, `src/ui/workspace/create-item-dialog.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/item-detail/hierarchy-section.tsx`, `src/ui/my-tasks/my-tasks.tsx`, `tests/e2e/{table,release,p2-pages-style,p3-phase-a,p3-phase-b,p3-phase-c}.spec.ts`
- Test: `tests/unit/selectors.test.ts`, `tests/e2e/{table,release,p2-pages-style,p3-phase-a,p3-phase-b,p3-phase-c,p4-phase-1}.spec.ts`

**Interfaces:**

- Consumes: `Select*` (`src/components/ui/select.tsx`), `Combobox*` (`src/components/ui/combobox.tsx`), `resolveStatusColor` (`src/ui/workspace/status-colors.ts`), `priorityLabels` / `typeLabels` (`src/ui/table/config.tsx`)
- Produces:
  - `StatusSelect(props: { statuses: readonly Status[]; value: Id | ''; onValueChange: (value: Id) => void; ariaLabel: string; id?: string; name?: string; placeholder?: string; disabled?: boolean; compact?: boolean; allowEmpty?: { label: string } })` — renders leading `[data-status-color]` dot, full Chinese name, and `（已停用）` suffix for disabled current value
  - `PrioritySelect(props: { value: Priority | ''; onValueChange: (value: Priority) => void; ariaLabel: string; id?: string; name?: string; placeholder?: string; disabled?: boolean; compact?: boolean })`
  - `ItemTypeSelect(props: { value: ItemType | ''; onValueChange: (value: ItemType) => void; ariaLabel: string; id?: string; name?: string; disabled?: boolean; compact?: boolean })`
  - `MemberCombobox(props: { members: readonly ProjectMember[]; value: Id | null; currentFormer?: { id: Id; displayName: string } | null; onValueChange: (value: Id | null) => void; ariaLabel: string; id?: string; name?: string; placeholder?: string; disabled?: boolean; compact?: boolean; includeUnassigned?: boolean })` — renders initial avatar circle, Chinese search filter (`搜索项目成员...`), `未分配` option, and read-only display for former assignee
  - Playwright helpers in `tests/support/ui-helpers.ts`: `pickOption(scope: Locator | Page, label: string | RegExp, optionText: string | RegExp, exact?: boolean): Promise<void>`

- [ ] **Step 1: Write failing unit tests for disabled status & former member display rules (Review Focus #4)**

In `tests/unit/selectors.test.ts`, write tests:

- `status_select_preserves_disabled_current_status_while_excluding_other_disabled_statuses`
- `member_combobox_filters_active_members_by_chinese_query_and_retains_former_assignee_readonly`
- `member_combobox_allows_clearing_to_unassigned`

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/selectors.test.ts`  
Expected: FAIL (selector modules not created yet).

- [ ] **Step 3: Build the 4 domain selectors and `tests/support/ui-helpers.ts`**

- Implement `StatusSelect`, `PrioritySelect`, `ItemTypeSelect`, and `MemberCombobox` in `src/ui/workspace/` aligned visually to `.stitch/designs/p5-table-workspace.png` and `.stitch/designs/p5-item-sheet-markdown.png`.
  - Support hidden `<input type="hidden" name={name} value={value ?? ''} />` when `name` is provided so existing `new FormData(form)` submission in `CreateItemDialog` and `ItemDetailEditor` works seamlessly without changing Server Action payloads.
  - Ensure `StatusSelect` renders `<span className="ws-status-dot" data-status-color={color} aria-hidden="true" />` both in trigger and dropdown items.
  - Ensure `MemberCombobox` displays circular initial avatar (first CJK/Latin char) and disables selecting former members while still displaying current former assignee clearly.
- Create `tests/support/ui-helpers.ts` exporting `pickOption(scope, label, optionText, exact)` (clicks `getByRole('combobox', { name: label })`, then clicks `page.getByRole('option', { name: optionText, exact })`).

- [ ] **Step 4: Wire upgraded selectors into all high-frequency workspace surfaces and migrate corresponding E2E assertions**

- Upgrade (per Spec Section 4.B4):
  - `src/ui/table/work-table.tsx`: inline cells (status, type, priority, single_select custom field) + bulk bar (`批量改状态`, `批量改负责人`, `批量改优先级`, `迁移到`) + type-remap dialog target status select.
  - `src/ui/table/assignee-cell.tsx`: delegate internally to `MemberCombobox` (`compact`), replacing native `popover="auto"` + CSS Anchor Positioning fallback.
  - `src/ui/board/board.tsx`: card footer `流转状态 <short>` uses compact `StatusSelect`.
  - `src/ui/workspace/create-item-dialog.tsx`: `初始状态`, `类型`, `负责人`, `优先级` use the 4 domain selectors.
  - `src/ui/item-detail/item-detail-editor.tsx`: active properties (`状态`, `负责人`, `类型`, `优先级`, single_select custom fields) + archived `恢复后状态` use the domain selectors.
  - `src/ui/item-detail/hierarchy-section.tsx`: upgrade parent-item search picker to `Combobox` with async search candidates.
  - `src/ui/my-tasks/my-tasks.tsx`: inline status selector and project filter use `StatusSelect` / `Select`.
- Keep native `<select>` in `/admin`, `/settings` workflow/template forms, `toolbar.tsx` grouping/sorting, and `saved-views.tsx`.
- Update `.selectOption(...)` calls ONLY for the upgraded surfaces in `tests/e2e/{table,release,p2-pages-style,p3-phase-a,p3-phase-b,p3-phase-c}.spec.ts` using `pickOption` from `tests/support/ui-helpers.ts`.

- [ ] **Step 5: Run unit tests, typecheck, and all affected E2E suites**

Run:
`npm run test:unit -- tests/unit/selectors.test.ts`  
`npm run typecheck`  
`npm run test:e2e -- tests/e2e/table.spec.ts tests/e2e/release.spec.ts tests/e2e/p2-pages-style.spec.ts tests/e2e/p3-phase-a.spec.ts tests/e2e/p3-phase-b.spec.ts tests/e2e/p3-phase-c.spec.ts tests/e2e/p4-phase-1.spec.ts`  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/ui/ tests/support/ui-helpers.ts tests/unit/selectors.test.ts tests/e2e/
git commit -m "feat(p5-b): upgrade core workspace selects to StatusSelect, PrioritySelect, ItemTypeSelect, and MemberCombobox"
```

---

### Task 5: `@dnd-kit/sortable` 拖拽排序与原子批量重排接口 + 阶段 B 全量验收

**Files:**

- Create: `src/ui/workspace/sortable-list.tsx`
- Modify: `package.json`, `src/server/work-items/{comments,settings,custom-fields}.ts`, `src/ui/item-detail/collaboration-actions.ts`, `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/settings/custom-field-actions.ts`, `src/ui/item-detail/checklist-section.tsx`, `src/ui/board/status-manager-dialog.tsx`, `src/ui/table/toolbar.tsx`, `src/ui/settings/custom-fields-panel.tsx`, `tests/integration/{comments-checklists,work-items,custom-fields}.test.ts`, `tests/e2e/{p3-phase-a,p3-phase-b}.spec.ts`
- Test: `tests/integration/{comments-checklists,work-items,custom-fields}.test.ts`, `tests/e2e/{p3-phase-a,p3-phase-b,p3-phase-c,a11y}.spec.ts` + 全量 CI 门禁

**Interfaces:**

- Consumes: `@dnd-kit/core`, `@dnd-kit/sortable` (`SortableContext`, `useSortable`, `verticalListSortingStrategy`, `sortableKeyboardCoordinates`, `arrayMove`), `@dnd-kit/utilities` (`CSS`), `transaction`, `lockProject`, `requireProject`, `DomainError`
- Produces:
  - `reorderChecklists(actor: Actor, projectId: Id, itemId: Id, orderedIds: readonly Id[]): Promise<WorkItemChecklistItem[]>` (`src/server/work-items/comments.ts`) + `reorderChecklistsAction` (`src/ui/item-detail/collaboration-actions.ts`)
  - `reorderStatuses(actor: Actor, projectId: Id, orderedIds: readonly Id[]): Promise<Status[]>` (`src/server/work-items/settings.ts`) + `{ kind: 'reorder-all'; orderedIds: Id[] }` variant on `ManageProjectStatusInput` (`src/app/projects/[projectId]/actions.ts`)
  - `reorderCustomFields(actor: Actor, projectId: Id, orderedIds: readonly Id[]): Promise<CustomFieldDef[]>` (`src/server/work-items/custom-fields.ts`) + `reorderCustomFieldsAction` (`src/app/projects/[projectId]/settings/custom-field-actions.ts`)
  - `<SortableList items={T[]} getId={(item: T) => string} onReorder={(orderedIds: string[]) => void} disabled?: boolean>` & `<SortableRow id={string} handleLabel={string}>` (`src/ui/workspace/sortable-list.tsx`)

- [ ] **Step 1: Write failing integration tests for atomic batch reorder & invalid permutation rejection (Review Focus #5)**

- In `tests/integration/comments-checklists.test.ts`: add `reorders_checklists_atomically_and_rejects_invalid_permutation` (verifies reordering `[c3, c1, c2]` persists positions `0, 1, 2`; rejects duplicates, missing IDs, foreign item checklist IDs, and archived items).
- In `tests/integration/work-items.test.ts`: add `reorders_statuses_atomically_and_rejects_non_admin_or_partial_list`.
- In `tests/integration/custom-fields.test.ts`: add `reorders_custom_fields_atomically_and_rejects_invalid_permutation`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/comments-checklists.test.ts tests/integration/work-items.test.ts tests/integration/custom-fields.test.ts`  
Expected: FAIL (batch reorder functions not defined).

- [ ] **Step 3: Install `@dnd-kit/sortable` + `@dnd-kit/utilities`, implement atomic reorder commands and `<SortableList>`**

- Install `@dnd-kit/sortable` and `@dnd-kit/utilities`.
- Implement `reorderChecklists`, `reorderStatuses`, `reorderCustomFields` inside `transaction` + `lockProject`, asserting `orderedIds.length === existingIds.length` and `new Set(orderedIds).size === existingIds.length` and every ID belongs to the target entity, updating `position` sequentially (handling unique index on `position` cleanly via two-step offset or deferred update if a unique constraint exists—check `db/migrations/001`–`008` before writing SQL!). Keep existing single-step `reorder*` functions intact.
- Wire server actions in `collaboration-actions.ts`, `actions.ts`, and `custom-field-actions.ts`.
- Create `src/ui/workspace/sortable-list.tsx` using `PointerSensor` (`distance: 5`) + `KeyboardSensor` (`coordinateGetter: sortableKeyboardCoordinates`), `GripVertical` drag handle with `aria-label={handleLabel}` (e.g. `拖动排序 <名称>`), and optimistic list preview while pending.
- Replace 「上移 / 下移」 buttons in:
  1. `src/ui/item-detail/checklist-section.tsx` (matching `.stitch/designs/p5-item-sheet-markdown.png`)
  2. `src/ui/board/status-manager-dialog.tsx`
  3. `src/ui/table/toolbar.tsx` (columns order popover)
  4. `src/ui/settings/custom-fields-panel.tsx`
- Update the 2 E2E reorder assertions in `tests/e2e/p3-phase-b.spec.ts:98` and `tests/e2e/p3-phase-a.spec.ts:185` to verify reordering via `KeyboardSensor` (`focus` handle → `Space` → `ArrowUp` → `Space`) or pointer drag, and assert persistence after page reload.

- [ ] **Step 4: Run integration tests and full Phase B CI gate**

Run:
`npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`  
Expected: All unit, integration, all 14 E2E suites (including `a11y.spec.ts`), lint, typecheck, and `next build` PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/ tests/
git commit -m "feat(p5-b): add @dnd-kit/sortable drag-and-drop ordering with atomic reorder actions"
```
