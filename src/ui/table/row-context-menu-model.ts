import { statusLabel } from '@/shared/i18n/status';
import type { Id, ItemType, Scope } from '@/shared/contracts';
import { translate, type MessageKey } from '@/shared/i18n';
import type { TableRow } from '@/shared/view-config';
import type { BuiltinRequiredFieldKey, Iteration, Status } from '@/shared/work-item-types';
import { allowedStatusOptions, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';

export type MenuTranslate = (key: MessageKey, params?: Record<string, string | number>) => string;
const defaultT: MenuTranslate = (key, params) => translate('zh-CN', key, params);

export type RowContextMenuMode = 'single' | 'bulk';
export type RowContextMenuTriggerKind = 'contextmenu' | 'button';
export type OutsidePressDecision = 'cancel-switch' | 'close';

export type InactiveCurrentStatus = {
  id: Id;
  name: string;
  category: Status['category'];
  color: Status['color'];
};

export type MoveScopeTarget = {
  key: string;
  label: string;
  scope: Scope;
};

export type RowMenuCapabilities = {
  canEditTitle: boolean;
  canCreateSubtask: boolean;
  canToggleChildren: boolean;
  canUnlinkParent: boolean;
  bulkCanUnlinkParent: boolean;
  canArchive: boolean;
  canRestore: boolean;
  needsRestoreStatusSelection: boolean;
  includeUnassigned: boolean;
  allowedStatuses: Status[];
  inactiveCurrentStatus: InactiveCurrentStatus | null;
};

const CONTEXT_MENU_IGNORE_SELECTOR = 'input, textarea, [contenteditable="true"], [data-context-menu-ignore]';

/** Determines whether the row menu operates on the target row alone or the multi-selected rows. */
export function resolveRowContextMenuMode({
  rowId,
  selectedIds,
  triggerKind,
  locked,
}: {
  rowId: Id;
  selectedIds: ReadonlySet<Id>;
  triggerKind: RowContextMenuTriggerKind;
  locked: boolean;
}): RowContextMenuMode {
  if (locked || triggerKind === 'button') return 'single';
  if (selectedIds.size >= 2 && selectedIds.has(rowId)) return 'bulk';
  return 'single';
}

/** Preserves native browser context menu inside editable controls or opted-out regions. */
export function shouldIgnoreRowContextMenu(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const candidate = target as { closest?: (selector: string) => unknown };
  if (typeof candidate.closest !== 'function') return false;
  return Boolean(candidate.closest(CONTEXT_MENU_IGNORE_SELECTOR));
}

/** Classifies an outside-press event so cross-row right-clicks and trigger clicks delegate cleanly without Base UI closing prematurely. */
export function classifyOutsidePressForRowMenu({
  target,
  button,
}: {
  target: EventTarget | null;
  button: number | undefined;
  activeRowId?: Id | null;
  activeTriggerKind?: RowContextMenuTriggerKind | null;
}): OutsidePressDecision {
  if (!target || typeof target !== 'object') return 'close';
  const candidate = target as { closest?: (selector: string) => unknown };
  if (typeof candidate.closest !== 'function') return 'close';

  const triggerEl = candidate.closest('[data-row-menu-trigger]');
  if (triggerEl && (button === 0 || button === undefined)) {
    return 'cancel-switch';
  }

  if (button === 2 && candidate.closest('[data-row-context-target]') && !shouldIgnoreRowContextMenu(target)) {
    return 'cancel-switch';
  }

  return 'close';
}

/** Lists valid destination scopes (backlog and active iterations) excluding the current scope. */
export function buildMoveScopeTargets(
  currentScope: Scope,
  iterations: readonly Iteration[],
  t: MenuTranslate = defaultT,
): MoveScopeTarget[] {
  const targets: MoveScopeTarget[] = [];
  if (currentScope.kind !== 'backlog') {
    targets.push({ key: 'backlog', label: t('tbl.row.backlog'), scope: { kind: 'backlog' } });
  }
  for (const iteration of iterations) {
    if (iteration.archivedAt) continue;
    if (currentScope.kind === 'iteration' && currentScope.iterationId === iteration.id) continue;
    targets.push({
      key: `iteration:${iteration.id}`,
      label: iteration.name,
      scope: { kind: 'iteration', iterationId: iteration.id },
    });
  }
  return targets;
}

/** Removes only the row affected by a single-row move/archive action, preserving other checked rows. */
export function reconcileSelectionAfterSingleAction(selected: readonly Id[], affectedId: Id): Id[] {
  if (!selected.includes(affectedId)) return selected as Id[];
  return selected.filter((id) => id !== affectedId);
}

/** Checks whether switching picked rows to `nextType` requires remapping incompatible statuses. */
export function resolveBulkTypeCompatibility(
  statuses: readonly Status[],
  pickedRows: readonly Pick<TableRow, 'type' | 'statusId'>[],
  nextType: ItemType,
): { needsRemap: boolean } {
  const allowedIds = new Set(allowedStatusOptions(statuses, undefined, nextType).map((status) => status.id));
  const needsRemap = pickedRows.some((row) => row.type !== nextType && !allowedIds.has(row.statusId));
  return { needsRemap };
}

/** Computes available menu actions and allowed status options for a row and optional bulk selection. */
export function buildRowMenuCapabilities({
  row,
  pickedRows,
  statuses,
  workflow,
  requiredBuiltinFields,
  hasNestedChildren,
  canCreate,
  archived,
  readOnly,
  t = defaultT,
}: {
  t?: MenuTranslate;
  row: Pick<TableRow, 'depth' | 'parentId' | 'type' | 'statusId'>;
  pickedRows: readonly Pick<TableRow, 'parentId'>[];
  statuses: readonly Status[];
  workflow?: ProjectWorkflowConfig;
  requiredBuiltinFields: readonly BuiltinRequiredFieldKey[];
  hasNestedChildren: boolean;
  canCreate: boolean;
  archived: boolean;
  readOnly: boolean;
}): RowMenuCapabilities {
  const locked = archived || readOnly;
  const currentStatus = statuses.find((status) => status.id === row.statusId);
  const statusApplicable = Boolean(currentStatus?.enabled && currentStatus.applicableTypes.includes(row.type));

  const allowedStatuses = locked ? [] : allowedStatusOptions(statuses, workflow, row.type, row.statusId);
  const inactiveCurrentStatus: InactiveCurrentStatus | null =
    !locked && currentStatus && !allowedStatuses.some((status) => status.id === currentStatus.id)
      ? {
          id: currentStatus.id,
          name: currentStatus.enabled
            ? statusLabel(currentStatus.name, t)
            : `${statusLabel(currentStatus.name, t)}${t('tbl.row.disabledSuffix')}`,
          category: currentStatus.category,
          color: currentStatus.color,
        }
      : null;

  return {
    canEditTitle: !locked,
    canCreateSubtask: !locked && canCreate && row.depth === 0 && row.parentId === null,
    canToggleChildren: hasNestedChildren,
    canUnlinkParent: !locked && row.parentId !== null,
    bulkCanUnlinkParent: !locked && pickedRows.some((pickedRow) => pickedRow.parentId !== null),
    canArchive: !locked,
    canRestore: archived && !readOnly && statusApplicable,
    needsRestoreStatusSelection: archived && !readOnly && !statusApplicable,
    includeUnassigned: !requiredBuiltinFields.includes('assignee'),
    allowedStatuses,
    inactiveCurrentStatus,
  };
}
