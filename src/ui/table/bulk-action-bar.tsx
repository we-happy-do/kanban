'use client';

import type { BulkUpdateOperation } from '@/server/work-items/bulk-commands';
import type { ProjectMember } from '@/server/projects/access';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';
import { BulkCustomFieldPopover } from './bulk-custom-field-popover';

type Props = {
  pickedCount: number;
  statuses: Status[];
  activeMembers: ProjectMember[];
  includeUnassigned?: boolean;
  customFields?: CustomFieldDef[];
  pending: boolean;
  onQuickUpdate: (operation: BulkUpdateOperation) => void;
  onOpenBulkEdit: () => void;
  onOpenBulkMove: () => void;
  onClearSelection: () => void;
};

export function BulkActionBar({
  pickedCount,
  statuses,
  activeMembers,
  includeUnassigned = true,
  customFields = [],
  pending,
  onQuickUpdate,
  onOpenBulkEdit,
  onOpenBulkMove,
  onClearSelection,
}: Props) {
  if (pickedCount <= 0) return null;

  return (
    <div
      role="region"
      aria-label="批量操作"
      className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-[var(--ws-radius-md)] border border-[var(--ws-status-started-border)] bg-card px-3 py-2 shadow-lg"
    >
      <span className="ws-bulk-count shrink-0">已选 {pickedCount} 项</span>
      <StatusSelect
        compact
        statuses={statuses.filter((s) => s.enabled)}
        value=""
        ariaLabel="批量改状态"
        placeholder="批量改状态"
        disabled={pending}
        className="w-auto min-w-[7rem]"
        onValueChange={(statusId) => {
          if (!statusId) return;
          onQuickUpdate({ kind: 'status', statusId });
        }}
      />
      <MemberCombobox
        compact
        members={activeMembers}
        value={null}
        ariaLabel="批量改负责人"
        placeholder="批量改负责人"
        includeUnassigned={includeUnassigned}
        disabled={pending}
        className="w-auto min-w-[7.5rem]"
        onValueChange={(assigneeId) => onQuickUpdate({ kind: 'assignee', assigneeId })}
      />
      <PrioritySelect
        compact
        value=""
        ariaLabel="批量改优先级"
        placeholder="批量改优先级"
        disabled={pending}
        className="w-auto min-w-[7rem]"
        onValueChange={(priority) => onQuickUpdate({ kind: 'priority', priority })}
      />
      <BulkCustomFieldPopover
        customFields={customFields}
        selectedCount={pickedCount}
        disabled={pending}
        onApply={onQuickUpdate}
      />
      <button type="button" className="ws-btn ws-btn-sm" disabled={pending} onClick={onOpenBulkEdit}>
        批量编辑…
      </button>
      <button type="button" className="ws-btn ws-btn-sm" disabled={pending} onClick={onOpenBulkMove}>
        迁移…
      </button>
      <button
        type="button"
        className="ws-btn ws-btn-sm ws-bulk-archive"
        disabled={pending}
        onClick={() => onQuickUpdate({ kind: 'archive' })}
      >
        批量归档
      </button>
      <button type="button" className="ws-btn ws-btn-sm ws-bulk-clear" disabled={pending} onClick={onClearSelection}>
        取消选择
      </button>
    </div>
  );
}
