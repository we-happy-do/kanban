# Table, Item Detail & Project Settings Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the Project Table View, Work Item Detail Drawer/Page, and Project Settings Page with a modern Linear/Plane-inspired light aesthetic, generous click targets, a 3-tier Display Density switcher (`紧凑 / 舒适 / 宽松`), and sticky left-sidebar anchor navigation for settings.

**Architecture:** Map the Stitch `Modern Calm Workspace` tokens into existing `--ws-*` CSS variables and `[data-density]` custom properties in `globals.css` (avoiding legacy CSS line-count ratchet growth), add a client-side `TableWorkspaceShell` + `DensitySwitcher` persisted in `localStorage`, enable full-row click-to-open-drawer in `WorkTable`, widen and polish `ItemDetailDrawer` / `ItemDetailEditor`, and wrap `SettingsPage` in a sticky Scroll-Spy `SettingsNavShell` that keeps all sections mounted for 100% E2E and Server Action redirect compatibility.

**Tech Stack:** Next.js App Router (React 19, TypeScript), Tailwind CSS v4, Lucide Icons, Vitest / Node test runner, Playwright E2E.

**Spec:** `docs/superpowers/specs/2026-12-10-table-detail-settings-redesign-design.md`

## Global Constraints

- **6-layer unidirectional DAG:** New UI modules live in `src/ui/`, import `src/server/*` with `import type` only, zero runtime cycles.
- **Ratchet baselines (`tests/arch/ratchet-baseline.json`):**
  - `src/ui/workspace/workspace.css` ≤ 1026 lines
  - `src/ui/table/table.css` ≤ 711 lines
  - `src/ui/item-detail/item-detail.css` ≤ 1076 lines
  - `src/ui/management/management.css` ≤ 457 lines
  - `src/ui/table/work-table.tsx` ≤ 999 lines
  - `src/ui/item-detail/item-detail-editor.tsx` ≤ 891 lines
  - `src/ui/table/toolbar.tsx` ≤ 802 lines
  - All new source files ≤ 500 lines; zero new inline `style={...}` props; zero banned packages.
- **No backend / schema / API changes:** Zero changes to `db/migrations/`, Server Action signatures, or `/api/v1/*` & `/api/mcp`.
- **Chinese UI (`lang="zh-CN"`)** and full compatibility with existing ARIA roles/labels and Playwright strict-mode locators.
- **Check gate:** Run `npm run check` (`format:check` + `lint` + `typecheck` + `test:unit`) on every task; never run bare `tsc`.

## Review Focus

1. **Corrupted or unavailable `localStorage` (`kanban:table-density`)**: Private browsing, quota/security errors, or arbitrary stored strings must safely fall back to `'comfortable'` without throwing or causing SSR hydration mismatches.
2. **Full-row click vs. interactive cell controls in `WorkTable`**: Clicking checkboxes, status/type/priority/assignee popovers, date pickers, inline title edit inputs/buttons, tree expand toggles, or active text selection must NOT accidentally open the detail drawer.
3. **Drawer archive & active-children warning compatibility**: `ItemDetailDrawer` must preserve a single `归档工作项` button and `role="note"` active-children warning inside `ItemDetailEditor` without duplicate buttons breaking strict E2E locators.
4. **Settings form redirects & `?statusType=` deep-link**: Submitting any form in `/projects/[projectId]/settings` or navigating with `?statusType=task` must keep all panels mounted and auto-scroll/highlight the Statuses section when `statusType` is present.
5. **Narrow viewport (`< 900px`) & frozen title column**: Settings left nav must collapse cleanly into a horizontal scrollable bar on small viewports, and `.work-table-pinned` must keep opaque surface background and clean alignment across all three density tiers.

---

### Task 1: Modern Calm Tokens, Density CSS Variables & Pure Table Density / Row-Click Helpers

**Files:**

- Create: `src/ui/table/table-density.ts`
- Modify: `src/ui/workspace/workspace.css:1-36`
- Modify: `src/app/globals.css:16-43` (and add `[data-density]` variable block)
- Test: `tests/unit/table-density.test.ts`

**Interfaces:**

- Consumes: None
- Produces (`src/ui/table/table-density.ts`):
  - `export type TableDensity = 'compact' | 'comfortable' | 'spacious';`
  - `export const TABLE_DENSITY_STORAGE_KEY = 'kanban:table-density';`
  - `export const DEFAULT_TABLE_DENSITY: TableDensity = 'comfortable';`
  - `export const TABLE_DENSITY_OPTIONS: readonly { value: TableDensity; label: string }[];`
  - `export function parseTableDensity(raw: unknown): TableDensity;`
  - `export function readStoredTableDensity(storage?: Pick<Storage, 'getItem'> | null): TableDensity;`
  - `export function writeStoredTableDensity(density: TableDensity, storage?: Pick<Storage, 'setItem'> | null): void;`
  - `export function shouldIgnoreRowClick(target: EventTarget | null, hasTextSelection?: boolean): boolean;`

- [ ] **Step 1: Write the failing unit tests in `tests/unit/table-density.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TABLE_DENSITY,
  TABLE_DENSITY_OPTIONS,
  TABLE_DENSITY_STORAGE_KEY,
  parseTableDensity,
  readStoredTableDensity,
  shouldIgnoreRowClick,
  writeStoredTableDensity,
} from '@/ui/table/table-density';

describe('table-density helpers', () => {
  it('defaults to comfortable and parses valid densities', () => {
    expect(DEFAULT_TABLE_DENSITY).toBe('comfortable');
    expect(TABLE_DENSITY_OPTIONS.map((o) => o.value)).toEqual(['compact', 'comfortable', 'spacious']);
    expect(parseTableDensity('compact')).toBe('compact');
    expect(parseTableDensity('spacious')).toBe('spacious');
    expect(parseTableDensity('invalid')).toBe('comfortable');
    expect(parseTableDensity(null)).toBe('comfortable');
  });

  it('handles storage reads/writes and throwing storage safely', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    expect(readStoredTableDensity(storage)).toBe('comfortable');
    writeStoredTableDensity('spacious', storage);
    expect(map.get(TABLE_DENSITY_STORAGE_KEY)).toBe('spacious');
    expect(readStoredTableDensity(storage)).toBe('spacious');

    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readStoredTableDensity(throwing)).toBe('comfortable');
    expect(() => writeStoredTableDensity('compact', throwing)).not.toThrow();
  });

  it('ignores row clicks on interactive descendants, ignored markers, or text selection', () => {
    const makeEl = (matched: string | null) =>
      ({
        closest: (selector: string) => (matched && selector.includes(matched) ? {} : null),
      }) as unknown as EventTarget;

    expect(shouldIgnoreRowClick(makeEl('button'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('a'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('input'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[role="combobox"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[data-row-click-ignore]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl(null), true)).toBe(true);
    expect(shouldIgnoreRowClick(makeEl(null), false)).toBe(false);
  });
});
```

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/table-density.test.ts`
Expected: FAIL because `@/ui/table/table-density` does not exist yet.

- [ ] **Step 3: Implement `src/ui/table/table-density.ts`, update `--ws-*` tokens in `src/ui/workspace/workspace.css`, and add `[data-density]` custom properties in `src/app/globals.css`**

- `src/ui/table/table-density.ts`:
  - Implement all exported constants and pure functions listed in `Interfaces`.
  - `shouldIgnoreRowClick` checks `hasTextSelection`, guards `target` having a `closest` method (works in both browser DOM and unit tests), and returns `true` when matching `button, a, input, select, textarea, label, [role="button"], [role="combobox"], [role="listbox"], [role="option"], [data-row-click-ignore]`.
- `src/ui/workspace/workspace.css:1-36`:
  - Update in-place (zero added lines): `--ws-bg: #f8fafc`, `--ws-border: #e5e7eb`, `--ws-radius-sm: 8px`, `--ws-radius-md: 10px`, `--ws-radius-lg: 12px`.
- `src/app/globals.css`:
  - Sync `@theme inline` `--radius-sm: 8px`, `--radius-md: 10px`, `--radius-lg: 12px`.
  - Add `[data-density="compact"]`, `[data-density="comfortable"]`, and `[data-density="spacious"]` rules defining:
    - `--ws-density-row-height`: `40px` / `50px` / `60px`
    - `--ws-density-font-size`: `13px` / `14px` / `15px`
    - `--ws-density-cell-py`: `6px` / `10px` / `14px`
    - `--ws-density-cell-px`: `10px` / `12px` / `14px`
    - `--ws-density-control-h`: `28px` / `34px` / `38px`
    - `--ws-density-toggle-size`: `24px` / `28px` / `32px`

- [ ] **Step 4: Run unit tests and check gate**

Run: `npm run test:unit -- tests/unit/table-density.test.ts && npm run check`
Expected: PASS (all unit tests, architecture guards, CSS layers, lint, format, typecheck green).

- [ ] **Step 5: Commit**

```bash
git add src/ui/table/table-density.ts src/ui/workspace/workspace.css src/app/globals.css tests/unit/table-density.test.ts
git commit -m "feat(ui): add modern workspace tokens and table density helpers"
```

---

### Task 2: Density Switcher, Table Workspace Shell, Generous ProjectHeader & TableToolbar

**Files:**

- Create: `src/ui/table/density-switcher.tsx`
- Create: `src/ui/table/table-workspace-shell.tsx`
- Modify: `src/ui/workspace/project-header.tsx`
- Modify: `src/ui/table/toolbar.tsx`
- Modify: `src/app/projects/[projectId]/page.tsx:210-258`

**Interfaces:**

- Consumes: `TableDensity`, `DEFAULT_TABLE_DENSITY`, `TABLE_DENSITY_OPTIONS`, `readStoredTableDensity`, `writeStoredTableDensity` from `src/ui/table/table-density.ts`
- Produces:
  - `DensitySwitcher({ value, onChange }: { value: TableDensity; onChange: (next: TableDensity) => void })` in `src/ui/table/density-switcher.tsx`
  - `TableWorkspaceShell({ toolbarProps, tableProps }: { toolbarProps: Omit<TableToolbarProps, 'density' | 'onDensityChange'>; tableProps: WorkTableProps })` in `src/ui/table/table-workspace-shell.tsx`
  - Extended optional props on `TableToolbarProps`: `density?: TableDensity; onDensityChange?: (next: TableDensity) => void;`

- [ ] **Step 1: Create `src/ui/table/density-switcher.tsx`**

- Render a 3-segment button group (`role="group"`, `aria-label="显示密度"`) with buttons `紧凑`, `舒适`, `宽松` (`aria-pressed={active}`), `34–36px` tall tactile pills styled with Tailwind v4 classes matching the Stitch mockup (crisp active white/blue pill inside a subtle `#f1f5f9` segmented track).

- [ ] **Step 2: Create `src/ui/table/table-workspace-shell.tsx`**

- Client component managing `density` state initialized to `DEFAULT_TABLE_DENSITY` for SSR hydration safety, syncing once on mount via `useEffect` from `readStoredTableDensity(window.localStorage)`, and persisting changes via `writeStoredTableDensity(next, window.localStorage)`.
- Renders `<div className="flex flex-col gap-3" data-density={density}>` containing `<TableToolbar {...toolbarProps} density={density} onDensityChange={handleDensityChange} />` and `<WorkTable key={tableProps.href} {...tableProps} />`.

- [ ] **Step 3: Upgrade `ProjectHeader`, `TableToolbar`, and wire `TableWorkspaceShell` in `src/app/projects/[projectId]/page.tsx`**

- `src/ui/workspace/project-header.tsx`: Enlarge scope popover trigger (`min-h-[38px] px-3.5 text-sm`), view tab links (`min-h-[38px] px-3.5 text-sm`), and `项目设置` link (`min-h-[36px] px-3.5 text-sm`) via Tailwind classes while keeping all existing `aria-label` and `aria-current` attributes.
- `src/ui/table/toolbar.tsx` (keep ≤ 802 lines):
  - Upgrade search input height to `38px` (`h-[38px] text-sm`), filter/group/sort/more popover triggers and quick filter chips to `36px` (`min-h-[36px] text-[13.5px]`), and keep `+ 新建工作项` prominently styled (`min-h-[38px]`) on the right.
  - Render `<DensitySwitcher value={density} onChange={onDensityChange} />` next to the right-side controls when `density && onDensityChange` are provided.
- `src/app/projects/[projectId]/page.tsx:210-258`: Replace the sibling `<TableToolbar />` + `<WorkTable />` fragment with `<TableWorkspaceShell toolbarProps={...} tableProps={...} />`.

- [ ] **Step 4: Run check gate**

Run: `npm run check`
Expected: PASS (including `workspace-header.test.ts`, `architecture-guards.test.ts`, `css-layers.test.ts`, line ratchets).

- [ ] **Step 5: Commit**

```bash
git add src/ui/table/density-switcher.tsx src/ui/table/table-workspace-shell.tsx src/ui/workspace/project-header.tsx src/ui/table/toolbar.tsx src/app/projects/\[projectId\]/page.tsx
git commit -m "feat(ui): add 3-tier table density switcher and spacious toolbar/header"
```

---

### Task 3: Full-Row Clickable & Density-Responsive WorkTable

**Files:**

- Modify: `src/ui/table/table.css` (must stay ≤ 711 lines)
- Modify: `src/ui/table/work-table.tsx` (must stay ≤ 999 lines)

**Interfaces:**

- Consumes: `shouldIgnoreRowClick` from `src/ui/table/table-density.ts`, `--ws-density-*` CSS variables from `src/app/globals.css`
- Produces: Exported `type WorkTableProps` from `src/ui/table/work-table.tsx` (used by `TableWorkspaceShell`).

- [ ] **Step 1: Update `src/ui/table/table.css` to use `--ws-density-*` variables and generous hit targets**

- Replace fixed `font-size: 13px` and `padding: 6px 10px` on `.work-table` / `.work-table tbody td` with `font-size: var(--ws-density-font-size, 14px)`, `height: var(--ws-density-row-height, 50px)`, and `padding: var(--ws-density-cell-py, 10px) var(--ws-density-cell-px, 12px)`.
- Enlarge `.work-tree-toggle` to `width: var(--ws-density-toggle-size, 28px); height: var(--ws-density-toggle-size, 28px);`.
- Enlarge inline select/pill triggers (`.work-cell-select`, `.work-status-pill`, `.work-title-edit-btn`) to `min-height: var(--ws-density-control-h, 34px)` with clean pill borders and hover fill.
- Style `.work-table tbody tr[data-clickable-row="true"] { cursor: pointer; }` and ensure `.work-table-pinned` maintains opaque white/hover tint cleanly across all 3 density tiers without exceeding 711 lines.

- [ ] **Step 2: Wire full-row click and hover「打开详情 →」action in `src/ui/table/work-table.tsx`**

- Export `WorkTableProps`.
- On each work-item `<tr>` (when not currently inline-editing that row's title), add `data-clickable-row="true"` and an `onClick` handler:
  - Check `const hasSelection = typeof window !== 'undefined' && Boolean(window.getSelection()?.toString());`
  - If `shouldIgnoreRowClick(event.target, hasSelection)` return early.
  - Otherwise navigate to the existing drawer URL (`link(href, { item: row.id })`) via `router.push(..., { scroll: false })`.
- In the title cell view (`.work-title-view`), add a subtle hover-revealed `打开详情 →` pill link (using `opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100` on a `group` row) alongside an enlarged title-edit button (`h-8 w-8`), keeping total lines strictly `<= 999`.

- [ ] **Step 3: Run check gate**

Run: `npm run check`
Expected: PASS (line count of `work-table.tsx <= 999`, `table.css <= 711`, zero architecture/CSS violations).

- [ ] **Step 4: Commit**

```bash
git add src/ui/table/table.css src/ui/table/work-table.tsx
git commit -m "feat(ui): enable density-responsive rows and full-row click in work table"
```

---

### Task 4: Wide Modern Item Detail Drawer & Standalone Item Detail Page

**Files:**

- Modify: `src/ui/item-detail/item-detail-drawer.tsx`
- Modify: `src/ui/item-detail/item-detail-editor.tsx` (must stay ≤ 891 lines)
- Modify: `src/ui/item-detail/item-detail.css` (must stay ≤ 1076 lines)
- Modify: `src/app/projects/[projectId]/items/[itemId]/page.tsx`

**Interfaces:**

- Consumes: Existing `ItemDetailEditor` props (`mode: 'page' | 'drawer'`, `saveAction`, `archiveAction`, `onItemChange`)
- Produces: Unchanged public component signatures; widened drawer shell and modernized two-column detail editor.

- [ ] **Step 1: Upgrade `ItemDetailDrawer` shell & top bar (`src/ui/item-detail/item-detail-drawer.tsx`)**

- Widen `SheetContent` desktop panel to `w-[min(92vw,900px)] max-w-none rounded-l-xl border-l border-border bg-card shadow-2xl`.
- Enlarge top bar (`min-h-[56px] px-6`) with tactile key pill, type badge, version chip, `36px` tall `独立页打开` button, and `36×36px` close button (`aria-label="关闭"`). Do NOT add a duplicate `归档工作项` button in the top bar.

- [ ] **Step 2: Modernize `ItemDetailEditor` layout, controls & sticky drawer save bar (`src/ui/item-detail/item-detail-editor.tsx`, `src/ui/item-detail/item-detail.css`, `src/app/projects/[projectId]/items/[itemId]/page.tsx`)**

- Update `item-detail.css` in-place (strictly `<= 1076` lines):
  - Two-column grid: `grid-template-columns: minmax(0, 1.75fr) minmax(280px, 1fr)` (`~64% / 36%`) with `24px` gap on desktop.
  - Title input: `min-height: 46px; font-size: 20px–22px; font-weight: 600`.
  - Right properties panel: soft `#f8fafc` (`var(--ws-surface-subtle)`) card surface with generous `38–40px` interactive controls (`SelectTrigger`, `DatePicker`, `MemberCombobox`, inputs).
  - Checklist checkboxes enlarged to `20×20px` and child hierarchy rows to `min-height: 44px`.
  - Drawer mode footer action bar: `position: sticky; bottom: 0` elevated white bar with `38px` primary save button.
- Keep the single `归档工作项` card and active-children `<p role="note">` warning cleanly styled at the bottom of the right properties column.
- Upgrade standalone item page subbar (`src/app/projects/[projectId]/items/[itemId]/page.tsx`) to `56px` height with `36px` back button.

- [ ] **Step 3: Run check gate**

Run: `npm run check`
Expected: PASS (`item-detail-editor.tsx <= 891`, `item-detail.css <= 1076`, all tests green).

- [ ] **Step 4: Commit**

```bash
git add src/ui/item-detail/item-detail-drawer.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/item-detail/item-detail.css src/app/projects/\[projectId\]/items/\[itemId\]/page.tsx
git commit -m "feat(ui): redesign work item detail drawer and standalone page"
```

---

### Task 5: Project Settings Sticky Left Navigation Shell & Spacious Cards + E2E Verification

**Files:**

- Create: `src/ui/settings/settings-nav-shell.tsx`
- Modify: `src/app/projects/[projectId]/settings/page.tsx`
- Modify: `src/ui/management/management.css` (only if needed, strictly ≤ 457 lines; prefer Tailwind v4 classes in TSX)

**Interfaces:**

- Produces (`src/ui/settings/settings-nav-shell.tsx`):
  - `export type SettingsNavItem = { id: string; label: string; icon: 'general' | 'iterations' | 'statuses' | 'fields' | 'templates' | 'members' | 'tokens' | 'audit' | 'danger'; badge?: number; tone?: 'default' | 'danger'; href?: string };`
  - `export function SettingsNavShell({ items, initialSectionId, children }: { items: SettingsNavItem[]; initialSectionId?: string; children: ReactNode }): JSX.Element;`

- [ ] **Step 1: Create `src/ui/settings/settings-nav-shell.tsx`**

- Client component rendering a `max-w-[1160px] mx-auto` two-column grid on desktop (`lg:grid-cols-[240px_minmax(0,1fr)] gap-7`) and a sticky horizontal scrollable nav strip on `< 1024px`.
- Left sidebar (`lg:sticky lg:top-6 self-start`): renders `42px`-tall clickable nav buttons/links with Lucide icons, active soft-blue tint (`bg-[var(--ws-primary-soft)] text-[var(--ws-primary)] font-semibold`), optional count badge (for members), and a hairline divider before `tone === 'danger'` (`危险操作`).
- Uses `IntersectionObserver` to track the currently visible section ID (Scroll-Spy) and smooth-scrolls to `#<id>` on click; on initial mount, if `initialSectionId` is set (e.g. `settings-statuses` when `?statusType=` is present), highlights and scrolls to that section.
- Keeps all `children` mounted simultaneously so all existing E2E assertions and Server Action form redirects remain 100% intact.

- [ ] **Step 2: Wire `SettingsNavShell` and enlarge interactive spacing in `src/app/projects/[projectId]/settings/page.tsx`**

- Upgrade the top subbar (`min-h-[56px]`, `36px` back link).
- Wrap the settings sections in `<SettingsNavShell items={navItems} initialSectionId={selectedType ? 'settings-statuses' : undefined}>` and assign stable anchor IDs with `scroll-mt-20`:
  - `#settings-general` (基本信息)
  - `#settings-iterations` (迭代管理)
  - `#settings-statuses` (状态与工作流 — status list + type filter + workflow panel)
  - `#settings-members` (项目成员, `badge: activeMembersCount`)
  - `#project-custom-fields` (自定义字段 — preserve existing anchor ID!)
  - `#settings-templates` (工作项模板)
  - `只读 API 令牌` (nav link directly to `/projects/${projectId}/settings/tokens`)
  - `#settings-danger` (危险操作)
- Upgrade status rows (`min-h-[56px] py-3.5 px-4`), segmented type filter (`min-h-[38px]`), and action buttons (`min-h-[36px]`) using Tailwind utility classes so `management.css` stays strictly `<= 457` lines.

- [ ] **Step 3: Run full `npm run check` and targeted Playwright E2E regression tests**

Run: `npm run check`
Expected: PASS.

Start test DB and run targeted E2E suite for table, detail drawer, and settings:
Run: `docker compose -f compose.dev.yaml up -d --wait postgres-test`
Run: `set -a; . ./.env.example; set +a; npm run test:e2e -- tests/e2e/workspace-style.spec.ts tests/e2e/p2-pages-style.spec.ts tests/e2e/p3-phase-b.spec.ts tests/e2e/p3-phase-c.spec.ts`
Expected: All targeted E2E specs PASS with zero locator regressions.

- [ ] **Step 4: Commit**

```bash
git add src/ui/settings/settings-nav-shell.tsx src/app/projects/\[projectId\]/settings/page.tsx src/ui/management/management.css
git commit -m "feat(ui): redesign project settings with sticky left navigation and spacious cards"
```
