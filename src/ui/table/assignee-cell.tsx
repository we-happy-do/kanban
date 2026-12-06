'use client';

import { ChevronDown } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ProjectMember } from '@/server/projects/access';
import type { TableRow } from '@/server/views/queries';

type Assignee = Pick<TableRow, 'assigneeId' | 'assigneeName' | 'assigneeActive'>;

export function assigneeLabel({ assigneeName, assigneeActive }: Assignee) {
  return (assigneeName ?? '未分配') + (assigneeActive === false ? '（已退出）' : '');
}

export function AssigneeCell({
  assignee,
  activeMembers,
  pending,
  change,
}: {
  assignee: Assignee;
  activeMembers: ProjectMember[];
  pending: boolean;
  change: (assigneeId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const popupId = useId();
  const popup = useRef<HTMLDivElement>(null);
  const label = assigneeLabel(assignee);
  const currentId = assignee.assigneeId ?? '';

  function option(id: string, name: string) {
    return (
      <button
        key={id}
        type="button"
        aria-current={id === currentId || undefined}
        disabled={pending}
        onClick={() => {
          popup.current?.hidePopover();
          if (id !== currentId) change(id || null);
        }}
      >
        {name}
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        className="work-cell-select work-assignee-trigger"
        disabled={pending}
        aria-label={`负责人：${label}`}
        aria-haspopup="dialog"
        popoverTarget={popupId}
      >
        <span>{label}</span>
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <div
        ref={popup}
        id={popupId}
        popover="auto"
        role="dialog"
        aria-label="负责人"
        className="work-assignee-options"
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        {open && (
          <>
            {option('', '未分配')}
            {assignee.assigneeId && assignee.assigneeActive === false && option(assignee.assigneeId, label)}
            {activeMembers.map((member) => option(member.id, member.displayName))}
          </>
        )}
      </div>
    </>
  );
}
