'use client';

import type { ProjectMember } from '@/server/projects/access';
import type { TableRow } from '@/server/views/queries';
import { MemberCombobox } from '@/ui/workspace/member-combobox';

type Assignee = Pick<TableRow, 'assigneeId' | 'assigneeName' | 'assigneeActive'>;

export function assigneeLabel({ assigneeName, assigneeActive }: Assignee) {
  return (assigneeName ?? '未分配') + (assigneeActive === false ? '（已退出）' : '');
}

export function AssigneeCell({
  assignee,
  activeMembers,
  includeUnassigned = true,
  pending,
  change,
}: {
  assignee: Assignee;
  activeMembers: ProjectMember[];
  includeUnassigned?: boolean;
  pending: boolean;
  change: (assigneeId: string | null) => void;
}) {
  const currentFormer =
    assignee.assigneeId && assignee.assigneeActive === false
      ? { id: assignee.assigneeId, displayName: assignee.assigneeName ?? '已退出成员' }
      : null;

  return (
    <MemberCombobox
      compact
      members={activeMembers}
      value={assignee.assigneeId ?? null}
      currentFormer={currentFormer}
      ariaLabel="负责人"
      includeUnassigned={includeUnassigned}
      disabled={pending}
      onValueChange={(next) => {
        if (next !== (assignee.assigneeId ?? null)) {
          change(next);
        }
      }}
    />
  );
}
