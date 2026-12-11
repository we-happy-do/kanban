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

  const resolvedAnchor = useMemo(() => {
    if (!openState) return undefined;
    return openState.anchor.kind === 'element'
      ? openState.anchor.element
      : createPointVirtualAnchor(openState.anchor.x, openState.anchor.y);
  }, [openState]);

  const moveTargets = useMemo(() => buildMoveScopeTargets(scope, iterations), [iterations, scope]);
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
          label: (row.assigneeName ?? '不可指派成员') + (row.assigneeActive === false ? '（已退出）' : ''),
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
        aria-label={isBulk ? '批量行操作' : `${short} 行操作`}
        className="min-w-[13.5rem]"
      >
        {row && capabilities && (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="font-mono">
              {isBulk ? `已选 ${pickedRows.length} 项` : short}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {isBulk ? (
              <>
                <StatusSubmenu
                  label="批量改状态"
                  value=""
                  statuses={enabledStatuses}
                  pending={pending}
                  onSelect={(statusId) => props.onBulkUpdate({ kind: 'status', statusId })}
                />
                <AssigneeSubmenu
                  label="批量改负责人"
                  value=""
                  includeUnassigned={capabilities.includeUnassigned}
                  activeMembers={activeMembers}
                  pending={pending}
                  onSelect={(assigneeId) => props.onBulkUpdate({ kind: 'assignee', assigneeId })}
                />
                <PrioritySubmenu
                  label="批量改优先级"
                  value=""
                  pending={pending}
                  onSelect={(priority) => props.onBulkUpdate({ kind: 'priority', priority })}
                />
                <TypeSubmenu
                  label="批量改类型"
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
                  label="批量迁移到"
                  targets={moveTargets}
                  parentActionLabel="批量迁移到父任务…"
                  unlinkLabel={capabilities.bulkCanUnlinkParent ? '批量解除父任务关联' : undefined}
                  pending={pending}
                  onMoveScope={props.onMoveBulkScope}
                  onOpenParentMove={props.onOpenBulkParentMove}
                  onUnlinkParent={props.onUnlinkBulkParent}
                />
                <DropdownMenuItem disabled={pending} onClick={props.onOpenBulkEdit}>
                  <SlidersHorizontal />
                  批量编辑更多字段…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={pending}
                  onClick={() => props.onBulkUpdate({ kind: 'archive' })}
                >
                  <Archive />
                  批量归档
                </DropdownMenuItem>
                <DropdownMenuItem disabled={pending} onClick={props.onClearSelection}>
                  取消选择
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuItem onClick={() => props.onOpenDetail(row.id)}>
                  <PanelRightOpen />
                  打开详情
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    canonicalDetailPath && window.open(canonicalDetailPath, '_blank', 'noopener,noreferrer')
                  }
                >
                  <ExternalLink />
                  在新标签页打开
                </DropdownMenuItem>
                {capabilities.canEditTitle && (
                  <DropdownMenuItem disabled={pending} onClick={() => props.onEditTitle(row.id)}>
                    <Pencil />
                    编辑标题
                  </DropdownMenuItem>
                )}
                {capabilities.canCreateSubtask && (
                  <DropdownMenuItem disabled={pending} onClick={() => props.onCreateSubtask(row)}>
                    <GitBranchPlus />
                    新建子工作项
                  </DropdownMenuItem>
                )}
                {capabilities.canToggleChildren && (
                  <DropdownMenuItem onClick={() => props.onToggleChildren(row.id)}>
                    {isCollapsed ? <ChevronRight /> : <ChevronDown />}
                    {isCollapsed ? '展开子工作项' : '折叠子工作项'}
                  </DropdownMenuItem>
                )}
                {!archived && !readOnly && (
                  <>
                    <DropdownMenuSeparator />
                    <StatusSubmenu
                      label="修改状态"
                      value={row.statusId}
                      statuses={capabilities.allowedStatuses}
                      inactiveCurrent={capabilities.inactiveCurrentStatus}
                      pending={pending}
                      onSelect={(statusId) => statusId !== row.statusId && props.onChangeStatus(row, statusId)}
                    />
                    <AssigneeSubmenu
                      label="修改负责人"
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
                      label="修改优先级"
                      value={row.priority}
                      pending={pending}
                      onSelect={(priority) => priority !== row.priority && props.onChangePriority(row, priority)}
                    />
                    <TypeSubmenu
                      label="修改类型"
                      value={row.type}
                      pending={pending}
                      onSelect={(type) => type !== row.type && props.onChangeType(row, type)}
                    />
                    <DropdownMenuSeparator />
                    <MoveSubmenu
                      label="迁移到"
                      targets={moveTargets}
                      parentActionLabel={row.parentId ? '变更父任务…' : '设置父任务…'}
                      unlinkLabel={capabilities.canUnlinkParent ? '解除父任务关联' : undefined}
                      pending={pending}
                      onMoveScope={(target) => props.onMoveSingleScope(row, target)}
                      onOpenParentMove={() => props.onOpenSingleParentMove(row)}
                      onUnlinkParent={() => props.onUnlinkSingleParent(row)}
                    />
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void copyTextWithFeedback(short, `已复制编号 ${short}`)}>
                  <Copy />
                  复制编号
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    const url =
                      typeof window !== 'undefined'
                        ? new URL(canonicalDetailPath, window.location.origin).toString()
                        : canonicalDetailPath;
                    void copyTextWithFeedback(url, '已复制工作项链接');
                  }}
                >
                  <Link2 />
                  复制链接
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
                      归档
                    </DropdownMenuItem>
                  </>
                )}
                {capabilities.canRestore && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={pending} onClick={() => props.onArchiveOrRestore(row)}>
                      <RotateCcw />
                      恢复
                    </DropdownMenuItem>
                  </>
                )}
                {capabilities.needsRestoreStatusSelection && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => props.onOpenDetail(row.id)}>
                      <FileEdit />
                      选择恢复状态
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
