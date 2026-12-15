'use client';

import type { Menu as MenuPrimitive } from '@base-ui/react/menu';
import dynamic from 'next/dynamic';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import type { TableMutation } from '@/actions/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { BulkUpdateOperation } from '@/server/work-items/bulk-commands';
import type { TableRow } from '@/server/views/queries';
import type { Id, ItemType, Priority, Scope } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { CustomFieldDef, Iteration, Status } from '@/shared/work-item-types';
import { allowedStatusOptions, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { useLocale } from '../i18n/locale-context';
import { CreateItemDialog, type SelectedParentRef } from '../workspace/create-item-dialog';
import { createQuickCreateDialogBinding, type QuickCreateFallbackState } from '../workspace/required-field-helpers';
import { StatusSelect } from '../workspace/status-select';
import { BulkActionBar } from './bulk-action-bar';
import type { BulkEditFieldChoice } from './bulk-edit-dialog';
import type { BulkMoveMode } from './bulk-move-dialog';
import { getTypeLabelsT } from './config';
import { RowContextMenu, type RowContextMenuState } from './row-context-menu';

const LazyBulkEditDialog = dynamic(
  () => import('./bulk-edit-dialog').then((mod) => ({ default: mod.BulkEditDialog })),
  { ssr: false },
);

const LazyBulkMoveDialog = dynamic(
  () => import('./bulk-move-dialog').then((mod) => ({ default: mod.BulkMoveDialog })),
  { ssr: false },
);

export type RemapDialogState = {
  row: TableRow;
  type: ItemType;
  statusId: Id;
};

export type MoveDialogState = {
  open: boolean;
  rows: TableRow[];
  initialMode: BulkMoveMode;
  selectionMode: 'single' | 'bulk';
};

export type BulkEditPresetState = {
  field: BulkEditFieldChoice;
  type?: ItemType;
};

export type WorkTableOverlaysProps = {
  project: ProjectRef;
  scope: Scope;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members: ProjectMember[];
  activeMembers: ProjectMember[];
  customFields: CustomFieldDef[];
  itemTemplates?: ProjectItemTemplatesMap;
  iterations: Iteration[];
  archived: boolean;
  readOnly: boolean;
  locked: boolean;
  allowQuickCreate: boolean;
  createItem?: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  pending: boolean;
  bulkSlot: HTMLElement | null;
  picked: Id[];
  pickedRows: TableRow[];
  remap?: RemapDialogState;
  remapError: string | null;
  onCloseRemap: () => void;
  onRemapChange: (next: RemapDialogState) => void;
  onSubmitRemap: (remap: RemapDialogState) => void;
  bulkEditOpen: boolean;
  bulkEditPreset: BulkEditPresetState | null;
  onBulkEditOpenChange: (open: boolean) => void;
  onOpenBulkEdit: () => void;
  onOpenBulkTypeRemap: (type: ItemType) => void;
  moveDialog: MoveDialogState;
  onCloseMoveDialog: () => void;
  onOpenBulkMove: () => void;
  onOpenSingleParentMove: (row: TableRow) => void;
  onOpenBulkParentMove: () => void;
  quickCreateFallback: QuickCreateFallbackState | null;
  onQuickCreateFallbackChange: (next: QuickCreateFallbackState | null) => void;
  subtaskParent: SelectedParentRef | null;
  onClearSubtaskParent: () => void;
  onCreateSubtask: (row: TableRow) => void;
  menuState: RowContextMenuState | null;
  onMenuOpenChange: (nextOpen: boolean, details: MenuPrimitive.Root.ChangeEventDetails) => void;
  menuRow: TableRow | null;
  menuHasNestedChildren: boolean;
  menuIsCollapsed: boolean;
  onOpenDetail: (id: Id) => void;
  onEditTitle: (id: Id) => void;
  onToggleChildren: (id: Id) => void;
  onChangeStatus: (row: TableRow, statusId: Id) => void;
  onChangeAssignee: (row: TableRow, assigneeId: Id | null) => void;
  onChangePriority: (row: TableRow, priority: Priority) => void;
  onChangeType: (row: TableRow, type: ItemType) => void;
  onMoveSingleScope: (row: TableRow, target: Scope) => void;
  onUnlinkSingleParent: (row: TableRow) => void;
  onArchiveOrRestore: (row: TableRow) => void;
  onRunBulkUpdate: (operation: BulkUpdateOperation) => void;
  onMoveBulkScope: (target: Scope) => void;
  onUnlinkBulkParent: () => void;
  onClearSelection: () => void;
  onSubmitDialogMutation: (
    operation: Parameters<TableMutation>[0],
    selectionUpdate: 'clear' | 'none' | { removeId: Id },
  ) => Promise<{ ok: boolean; error?: string }>;
};

/** Renders dialogs, bulk action bar, quick-create fallback dialog, and row context menu for WorkTable. */
export function WorkTableOverlays({
  project,
  scope,
  statuses,
  workflow,
  members,
  activeMembers,
  customFields,
  itemTemplates,
  iterations,
  archived,
  readOnly,
  locked,
  allowQuickCreate,
  createItem,
  pending,
  bulkSlot,
  picked,
  pickedRows,
  remap,
  remapError,
  onCloseRemap,
  onRemapChange,
  onSubmitRemap,
  bulkEditOpen,
  bulkEditPreset,
  onBulkEditOpenChange,
  onOpenBulkEdit,
  onOpenBulkTypeRemap,
  moveDialog,
  onCloseMoveDialog,
  onOpenBulkMove,
  onOpenSingleParentMove,
  onOpenBulkParentMove,
  quickCreateFallback,
  onQuickCreateFallbackChange,
  subtaskParent,
  onClearSubtaskParent,
  onCreateSubtask,
  menuState,
  onMenuOpenChange,
  menuRow,
  menuHasNestedChildren,
  menuIsCollapsed,
  onOpenDetail,
  onEditTitle,
  onToggleChildren,
  onChangeStatus,
  onChangeAssignee,
  onChangePriority,
  onChangeType,
  onMoveSingleScope,
  onUnlinkSingleParent,
  onArchiveOrRestore,
  onRunBulkUpdate,
  onMoveBulkScope,
  onUnlinkBulkParent,
  onClearSelection,
  onSubmitDialogMutation,
}: WorkTableOverlaysProps) {
  const { t } = useLocale();
  const typeLabels = getTypeLabelsT(t);
  const moveRows = moveDialog.rows;
  const moveSelectionUpdate =
    moveDialog.selectionMode === 'single' && moveRows[0] ? { removeId: moveRows[0].id } : ('clear' as const);
  const quickCreateBinding = createQuickCreateDialogBinding(quickCreateFallback, onQuickCreateFallbackChange);

  return (
    <>
      <Dialog
        open={Boolean(remap)}
        preventClose={pending}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onCloseRemap();
        }}
      >
        <DialogContent className="work-remap-dialog w-[min(25rem,calc(100vw-2rem))]">
          {remap && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!pending) onSubmitRemap(remap);
              }}
            >
              <DialogHeader>
                <DialogTitle>{t('tbl.row.remapTitle')}</DialogTitle>
              </DialogHeader>
              <div className="ws-dialog-body">
                {remapError && (
                  <p role="alert" className="ws-alert m-0">
                    {remapError}
                  </p>
                )}
                <div className="app-field">
                  <span className="app-label">{t('tbl.row.remapTarget', { type: typeLabels[remap.type] })}</span>
                  <StatusSelect
                    statuses={allowedStatusOptions(statuses, undefined, remap.type)}
                    value={remap.statusId}
                    ariaLabel={t('tbl.row.remapTarget', { type: typeLabels[remap.type] })}
                    disabled={pending}
                    onValueChange={(statusId) => onRemapChange({ ...remap, statusId })}
                  />
                </div>
              </div>
              <DialogFooter>
                <button type="button" className="ws-btn" disabled={pending} onClick={onCloseRemap}>
                  {t('tbl.row.cancel')}
                </button>
                <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                  {t('tbl.row.confirmRemap')}
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {!locked && (
        <>
          <BulkActionBar
            slot={bulkSlot}
            pickedCount={picked.length}
            statuses={statuses}
            activeMembers={activeMembers}
            includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}
            customFields={customFields}
            pending={pending}
            onQuickUpdate={onRunBulkUpdate}
            onOpenBulkEdit={onOpenBulkEdit}
            onOpenBulkMove={onOpenBulkMove}
            onClearSelection={onClearSelection}
          />
          {bulkEditOpen && picked.length > 0 && (
            <LazyBulkEditDialog
              open={true}
              onOpenChange={onBulkEditOpenChange}
              pickedRows={pickedRows}
              statuses={statuses}
              members={members}
              customFields={customFields}
              requiredBuiltinFields={project.requiredBuiltinFields}
              pending={pending}
              initialField={bulkEditPreset?.field}
              initialType={bulkEditPreset?.type}
              onSubmit={(operation) => {
                const versions = Object.fromEntries(pickedRows.map((row) => [row.id, row.version]));
                return onSubmitDialogMutation(
                  { kind: 'bulk-update', ids: picked, versions, operation },
                  operation.kind === 'archive' ? 'clear' : 'none',
                );
              }}
            />
          )}
          {moveDialog.open && moveRows.length > 0 && (
            <LazyBulkMoveDialog
              open={true}
              onOpenChange={(next) => {
                if (!next) onCloseMoveDialog();
              }}
              projectId={project.id}
              projectCode={project.code}
              currentScope={scope}
              iterations={iterations}
              pickedRows={moveRows}
              pending={pending}
              initialMode={moveDialog.initialMode}
              onMoveScope={(targetScope) =>
                onSubmitDialogMutation(
                  { kind: 'move', ids: moveRows.map((row) => row.id), source: scope, target: targetScope },
                  moveSelectionUpdate,
                )
              }
              onReparent={(parentId, syncScopeWithParent) => {
                const versions = Object.fromEntries(moveRows.map((row) => [row.id, row.version]));
                return onSubmitDialogMutation(
                  {
                    kind: 'bulk-reparent',
                    ids: moveRows.map((row) => row.id),
                    versions,
                    parentId,
                    syncScopeWithParent,
                  },
                  moveSelectionUpdate,
                );
              }}
            />
          )}
        </>
      )}

      {allowQuickCreate && createItem && (
        <CreateItemDialog
          hideTrigger
          project={project}
          statuses={statuses}
          workflow={workflow}
          members={members}
          customFields={customFields}
          itemTemplates={itemTemplates}
          createAction={createItem}
          defaultParent={subtaskParent}
          externalOpen={quickCreateBinding.externalOpen || subtaskParent !== null}
          initialPrefill={subtaskParent ? null : quickCreateBinding.initialPrefill}
          onExternalOpenChange={(nextOpen) => {
            quickCreateBinding.onExternalOpenChange(nextOpen);
            if (!nextOpen) onClearSubtaskParent();
          }}
          onCreated={quickCreateBinding.onCreated}
        />
      )}

      <RowContextMenu
        openState={menuState}
        onOpenChange={onMenuOpenChange}
        row={menuRow}
        pickedRows={pickedRows}
        hasNestedChildren={menuHasNestedChildren}
        isCollapsed={menuIsCollapsed}
        project={project}
        scope={scope}
        statuses={statuses}
        workflow={workflow}
        activeMembers={activeMembers}
        iterations={iterations}
        archived={archived}
        readOnly={readOnly}
        canCreate={allowQuickCreate}
        pending={pending}
        onOpenDetail={onOpenDetail}
        onEditTitle={onEditTitle}
        onCreateSubtask={onCreateSubtask}
        onToggleChildren={onToggleChildren}
        onChangeStatus={onChangeStatus}
        onChangeAssignee={onChangeAssignee}
        onChangePriority={onChangePriority}
        onChangeType={onChangeType}
        onMoveSingleScope={onMoveSingleScope}
        onOpenSingleParentMove={onOpenSingleParentMove}
        onUnlinkSingleParent={onUnlinkSingleParent}
        onArchiveOrRestore={onArchiveOrRestore}
        onBulkUpdate={onRunBulkUpdate}
        onOpenBulkTypeRemap={onOpenBulkTypeRemap}
        onMoveBulkScope={onMoveBulkScope}
        onOpenBulkParentMove={onOpenBulkParentMove}
        onUnlinkBulkParent={onUnlinkBulkParent}
        onOpenBulkEdit={onOpenBulkEdit}
        onClearSelection={onClearSelection}
      />
    </>
  );
}
