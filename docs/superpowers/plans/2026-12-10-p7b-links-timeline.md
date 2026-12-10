# P7B · 工作项关联、前置依赖与时间线排期视图 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver same-project work item links & predecessor dependencies (Stage A, migration `014`) and a zero-extra-migration Gantt/Timeline scheduling view with SVG dependency connectors and drag-to-reschedule (Stage B).

**Architecture:** Follow the 6-layer unidirectional DAG (`lib / shared ← components/ui ← server ← actions ← ui ← app`). Stage A adds `work_item_links` with DB-level canonical undirected uniqueness + transaction-level `WITH RECURSIVE` DAG cycle detection, computes `blockedByCount` via indexed scalar subqueries (0 extra SQL queries), and exposes links via Detail UI, Table/Board/MyTasks badges, `qf=blocked`, and read-only REST/MCP. Stage B adds a pure geometry engine in `src/shared/timeline-model.ts`, a single-scope query `queryTimeline` (with `hasActiveChildInScope` leaf-first estimate dedup), and a pure React + Tailwind v4 + SVG timeline view at `/projects/[projectId]?tab=timeline` whose drags reuse `editItem` with optimistic `version` locking.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, PostgreSQL 17 (`pg` + `node-pg-migrate`), Zod 4, Tailwind CSS v4, `shadcn/ui` Base UI, `nuqs`, `sonner`, Vitest, Playwright.

**Spec:** [docs/superpowers/specs/2026-12-10-p7b-links-timeline-design.md](../specs/2026-12-10-p7b-links-timeline-design.md)

## Global Constraints

- Unidirectional 6-layer architecture: `src/shared/` has zero Next.js/React/`pg` imports; `src/server/` has zero `next/*`/`react` imports; `src/actions/` owns `'use server'` + `withProtectedAction` and registers every export in `tests/support/action-permission-matrix.ts`; `src/ui/` imports `server` via `import type` only.
- Migrations `001..013` are immutable. New migration `014_work_item_links.sql` must include `-- Up Migration` and `-- Down Migration` and register its SHA-256 in `tests/arch/ratchet-baseline.json`.
- Zero lines added to any of the 10 `@layer legacy` CSS files in `tests/arch/ratchet-baseline.json`. All new UI uses Tailwind CSS v4 utilities, `--ws-*` tokens, and `src/components/ui/*`.
- Source line ratchets: every new source file `<= 500` lines; `src/server/views/queries.ts <= 507` (currently 507/507 — net 0 line increase); `src/ui/item-detail/item-detail-editor.tsx <= 891`; `src/ui/workspace/toast.ts` `CSSProperties` declarations `<= 3` (reuse existing style constants).
- Query count budgets (`tests/arch/ratchet-baseline.json`): `queryTable <= 9`, `queryBoard <= 11`, `readListItems <= 8`.
- Link mutations never increment `work_items.version` and never write to `work_item_events`.
- Archived-iteration parity: only `project.archivedAt !== null` or `item.archivedAt !== null` freezes editing/dragging/quick-scheduling/linking; archived iterations still disable creating new items (`canCreate`) while keeping `editItem` parity with `stateful-model.property.test.ts`.
- Read-only REST API (`/api/v1/*`) & MCP (`/api/mcp`): strictly read-only, backward-compatible, never return email, login, description, or credentials; OpenAPI spec in `docs/api/openapi.yaml` must stay in sync.
- All UI copy is Simplified Chinese (`lang="zh-CN"`); both `1280×800` and `390×844` viewports must maintain `document.documentElement.scrollWidth <= window.innerWidth`.

## Review Focus

1. **Cycle through an archived work item**: If `A blocks B` (B later archived) and `B blocks C`, attempting `C blocks A` must still be rejected with `conflict` so restoring B can never form a live cycle. (Pinned in Task 2)
2. **Stale link cleanup against an archived target**: Creating a link to an archived work item fails with `conflict`, but deleting an existing link from an active item whose target is archived succeeds (while deleting from an archived acting item fails with `conflict`). (Pinned in Task 2)
3. **Completed or archived items never count as blocked**: When item A has an unfinished predecessor P, transitioning A to `completed` (or archiving A) drops `blockedByCount` to `0` and removes A from `qf=blocked` across Table, Board, Timeline, and API. (Pinned in Task 3 & Task 4)
4. **Parent estimate suppression under partial assignee filtering**: When Timeline `assignee` mode shows a parent item whose active in-scope child belongs to another assignee (or is filtered out), `hasActiveChildInScope` still excludes the parent's own `estimateDays` from the group header sum so totals never double-count. (Pinned in Task 6 & Task 7)
5. **Single-sided date move vs resize & optimistic conflict rollback**: Moving a `dueDate`-only bar keeps `startDate: null` (updates only `dueDate`), while dragging its left resize handle populates `[newStart, originalDue]`; on server version conflict, the bar and SVG connector revert to prior dates. (Pinned in Task 6, Task 7 & Task 8)

---

## File Structure Map

**Stage A (Work Item Links & Predecessor Dependencies):**

- Create: `db/migrations/014_work_item_links.sql`
- Create: `src/shared/work-item-links.ts`
- Create: `src/server/work-items/links.ts`
- Create: `src/actions/work-item-links.ts`
- Create: `src/ui/workspace/blocked-badge.tsx`
- Create: `src/ui/item-detail/links-section.tsx`
- Create: `src/ui/item-detail/blocked-banner.tsx`
- Create: `src/ui/item-detail/blocked-confirm-dialog.tsx`
- Modify: `tests/arch/ratchet-baseline.json`, `src/shared/quick-filters.ts`, `src/shared/view-config.ts`, `src/shared/board-model.ts`, `src/server/views/quick-filters.ts`, `src/server/views/queries.ts`, `src/server/views/board.ts`, `src/server/work-items/detail.ts`, `src/server/work-items/my-tasks.ts`, `src/server/projects/lifecycle.ts`, `src/server/integrations/read-model.ts`, `src/server/integrations/mcp.ts`, `src/app/api/v1/[...path]/route.ts`, `docs/api/openapi.yaml`, `docs/ai-integration.md`, `tests/support/action-permission-matrix.ts`, `src/ui/workspace/toast.ts`, `src/ui/workspace/quick-filter-bar.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/table/work-table.tsx`, `src/ui/board/board.tsx`, `src/ui/board/board-toolbar.tsx`, `src/ui/my-tasks/my-tasks.tsx`

**Stage B (Timeline / Gantt Scheduling View):**

- Create: `src/shared/timeline-model.ts`
- Create: `src/server/views/timeline.ts`
- Create: `src/actions/timeline.ts`
- Create: `src/ui/timeline/timeline-view.tsx`
- Create: `src/ui/timeline/timeline-toolbar.tsx`
- Create: `src/ui/timeline/timeline-grid.tsx`
- Create: `src/ui/timeline/timeline-bar.tsx`
- Create: `src/ui/timeline/timeline-connectors.tsx`
- Create: `src/ui/timeline/timeline-unscheduled.tsx`
- Modify: `src/shared/workspace-model.ts`, `src/ui/workspace/query-parsers.ts`, `src/ui/workspace/project-header.tsx`, `src/app/projects/[projectId]/page.tsx`, `src/app/projects/[projectId]/stats/page.tsx`, `src/app/projects/[projectId]/changes/page.tsx`, `tests/support/action-permission-matrix.ts`

**Tests:**

- Create: `tests/unit/work-item-links.test.ts`, `tests/unit/timeline-model.test.ts`, `tests/integration/work-item-links.test.ts`, `tests/integration/timeline.test.ts`, `tests/e2e/links-timeline.spec.ts`
- Modify: `tests/integration/api-mcp.test.ts` (or extend existing API/MCP integration suite), `tests/integration/query-budgets.test.ts` (verify zero regression)

---

### Task 1: Migration `014_work_item_links.sql` & Shared Link/Filter Contracts

**Files:**

- Create: `db/migrations/014_work_item_links.sql`
- Create: `src/shared/work-item-links.ts`
- Modify: `tests/arch/ratchet-baseline.json`
- Modify: `src/shared/quick-filters.ts`
- Modify: `src/shared/view-config.ts`
- Modify: `src/shared/board-model.ts`
- Test: `tests/unit/work-item-links.test.ts`

**Interfaces:**

- Consumes: `src/shared/contracts.ts` (`Id`, `ItemType`, `Scope`, `StatusCategory`, `StatusColor`, `idSchema`)
- Produces:
  - `src/shared/work-item-links.ts`: `LINK_MAX_PER_ITEM = 50`, `workItemLinkTypes`, `workItemLinkDirections`, `WorkItemLinkType`, `WorkItemLinkDirection`, `WorkItemLinkTarget`, `WorkItemLinkItem`, `LinkCandidate`, `createWorkItemLinkSchema`, `deleteWorkItemLinkSchema`, `isBlockedStatusTransition(currentCategory, targetCategory, activeBlockerCount): boolean`, `normalizeLinkEdge(itemId, targetItemId, direction): { linkType, sourceId, targetId }`, `resolveLinkDirection(itemId, sourceId, targetId, linkType): WorkItemLinkDirection`
  - `src/shared/quick-filters.ts`: `quickFilterKeys` includes `'blocked'`; `boardQuickFilters` retains `'blocked'`
  - `src/shared/view-config.ts`: `TableRow.blockedByCount: number`
  - `src/shared/board-model.ts`: `BoardCard.blockedByCount: number`, `CardFieldPrefs.blocked: boolean` (default `true`)

- [ ] **Step 1: Write the failing unit tests in `tests/unit/work-item-links.test.ts`**

Test assertions:

- `normalizeLinkEdge(a, b, 'blocked_by')` returns `{ linkType: 'blocks', sourceId: b, targetId: a }`.
- `normalizeLinkEdge(a, b, 'blocks')` returns `{ linkType: 'blocks', sourceId: a, targetId: b }`.
- `normalizeLinkEdge(b, a, 'relates_to')` and `normalizeLinkEdge(a, b, 'relates_to')` produce identical `{ linkType: 'relates_to', sourceId: min(a,b), targetId: max(a,b) }` (same for `'duplicates'`).
- `resolveLinkDirection` inverts `blocks` to `blocked_by` when `itemId === targetId` and preserves undirected types.
- `isBlockedStatusTransition`: returns `true` for `('unstarted', 'started', 1)`, `('unstarted', 'completed', 2)`, `('started', 'completed', 1)`, and `('completed', 'started', 1)` (entering `started` or `completed` from another category while `activeBlockerCount > 0`); returns `false` for `('started', 'started', 1)`, `('completed', 'completed', 1)`, `('started', 'unstarted', 1)`, and any call with `activeBlockerCount === 0`.
- `parseQuickFilters('mine,blocked,open')` returns `['mine', 'open', 'blocked']`; `boardQuickFilters(['open', 'blocked'])` returns `['blocked']`.
- `parseCardFieldPrefs(null).blocked === true` and `parseCardFieldPrefs('{"blocked":false}').blocked === false`.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/work-item-links.test.ts`
Expected: FAIL (`Cannot find module '@/shared/work-item-links'`)

- [ ] **Step 3: Create `db/migrations/014_work_item_links.sql` and register its SHA-256 in `tests/arch/ratchet-baseline.json`**

Write exact SQL from Spec §4 A1 (`work_item_links` table, composite FKs to `work_items(project_id, id)`, `CHECK (source_id <> target_id)`, `CHECK (link_type = 'blocks' OR source_id < target_id)`, unique edge index, partial unique `blocks` pair index, `by_source` and `by_target` indexes, and `-- Down Migration`). Compute SHA-256 with `sha256sum db/migrations/014_work_item_links.sql` and add `"014_work_item_links.sql"` to `tests/arch/ratchet-baseline.json`.

- [ ] **Step 4: Implement `src/shared/work-item-links.ts` and update `quick-filters.ts`, `view-config.ts`, `board-model.ts`**

- Implement `src/shared/work-item-links.ts` with exact types, Zod schemas, `normalizeLinkEdge`, `resolveLinkDirection`, `isBlockedStatusTransition`, and Chinese labels (`linkDirectionLabels`).
- Add `'blocked'` to `quickFilterKeys` in `src/shared/quick-filters.ts`.
- Add `blockedByCount: number` to `TableRow` in `src/shared/view-config.ts`.
- Add `blockedByCount` to `BoardCard` (`Pick<TableRow, ... | 'blockedByCount'>`) and `blocked: boolean` (default `true`) to `CardFieldPrefs`, `defaultCardFields`, `parseCardFieldPrefs` in `src/shared/board-model.ts`.

- [ ] **Step 5: Run unit tests & architecture guards**

Run: `npm run test:unit -- tests/unit/work-item-links.test.ts tests/unit/architecture-guards.test.ts`
Expected: PASS (note: fix any temporary TypeScript fixture missing `blockedByCount` only when touched in Task 3, or verify unit tests pass cleanly).

- [ ] **Step 6: Commit**

```bash
git add db/migrations/014_work_item_links.sql tests/arch/ratchet-baseline.json src/shared/work-item-links.ts src/shared/quick-filters.ts src/shared/view-config.ts src/shared/board-model.ts tests/unit/work-item-links.test.ts
git commit -m "feat(p7b): add work_item_links migration and shared link contracts"
```

---

### Task 2: Server Link Domain Service, Detail Payload & Project Deletion Cascade

**Files:**

- Create: `src/server/work-items/links.ts`
- Modify: `src/server/work-items/detail.ts`
- Modify: `src/server/projects/lifecycle.ts`
- Test: `tests/integration/work-item-links.test.ts`

**Interfaces:**

- Consumes: `src/shared/work-item-links.ts`, `src/server/projects/access.ts` (`requireProject`, `withProjectWriteTx`), `src/server/cursor.ts`
- Produces (`src/server/work-items/links.ts`):
  - `blockedByCountSelectSql: string` (scalar subquery aliasing `"blockedByCount"` for `w`/`s` table aliases)
  - `blockedQuickFilterSql: string` (boolean SQL clause for `w`/`s` table aliases)
  - `listItemLinks(actor: Actor, projectId: Id, itemId: Id): Promise<WorkItemLinkItem[]>`
  - `loadBlockedByCounts(actor: Actor, projectId: Id, itemIds: readonly Id[]): Promise<Map<Id, number>>`
  - `listBlocksEdgesAmongItems(actor: Actor, projectId: Id, itemIds: readonly Id[]): Promise<Array<{ id: Id; sourceId: Id; targetId: Id }>>`
  - `listLinkCandidates(actor: Actor, projectId: Id, raw: { itemId: Id; direction: WorkItemLinkDirection; search?: string; cursor?: string }): Promise<Page<LinkCandidate>>`
  - `createWorkItemLink(actor: Actor, projectId: Id, raw: CreateWorkItemLinkInput): Promise<WorkItemLinkItem>`
  - `deleteWorkItemLink(actor: Actor, projectId: Id, raw: { itemId: Id; linkId: Id }): Promise<void>`
- Produces (`src/server/work-items/detail.ts`): `ItemDetailPayload.links: WorkItemLinkItem[]`

- [ ] **Step 1: Write failing integration tests in `tests/integration/work-item-links.test.ts`**

Cover:

1. Create `blocked_by`, `blocks`, `relates_to`, `duplicates` across scopes (iteration ↔ backlog); verify `listItemLinks` returns symmetric perspective from both endpoints in deterministic order (`blocked_by`, `blocks`, `relates_to`, `duplicates`, then `target.number ASC, id ASC`).
2. Self-link rejected (`invalid`); duplicate undirected (`relates_to`/`duplicates`) in reversed direction rejected (`conflict`); reverse `blocks` pair (`A blocks B` then `B blocks A`) rejected (`conflict`); different types between same pair (`relates_to` + `blocks`) allowed.
3. Multi-hop DAG cycle (`A -> B -> C`, attempting `C -> A`) rejected (`conflict`).
4. **Review Focus #1**: Cycle through an archived item (`A -> B`, archive `B`, `B -> C` already exists before archiving `B`, attempting `C -> A`) rejected (`conflict`).
5. **Review Focus #2**: Creating link to archived target rejected (`conflict`); deleting an existing link from active item `A` whose target `B` was archived succeeds; deleting from archived acting item `B` rejected (`conflict`); archived project rejects create/delete (`conflict`).
6. Per-item 50-link limit (`LINK_MAX_PER_ITEM`) rejects 51st link (`conflict`).
7. Creating/deleting links does NOT increment `work_items.version` and does NOT insert any `work_item_events` rows.
8. Cross-project link attempt returns `not_found`; `listLinkCandidates` excludes self, archived items, and already-linked items for the requested `direction`, and matches title or `CODE-N`.
9. `loadItemDetailPayload` includes `links`; `deleteProject` cleanly removes `work_item_links` without FK errors.

- [ ] **Step 2: Run integration test to verify it fails**

Ensure test Postgres is running (`docker compose -f compose.dev.yaml up -d --wait postgres-test` and load `.env.example`), run migration `npm run db:migrate` (against test DB via test harness), then:
Run: `npm run test:integration -- tests/integration/work-item-links.test.ts`
Expected: FAIL (`Cannot find module '@/server/work-items/links'`)

- [ ] **Step 3: Implement `src/server/work-items/links.ts`, wire `detail.ts` and `lifecycle.ts`**

- Implement `src/server/work-items/links.ts` (keep `<= 450` lines):
  - `blockedByCountSelectSql` and `blockedQuickFilterSql` per Spec §4 A2.
  - `createWorkItemLink`: inside `withProjectWriteTx(actor, projectId, 'write', ...)`, lock both items ordered by `id` (`FOR UPDATE`), verify both exist & `archived_at IS NULL`, check count `< LINK_MAX_PER_ITEM` for both endpoints, normalize via `normalizeLinkEdge`, check existing duplicate / reverse `blocks`, run `WITH RECURSIVE` cycle check (depth cap 200, including all project `blocks` rows) when `linkType === 'blocks'`, insert and return hydrated `WorkItemLinkItem`.
  - `deleteWorkItemLink`: inside `withProjectWriteTx(actor, projectId, 'write', ...)`, verify acting `itemId` exists and `archived_at IS NULL`, verify link exists for `(projectId, linkId)` involving `itemId`, then delete.
  - `listLinkCandidates`: cursor-paginated 20/page matching `listParentCandidates` pattern, excluding `id = itemId`, archived items, and existing links conflicting with `direction` (`blocks`/`blocked_by` excludes any existing `blocks` pair in either direction; undirected excludes existing same `link_type`).
- Update `src/server/work-items/detail.ts`: add `listItemLinks(actor, projectId, itemId)` to `Promise.all` and return `links`.
- Update `src/server/projects/lifecycle.ts`: add `await client.query('delete from work_item_links where project_id=$1', [projectId]);` right before `delete from work_items`.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/work-item-links.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/links.ts src/server/work-items/detail.ts src/server/projects/lifecycle.ts tests/integration/work-item-links.test.ts
git commit -m "feat(p7b): implement work item links service, cycle guard, and delete cascade"
```

---

### Task 3: Integrate `blockedByCount` & `qf=blocked` into Table, Board & My Tasks (Zero Query Budget Regression)

**Files:**

- Modify: `src/server/views/quick-filters.ts`
- Modify: `src/server/views/queries.ts` (MUST remain `<= 507` lines!)
- Modify: `src/server/views/board.ts`
- Modify: `src/server/work-items/my-tasks.ts`
- Test: `tests/integration/work-item-links.test.ts`, `tests/integration/query-budgets.test.ts`

**Interfaces:**

- Consumes: `src/server/work-items/links.ts` (`blockedByCountSelectSql`, `blockedQuickFilterSql`)
- Produces:
  - `queryTable`, `allMatchingRows`, `queryBoard`: every row/card has accurate `blockedByCount: number` and supports `quickFilters: ['blocked']`
  - `MyTaskItem.blockedByCount: number` in `src/server/work-items/my-tasks.ts`

- [ ] **Step 1: Add failing integration tests for Table/Board/MyTasks `blockedByCount` & `qf=blocked`**

Extend `tests/integration/work-item-links.test.ts` to assert:

- **Review Focus #3**: Unfinished item B blocked by unfinished A has `blockedByCount === 1` and matches `qf=['blocked']` in `queryTable` (flat & hierarchy), `queryBoard`, and `listMyWorkItems`. Once A is moved to `completed` (or archived), B's `blockedByCount === 0` and B no longer matches `qf=['blocked']`. Likewise, if A is still unfinished and B transitions to `completed` (or is archived), B's `blockedByCount === 0` and B does not match `qf=['blocked']`.
- `queryTable` / `queryBoard` / `readListItems` remain within `tests/arch/ratchet-baseline.json` `queryCountMax`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/work-item-links.test.ts`
Expected: FAIL (`blockedByCount` undefined / `blocked` quick filter not applied)

- [ ] **Step 3: Wire `blockedByCountSelectSql` & `blockedQuickFilterSql` into `quick-filters.ts`, `queries.ts`, `board.ts`, `my-tasks.ts`**

- `src/server/views/quick-filters.ts`: import `blockedQuickFilterSql` and push it when `key === 'blocked'`.
- `src/server/views/queries.ts`: import `blockedByCountSelectSql` from `../work-items/links`, append `, ${blockedByCountSelectSql}` to `tableRowSelect`, include `'blockedByCount'` in `TableRowDb`. **Strict ratchet check**: keep `queries.ts <= 507` lines (compact an import or blank line if needed so line count never exceeds 507!).
- `src/server/views/board.ts`: append `, ${blockedByCountSelectSql}` to `cardSelect` (note `BoardRow` inherits `blockedByCount` from `BoardCard`).
- `src/server/work-items/my-tasks.ts`: add `blockedByCount: number` to `MyTaskItem` and `MyTaskRowDb`, append `, ${blockedByCountSelectSql}` to the `listMyWorkItems` SELECT list.

- [ ] **Step 4: Run integration tests, query budget tests, and architecture guards**

Run: `npm run test:integration -- tests/integration/work-item-links.test.ts tests/integration/query-budgets.test.ts`
Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: PASS (all query budgets green and `queries.ts <= 507` lines)

- [ ] **Step 5: Commit**

```bash
git add src/server/views/quick-filters.ts src/server/views/queries.ts src/server/views/board.ts src/server/work-items/my-tasks.ts tests/integration/work-item-links.test.ts
git commit -m "feat(p7b): wire blockedByCount and blocked quick filter into views"
```

---

### Task 4: Read-Only REST API, MCP Tool & OpenAPI Sync

**Files:**

- Modify: `src/server/integrations/read-model.ts`
- Modify: `src/server/integrations/mcp.ts`
- Modify: `src/app/api/v1/[...path]/route.ts`
- Modify: `docs/api/openapi.yaml`
- Modify: `docs/ai-integration.md`
- Test: `tests/integration/work-item-links.test.ts` (and verify existing API/MCP/OpenAPI guard tests)

**Interfaces:**

- Consumes: `src/server/work-items/links.ts` (`listItemLinks`, `loadBlockedByCounts`)
- Produces:
  - `list_items` response items include `blockedByCount: number`
  - New `readInputs.list_item_links` (`{ projectId, itemId }`), REST `GET /api/v1/projects/:projectId/items/:itemId/links`, MCP tool `list_item_links`

- [ ] **Step 1: Write failing API/MCP integration tests**

In `tests/integration/work-item-links.test.ts` (or a dedicated `describe` block):

- Token with default metadata-only permission (`allow_comments = false`) calls `GET /api/v1/projects/:projectId/items?scope=...` (list mode and single `itemId` mode) and receives `blockedByCount` (`1` when blocked, `0` when target completed or predecessor completed).
- Same token calls `GET /api/v1/projects/:projectId/items/:itemId/links` and MCP `list_item_links`: returns `{ projectId, itemId, items }` matching exact OpenAPI schema (including archived items), returns `404` for cross-project or nonexistent item, and response JSON contains no email/login/description/password/token fields.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/work-item-links.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `read-model.ts`, `mcp.ts`, `api/v1/[...path]/route.ts`, `openapi.yaml`, `ai-integration.md`**

- `src/server/integrations/read-model.ts`:
  - Add `list_item_links: project.extend({ itemId: idSchema })` to `readInputs`.
  - Pass `blockedByCount` into `workItem(...)` (in `list_items` list mode take `row.blockedByCount` directly with 0 extra queries; in single-`itemId` mode fetch via `loadBlockedByCounts(actor, p.id, [w.id])`).
  - Handle `case 'list_item_links'` calling `listItemLinks(actor, projectId, itemId)` and mapping each item to Spec §4 A4 shape (`id`, `linkType`, `direction`, `target: { id, number, shortNumber, title, type, statusId, statusCategory, scope, archivedAt, url }`, `createdAt`).
- `src/server/integrations/mcp.ts`: add English description for `list_item_links` in `descriptions`.
- `src/app/api/v1/[...path]/route.ts`: add `if (path.length === 5 && resource === 'items' && report === 'links') return json(await read('list_item_links', actor, { projectId, itemId: resourceId }));`.
- `docs/api/openapi.yaml`: add `blockedByCount` (`type: integer`, `minimum: 0`) to `WorkItem` required & properties; add `/projects/{projectId}/items/{itemId}/links` path and `WorkItemLink` / `WorkItemLinkTarget` schemas (`additionalProperties: false`).
- `docs/ai-integration.md`: document `blockedByCount` on `list_items` and the new `list_item_links` endpoint/tool.

- [ ] **Step 4: Run API/MCP, OpenAPI, and query-budget tests**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Run: `npm run test:integration -- tests/integration/work-item-links.test.ts tests/integration/query-budgets.test.ts`
Expected: PASS (run any OpenAPI contract test under `tests/` too, e.g. `grep -l openapi tests/**/*`)

- [ ] **Step 5: Commit**

```bash
git add src/server/integrations/read-model.ts src/server/integrations/mcp.ts src/app/api/v1/[...path]/route.ts docs/api/openapi.yaml docs/ai-integration.md tests/integration/work-item-links.test.ts
git commit -m "feat(p7b): expose blockedByCount and list_item_links in REST API and MCP"
```

---

### Task 5: Stage A Server Actions & UI (Detail Links/Banner/Confirm, Table/Board/MyTasks Badges & Warning Toast)

**Files:**

- Create: `src/actions/work-item-links.ts`
- Create: `src/ui/workspace/blocked-badge.tsx`
- Create: `src/ui/item-detail/links-section.tsx`
- Create: `src/ui/item-detail/blocked-banner.tsx`
- Create: `src/ui/item-detail/blocked-confirm-dialog.tsx`
- Modify: `tests/support/action-permission-matrix.ts`
- Modify: `src/ui/workspace/toast.ts` (keep `<= 3` `CSSProperties` declarations!)
- Modify: `src/ui/workspace/quick-filter-bar.tsx`
- Modify: `src/ui/item-detail/item-detail-editor.tsx` (keep `<= 891` lines!)
- Modify: `src/ui/table/work-table.tsx`
- Modify: `src/ui/board/board.tsx`
- Modify: `src/ui/board/board-toolbar.tsx`
- Modify: `src/ui/my-tasks/my-tasks.tsx`

**Interfaces:**

- Consumes: `src/server/work-items/links.ts`, `src/shared/work-item-links.ts`
- Produces (`src/actions/work-item-links.ts`):
  - `searchLinkCandidatesAction(projectId, raw)` -> `{ ok: true; candidates: LinkCandidate[]; nextCursor: string | null } | { ok: false; error: string }`
  - `createWorkItemLinkAction(projectId, raw)` -> `{ ok: true; link: WorkItemLinkItem } | { ok: false; error: string }`
  - `deleteWorkItemLinkAction(projectId, raw)` -> `{ ok: true } | { ok: false; error: string }`
- Produces (`src/ui/workspace/toast.ts`): `notifyWarning(message: string): void`
- Produces (`src/ui/workspace/blocked-badge.tsx`): `BlockedBadge({ count, compact? })`

- [ ] **Step 1: Implement `src/actions/work-item-links.ts` and register in `tests/support/action-permission-matrix.ts`**

All 3 exports wrapped with `withProtectedAction`, revalidating `/projects/${projectId}`, `/projects/${projectId}/items/${itemId}`, `/my-tasks` on write, and registered in `ACTION_PERMISSION_MATRIX` (`searchLinkCandidatesAction`: `project-read` / `allow`; `createWorkItemLinkAction` & `deleteWorkItemLinkAction`: `project-write` / `reject`).

- [ ] **Step 2: Add `notifyWarning` to `src/ui/workspace/toast.ts` and create `src/ui/workspace/blocked-badge.tsx` + update `quick-filter-bar.tsx`**

- `toast.ts`: add `notifyWarning(message: string)` reusing existing `containerStyle` and `messageStyle` (0 new `CSSProperties` declarations) and calling `toast.warning(...)`.
- `blocked-badge.tsx`: Tailwind v4 amber/rose compact pill `阻塞 {count}` with `AlertTriangle` or `Ban` icon and `title="有 ${count} 个未完成前置依赖"`.
- `quick-filter-bar.tsx`: add `{ key: 'blocked', label: '已阻塞' }` to `quickFilterOptions`.

- [ ] **Step 3: Build Detail UI components (`blocked-banner.tsx`, `blocked-confirm-dialog.tsx`, `links-section.tsx`) and mount in `item-detail-editor.tsx`**

- `blocked-banner.tsx`: renders when `!effectiveReadOnly && item.statusCategory !== 'completed' && activeBlockers.length > 0`, listing up to 3 blockers with clickable in-drawer/page hrefs.
- `blocked-confirm-dialog.tsx`: `shadcn/ui Dialog` listing active blockers with「仍要继续」and「取消」buttons.
- `links-section.tsx`: 4 semantic groups (`前置依赖（被阻塞）`, `阻塞以下工作项`, `普通关联`, `重复`), inline「+ 添加关联」form with 4-direction `<select>` + `Combobox` candidate search (`searchLinkCandidatesAction`), optimistic/refreshed state, remove button, clickable links preserving drawer/page mode.
- `item-detail-editor.tsx`: track `links` state override (exact same pattern as `attachmentsOverride`), derive `activeBlockers`, render `BlockedBanner` near header and `LinksSection` below `HierarchySection`, intercept submit with `BlockedConfirmDialog` when `isBlockedStatusTransition(item.statusCategory, nextStatusCategory, activeBlockers.length)` is true. Verify `item-detail-editor.tsx <= 891` lines.

- [ ] **Step 4: Wire `BlockedBadge` & warning toast into `work-table.tsx`, `board.tsx`, `board-toolbar.tsx`, `my-tasks.tsx`**

- `work-table.tsx`: show `<BlockedBadge count={row.blockedByCount} />` in title cell; on inline status update when `isBlockedStatusTransition(row.statusCategory, target.category, row.blockedByCount)`, call `notifyWarning(\`状态已更新，但仍有 ${row.blockedByCount} 个前置依赖未完成\`)`.
- `board-toolbar.tsx`: add `{ key: 'blocked', label: '阻塞状态' }` to `cardFieldOptions`.
- `board.tsx`: show `<BlockedBadge count={card.blockedByCount} compact />` when `cardFields.blocked && card.blockedByCount > 0`; on drag/select status update when `isBlockedStatusTransition`, call `notifyWarning(...)`.
- `my-tasks.tsx`: show `<BlockedBadge count={item.blockedByCount} compact />` in title area and call `notifyWarning(...)` on inline status transition when blocked.

- [ ] **Step 5: Run Stage A quality & guard checks**

Run: `npm run check`
Expected: PASS (0 lint, 0 typecheck, 0 unit/guard/ratchet errors)

- [ ] **Step 6: Commit**

```bash
git add src/actions/work-item-links.ts tests/support/action-permission-matrix.ts src/ui/workspace/toast.ts src/ui/workspace/blocked-badge.tsx src/ui/workspace/quick-filter-bar.tsx src/ui/item-detail/links-section.tsx src/ui/item-detail/blocked-banner.tsx src/ui/item-detail/blocked-confirm-dialog.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/table/work-table.tsx src/ui/board/board.tsx src/ui/board/board-toolbar.tsx src/ui/my-tasks/my-tasks.tsx
git commit -m "feat(p7b): add work item links UI, blocked badges, and soft transition warnings"
```

---

### Task 6: Pure Timeline Geometry, Rollup & Connector Engine (`src/shared/timeline-model.ts`)

**Files:**

- Create: `src/shared/timeline-model.ts`
- Modify: `src/shared/workspace-model.ts`
- Test: `tests/unit/timeline-model.test.ts`

**Interfaces:**

- Consumes: `src/shared/contracts.ts`, `src/shared/work-item-types.ts`
- Produces (`src/shared/workspace-model.ts`):
  - `WorkspaceTab = 'table' | 'board' | 'timeline' | 'stats' | 'changes'`
  - `ScopeRedirectQuery` adds `scale?: TimelineScale; group?: TimelineGroupBy`
  - `resolveScopeRedirect('timeline', ...)` outputs `tab=timeline` + preserved `scale`/`group`
- Produces (`src/shared/timeline-model.ts`):
  - `TIMELINE_MAX_ITEMS = 500`, `timelineScales = ['day', 'week', 'month'] as const`, `timelineGroupBys = ['hierarchy', 'assignee'] as const`
  - Types: `TimelineScale`, `TimelineGroupBy`, `TimelineItem` (includes `blockedByCount`, `hasActiveChildInScope`, `parentId`, `parentNumber`, `parentArchived`, `childProgress`, `statusName`, `statusColor`, `statusCategory`, `assigneeId`, `assigneeName`, `assigneeActive`, `startDate`, `dueDate`, `estimateDays`, `version`), `TimelineEdge` (`{ id, sourceId, targetId }`), `TimelineBarKind = 'explicit' | 'single_start' | 'single_due' | 'envelope'`, `ResolvedTimelineBar`, `TimelineRow` (discriminated union: `group_header` | `item`), `TimelineViewport`, `TimelineConnector`
  - Pure functions:
    - `parseTimelineScale(raw?: string): TimelineScale` (default `'week'`)
    - `parseTimelineGroupBy(raw?: string): TimelineGroupBy` (default `'hierarchy'`)
    - `resolveTimelineRange(items, iteration, todayIso, scale): TimelineViewport`
    - `resolveItemBar(item, visibleChildren): ResolvedTimelineBar | null`
    - `buildTimelineRows(items, groupBy, collapsedIds): { rows: TimelineRow[]; unscheduled: TimelineItem[] }`
    - `computeDependencyConnectors(rows, edges, viewport, rowHeights): TimelineConnector[]`
    - `computeDraggedDates(item: Pick<TimelineItem, 'startDate' | 'dueDate'>, mode: 'move' | 'resize-start' | 'resize-end', deltaDays: number): { startDate: string | null; dueDate: string | null }`
    - `computeQuickScheduleDates(estimateDays: number | null, iteration: Pick<Iteration, 'startsOn' | 'endsOn'> | undefined, todayIso: string): { startDate: string; dueDate: string }`

- [ ] **Step 1: Write comprehensive failing unit tests in `tests/unit/timeline-model.test.ts`**

Test assertions:

1. `resolveTimelineRange`: handles iteration scope (union of iteration dates + out-of-range item dates + scale padding), backlog with items, and empty backlog fallback `[today - 7d, today + 35d]`; aligns left edge to Monday (`week`) or 1st of month (`month`); generates accurate `pxPerDay` (`36`/`18`/`6`) and weekend flags.
2. `resolveItemBar`: explicit range `[start, due]`; single-sided `startDate` only (`single_start`) and `dueDate` only (`single_due`); undated parent with scheduled children yields `envelope` spanning `[minChildStart, maxChildEnd]`; undated parent with no scheduled children returns `null`.
3. `buildTimelineRows`:
   - `hierarchy` mode nests children under parent (`depth: 1`), collapses children when parent in `collapsedIds`, keeps orphan child at `depth: 0`, collects undated non-envelope items in `unscheduled`.
   - `assignee` mode orders active assignees alphabetically, inactive next, unassigned last; keeps envelope parents scheduled (consistent with `hierarchy` mode).
   - **Review Focus #4**: In `assignee` mode, group header `estimateDaysSum` skips any item with `hasActiveChildInScope === true` even when its children are not present in that assignee's group (matching P4 leaf-first dedup).
4. **Review Focus #5**: `computeDraggedDates`:
   - `move` on explicit range shifts both dates equally;
   - `move` on `dueDate`-only item shifts `dueDate` and keeps `startDate: null`; `move` on `startDate`-only shifts `startDate` and keeps `dueDate: null`;
   - `resize-start` on `dueDate`-only sets `[dueDate + delta, dueDate]` clamped `<= dueDate`;
   - `resize-end` on `startDate`-only sets `[startDate, startDate + delta]` clamped `>= startDate`;
   - clamping guarantees `startDate <= dueDate` for arbitrary large positive/negative `deltaDays`.
5. `computeQuickScheduleDates`: in iteration clamps within `[startsOn, endsOn]` starting at `max(today, startsOn)` (or `startsOn` if `today > endsOn`), duration `Math.max(1, Math.ceil(estimateDays ?? 1))`; in backlog starts at `todayIso`.
6. `computeDependencyConnectors`: omits edges where either endpoint is hidden/collapsed/unscheduled; marks `conflict: true` iff `source.statusCategory !== 'completed' && targetStart < sourceEnd`; marks `conflict: false` when `source.statusCategory === 'completed'` or `targetStart >= sourceEnd`.
7. `resolveScopeRedirect('timeline', ...)` preserves `tab=timeline`, `scale`, `group`, `q`, `qf`.

- [ ] **Step 2: Run unit tests to verify they fail**

Run: `npm run test:unit -- tests/unit/timeline-model.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/shared/timeline-model.ts` and update `src/shared/workspace-model.ts`**

Keep `src/shared/timeline-model.ts <= 480` lines using pure UTC calendar-day arithmetic (no local `Date` timezone drift). Update `src/shared/workspace-model.ts` for `'timeline'`.

- [ ] **Step 4: Run unit tests to verify they pass**

Run: `npm run test:unit -- tests/unit/timeline-model.test.ts tests/unit/architecture-guards.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/shared/timeline-model.ts src/shared/workspace-model.ts tests/unit/timeline-model.test.ts
git commit -m "feat(p7b): implement pure timeline geometry, rollup, and dependency connector model"
```

---

### Task 7: Timeline Server Query (`queryTimeline`) & Schedule Action

**Files:**

- Create: `src/server/views/timeline.ts`
- Create: `src/actions/timeline.ts`
- Modify: `tests/support/action-permission-matrix.ts`
- Test: `tests/integration/timeline.test.ts`

**Interfaces:**

- Consumes: `src/server/views/queries.ts` (`matchingSql`, `tableRowFrom`, `tableRowSelect`), `src/server/work-items/links.ts` (`listBlocksEdgesAmongItems`), `src/server/work-items/hierarchy.ts` (`loadHierarchySummaries`), `src/server/reporting/timezone.ts` (`resolveTimezone`, `todayInTimezone`), `src/server/work-items/commands.ts` (`editItem`), `src/shared/timeline-model.ts`
- Produces (`src/server/views/timeline.ts`):
  - `TimelineQueryResult = { items: TimelineItem[]; edges: TimelineEdge[]; totalCount: number; truncated: boolean; todayIso: string }`
  - `queryTimeline(actor: Actor, projectId: Id, scope: Scope, input: { filters: Filters; search?: string; quickFilters?: readonly QuickFilterKey[] }): Promise<TimelineQueryResult>`
- Produces (`src/actions/timeline.ts`):
  - `updateTimelineScheduleAction(projectId: Id, itemId: Id, version: number, dates: { startDate: string | null; dueDate: string | null }): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>`

- [ ] **Step 1: Write failing integration tests in `tests/integration/timeline.test.ts`**

Cover:

1. `queryTimeline` returns scheduled + unscheduled active items in scope (excludes archived items), accurate `blockedByCount`, accurate `hasActiveChildInScope` (**Review Focus #4**: true for parent even when filtered to parent's assignee while child belongs to another assignee), and `edges` containing only `blocks` links where both endpoints are in the loaded items.
2. Respects `search`, `filters`, and `quickFilters: ['blocked']`; enforces project read permission (`not_found` for non-member).
3. `updateTimelineScheduleAction` (via underlying `editItem` contract + action validation): updates `startDate`/`dueDate`, rejects `startDate > dueDate` (`invalid`), rejects stale `version` (`conflict`), rejects archived project & archived work item (`conflict`), and **allows** editing existing item in an archived iteration (matching `stateful-model.property.test.ts`).

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/timeline.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/server/views/timeline.ts`, `src/actions/timeline.ts`, and update `action-permission-matrix.ts`**

- `src/server/views/timeline.ts`: build `timelineSelect` extending `tableRowSelect` with `, exists (select 1 from work_items c where c.project_id=w.project_id and c.parent_id=w.id and c.archived_at is null and c.iteration_id is not distinct from w.iteration_id) as "hasActiveChildInScope"`, query `LIMIT TIMELINE_MAX_ITEMS + 1` (plus `count(*) over()::int as "totalCount"` in the same SELECT so 0 extra queries!), then `Promise.all([loadHierarchySummaries(...), listBlocksEdgesAmongItems(...)])`.
- `src/actions/timeline.ts`: `'use server'`, `withProtectedAction`, validates `startDate`/`dueDate` with `z.iso.date().nullable()`, calls `editItem(actor, projectId, itemId, version, { startDate, dueDate })`, revalidates `/projects/${projectId}`, `/projects/${projectId}/stats`, `/workload`, `/my-tasks`.
- Register `updateTimelineScheduleAction` in `tests/support/action-permission-matrix.ts` (`project-write` / `reject`).

- [ ] **Step 4: Run integration tests & guards**

Run: `npm run test:integration -- tests/integration/timeline.test.ts`
Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/views/timeline.ts src/actions/timeline.ts tests/support/action-permission-matrix.ts tests/integration/timeline.test.ts
git commit -m "feat(p7b): implement timeline query service and schedule update action"
```

---

### Task 8: Timeline UI Components & Workspace Tab Integration

**Files:**

- Create: `src/ui/timeline/timeline-toolbar.tsx`
- Create: `src/ui/timeline/timeline-bar.tsx`
- Create: `src/ui/timeline/timeline-connectors.tsx`
- Create: `src/ui/timeline/timeline-unscheduled.tsx`
- Create: `src/ui/timeline/timeline-grid.tsx`
- Create: `src/ui/timeline/timeline-view.tsx`
- Modify: `src/ui/workspace/query-parsers.ts`
- Modify: `src/ui/workspace/project-header.tsx`
- Modify: `src/app/projects/[projectId]/page.tsx`
- Modify: `src/app/projects/[projectId]/stats/page.tsx`
- Modify: `src/app/projects/[projectId]/changes/page.tsx`
- Test: `tests/unit/workspace-header.test.ts`

**Interfaces:**

- Consumes: `src/shared/timeline-model.ts`, `src/actions/timeline.ts` (`updateTimelineScheduleAction`), `src/ui/workspace/quick-filter-bar.tsx`, `src/ui/workspace/create-item-dialog.tsx`, `src/ui/workspace/blocked-badge.tsx`, `src/ui/workspace/toast.ts`
- Produces: Complete `?tab=timeline` view inside `ProjectPage` sharing `ItemDetailDrawer`

- [ ] **Step 1: Add `scale` / `group` to `workspaceQueryParsers` and wire `时间线` tab into `ProjectHeader` & project pages**

- `src/ui/workspace/query-parsers.ts`: add `scale: parseAsStringEnum<TimelineScale>(['day', 'week', 'month'])` and `group: parseAsStringEnum<TimelineGroupBy>(['hierarchy', 'assignee'])` to `workspaceQueryParsers`.
- `src/ui/workspace/project-header.tsx`: add `timeline: string` to `tabHrefs` and render `<Link href={tabHrefs.timeline} className="ws-tab" aria-current={activeTab === 'timeline' ? 'page' : undefined}>` with `GanttChart` icon and label `时间线` right after `看板`; update `tests/unit/workspace-header.test.ts` fixture to include `tabHrefs.timeline` and assert the `时间线` tab renders.
- `src/app/projects/[projectId]/stats/page.tsx` & `changes/page.tsx`: pass `timeline: \`/projects/${projectId}?scope=${scopeValue}&tab=timeline\``in`tabHrefs`.
- `src/app/projects/[projectId]/page.tsx`: parse `tab === 'timeline'`, `scale = parseTimelineScale(rawScale)`, `group = parseTimelineGroupBy(rawGroup)`; dispatch `queryTimeline` when `timelineTab`; pass `tabHrefs.timeline` and render `<TimelineView />` alongside shared `<ItemDetailDrawer />`.

- [ ] **Step 2: Implement `src/ui/timeline/` modular components (each `<= 500` lines, pure Tailwind v4 + `--ws-*` tokens)**

- `timeline-toolbar.tsx`: search input (synced via `useWorkspaceSearchSync`), `<QuickFilterBar includeOpen />`, filter popover (status/assignee/type/priority), group switch (`层级树` / `按负责人`), scale segmented buttons (`日` / `周` / `月`), `今天` scroll button, `依赖连线` checkbox toggle (default `true`), and `+ 新建工作项` button (`CreateItemDialog` when `canCreate`).
- `timeline-bar.tsx`: renders `explicit`, `single_start`, `single_due`, and `envelope` bars with `resolveStatusColor`, blocked icon badge, pointer drag (`move` / `resize-start` / `resize-end`) with `4px` click threshold (click opens `?item=<id>` drawer), live date drag tooltip, disabled drag handles when `readOnly` (`projectArchived`).
- `timeline-connectors.tsx`: `<svg className="pointer-events-none ...">` overlay rendering FS orthogonal paths + arrowheads; highlights `conflict` edges in `#e11d48` and hovered endpoint edges in `#2563eb`; `<title>` describes predecessor/successor and conflict dates.
- `timeline-unscheduled.tsx`: collapsible bottom section「未排期工作项（N）」（auto-expanded when 0 scheduled items）listing unscheduled items with clickable title (opens drawer) and「一键排期」button (`computeQuickScheduleDates` + `updateTimelineScheduleAction`, disabled when `readOnly`).
- `timeline-grid.tsx`: `role="region" aria-label="时间线排期"`, responsive sticky left column (`w-[150px] sm:w-[260px]`) + independently scrollable right timeline canvas (`overflow-x-auto`) ensuring zero horizontal page overflow at `390×844`; iteration boundary dashed lines, today line, weekend shading, synchronized SVG connector overlay.
- `timeline-view.tsx`: manages optimistic date overrides by itemId (reverts + `toast.error` on failure — **Review Focus #5**), `collapsedIds` state, `showConnectors` toggle, truncation alert banner if `truncated`, and wires `timeline-toolbar`, `timeline-grid`, `timeline-unscheduled`.

- [ ] **Step 3: Run `npm run check` and `npm run build` to verify compilation, guards, and line ratchets**

Run: `npm run check && npm run build`
Expected: PASS (0 errors, every new file `<= 500` lines, 0 legacy CSS changes)

- [ ] **Step 4: Commit**

```bash
git add src/ui/timeline/ src/ui/workspace/query-parsers.ts src/ui/workspace/project-header.tsx src/app/projects/[projectId]/page.tsx src/app/projects/[projectId]/stats/page.tsx src/app/projects/[projectId]/changes/page.tsx
git commit -m "feat(p7b): build Gantt timeline view and workspace tab integration"
```

---

### Task 9: Playwright E2E Suite & Full Verification Gate (`npm run verify`)

**Files:**

- Create: `tests/e2e/links-timeline.spec.ts`

**Interfaces:**

- Consumes: All Stage A & Stage B routes, actions, and UI components
- Produces: End-to-end verification of full user journeys + `1280×800` & `390×844` overflow checks

- [ ] **Step 1: Write Playwright E2E tests in `tests/e2e/links-timeline.spec.ts`**

Test journeys:

1. **Links & Soft Warning Flow**: Open item B in drawer → add predecessor A (`前置依赖（被阻塞）`) and ordinary relation C → verify top blocked banner and `LinksSection` display → attempt circular dependency `B blocks A` from A's drawer and verify conflict alert → close drawer and verify Table shows `阻塞 1` badge + `已阻塞` quick filter narrows list to B → switch to Board and verify `阻塞 1` badge + `已阻塞` filter → open B in drawer, move status to `started`, verify `BlockedConfirmDialog` appears, click「仍要继续」and confirm status saves.
2. **Timeline Scheduling & Dependency Flow**: Click `时间线` tab → verify scheduled items render bars, undated parent renders envelope bar, and unscheduled item appears in「未排期工作项」→ click「一键排期」and verify item moves onto timeline and persists across reload → verify SVG dependency connector renders between A and B (and marks `data-conflict="true"` when B starts before unfinished A ends) → drag bar body / right resize handle to reschedule and verify updated dates persist after reload → switch to `按负责人` grouping and `日`/`月` scales → click bar to open detail drawer.
3. **Dual-Viewport Zero Overflow**: Assert `document.documentElement.scrollWidth <= window.innerWidth` on `/projects/:id?tab=timeline` and open detail drawer at both `1280×800` and `390×844`.

- [ ] **Step 2: Run the new E2E spec**

Run: `npm run test:e2e -- tests/e2e/links-timeline.spec.ts`
Expected: PASS

- [ ] **Step 3: Run full repository verification gate**

Run: `npm run verify`
Expected: PASS (check + build + integration + E2E all green)

- [ ] **Step 4: Commit**

```bash
git add tests/e2e/links-timeline.spec.ts
git commit -m "test(p7b): add E2E tests for work item links and timeline view"
```
