# P8 · 自定义标签补强、必填字段配置与表格效率升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver configurable required fields (both built-in and custom), 8-color tag pills with cross-view (`table` + `board`) empty/tag filtering and active filter pills, table multi-select inline editing, bulk custom-tag editing, and Leaf-First deduplicated table group/footer summaries across two verifiable vertical phases (Phase A & Phase B).

**Architecture:** Single lightweight migration (`015_required_fields.sql`) adds `projects.required_builtin_fields` and `custom_fields.required`, keeping `ProjectRef` zero-extra-query on all workspace pages. New pure domain helpers live in `src/shared/`, write-transaction validation and bulk custom-tag updates are isolated in `src/server/work-items/custom-field-mutations.ts`, and all new UI is split into Tailwind v4 components under `src/ui/` so no ratcheted source file or legacy CSS file grows beyond baseline.

**Tech Stack:** Next.js 16 (App Router, Server Actions), React 19, TypeScript 5.9, PostgreSQL (`pg`, `node-pg-migrate`), Zod 4, Tailwind CSS v4, `@base-ui/react` (`shadcn/ui`), Vitest (unit + integration), Playwright (E2E).

**Spec:** `docs/superpowers/specs/2026-12-10-p8-custom-fields-table-enhancement-design.md`

## Global Constraints

- **Runtime & Toolchain:** Node 24 (`engines.node: 24.x`); run `npm run check` (`format:check` + `lint` + `typecheck` + `test:unit`) instead of bare `tsc`.
- **6-Layer Unidirectional DAG:** `lib / shared ← components/ui ← server ← actions ← ui ← app` with zero runtime cycles; `src/shared/` has zero framework/`pg` imports; `src/server/` has zero `next/*` or `react` imports; `src/ui/` imports `server` via `import type` only.
- **Database Migrations:** `db/migrations/001..014` are strictly read-only; `015_required_fields.sql` must include `-- Up Migration` and `-- Down Migration` and register its SHA-256 in `tests/arch/ratchet-baseline.json`.
- **Ratchet Baselines:** Zero added lines in all 10 `@layer legacy` CSS files (`legacyCssMaxLines`); every new source file `<= 500` lines; existing ratcheted files (`work-table.tsx <= 999`, `toolbar.tsx <= 802`, `custom-fields-panel.tsx <= 508`, `queries.ts <= 507`) must not exceed their baselines.
- **Query Budgets:** `tests/integration/query-budgets.test.ts` must pass with `queryTable <= 9` and `queryBoard <= 11`.
- **API / MCP Privacy & Compatibility:** `/api/v1/*` and `/api/mcp` remain read-only, backward-compatible, and never expose emails, login names, descriptions, or credentials (`list_projects` continues projecting only `{ id, code, name, archivedAt, url }`).
- **Audit Purity:** Custom field edits and bulk custom-tag updates never append `work_item_events` and never alter `statuses.category` (`unstarted | started | completed`).
- **UI & Responsive:** All user-facing copy in Simplified Chinese (`lang="zh-CN"`); reuse `--ws-*` and `--ws-status-*` tokens; zero horizontal overflow (`scrollWidth <= innerWidth`) at both `1280×800` and `390×844`.
- **Integration/E2E Prerequisites:** Start `docker compose -f compose.dev.yaml up -d --wait postgres-test` and load `set -a; . ./.env.example; set +a`; stop `npm run dev` before E2E.

## Review Focus

1. **Zero vs. empty for required numeric fields & keyboard clearing:** Setting `estimateDays = 0` or a required `number` custom field to `0` must be accepted as non-empty, whereas clearing to `null` / `''` (including via keyboard Backspace + blur) must be rejected and rolled back without mutating the item. _(Pinned in Tasks 3 & 6)_
2. **Soft-disabled option on historical items under required constraint:** An existing item holding a now soft-disabled option in a required `single_select` / `multi_select` field must pass detail full save (`enforceRequired: true`) without forcing reassignment; in multi-select inline edit, unchecking all options (`[]`) must be blocked while removing only the disabled option when another enabled option remains must succeed. _(Pinned in Tasks 3 & 10)_
3. **Empty-value (`__empty__`) filter parity across views & CSV:** Filtering a select field by `['__empty__', optionId]` must match items with no row in `work_item_field_values` OR matching `optionId` (OR within same field, AND across fields), producing identical item sets in `queryTable`, `queryBoard`, and `exportTableCsv`. _(Pinned in Task 4)_
4. **Atomic rollback on version conflict or forbidden clear in bulk updates:** In `bulkUpdateItems`, if any item has a stale `version`, or if `'assignee'` is required and `assigneeId: null` is sent, or if a required custom field receives `mode: 'clear'`, the entire batch must roll back with zero DB updates and zero `work_item_events`. _(Pinned in Tasks 3 & 8)_
5. **Cross-page flat table summary & cross-group Leaf-First deduplication:** When a flat table spans > 50 rows across pages, page 1 and page 2 must return the identical full-scope `summary`; when a parent and its child both match the filter (across pages in flat mode or across different groups in grouped mode), `estimateDaysSum` must exclude the parent's `estimateDays` once (`dedupedParentCount = 1`) while staying within `queryTable <= 9`. _(Pinned in Task 9)_

---

## File Structure

### New Files

- `db/migrations/015_required_fields.sql` — Adds `projects.required_builtin_fields` and `custom_fields.required`.
- `src/shared/custom-field-bulk.ts` — Zod schema (`bulkCustomFieldOperationSchema`) and pure next-value calculator (`computeNextCustomFieldValue`) for bulk custom-tag updates.
- `src/shared/table-summary.ts` — `TableSummary` type and pure Leaf-First `computeRowGroupSummary(rows)` helper.
- `src/server/work-items/custom-field-mutations.ts` — In-tx helpers for combined built-in + custom required validation, anti-clearing checks, parent required-custom-field inheritance, and batched bulk custom-tag persistence.
- `src/server/views/table-summary.ts` — Single-CTE SQL query `queryTableSummaryInScope` for flat-table full-scope counts & Leaf-First deduplicated estimate-day totals.
- `src/ui/settings/custom-field-editor-row.tsx` — Extracted per-field editor row (with `必填` checkbox) and compact `RequiredBuiltinFieldsStrip` (keeps `custom-fields-panel.tsx <= 508` lines).
- `src/ui/workspace/custom-field-tag.tsx` — Shared 8-color tag pill (`CustomFieldTag`) and color dot (`CustomFieldDot`) using `data-status-color` + `--ws-status-*` CSS variables.
- `src/ui/workspace/active-filter-bar.tsx` — Shared removable active-filter pills strip for table & board toolbars.
- `src/ui/workspace/create-item-custom-fields.tsx` — Custom field inputs section embedded in `CreateItemDialog`.
- `src/ui/table/multi-select-cell.tsx` — Table inline Base UI `Popover` editor for `multi_select` custom fields.
- `src/ui/table/bulk-custom-field-popover.tsx` — Table bulk action bar popover (`批量改标签`) for `single_select` / `multi_select` bulk operations.
- `src/ui/table/table-summary-row.tsx` — Group `<summary>` subtotal badge, flat `<tfoot>` summary row, and grouped grand-total bar.
- `tests/unit/p8-required-summary.test.ts` — Unit tests for required field helpers, bulk calculation, empty filter config, and Leaf-First summary math.
- `tests/integration/p8-required-fields.test.ts` — Integration tests for migration `015`, required field config/clone, create/edit/subtask/bulk enforcement, `__empty__` filtering, and flat/grouped summaries.
- `tests/e2e/p8-phase-a.spec.ts` — E2E suite for Phase A (required settings, dialog & quick-create fallback, 8-color tags, board filtering, active filter pills, click-to-filter, 1280/390 overflow).
- `tests/e2e/p8-phase-b.spec.ts` — E2E suite for Phase B (multi-select inline edit, bulk custom-tag update, group & flat footer summaries, 1280/390 overflow).

### Modified Files

- `tests/arch/ratchet-baseline.json` — Register `015_required_fields.sql` SHA-256.
- `src/shared/work-item-types.ts` — Add `builtinRequiredFieldKeys`, `BuiltinRequiredFieldKey`, `builtinRequiredFieldSchema`, `builtinRequiredFieldLabels`, `CustomFieldDef.required`, `isCustomFieldValueEmpty`, `getMissingBuiltinRequiredFields`.
- `src/shared/view-config.ts` & `src/shared/workspace-model.ts` — Allow `CUSTOM_FIELD_EMPTY_FILTER` (`'__empty__'`) in `filtersSchema.customFields` and `resolveEffectiveViewConfig`.
- `src/server/projects/access.ts` — Include `requiredBuiltinFields` in `ProjectRef` & `projectColumns`.
- `src/server/projects/clone.ts` — Copy `projects.required_builtin_fields` and `custom_fields.required` when `cloneCustomFields` is enabled.
- `src/server/work-items/custom-fields.ts` — Read/write `required`, enforce >= 1 enabled option invariant, reset `required=false` on disable, add `saveRequiredBuiltinFields`, expose internal `listCustomFieldsRaw` / `loadItemFieldValuesRaw`.
- `src/server/work-items/types.ts` — Extend `createItemSchema` with `customFields?: CustomFieldPatch`.
- `src/server/work-items/commands.ts` — Wire required validation + subtask inheritance into `createItem`, anti-clear + `enforceRequired` into `editItem`, and required-assignee guard + `kind: 'custom_field'` into `bulkUpdateItems`.
- `src/server/work-items/hierarchy.ts` — Expose internal `loadHierarchySummariesRaw` (skipping redundant `requireProject` when called by `queryTable`).
- `src/server/views/queries.ts` — Support `'__empty__'` in `matchingSql`, deduplicate auth in `queryTable`, attach `summary` to `RowGroup` and `TableResult`.
- `src/actions/project-custom-fields.ts` — Add `required?: boolean` to `SaveCustomFieldInput` and export `saveRequiredBuiltinFieldsAction`.
- `src/actions/project.ts` — Extend `CreateItemInlineInput` with `customFields` & `parentId`; pass `{ enforceRequired: true }` from `saveItemInlineAction` except parent-only edits.
- `src/actions/table.ts` — Accept `custom_field` bulk operation variant via shared `bulkUpdateOperationSchema`.
- `src/app/projects/[projectId]/settings/page.tsx` & `src/ui/settings/custom-fields-panel.tsx` — Pass `project.requiredBuiltinFields` and render required config UI.
- `src/app/projects/[projectId]/page.tsx` — Pass `customFields` and `itemTemplates` where needed to `WorkTable` / `Board` / `CreateItemDialog`.
- `src/ui/workspace/create-item-dialog.tsx` — Render required `*` indicators, `CreateItemCustomFields`, validation, and controlled prefill props (`open`, `onOpenChange`, `initialDraft`, `hideTrigger`).
- `src/ui/item-detail/item-detail-editor.tsx` & `src/ui/item-detail/hierarchy-section.tsx` — Required `*` marks, full-form required check, and subtask quick-create fallback dialog when built-in fields are required.
- `src/ui/board/board-helpers.ts`, `src/ui/board/board-toolbar.tsx`, `src/ui/board/board.tsx` — 8-color tag chips, board custom-field filters (pinned first + `未填写`), `ActiveFilterBar`, click-to-filter tags, quick-create dialog fallback.
- `src/ui/table/toolbar.tsx` & `src/ui/table/work-table.tsx` — Pinned custom-field filters + `未填写`, `ActiveFilterBar`, 8-color `single_select` trigger/options, anti-clear required inline controls, quick-create dialog fallback, `MultiSelectCell`, `BulkCustomFieldPopover`, and `TableSummaryRow` / `TableSummaryFooter` / `GroupedSummaryBar`.

---

## Phase A · 必填字段配置、标签 8 色展示与跨视图过滤闭环

### Task 1: Migration `015_required_fields.sql`, Shared Contracts & `ProjectRef`

**Files:**

- Create: `db/migrations/015_required_fields.sql`
- Modify: `tests/arch/ratchet-baseline.json:2-18`
- Modify: `src/shared/work-item-types.ts:14-40`
- Modify: `src/shared/view-config.ts:49-60,183-197`
- Modify: `src/server/projects/access.ts:19-33`
- Test: `tests/unit/p8-required-summary.test.ts`

**Interfaces:**

- Consumes: Existing `idSchema`, `statusColorSchema`, `WorkItemFields` in `src/shared/contracts.ts` & `src/shared/work-item-types.ts`.
- Produces:
  - `builtinRequiredFieldKeys = ['assignee', 'startDate', 'dueDate', 'estimateDays', 'description'] as const`
  - `type BuiltinRequiredFieldKey = (typeof builtinRequiredFieldKeys)[number]`
  - `builtinRequiredFieldSchema: z.ZodEnum<typeof builtinRequiredFieldKeys>`
  - `builtinRequiredFieldLabels: Record<BuiltinRequiredFieldKey, string>` (`负责人`, `计划开始`, `截止日期`, `预估人天`, `描述`)
  - `CustomFieldDef.required: boolean`
  - `isCustomFieldValueEmpty(fieldType: CustomFieldType, value: CustomFieldValue | null | undefined): boolean`
  - `getMissingBuiltinRequiredFields(required: readonly BuiltinRequiredFieldKey[], fields: Pick<WorkItemFields, 'assigneeId' | 'startDate' | 'dueDate' | 'estimateDays' | 'description'>): BuiltinRequiredFieldKey[]`
  - `CUSTOM_FIELD_EMPTY_FILTER = '__empty__' as const`
  - `type CustomFieldFilterValue = Id | typeof CUSTOM_FIELD_EMPTY_FILTER`
  - `ProjectRef.requiredBuiltinFields: BuiltinRequiredFieldKey[]`

- [ ] **Step 1: Write failing unit tests for required-field emptiness helpers and `__empty__` view-config parsing**

Create `tests/unit/p8-required-summary.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  builtinRequiredFieldKeys,
  getMissingBuiltinRequiredFields,
  isCustomFieldValueEmpty,
} from '@/shared/work-item-types';
import {
  CUSTOM_FIELD_EMPTY_FILTER,
  defaultView,
  filtersSchema,
  resolveEffectiveViewConfig,
} from '@/shared/view-config';

describe('P8 required field & empty filter helpers', () => {
  it('treats 0 as non-empty for number fields and empty array/null as empty', () => {
    expect(isCustomFieldValueEmpty('number', 0)).toBe(false);
    expect(isCustomFieldValueEmpty('number', null)).toBe(true);
    expect(isCustomFieldValueEmpty('single_select', null)).toBe(true);
    expect(isCustomFieldValueEmpty('single_select', '11111111-1111-4111-8111-111111111111')).toBe(false);
    expect(isCustomFieldValueEmpty('multi_select', [])).toBe(true);
    expect(isCustomFieldValueEmpty('multi_select', ['11111111-1111-4111-8111-111111111111'])).toBe(false);
  });

  it('detects missing built-in required fields while accepting estimateDays = 0', () => {
    expect(builtinRequiredFieldKeys).toEqual(['assignee', 'startDate', 'dueDate', 'estimateDays', 'description']);
    expect(
      getMissingBuiltinRequiredFields(['assignee', 'estimateDays', 'description'], {
        assigneeId: null,
        startDate: null,
        dueDate: null,
        estimateDays: 0,
        description: '   ',
      }),
    ).toEqual(['assignee', 'description']);
  });

  it('accepts and preserves CUSTOM_FIELD_EMPTY_FILTER in filtersSchema and resolveEffectiveViewConfig', () => {
    const fieldId = '11111111-1111-4111-8111-111111111111';
    const optId = '22222222-2222-4222-8222-222222222222';
    const parsed = filtersSchema.parse({ customFields: { [fieldId]: [CUSTOM_FIELD_EMPTY_FILTER, optId] } });
    expect(parsed.customFields?.[fieldId]).toEqual(['__empty__', optId]);
    const effective = resolveEffectiveViewConfig(
      { ...defaultView, filters: parsed },
      [
        {
          id: fieldId,
          projectId: '33333333-3333-4333-8333-333333333333',
          name: '标签',
          fieldType: 'single_select',
          options: [{ id: optId, label: '缺陷', color: 'rose', enabled: true }],
          position: 1,
          showInTable: true,
          showInBoard: true,
          enabled: true,
          required: false,
        },
      ],
      false,
    );
    expect(effective.filters.customFields?.[fieldId]).toEqual(['__empty__', optId]);
  });
});
```

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/p8-required-summary.test.ts`
Expected: FAIL (exports not defined).

- [ ] **Step 3: Create `db/migrations/015_required_fields.sql` and register its SHA-256**

Write exact Up/Down SQL from Spec Section 4 A1 (`projects.required_builtin_fields` with `CHECK` constraint + `custom_fields.required`). Compute `sha256sum db/migrations/015_required_fields.sql` and add `"015_required_fields.sql": "<hash>"` under `"migrations"` in `tests/arch/ratchet-baseline.json`.

- [ ] **Step 4: Implement shared types/helpers and `ProjectRef` extension**

- In `src/shared/work-item-types.ts`: export `builtinRequiredFieldKeys`, `BuiltinRequiredFieldKey`, `builtinRequiredFieldSchema`, `builtinRequiredFieldLabels`, add `required: boolean` to `CustomFieldDef`, and implement `isCustomFieldValueEmpty` & `getMissingBuiltinRequiredFields`.
- In `src/shared/view-config.ts`: export `CUSTOM_FIELD_EMPTY_FILTER = '__empty__' as const` and `CustomFieldFilterValue = Id | typeof CUSTOM_FIELD_EMPTY_FILTER`; widen `filtersSchema.customFields` to `z.record(idSchema, z.array(z.union([idSchema, z.literal(CUSTOM_FIELD_EMPTY_FILTER)])).max(201)).optional()`; update `resolveEffectiveViewConfig` to preserve `'__empty__'`.
- In `src/server/projects/access.ts`: add `requiredBuiltinFields: BuiltinRequiredFieldKey[]` to `ProjectRef`, add `required_builtin_fields as "requiredBuiltinFields"` to `projectColumns` and `projectColumnsWithAlias`, and default `requiredBuiltinFields ?? []` in `mapProjectRow`.
- Fix any existing unit test mock objects that construct `CustomFieldDef` or `ProjectRef` literals by adding `required: false` / `requiredBuiltinFields: []` (check with `npm run typecheck`).

- [ ] **Step 5: Run check & migration test to verify pass**

Run: `npm run check && npm run test:unit -- tests/unit/architecture-guards.test.ts tests/unit/p8-required-summary.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add db/migrations/015_required_fields.sql tests/arch/ratchet-baseline.json src/shared/ src/server/projects/access.ts tests/unit/p8-required-summary.test.ts
git commit -m "feat(p8): add migration 015 and shared required-field contracts"
```

---

### Task 2: Server Required-Field Settings, Anti-Deadlock Invariant & Project Clone Parity

**Files:**

- Modify: `src/server/work-items/custom-fields.ts:27-86,138-254`
- Modify: `src/server/projects/clone.ts:35-43,120-219`
- Modify: `src/actions/project-custom-fields.ts:11-65`
- Test: `tests/integration/p8-required-fields.test.ts`

**Interfaces:**

- Consumes: `builtinRequiredFieldSchema`, `BuiltinRequiredFieldKey`, `CustomFieldDef.required` (Task 1).
- Produces:
  - `saveCustomField(actor, projectId, raw & { required?: boolean }): Promise<CustomFieldDef>`
  - `saveRequiredBuiltinFields(actor, projectId, raw: readonly BuiltinRequiredFieldKey[]): Promise<BuiltinRequiredFieldKey[]>`
  - `saveRequiredBuiltinFieldsAction(projectId: Id, fields: BuiltinRequiredFieldKey[]): Promise<CustomFieldActionResult<BuiltinRequiredFieldKey[]>>`
  - Internal `listCustomFieldsRaw(projectId: Id): Promise<CustomFieldDef[]>` & `loadItemFieldValuesRaw(projectId: Id, itemIds: readonly Id[]): Promise<Map<Id, Record<Id, CustomFieldValue>>>` (used by `queryTable` in Task 9).

- [ ] **Step 1: Write failing integration tests in `tests/integration/p8-required-fields.test.ts`**

Test cases:

1. `saveRequiredBuiltinFields` rejects non-admin (`forbidden`), rejects archived project (`conflict`), deduplicates and persists valid keys in canonical order on `getProject`.
2. `saveCustomField` rejects `required: true` on `single_select` / `multi_select` with zero enabled options (`invalid`, message contains `至少需要保留 1 个启用选项`), allows `required: true` on `number` with empty options, rejects disabling the last enabled option of a `required: true` select field, and automatically sets `required = false` when `enabled: false`.
3. `createProject` with `cloneFromProjectId` and `cloneOptions: { customFields: true }` copies both `projects.required_builtin_fields` and `custom_fields.required`; when `cloneOptions: { customFields: false }`, leaves target `requiredBuiltinFields = []`.

- [ ] **Step 2: Run integration test to verify it fails**

Run: `docker compose -f compose.dev.yaml up -d --wait postgres-test && set -a && . ./.env.example && set +a && npm run db:migrate && npm run test:integration -- tests/integration/p8-required-fields.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `saveCustomField` required invariants, `saveRequiredBuiltinFields`, clone parity & action**

- In `src/server/work-items/custom-fields.ts`:
  - Add `required` to `customFieldColumns`, `saveCustomFieldSchema`, and `toCustomFieldDef`.
  - Enforce: `const nextRequired = nextEnabled ? (input.required ?? existing.required) : false;` and if `nextEnabled && nextRequired && fieldType !== 'number' && !nextOptions.some((o) => o.enabled)` throw `DomainError('invalid', '选择类自定义字段开启必填时，至少需要保留 1 个启用选项')`.
  - Add `saveRequiredBuiltinFields(actor, projectId, raw)` using `withProjectWriteTx(actor, projectId, 'admin', ...)`, validating via `z.array(builtinRequiredFieldSchema).max(5)`, deduplicating in `builtinRequiredFieldKeys` order, and updating `projects.required_builtin_fields`.
  - Export `listCustomFieldsRaw` and `loadItemFieldValuesRaw` (no `requireProject` call; called by `listCustomFields` / `loadItemFieldValues` after `requireProject`, and later by `queryTable`).
- In `src/server/projects/clone.ts`:
  - When `cloneCustomFields` is true, read `required_builtin_fields` from source `projects` and update target `projects.required_builtin_fields`; include `required` in `SourceCustomFieldRow` and insert it (falling back to `false` defensively if a select field has zero enabled options).
- In `src/actions/project-custom-fields.ts`:
  - Add `required?: boolean` to `SaveCustomFieldInput` and export `saveRequiredBuiltinFieldsAction(projectId, fields)` revalidating `/projects/${projectId}` and `/projects/${projectId}/settings`.

- [ ] **Step 4: Run integration tests & check**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts tests/integration/custom-fields.test.ts tests/integration/project-clone.test.ts && npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/custom-fields.ts src/server/projects/clone.ts src/actions/project-custom-fields.ts tests/integration/p8-required-fields.test.ts
git commit -m "feat(p8): persist required built-in/custom fields with deadlock guards and clone parity"
```

---

### Task 3: Server Required Validation, Anti-Clear & Subtask Inheritance

**Files:**

- Create: `src/server/work-items/custom-field-mutations.ts`
- Modify: `src/server/work-items/custom-fields.ts:354-451`
- Modify: `src/server/work-items/types.ts:42-49`
- Modify: `src/server/work-items/commands.ts:122-250,384-483`
- Modify: `src/actions/project.ts:57-132,194-225`
- Test: `tests/integration/p8-required-fields.test.ts`

**Interfaces:**

- Consumes: `getMissingBuiltinRequiredFields`, `isCustomFieldValueEmpty`, `builtinRequiredFieldLabels` (Task 1); `applyCustomFieldPatchInTx` (existing `custom-fields.ts`).
- Produces (`src/server/work-items/custom-field-mutations.ts`):
  - `readRequiredBuiltinFieldsInTx(client: PoolClient, projectId: Id): Promise<BuiltinRequiredFieldKey[]>`
  - `inheritParentRequiredCustomFieldsInTx(client: PoolClient, projectId: Id, parentId: Id, explicitPatch?: CustomFieldPatch): Promise<CustomFieldPatch>`
  - `assertNoRequiredBuiltinCleared(required: readonly BuiltinRequiredFieldKey[], patch: WorkItemEditPatch): void`
  - `assertAllRequiredFieldsPresentInTx(client: PoolClient, projectId: Id, itemId: Id, builtinFields: Pick<WorkItemFields, 'assigneeId' | 'startDate' | 'dueDate' | 'estimateDays' | 'description'>): Promise<void>`
- Produces (`commands.ts` & `actions/project.ts`):
  - `createItem(actor, projectId, raw & { customFields?: CustomFieldPatch }): Promise<WorkItem>`
  - `editItem(actor, projectId, id, version, rawPatch, options?: { enforceRequired?: boolean }): Promise<WorkItem>`
  - `CreateItemInlineInput` extended with `parentId?: Id | null; customFields?: CustomFieldPatch`

- [ ] **Step 1: Add failing integration tests covering create/edit/subtask/bulk required enforcement (including Review Focus #1, #2, #4)**

Append tests to `tests/integration/p8-required-fields.test.ts`:

1. `createItem` rejects missing required built-in (`assignee`, `dueDate`, `description`) and required custom (`single_select`, `multi_select`, `number`) fields with `DomainError('invalid')` listing missing field names, and rolls back `project_counters` so no item is created; accepts `estimateDays = 0` and custom number `0`.
2. `createItem` with `parentId` automatically inherits parent's valid enabled-option required custom fields (overridden if caller passes explicit value), does NOT copy parent's built-in `assigneeId`/`estimateDays`/`dueDate`/`description`, and fails with `invalid` if parent lacks a required custom field or its option is soft-disabled.
3. `editItem` (default `enforceRequired: false`) allows changing `statusId`/`priority`/`title` on a historical unfilled item, but rejects explicitly clearing any required built-in (`assigneeId: null`, `startDate: null`, `dueDate: null`, `estimateDays: null`, `description: '  '`) or required custom field (`null` / `[]`).
4. `editItem(..., { enforceRequired: true })` rejects saving a historical item that still lacks required built-in or custom fields, AND passes when a historical item holds a now soft-disabled option in a required select field.
5. `bulkUpdateItems` rejects `{ kind: 'assignee', assigneeId: null }` when `'assignee'` is in `required_builtin_fields`, rolling back atomically with zero updates and zero events.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `custom-field-mutations.ts`, anti-clear in `applyCustomFieldPatchInTx`, and wire `commands.ts` & `actions/project.ts`**

- In `src/server/work-items/custom-fields.ts` (`applyCustomFieldPatchInTx`): after normalizing `rawValue` to `normalized`, if `field.required && normalized === null`, throw `DomainError('invalid', `必填字段「${field.name}」不能为空`)`.
- Create `src/server/work-items/custom-field-mutations.ts` implementing the 4 exported helpers above. Note for `assertAllRequiredFieldsPresentInTx`: query `projects.required_builtin_fields` + `custom_fields where project_id=$1 and enabled=true and required=true` + existing `work_item_field_values` for `itemId`; for custom select fields, any stored non-empty string/non-empty array counts as present (preserving soft-disabled historical values per Review Focus #2); collect all missing labels (`[...missingBuiltinLabels, ...missingCustomNames]`) and throw `DomainError('invalid', '请填写必填字段：' + missing.join('、'))`.
- In `src/server/work-items/types.ts`: extend `createItemSchema` with `customFields: customFieldPatchSchema.optional()`.
- In `src/server/work-items/commands.ts`:
  - `createItem`: after inserting `work_items`, compute merged `customFieldsPatch` via `inheritParentRequiredCustomFieldsInTx` (when `input.parentId`) + `input.customFields`, apply via `applyCustomFieldPatchInTx`, then run `assertAllRequiredFieldsPresentInTx`.
  - `editItem`: add optional `options?: { enforceRequired?: boolean }`; read `requiredBuiltinFields` and call `assertNoRequiredBuiltinCleared(requiredBuiltin, patch)` before updating; if `options?.enforceRequired`, run `assertAllRequiredFieldsPresentInTx` after applying custom field patch.
  - `bulkUpdateItems`: when `operation.kind === 'assignee' && operation.assigneeId === null`, check `readRequiredBuiltinFieldsInTx` and reject with `DomainError('invalid', '必填字段「负责人」不能为空')` if `'assignee'` is required.
- In `src/actions/project.ts`:
  - Extend `CreateItemInlineInput` with `parentId?: Id | null` and `customFields?: CustomFieldPatch` and pass through to `createItem`.
  - In `saveItemInlineAction`: detect parent-only patch (`Object.keys(raw).every((k) => k === 'parentId')`); pass `{ enforceRequired: !isParentOnly }` to `editItem`.

- [ ] **Step 4: Run integration tests & check**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts tests/integration/work-items.test.ts tests/integration/custom-fields.test.ts && npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/custom-field-mutations.ts src/server/work-items/custom-fields.ts src/server/work-items/types.ts src/server/work-items/commands.ts src/actions/project.ts tests/integration/p8-required-fields.test.ts
git commit -m "feat(p8): enforce built-in and custom required fields with subtask inheritance"
```

---

### Task 4: Empty-Value (`__empty__`) Custom Field Filtering across Table, Board & CSV

**Files:**

- Modify: `src/server/views/queries.ts:201-265`
- Test: `tests/integration/p8-required-fields.test.ts`

**Interfaces:**

- Consumes: `CUSTOM_FIELD_EMPTY_FILTER` (`'__empty__'`) from `src/shared/view-config.ts` (Task 1).
- Produces: `matchingSql` handling `'__empty__'` (alone or OR-combined with option UUIDs; AND across different fields) identically for `queryTable`, `queryBoard`, and `exportTableCsv`.

- [ ] **Step 1: Add failing integration tests for `__empty__` filter parity (Review Focus #3)**

Append tests to `tests/integration/p8-required-fields.test.ts`:

1. With 3 items (item A: option1, item B: option2, item C: unset) on both `single_select` and `multi_select` fields:
   - `customFields: { [fieldId]: ['__empty__'] }` returns `[C]` in `queryTable`, `queryBoard`, and `exportTableCsv`.
   - `customFields: { [fieldId]: ['__empty__', option1] }` returns `[A, C]` in `queryTable`, `queryBoard`, and `exportTableCsv` (same-field OR).
   - Combining `[field1: ['__empty__'], field2: [optX]]` returns only items matching BOTH (cross-field AND).

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts`
Expected: FAIL (`__empty__` fails UUID cast in PostgreSQL).

- [ ] **Step 3: Update `matchingSql` in `src/server/views/queries.ts`**

Inside the `filters.customFields` loop:

- Split `optionIds` into `includeEmpty = optionIds.includes(CUSTOM_FIELD_EMPTY_FILTER)` and `selectedIds = optionIds.filter((id) => id !== CUSTOM_FIELD_EMPTY_FILTER)`.
- Build `clauses: string[]`:
  - If `selectedIds.length > 0`, push the existing `single_select` (`= any(...)`) or `multi_select` (`?| ...`) `exists` clause.
  - If `includeEmpty`, push:
    ```sql
    not exists (select 1 from work_item_field_values v where v.project_id=$1 and v.item_id=w.id and v.field_id=${fieldParam}::uuid and (jsonb_typeof(v.value_json)<>'array' or jsonb_array_length(v.value_json)>0))
    ```
- Push `(${clauses.join(' or ')})` into `where`.
- Ensure `queries.ts` stays `<= 507` lines (extracting a small helper if needed).

- [ ] **Step 4: Run integration tests & check**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts tests/integration/custom-fields.test.ts tests/integration/board.test.ts && npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/views/queries.ts tests/integration/p8-required-fields.test.ts
git commit -m "feat(p8): support empty-value custom field filtering across table, board, and csv"
```

---

### Task 5: Project Settings UI for Required Built-in & Custom Fields

**Files:**

- Create: `src/ui/settings/custom-field-editor-row.tsx`
- Modify: `src/ui/settings/custom-fields-panel.tsx:1-508`
- Modify: `src/app/projects/[projectId]/settings/page.tsx` (pass `requiredBuiltinFields={project.requiredBuiltinFields}` to `CustomFieldsPanel`)

**Interfaces:**

- Consumes: `saveCustomFieldAction`, `saveRequiredBuiltinFieldsAction` (Task 2); `builtinRequiredFieldKeys`, `builtinRequiredFieldLabels`, `CustomFieldDef.required` (Task 1).
- Produces:
  - `CustomFieldsPanel({ projectId, fields, requiredBuiltinFields })` rendering:
    - Compact `内置字段必填` bar at top of the card (`负责人`, `计划开始`, `截止日期`, `预估人天`, `描述` checkboxes + `保存必填配置` button);
    - `必填` checkbox on the create custom field form and each existing field editor row (`CustomFieldEditorRow`);
    - `* 必填` badge next to required enabled custom fields; disabled `必填` checkbox when field is disabled.

- [ ] **Step 1: Extract `CustomFieldEditorRow` and `RequiredBuiltinFieldsStrip` into `src/ui/settings/custom-field-editor-row.tsx`**

Move the existing per-field inline editor from `custom-fields-panel.tsx` into `src/ui/settings/custom-field-editor-row.tsx` (keeping both files well under 500 lines and using zero legacy CSS additions — only Tailwind v4 utilities + existing classes). Add the `必填` checkbox and `* 必填` pill on enabled required fields, plus `RequiredBuiltinFieldsStrip` invoking `saveRequiredBuiltinFieldsAction`.

- [ ] **Step 2: Wire `requiredBuiltinFields` in `custom-fields-panel.tsx` and `src/app/projects/[projectId]/settings/page.tsx`**

- Add `required` checkbox state to the create form in `custom-fields-panel.tsx` and pass `required: newRequired` to `saveCustomFieldAction`.
- Pass `requiredBuiltinFields={project.requiredBuiltinFields}` from `SettingsPage` to `CustomFieldsPanel` (respecting `projectArchived` disabled state).

- [ ] **Step 3: Run `npm run check`**

Run: `npm run check`
Expected: PASS (including file line & CSS ratchet guards).

- [ ] **Step 4: Commit**

```bash
git add src/ui/settings/custom-field-editor-row.tsx src/ui/settings/custom-fields-panel.tsx src/app/projects/[projectId]/settings/page.tsx
git commit -m "feat(p8): add required built-in and custom field controls in project settings"
```

---

### Task 6: `CreateItemDialog` Custom Fields, Quick-Create / Subtask Fallbacks & Detail Editor Required UX

**Files:**

- Create: `src/ui/workspace/create-item-custom-fields.tsx`
- Modify: `src/ui/workspace/create-item-dialog.tsx`
- Modify: `src/ui/item-detail/item-detail-editor.tsx`
- Modify: `src/ui/item-detail/hierarchy-section.tsx`
- Modify: `src/ui/table/work-table.tsx`
- Modify: `src/ui/table/toolbar.tsx`
- Modify: `src/ui/board/board.tsx` & `src/ui/board/board-toolbar.tsx`
- Modify: `src/app/projects/[projectId]/page.tsx`

**Interfaces:**

- Consumes: `CreateItemInlineInput` (`customFields`, `parentId`), `saveItemInlineAction`, `ProjectRef.requiredBuiltinFields`, `CustomFieldDef.required`, `getMissingBuiltinRequiredFields`, `isCustomFieldValueEmpty`, `builtinRequiredFieldLabels` (Tasks 1–3).
- Produces:
  - `CreateItemPrefill = { title?: string; statusId?: Id; type?: ItemType; parentId?: Id | null; customFields?: CustomFieldPatch; notice?: string }`
  - `CreateItemDialog` accepting optional `customFields?: CustomFieldDef[]`, `externalOpen?: boolean`, `onExternalOpenChange?: (open: boolean) => void`, `initialPrefill?: CreateItemPrefill | null`, `hideTrigger?: boolean`.

- [ ] **Step 1: Create `src/ui/workspace/create-item-custom-fields.tsx`**

Render all `enabled` custom fields for `CreateItemDialog`:

- `single_select`: `<Select>` with enabled options (with `.ws-status-dot` using `data-status-color={opt.color ?? 'slate'}`) + empty option when not required;
- `multi_select`: compact checkbox pills list for enabled options;
- `number`: `<input type="number" step="any">`;
- Each required field displays a red `*` indicator and `aria-required="true"`.

- [ ] **Step 2: Upgrade `CreateItemDialog` (`src/ui/workspace/create-item-dialog.tsx`)**

- Accept `customFields`, `externalOpen`, `onExternalOpenChange`, `initialPrefill`, `hideTrigger`.
- Show red `*` next to any built-in field in `project.requiredBuiltinFields` (`负责人` / `计划开始` / `截止日期` / `预估人天` / `描述`), pass `includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}` to `MemberCombobox`, and `required={project.requiredBuiltinFields.includes('startDate' | 'dueDate')}` to `DatePicker`.
- Render `CreateItemCustomFields` below the built-in grid when `enabledCustomFields.length > 0`.
- On submit, validate all required built-in fields (accepting `estimateDays === 0`!) and required custom fields client-side before invoking `createAction({ ..., parentId, customFields })`.
- When opened via `initialPrefill` with `notice`, display an info banner (`当前项目有必填字段，请补全后创建`).

- [ ] **Step 3: Wire quick-create & subtask fallbacks and anti-clear inline guards**

- Compute `hasAnyRequired = project.requiredBuiltinFields.length > 0 || customFields.some((f) => f.enabled && f.required)`.
- **Table (`work-table.tsx` & `toolbar.tsx` & `page.tsx`)**:
  - Pass `customFields`, `itemTemplates`, and `workflow` to `WorkTable` / `TableToolbar` / `CreateItemDialog`.
  - In `WorkTable.submitQuickCreate`: if `hasAnyRequired`, instead of firing `createItem`, open a hidden-trigger `CreateItemDialog` with `initialPrefill: { title: trimmed, statusId: status?.id, type: status ? pickQuickCreateType(status, config.filters.types) : 'task', notice: '当前项目有必填字段，请补全后创建' }` and clear the inline input upon creation.
  - Inline table cells: pass `includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}` to `MemberCombobox` (both row cell and bulk bar); pass `required` to `DatePicker` for `startDate` / `dueDate` and roll back if cleared via keyboard when required (Review Focus #1); hide `—` clear option on required `single_select` unless current value is empty; roll back clearing required `estimateDays` or required `number` custom field with inline error.
- **Board (`board.tsx` & `board-toolbar.tsx`)**:
  - Pass `customFields` to `CreateItemDialog` in `BoardToolbar`.
  - In `Board.handleQuickCreate`: if `hasAnyRequired`, open a hidden-trigger `CreateItemDialog` prefilled with `{ title, statusId: status.id, type, notice: '当前项目有必填字段，请补全后创建' }`.
- **Detail Editor & Hierarchy (`item-detail-editor.tsx` & `hierarchy-section.tsx`)**:
  - In `ItemDetailEditor`: render red `*` on required built-in & custom fields, pass `includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}` and `required` to `DatePicker`; on form submit, validate missing required built-in & custom fields client-side (treating historical soft-disabled select values as non-empty and `0` as non-empty) and surface `role="alert"` on error.
  - In `HierarchySection`: receive `project`, `statuses`, `workflow`, `members`, `customFields`, `customFieldValues` from `ItemDetailEditor` (all already present on `ItemDetailPayload`). If `project.requiredBuiltinFields.length > 0`, pressing Enter on `+ 添加子任务` opens a hidden-trigger `CreateItemDialog` bound to `createItemInline.bind(null, projectId, writableScope)` and prefilled with `parentId: item.id`, `title`, `type: 'task'`, and parent's valid enabled-option required custom fields (and refreshes children on success); if only custom fields are required, submit directly via `createChildItemAction` and display the server's clear inline error if an old parent is missing a required custom field.

- [ ] **Step 4: Run `npm run check`**

Run: `npm run check`
Expected: PASS (strictly check `work-table.tsx <= 999`, `toolbar.tsx <= 802`, `item-detail-editor.tsx <= 891`, `board.tsx <= 964`, zero legacy CSS growth).

- [ ] **Step 5: Commit**

```bash
git add src/ui/workspace/create-item-custom-fields.tsx src/ui/workspace/create-item-dialog.tsx src/ui/item-detail/ src/ui/table/ src/ui/board/ src/app/projects/[projectId]/page.tsx
git commit -m "feat(p8): integrate required fields into create dialog, quick-create, subtasks, and detail editor"
```

---

### Task 7: 8-Color Tag Pills, Board Custom-Field Filters, Active Filter Bar & Phase A E2E Verification

**Files:**

- Create: `src/ui/workspace/custom-field-tag.tsx`
- Create: `src/ui/workspace/active-filter-bar.tsx`
- Modify: `src/ui/board/board-helpers.ts`
- Modify: `src/ui/board/board-toolbar.tsx`
- Modify: `src/ui/board/board.tsx`
- Modify: `src/ui/table/toolbar.tsx`
- Modify: `src/ui/table/work-table.tsx`
- Test: `tests/e2e/p8-phase-a.spec.ts`

**Interfaces:**

- Consumes: `CUSTOM_FIELD_EMPTY_FILTER` (Task 1); `--ws-status-*` tokens in `src/ui/workspace/workspace.css`.
- Produces:
  - `CustomFieldDot({ color?: StatusColor | null })`
  - `CustomFieldTag({ label, color, title?, active?, onClick? })`
  - `ActiveFilterBar({ filters, statuses, members, customFields, ignoreStatusIds?, onUpdateFilters })`

- [ ] **Step 1: Create `src/ui/workspace/custom-field-tag.tsx` and `src/ui/workspace/active-filter-bar.tsx`**

- `CustomFieldTag`: attaches `data-status-color={color ?? 'slate'}` and uses Tailwind utilities referencing `bg-[var(--ws-status-bg)] text-[var(--ws-status-fg)] border-[var(--ws-status-border)]`; renders `<button type="button">` when `onClick` is provided (with `stopPropagation`) and `<span>` otherwise.
- `ActiveFilterBar`: builds a flat list of removable filter pills from `filters` (status, assignee, type, priority, customFields including `未填写` with option color dots); renders nothing when empty; clicking `×` removes that single value and calls `onUpdateFilters(nextFilters)`; trailing `清空筛选` button clears `filters` to `{}` (preserving `statusIds` if `ignoreStatusIds` is true on board, or clearing cleanly).

- [ ] **Step 2: Upgrade 8-color rendering and filtering in Table & Board**

- **`board-helpers.ts`**: return structured tag chip items (`{ fieldId, fieldName, optionId, label, color }[]` for select fields + `{ fieldId, fieldName, display }[]` for number fields) instead of plain comma-joined text.
- **`board-toolbar.tsx`**:
  - Add `customFields: Record<Id, string[]>` to `BoardFilterDraft` and `countBoardFilters`.
  - Render enabled `single_select` / `multi_select` custom field `<fieldset>` groups **at the top** of the filter popover, each starting with a `未填写` checkbox (`CUSTOM_FIELD_EMPTY_FILTER`) followed by enabled options with `<CustomFieldDot>`.
  - Mount `<ActiveFilterBar ignoreStatusIds ... />` right below the toolbar.
- **`board.tsx`**:
  - Render each select custom tag on board cards with `<CustomFieldTag onClick={toggleCustomFieldFilter} active={isFiltered} title={`点击按「${label}」筛选`} />` (stopping propagation on `onPointerDown` & `onClick` so `@dnd-kit` drag doesn't hijack tag clicks!).
- **`toolbar.tsx`**:
  - Move the custom-field filter `<fieldset>` block **above** 状态/负责人 in the filter popover, add `未填写` (`CUSTOM_FIELD_EMPTY_FILTER`) as the first checkbox per field, and render `<CustomFieldDot>` next to each option.
  - Mount `<ActiveFilterBar ... />` right below the toolbar.
- **`work-table.tsx`**:
  - Render `single_select` trigger & options with `<CustomFieldTag>` / `<CustomFieldDot>`, and `multi_select` chips with `<CustomFieldTag>` (keeping file lines `<= 999`).

- [ ] **Step 3: Write and run Phase A E2E test (`tests/e2e/p8-phase-a.spec.ts`)**

Test end-to-end flows:

1. Admin configures built-in `负责人` required + creates a required `single_select` tag field with colored options (verify deadlock error if trying to enable required with no options).
2. Clicking `+ 新建工作项` shows required `*` marks, blocks submission when missing, and creates item when filled; table/board Enter quick-create opens prefilled `CreateItemDialog` with notice.
3. Table & board display colored tag pills; board filter popover filters by custom tag and `未填写`; clicking a tag pill on a board card toggles filter and appears in `ActiveFilterBar`; clicking `×` removes it.
4. Historical unfilled item can change status in table without being blocked, cannot clear required tag/assignee, and shows required alert when saving full detail form.
5. Assert `document.documentElement.scrollWidth <= window.innerWidth` at both `1280×800` and `390×844`.

- [ ] **Step 4: Run Phase A gate verification**

Run: `npm run check && set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts tests/integration/query-budgets.test.ts && npm run build && npm run test:e2e -- tests/e2e/p8-phase-a.spec.ts`
Expected: ALL PASS.

- [ ] **Step 5: Commit Phase A completion**

```bash
git add src/ui/workspace/custom-field-tag.tsx src/ui/workspace/active-filter-bar.tsx src/ui/board/ src/ui/table/ tests/e2e/p8-phase-a.spec.ts
git commit -m "feat(p8): add 8-color tags, board tag filters, active filter bar, and Phase A E2E"
```

---

## Phase B · 表格多选就地编辑、批量改标签与分组/表尾人天汇总

### Task 8: Bulk Custom-Tag Update (`shared` + `server` + `actions`)

**Files:**

- Create: `src/shared/custom-field-bulk.ts`
- Modify: `src/server/work-items/custom-field-mutations.ts`
- Modify: `src/server/work-items/commands.ts:361-483`
- Modify: `src/actions/table.ts:5-91`
- Test: `tests/unit/p8-required-summary.test.ts` & `tests/integration/p8-required-fields.test.ts`

**Interfaces:**

- Consumes: `CustomFieldDef`, `CustomFieldValue`, `customFieldValueSchema` (Task 1); `withProjectWriteTx` & version locking in `commands.ts`.
- Produces (`src/shared/custom-field-bulk.ts`):
  - `bulkCustomFieldOperationSchema` (`{ kind: 'custom_field', fieldId: Id, mode: 'set' | 'clear' | 'add', value?: CustomFieldValue }`)
  - `type BulkCustomFieldOperation`
  - `computeNextCustomFieldValue(field: CustomFieldDef, current: CustomFieldValue | null, operation: BulkCustomFieldOperation): { ok: true; next: CustomFieldValue | null; changed: boolean } | { ok: false; error: string }`
- Produces (`src/server/work-items/custom-field-mutations.ts`):
  - `applyBulkCustomFieldInTx(client: PoolClient, projectId: Id, itemIds: readonly Id[], operation: BulkCustomFieldOperation): Promise<Id[]>` (returns changed item IDs).

- [ ] **Step 1: Write failing unit & integration tests (including Review Focus #4)**

- Unit (`tests/unit/p8-required-summary.test.ts`): test `computeNextCustomFieldValue` for `single_select` (`set`/`clear`, reject `add`, reject `clear` when `required`), `multi_select` (`set`/`add` deduped preserving order/`clear`, reject `clear` when `required`), and `number` (reject with `暂不支持批量修改数值类型自定义字段`).
- Integration (`tests/integration/p8-required-fields.test.ts`): test `bulkUpdateItems` with `kind: 'custom_field'` for single-select set/clear, multi-select set/add/clear, no-op returning `{ updated: 0 }`, stale version rollback, required-field clear rollback, and assert **zero** `work_item_events` appended.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- tests/unit/p8-required-summary.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `custom-field-bulk.ts`, `applyBulkCustomFieldInTx`, and wire `commands.ts` & `actions/table.ts`**

- Implement `computeNextCustomFieldValue` in `src/shared/custom-field-bulk.ts`, validating enabled option IDs and required constraints deterministically.
- Implement `applyBulkCustomFieldInTx` in `src/server/work-items/custom-field-mutations.ts`: load target field (`enabled = true`, `single_select | multi_select`), query existing values for `itemIds` in 1 query, compute `next` per item, execute batched `INSERT ... ON CONFLICT (item_id, field_id) DO UPDATE` via `unnest` for non-null updates and single `DELETE ... ANY($3::uuid[])` for clears, return `changedIds`.
- In `src/server/work-items/commands.ts`: add `bulkCustomFieldOperationSchema` to `bulkUpdateOperationSchema`; inside `bulkUpdateItems`, branch on `operation.kind === 'custom_field'` after item locks/version checks, call `applyBulkCustomFieldInTx`, batch-increment `version = version + 1` on `changedIds`, and return `{ updated: changedIds.length }` with zero event writes.
- In `src/actions/table.ts`: verify `bulkUpdateOperationSchema` union automatically accepts `custom_field` and propagates custom `DomainError('invalid')` messages.

- [ ] **Step 4: Run unit & integration tests + check**

Run: `npm run check && set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/custom-field-bulk.ts src/server/work-items/custom-field-mutations.ts src/server/work-items/commands.ts src/actions/table.ts tests/unit/p8-required-summary.test.ts tests/integration/p8-required-fields.test.ts
git commit -m "feat(p8): support atomic bulk custom-tag updates in bulkUpdateItems"
```

---

### Task 9: Table Group & Full-Scope Flat Summaries + `queryTable` Query Budget Compliance

**Files:**

- Create: `src/shared/table-summary.ts`
- Create: `src/server/views/table-summary.ts`
- Modify: `src/server/work-items/hierarchy.ts` (export `loadHierarchySummariesRaw`)
- Modify: `src/server/views/queries.ts`
- Test: `tests/unit/p8-required-summary.test.ts` & `tests/integration/p8-required-fields.test.ts`

**Interfaces:**

- Consumes: `listCustomFieldsRaw`, `loadItemFieldValuesRaw` (Task 2); `matchingSql` (`baseWhere`, `baseParams`, `tableRowFrom`).
- Produces (`src/shared/table-summary.ts`):
  - `export type TableSummary = { totalCount: number; estimateDaysSum: number; estimateDaysCount: number; dedupedParentCount: number }`
  - `computeRowGroupSummary(rows: readonly Pick<TableRow, 'id' | 'parentId' | 'estimateDays'>[]): TableSummary`
- Produces (`src/server/views/table-summary.ts`):
  - `queryTableSummaryInScope(tableRowFrom: string, baseWhere: readonly string[], baseParams: readonly unknown[]): Promise<TableSummary>`
- Produces (`src/server/views/queries.ts`):
  - `RowGroup<T>` extended with `summary: TableSummary`
  - `TableResult` `flat` and `grouped` branches extended with `summary: TableSummary`

- [ ] **Step 1: Write failing unit & integration tests (including Review Focus #5 & `query-budgets.test.ts`)**

- Unit (`tests/unit/p8-required-summary.test.ts`): test `computeRowGroupSummary` on empty list, mixed null/decimal `estimateDays`, parent + 2 children in same set (parent excluded, `dedupedParentCount = 1`), and parent whose child is NOT in the set (parent kept, `dedupedParentCount = 0`).
- Integration (`tests/integration/p8-required-fields.test.ts`):
  1. Create 55 items (including a parent on page 1 with `estimateDays: 10` and its child on page 2 with `estimateDays: 3`): assert page 1 and page 2 `queryTable` both return `summary.totalCount === 55`, identical `estimateDaysSum` excluding the parent's `10`, and `dedupedParentCount === 1`.
  2. Group by status where parent is in `进行中` (10d) and child is in `已完成` (3d): assert `进行中` group summary keeps `10` (`dedupedParentCount: 0`), `已完成` group summary has `3`, and top-level `result.summary` deduplicates cross-group parent (`estimateDaysSum: 3`, `dedupedParentCount: 1`).

- [ ] **Step 2: Run unit & integration tests to verify they fail**

Run: `npm run test:unit -- tests/unit/p8-required-summary.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `shared/table-summary.ts`, `server/views/table-summary.ts`, auth dedup & `queries.ts` wiring**

- Create `src/shared/table-summary.ts` with `computeRowGroupSummary` (collect `idsWithChild = new Set(rows.map(r => r.parentId).filter(id => id && rowIds.has(id)))`; sum `estimateDays` for rows not in `idsWithChild`, round to 2 decimal places).
- Create `src/server/views/table-summary.ts` with the single-CTE SQL query from Spec Section 4 B3 #3 (`queryTableSummaryInScope`), converting PostgreSQL `numeric` string to rounded `number`.
- In `src/server/work-items/hierarchy.ts`: export `loadHierarchySummariesRaw(projectId, itemIds)` (called by `loadHierarchySummaries` after `requireProject`).
- In `src/server/views/queries.ts`:
  - Call `await requireProject(actor, projectId, 'read')` ONCE at top of `queryTable`; use `listCustomFieldsRaw`, internal `matchingSqlVerified` (skips duplicate `requireProject`), and `hydrateRowsRaw` (`loadHierarchySummariesRaw` + `loadItemFieldValuesRaw`).
  - In `groupRows`, attach `summary: computeRowGroupSummary(g.rows)` to every `RowGroup`.
  - In `queryTable`: grouped branch returns `summary: computeRowGroupSummary(hydrated)`; flat branches run `queryTableSummaryInScope(tableRowFrom, baseWhere, baseParams)` in parallel with row hydration and return `summary`.
  - Verify `queries.ts` stays `<= 507` lines!

- [ ] **Step 4: Run unit, integration & query-budget tests + check**

Run: `npm run check && set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/p8-required-fields.test.ts tests/integration/query-budgets.test.ts tests/integration/table.test.ts tests/integration/table-hierarchy.test.ts`
Expected: ALL PASS (`queryTable <= 9`, `queryBoard <= 11`).

- [ ] **Step 5: Commit**

```bash
git add src/shared/table-summary.ts src/server/views/table-summary.ts src/server/work-items/hierarchy.ts src/server/views/queries.ts tests/unit/p8-required-summary.test.ts tests/integration/p8-required-fields.test.ts
git commit -m "feat(p8): add group and full-scope flat table summaries within query budget"
```

---

### Task 10: Table Multi-Select Inline Editor & Bulk Custom-Tag Popover UI

**Files:**

- Create: `src/ui/table/multi-select-cell.tsx`
- Create: `src/ui/table/bulk-custom-field-popover.tsx`
- Modify: `src/ui/table/work-table.tsx`

**Interfaces:**

- Consumes: `CustomFieldTag`, `CustomFieldDot` (Task 7); `BulkCustomFieldOperation` (Task 8); `TableMutation` (`work-table.tsx`).
- Produces:
  - `MultiSelectCell({ def, selectedIds, ariaLabel, disabled, onSave })`
  - `BulkCustomFieldPopover({ customFields, selectedCount, disabled, onApply })`

- [ ] **Step 1: Create `src/ui/table/multi-select-cell.tsx`**

Implement Base UI `Popover` inline editor:

- Trigger renders `<CustomFieldTag>` chips (or `—` when empty) with `aria-label={ariaLabel}`.
- Popover body shows search input when `visibleOptions.length > 8`, checkbox list of all enabled options + currently selected soft-disabled options (marked `（已停用）`, uncheckable but not re-checkable per Review Focus #2), inline alert if `def.required` and draft becomes empty (`该字段为必填项，至少保留一个选项`), `清空` button (disabled when `def.required`), and `保存` button.
- Calls `onSave(nextIds)` only when changed; closes on successful save or `Escape`.

- [ ] **Step 2: Create `src/ui/table/bulk-custom-field-popover.tsx`**

Implement compact `批量改标签` popover for the table bulk bar (mounted only when enabled `single_select` / `multi_select` fields exist):

- Step 1: Select target tag field (shows name, 单选/多选, `* 必填`).
- Step 2: Mode segmented selector (`single_select`: `设为 / 清空`; `multi_select`: `追加标签 / 覆盖为 / 清空`; `清空` disabled/hidden when `field.required`).
- Step 3: Option selector with `<CustomFieldDot>` (radio/select for `single_select`, checkboxes for `multi_select` when mode !== `clear`).
- Submit button `应用到已选 ${selectedCount} 项` calls `onApply({ kind: 'custom_field', fieldId, mode, value })`.

- [ ] **Step 3: Wire both components into `src/ui/table/work-table.tsx`**

- Replace the read-only `multi_select` chip branch in `work-table.tsx` with `<MultiSelectCell>` when `!locked && def.enabled`.
- Mount `<BulkCustomFieldPopover>` in the bulk action bar (`role="region" aria-label="批量操作"`) calling `runBulkUpdate`.
- Verify `work-table.tsx` stays `<= 999` lines (extract `QuickCreateRow` to its own small file if needed to leave comfortable headroom!).

- [ ] **Step 4: Run `npm run check`**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/table/multi-select-cell.tsx src/ui/table/bulk-custom-field-popover.tsx src/ui/table/work-table.tsx
git commit -m "feat(p8): add table multi-select inline editing and bulk custom-tag popover"
```

---

### Task 11: Table Group Header Subtotals, Flat `<tfoot>`, Grouped Grand-Total Bar & Full Gate Verification

**Files:**

- Create: `src/ui/table/table-summary-row.tsx`
- Modify: `src/ui/table/work-table.tsx`
- Test: `tests/e2e/p8-phase-b.spec.ts`

**Interfaces:**

- Consumes: `TableSummary` (Task 9); `formatDays` (`src/shared/board-model.ts`).
- Produces:
  - `GroupSummaryBadge({ summary: TableSummary })`
  - `FlatSummaryFooter({ summary: TableSummary, columns: readonly ColumnKey[], titlePinned: boolean, locked: boolean })`
  - `GroupedSummaryBar({ summary: TableSummary })`

- [ ] **Step 1: Create `src/ui/table/table-summary-row.tsx`**

- `GroupSummaryBadge`: when `summary.estimateDaysCount > 0`, renders `· 预估 ${formatDays(summary.estimateDaysSum)}天` with tooltip `已自动去重 ${summary.dedupedParentCount} 个含子任务父项的预估人天` whenever `dedupedParentCount > 0`.
- `FlatSummaryFooter`: renders `<tfoot>` inside the flat `<table>` aligning `合计（共 ${summary.totalCount} 项）` under `title` (preserving `work-table-pinned` when `titlePinned`), `${formatDays(summary.estimateDaysSum)}天` (or `—` when `estimateDaysCount === 0`) under `estimateDays` with dedup tooltip, and empty `<td>` for other columns / checkbox / action.
- `GroupedSummaryBar`: renders a compact Tailwind summary bar below all `<details className="work-group">` elements showing `总计：共 ${summary.totalCount} 项` + `· 预估 ${formatDays(summary.estimateDaysSum)}天` (when `estimateDaysCount > 0`) with dedup tooltip.

- [ ] **Step 2: Mount summary components in `src/ui/table/work-table.tsx`**

- Inside `groups(...)` `<summary>`: keep `{g.label}（{g.count}）` intact (preserving existing E2E text assertions) and append `<GroupSummaryBadge summary={g.summary} />`.
- Inside `rows(...)`: accept optional `footer?: ReactNode`; pass `<FlatSummaryFooter ... />` when `result.kind === 'flat' && result.summary.totalCount > 0`.
- Below `groups(result.groups, 1)`: render `<GroupedSummaryBar summary={result.summary} />` when `result.summary.totalCount > 0`.

- [ ] **Step 3: Write Phase B E2E test (`tests/e2e/p8-phase-b.spec.ts`)**

Test end-to-end flows:

1. Create a `multi_select` tag field (`required: true`) and a `single_select` tag field (`required: false`).
2. Table `multi_select` inline edit: click cell, toggle tags, verify required field blocks clearing all tags, save valid tags, reload and verify persistence.
3. Table bulk custom-tag update: select 2 rows, open `批量改标签`, append a tag to `multi_select` (preserving each row's existing tags) and set `single_select`, verify both rows updated without polluting `/changes`.
4. Table summaries: create parent (10d) + child (3d) + standalone (2d); verify flat `<tfoot>` shows `合计（共 3 项）` and `5天` (Leaf-First deduplicated); switch to grouped by status where parent and child sit in different statuses, verify each group header subtotal AND bottom `GroupedSummaryBar` showing `总计：共 3 项` and `5天`.
5. Assert zero horizontal overflow at `1280×800` and `390×844`.

- [ ] **Step 4: Run full verification gate (`npm run verify`)**

Run: `npm run verify`
Expected: `format:check`, `lint`, `typecheck`, `test:unit`, `build`, `test:integration`, and `test:e2e` ALL PASS.

- [ ] **Step 5: Commit Phase B completion**

```bash
git add src/ui/table/table-summary-row.tsx src/ui/table/work-table.tsx tests/e2e/p8-phase-b.spec.ts
git commit -m "feat(p8): add table group/footer summaries and Phase B E2E verification"
```
