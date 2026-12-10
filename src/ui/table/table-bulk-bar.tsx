'use client';

import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { ProjectMember } from '@/server/projects/access';
import type { BulkUpdateOperation } from '@/server/work-items/commands';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';
import { BulkCustomFieldPopover } from './bulk-custom-field-popover';

type Props = {
  pickedCount: number;
  statuses: Status[];
  activeMembers: ProjectMember[];
  includeUnassigned: boolean;
  customFields?: CustomFieldDef[];
  scopeOptions: { id: string; name: string }[];
  target: string;
  pending: boolean;
  onTargetChange: (next: string) => void;
  onBulkUpdate: (operation: BulkUpdateOperation) => void;
  onMove: () => void;
  onClearSelection: () => void;
};

/** Bulk operations toolbar shown above the table when rows are selected. */
export function TableBulkBar({
  pickedCount,
  statuses,
  activeMembers,
  includeUnassigned,
  customFields = [],
  scopeOptions,
  target,
  pending,
  onTargetChange,
  onBulkUpdate,
  onMove,
  onClearSelection,
}: Props) {
  return (
    <div role="region" aria-label="批量操作" className="ws-bulk-bar">
      <span className="ws-bulk-count">已选 {pickedCount} 项</span>
      <StatusSelect
        compact
        statuses={statuses.filter((s) => s.enabled)}
        value=""
        ariaLabel="批量改状态"
        placeholder="批量改状态"
        disabled={pending}
        className="w-auto min-w-[7.5rem]"
        onValueChange={(statusId) => {
          if (!statusId) return;
          onBulkUpdate({ kind: 'status', statusId });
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
        className="w-auto min-w-[8rem]"
        onValueChange={(assigneeId) => onBulkUpdate({ kind: 'assignee', assigneeId })}
      />
      <PrioritySelect
        compact
        value=""
        ariaLabel="批量改优先级"
        placeholder="批量改优先级"
        disabled={pending}
        className="w-auto min-w-[7.5rem]"
        onValueChange={(priority) => onBulkUpdate({ kind: 'priority', priority })}
      />
      <BulkCustomFieldPopover
        customFields={customFields}
        selectedCount={pickedCount}
        disabled={pending}
        onApply={onBulkUpdate}
      />
      {scopeOptions.length > 0 && (
        <span className="ws-bulk-move">
          <span className="ws-bulk-target">
            <span>迁移到</span>
            <Select
              value={target || null}
              disabled={pending}
              onValueChange={(next) => {
                if (next === null) return;
                onTargetChange(next);
              }}
            >
              <SelectTrigger aria-label="迁移到" className="h-7 w-auto min-w-[7.5rem] px-2 text-xs">
                {target ? (scopeOptions.find((i) => i.id === target)?.name ?? '选择范围') : '选择范围'}
              </SelectTrigger>
              <SelectContent>
                {scopeOptions.map((i) => (
                  <SelectItem key={i.id} value={i.id}>
                    {i.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
          <button
            type="button"
            className="ws-btn ws-btn-primary ws-btn-sm"
            disabled={pending || !target || pickedCount === 0}
            onClick={onMove}
          >
            迁移选中项
          </button>
        </span>
      )}
      <button
        type="button"
        className="ws-btn ws-btn-sm ws-bulk-archive"
        disabled={pending || pickedCount === 0}
        onClick={() => onBulkUpdate({ kind: 'archive' })}
      >
        批量归档
      </button>
      <button type="button" className="ws-btn ws-btn-sm ws-bulk-clear" disabled={pending} onClick={onClearSelection}>
        取消选择
      </button>
    </div>
  );
}
