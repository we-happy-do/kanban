# 工作台表格工具栏原地替换批量操作栏与防跳动检查 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将表格批量操作栏改为在 `.ws-toolbar` 内原地互斥替换常规工具栏，并在 Playwright E2E 中新增覆盖 1080P（`1920×1080`）与 800P（`1280×800`）双桌面视口的表格防纵向跳动检查项。

**Architecture:** 由 `TableWorkspaceShell` 将有效选中态（`hasBulkSelection`）同步传递给 `TableToolbar` 与 `WorkTable`；当存在选中项且非只读/非归档态时，`.ws-toolbar` 切换为浅蓝高亮态并用 `bulkSlot` 原地替换常规工具栏内容（单选顶层项时右侧保留 `新建子任务`），保持单行等高（`min-h-[60px]`）从而零布局抖动。防跳动门禁通过 Playwright 真实渲染前后 `boundingBox().y` 差值断言（容差 ≤ 1px）落盘到 `tests/e2e/table.spec.ts`，纳入 `npm run verify` 与 CI。

**Tech Stack:** Next.js App Router, React 19, TypeScript, Tailwind CSS v4 (`--ws-*` tokens), Playwright E2E

**Spec:** `docs/superpowers/specs/2026-12-11-toolbar-contextual-bulk-bar-design.md`

## Global Constraints

- 桌面端双视口为核心保障口径：`1920×1080`（1080P）与 `1280×800`（800P）；不需要专门支持手机窄屏。
- 遵循 6 层单向依赖与 CSS 守卫（`src/ui/` 不新增违规内联样式、不触发 `ratchet-baseline.json` 退化）。
- UI 文案使用中文，使用既有 `--ws-*` 语义令牌。
- 涉 UI 改动提 PR 前须产出双视口截图并视觉巡检（`npm run verify:evidence`）。

## Review Focus

- **勾选后立刻按 `Esc`**：焦点停留在行复选框 `<input type="checkbox">` 上时，`WorkTable` 的全局 `Escape` 监听不能因 `el.tagName === 'INPUT'` 被错误拦截，必须能正常清空选择并恢复工具栏。
- **1280×800 携带自定义字段标签按钮时的单行宽度**：项目存在可批量改标签的自定义字段、且单选 1 条顶层项同时显示 `新建子任务` 时，批量栏在 `1280×800` 下仍必须保持单行不折行、不顶表格。
- **只读或归档视图下**：表格不可批量操作，`hasBulkSelection` 始终为 `false`，常规工具栏不会被意外隐藏。
- **切换筛选/搜索后**：`TableWorkspaceShell` 基于 `href` 重置选中态，工具栏应立刻恢复常规态且不残留空白槽位。
- **表头全选 / 取消全选及 Popover 开关**：操作前后表格顶边与首行 `y` 坐标位移 ≤ 1px。

---

### Task 1: 工具栏原地替换与 `Esc` 复选框焦点修复

**Files:**

- Modify: `src/ui/table/table-workspace-shell.tsx:52-110`
- Modify: `src/ui/table/toolbar.tsx:51-80,207-215,730-750`
- Modify: `src/ui/table/bulk-action-bar.tsx:27-118`
- Modify: `src/ui/table/work-table.tsx:222-240`

**Interfaces:**

- Produces (`TableToolbarProps`): 新增可选属性 `bulkSelectionActive?: boolean`（默认 `false`）。
- Consumes (`TableWorkspaceShell`): 计算 `bulkSelectionActive = !toolbarProps.readOnly && !toolbarProps.archived && selected.length > 0` 并传给 `TableToolbar`。
- Produces (`BulkActionBar`): 当 `slot` 存在时作为整行工具栏内容渲染（`w-full justify-between` 或配合右侧 `CreateItemDialog` 紧凑单行排布，去掉左侧 `border-l pl-3` 分隔线，采用与常规工具栏一致的控件高度）。

- [ ] **Step 1: 在 `TableWorkspaceShell` 中计算并传递 `bulkSelectionActive`**

在 `src/ui/table/table-workspace-shell.tsx` 中新增 `const bulkSelectionActive = !toolbarProps.readOnly && !toolbarProps.archived && selected.length > 0;`，并传入 `<TableToolbar ... bulkSelectionActive={bulkSelectionActive} />`。

- [ ] **Step 2: 改造 `TableToolbar` 支持原地互斥替换与等高样式**

在 `src/ui/table/toolbar.tsx` 中：

1. `TableToolbarProps` 增加 `bulkSelectionActive?: boolean`。
2. `.ws-toolbar` 容器固定 `min-h-[60px]`，在 `bulkSelectionActive` 为 `true` 时切换为浅蓝高亮容器样式（`border-[var(--ws-status-started-border)] bg-[var(--ws-primary-soft)]`），否则保持默认 `border-border bg-card`。
3. `<div ref={bulkSlotRef} className={bulkSelectionActive ? 'flex min-w-0 flex-1 items-center' : 'hidden'} />` 保持常驻挂载（避免切换瞬间 `slot` 为 `null` 触发底部浮层闪现）。
4. 当 `bulkSelectionActive` 为 `true` 时：
   - 隐藏常规左侧（视图/搜索/快捷筛选/筛选/分组/排序/更多）与密度切换；
   - 若 `canCreate && selectedParent`，在右侧保留 `<CreateItemDialog ... defaultParent={selectedParent} />`。
5. 当 `bulkSelectionActive` 为 `false` 时，保持常规单行工具栏渲染。

- [ ] **Step 3: 调整 `BulkActionBar` 内嵌态为整行单排布局**

在 `src/ui/table/bulk-action-bar.tsx` 中：

1. 当 `slot` 存在时，去掉原 `border-l border-[var(--ws-border)] pl-3`，改为 `w-full items-center justify-between gap-2`（或 `flex-nowrap` 在 `xl`/桌面端不折行，`gap-1.5` 保证 1280px 下即使含 `批量改标签` 与 `新建子任务` 也能轻松单行容纳）。
2. 左侧组放 `已选 N 项`（蓝色徽章风格，参考 Stitch 方案 A）、`批量改状态`、`批量改负责人`、`批量改优先级`、`批量改标签`、`批量编辑…`、`迁移…`、`批量归档`；右侧组放 `取消选择`（带 `Esc` 键盘提示或简洁按钮文案，保持 `getByRole('button', { name: '取消选择' })` 可访问名称不变）。
3. 保持 `h-9`（36px）与常规工具栏一致，确保 `.ws-toolbar` 切换前后高度完全一致。

- [ ] **Step 4: 修复 `WorkTable` 的 `Escape` 监听对复选框焦点的误拦截**

在 `src/ui/table/work-table.tsx:222-240` 中，将 `el.tagName === 'INPUT'` 细化为：仅当 `el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio'` 时忽略 `Escape`，使勾选复选框后直接按 `Esc` 可立即取消选择。

- [ ] **Step 5: 运行静态检查与单元测试**

Run: `npm run check`
Expected: `format:check`, `lint`, `typecheck`, `test:unit` 全部 PASS（0 error）。

---

### Task 2: 新增 1080P 与 800P 双桌面视口“表格防跳动”自动化 E2E 检查

**Files:**

- Modify: `tests/e2e/table.spec.ts:299-380`

**Interfaces:**

- Produces (`tests/e2e/table.spec.ts`): 局部辅助函数 `expectTableStableY(page: Page, action: () => Promise<void>, tolerancePx?: number): Promise<void>`，读取 `table` 与首条数据行 `tbody tr` 的 `boundingBox().y`，执行 `action()` 后断言两者垂直位移均 `<= tolerancePx`（默认 `1`）。

- [ ] **Step 1: 编写覆盖 1080P（`1920×1080`）与 800P（`1280×800`）的防跳动 E2E 用例**

在 `tests/e2e/table.spec.ts` 中新增测试用例 `table layout stays vertically stable across toolbar and selection interactions at 1080p and 800p`：

- 准备包含自定义单选字段（触发 `批量改标签` 按钮，测最宽组合）与多条工作项的项目；
- 循环遍历 `[{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]` 两个视口：
  1. 校验未选中时工具栏单行（`.ws-toolbar` 高度 `< 68`）；
  2. `expectTableStableY`：勾选第 1 行（同时触发 `新建子任务` + 全部批量控件，验证批量栏单行且表格 0 跳动）；
  3. `expectTableStableY`：再勾选第 2 行；
  4. `expectTableStableY`：点击 `取消选择` 恢复常规工具栏；
  5. `expectTableStableY`：勾选第 1 行后直接按 `Escape` 取消选择；
  6. `expectTableStableY`：点击表头全选 → 取消全选；
  7. `expectTableStableY`：打开并关闭工具栏 `筛选` / `分组` / `排序` Popover；
  8. `expectTableStableY`：点击首行单元格内联状态下拉并按 `Escape` 关闭。

- [ ] **Step 2: 运行定向 E2E 测试验证通过**

Run:

```bash
docker compose -f compose.dev.yaml up -d --wait postgres-test
set -a; . ./.env.example; set +a
npm run test:e2e -- tests/e2e/table.spec.ts
```

Expected: `tests/e2e/table.spec.ts` 全部用例 PASS，含新旧批量选择、单选建子任务及 1080P/800P 防跳动用例。

- [ ] **Step 3: 全量检查与 UI 截图巡检**

Run:

```bash
npm run check
npm run verify:evidence -- --screenshots-only --routes project-table
```

Expected: `npm run check` 全绿，且视觉巡检截图确认桌面端工具栏与表格排版无异常。
