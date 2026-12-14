'use client';

import type { Menu as MenuPrimitive } from '@base-ui/react/menu';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileEdit,
  GitBranchPlus,
  Link2,
  PanelRightOpen,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { useMemo } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { useLocale } from '../i18n/locale-context';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { BulkUpdateOperation } from '@/server/work-items/bulk-commands';
import type { Id, ItemType, Priority, Scope } from '@/shared/contracts';
import type { TableRow } from '@/shared/view-config';
import type { Iteration, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import {
  buildMoveScopeTargets,
  buildRowMenuCapabilities,
  resolveBulkTypeCompatibility,
} from './row-context-menu-model';
import {
  AssigneeSubmenu,
  MoveSubmenu,
  PrioritySubmenu,
  StatusSubmenu,
  TypeSubmenu,
  UNASSIGNED_MENU_VALUE,
} from './row-context-menu-submenus';
import { copyTextWithFeedback, createPointVirtualAnchor, type RowContextMenuState } from './use-row-context-menu';

export type { RowContextMenuAnchor, RowContextMenuState } from './use-row-context-menu';
export { copyTextWithFeedback, createPointVirtualAnchor, useRowContextMenu } from './use-row-context-menu';

export type RowContextMenuProps = {
  openState: RowContextMenuState | null;
  onOpenChange: (nextOpen: boolean, details: MenuPrimitive.Root.ChangeEventDetails) => void;
  row: TableRow | null;
  pickedRows: readonly TableRow[];
  hasNestedChildren: boolean;
  isCollapsed: boolean;
  project: ProjectRef;
  scope: Scope;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  activeMembers: ProjectMember[];
  iterations: Iteration[];
  archived: boolean;
  readOnly: boolean;
  canCreate: boolean;
  pending: boolean;
  onOpenDetail: (id: Id) => void;
  onEditTitle: (id: Id) => void;
  onCreateSubtask: (row: TableRow) => void;
  onToggleChildren: (id: Id) => void;
  onChangeStatus: (row: TableRow, statusId: Id) => void;
  onChangeAssignee: (row: TableRow, assigneeId: Id | null) => void;
  onChangePriority: (row: TableRow, priority: Priority) => void;
  onChangeType: (row: TableRow, type: ItemType) => void;
  onMoveSingleScope: (row: TableRow, target: Scope) => void;
  onOpenSingleParentMove: (row: TableRow) => void;
  onUnlinkSingleParent: (row: TableRow) => void;
  onArchiveOrRestore: (row: TableRow) => void;
  onBulkUpdate: (operation: BulkUpdateOperation) => void;
  onOpenBulkTypeRemap: (type: ItemType) => void;
  onMoveBulkScope: (target: Scope) => void;
  onOpenBulkParentMove: () => void;
  onUnlinkBulkParent: () => void;
  onOpenBulkEdit: () => void;
  onClearSelection: () => void;
};

/** Renders the table-level single-instance context and row-action dropdown menu. */
export function RowContextMenu(props: RowContextMenuProps) {
  const { openState, onOpenChange, row, pickedRows, hasNestedChildren, isCollapsed, project, scope, statuses } = props;
  const { workflow, activeMembers, iterations, archived, readOnly, canCreate, pending } = props;
  const { t } = useLocale();

  const resolvedAnchor = useMemo(() => {
    if (!openState) return undefined;
    return openState.anchor.kind === 'element'
      ? openState.anchor.element
      : createPointVirtualAnchor(openState.anchor.x, openState.anchor.y);
  }, [openState]);

  const moveTargets = useMemo(() => buildMoveScopeTargets(scope, iterations, t), [iterations, scope, t]);
  const enabledStatuses = useMemo(() => statuses.filter((s) => s.enabled), [statuses]);

  const capabilities = useMemo(
    () =>
      row
        ? buildRowMenuCapabilities({
            row,
            pickedRows,
            statuses,
            workflow,
            requiredBuiltinFields: project.requiredBuiltinFields,
            hasNestedChildren,
            canCreate,
            archived,
            readOnly,
            t,
          })
        : null,
    [
      archived,
      canCreate,
      hasNestedChildren,
      pickedRows,
      project.requiredBuiltinFields,
      readOnly,
      row,
      statuses,
      t,
      workflow,
    ],
  );

  const isBulk = Boolean(openState?.mode === 'bulk' && !archived && !readOnly && pickedRows.length >= 2);
  const short = row ? `${project.code}-${row.number}` : '';
  const canonicalDetailPath = row ? `/projects/${project.id}/items/${row.id}` : '';
  const inactiveCurrent =
    row?.assigneeId && !activeMembers.some((m) => m.id === row.assigneeId)
      ? {
          id: row.assigneeId,
          label:
            (row.assigneeName ?? t('tbl.row.unassignableMember')) +
            (row.assigneeActive === false ? t('tbl.row.leftSuffix') : ''),
        }
      : null;

  return (
    <DropdownMenu modal={false} open={Boolean(openState && row && capabilities)} onOpenChange={onOpenChange}>
      <DropdownMenuContent
        anchor={resolvedAnchor}
        positionMethod="fixed"
        side="bottom"
        align={openState?.triggerKind === 'button' ? 'end' : 'start'}
        sideOffset={openState?.triggerKind === 'button' ? 4 : 2}
        collisionAvoidance={
          openState?.triggerKind === 'contextmenu'
            ? { side: 'shift', align: 'shift', fallbackAxisSide: 'none' }
            : undefined
        }
        aria-label={isBulk ? t('tbl.row.bulkRowActions') : t('tbl.row.contextMenuAria', { key: short })}
        className="min-w-[13.5rem]"
      >
        {row && capabilities && (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="font-mono">
              {isBulk ? t('tbl.row.selectedCount', { count: pickedRows.length }) : short}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {isBulk ? (
              <>
                <StatusSubmenu
                  label={t('tbl.row.bulkSetStatus')}
                  value=""
                  statuses={enabledStatuses}
                  pending={pending}
                  onSelect={(statusId) => props.onBulkUpdate({ kind: 'status', statusId })}
                />
                <AssigneeSubmenu
                  label={t('tbl.row.bulkSetAssignee')}
                  value=""
                  includeUnassigned={capabilities.includeUnassigned}
                  activeMembers={activeMembers}
                  pending={pending}
                  onSelect={(assigneeId) => props.onBulkUpdate({ kind: 'assignee', assigneeId })}
                />
                <PrioritySubmenu
                  label={t('tbl.row.bulkSetPriority')}
                  value=""
                  pending={pending}
                  onSelect={(priority) => props.onBulkUpdate({ kind: 'priority', priority })}
                />
                <TypeSubmenu
                  label={t('tbl.row.bulkSetType')}
                  value=""
                  pending={pending}
                  onSelect={(typed) => {
                    if (resolveBulkTypeCompatibility(statuses, pickedRows, typed).needsRemap) {
                      props.onOpenBulkTypeRemap(typed);
                    } else {
                      props.onBulkUpdate({ kind: 'type', type: typed });
                    }
                  }}
                />
                <MoveSubmenu
                  label={t('tbl.row.bulkMoveTo')}
                  targets={moveTargets}
                  parentActionLabel={t('tbl.row.bulkMoveToParent')}
                  unlinkLabel={capabilities.bulkCanUnlinkParent ? t('tbl.row.bulkUnlinkParent') : undefined}
                  pending={pending}
                  onMoveScope={props.onMoveBulkScope}
                  onOpenParentMove={props.onOpenBulkParentMove}
                  onUnlinkParent={props.onUnlinkBulkParent}
                />
                <DropdownMenuItem disabled={pending} onClick={props.onOpenBulkEdit}>
                  <SlidersHorizontal />
                  {t('tbl.row.bulkEditMore')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={pending}
                  onClick={() => props.onBulkUpdate({ kind: 'archive' })}
                >
                  <Archive />
                  {t('tbl.row.bulkArchive')}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={pending} onClick={props.onClearSelection}>
                  {t('tbl.row.clearSelection')}
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuItem onClick={() => props.onOpenDetail(row.id)}>
                  <PanelRightOpen />
                  {t('tbl.row.openDetail')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    canonicalDetailPath && window.open(canonicalDetailPath, '_blank', 'noopener,noreferrer')
                  }
                >
                  <ExternalLink />
                  {t('tbl.row.openNewTab')}
                </DropdownMenuItem>
                {capabilities.canEditTitle && (
                  <DropdownMenuItem disabled={pending} onClick={() => props.onEditTitle(row.id)}>
                    <Pencil />
                    {t('tbl.row.editTitle')}
                  </DropdownMenuItem>
                )}
                {capabilities.canCreateSubtask && (
                  <DropdownMenuItem disabled={pending} onClick={() => props.onCreateSubtask(row)}>
                    <GitBranchPlus />
                    {t('tbl.row.createSubtask')}
                  </DropdownMenuItem>
                )}
                {capabilities.canToggleChildren && (
                  <DropdownMenuItem onClick={() => props.onToggleChildren(row.id)}>
                    {isCollapsed ? <ChevronRight /> : <ChevronDown />}
                    {isCollapsed ? t('tbl.row.expandSubtasks') : t('tbl.row.collapseSubtasks')}
                  </DropdownMenuItem>
                )}
                {!archived && !readOnly && (
                  <>
                    <DropdownMenuSeparator />
                    <StatusSubmenu
                      label={t('tbl.row.setStatus')}
                      value={row.statusId}
                      statuses={capabilities.allowedStatuses}
                      inactiveCurrent={capabilities.inactiveCurrentStatus}
                      pending={pending}
                      onSelect={(statusId) => statusId !== row.statusId && props.onChangeStatus(row, statusId)}
                    />
                    <AssigneeSubmenu
                      label={t('tbl.row.setAssignee')}
                      value={row.assigneeId ?? UNASSIGNED_MENU_VALUE}
                      includeUnassigned={capabilities.includeUnassigned}
                      inactiveCurrent={inactiveCurrent}
                      activeMembers={activeMembers}
                      pending={pending}
                      onSelect={(assigneeId) =>
                        assigneeId !== (row.assigneeId ?? null) && props.onChangeAssignee(row, assigneeId)
                      }
                    />
                    <PrioritySubmenu
                      label={t('tbl.row.setPriority')}
                      value={row.priority}
                      pending={pending}
                      onSelect={(priority) => priority !== row.priority && props.onChangePriority(row, priority)}
                    />
                    <TypeSubmenu
                      label={t('tbl.row.setType')}
                      value={row.type}
                      pending={pending}
                      onSelect={(type) => type !== row.type && props.onChangeType(row, type)}
                    />
                    <DropdownMenuSeparator />
                    <MoveSubmenu
                      label={t('tbl.row.moveTo')}
                      targets={moveTargets}
                      parentActionLabel={row.parentId ? t('tbl.row.changeParent') : t('tbl.row.setParent')}
                      unlinkLabel={capabilities.canUnlinkParent ? t('tbl.row.unlinkParent') : undefined}
                      pending={pending}
                      onMoveScope={(target) => props.onMoveSingleScope(row, target)}
                      onOpenParentMove={() => props.onOpenSingleParentMove(row)}
                      onUnlinkParent={() => props.onUnlinkSingleParent(row)}
                    />
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() =>
                    void copyTextWithFeedback(short, t('tbl.row.copiedKey', { key: short }), t('tbl.row.copyFailed'))
                  }
                >
                  <Copy />
                  {t('tbl.row.copyKey')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    const url =
                      typeof window !== 'undefined'
                        ? new URL(canonicalDetailPath, window.location.origin).toString()
                        : canonicalDetailPath;
                    void copyTextWithFeedback(url, t('tbl.row.copiedLink'), t('tbl.row.copyFailed'));
                  }}
                >
                  <Link2 />
                  {t('tbl.row.copyLink')}
                </DropdownMenuItem>
                {capabilities.canArchive && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={pending}
                      onClick={() => props.onArchiveOrRestore(row)}
                    >
                      <Archive />
                      {t('tbl.row.archive')}
                    </DropdownMenuItem>
                  </>
                )}
                {capabilities.canRestore && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={pending} onClick={() => props.onArchiveOrRestore(row)}>
                      <RotateCcw />
                      {t('tbl.row.restore')}
                    </DropdownMenuItem>
                  </>
                )}
                {capabilities.needsRestoreStatusSelection && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => props.onOpenDetail(row.id)}>
                      <FileEdit />
                      {t('tbl.row.chooseRestoreStatus')}
                    </DropdownMenuItem>
                  </>
                )}
              </>
            )}
          </DropdownMenuGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
