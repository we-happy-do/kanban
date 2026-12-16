import { AlertOctagon, Bookmark, Bug, CheckSquare } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ItemType, Priority } from '@/shared/contracts';

const PRIORITY_ACTIVE_BARS: Record<Exclude<Priority, 'urgent'>, number> = {
  low: 1,
  normal: 2,
  high: 3,
};

export function PriorityIcon({ priority, className }: { priority: Priority; className?: string }) {
  if (priority === 'urgent') {
    return (
      <AlertOctagon
        size={14}
        strokeWidth={2}
        aria-hidden="true"
        data-priority-icon="urgent"
        className={cn('shrink-0 text-[var(--ws-rose-dot)]', className)}
      />
    );
  }

  const activeBars = PRIORITY_ACTIVE_BARS[priority];
  const activeClass = priority === 'high' ? 'text-[var(--ws-orange-dot)]' : 'text-[var(--ws-slate-fg)]';
  const mutedClass = 'text-[var(--ws-border-strong)]';

  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      data-priority-icon={priority}
      className={cn('shrink-0', className)}
    >
      <rect x="2" y="8.5" width="2.2" height="3.5" rx="0.7" fill="currentColor" className={activeClass} />
      <rect
        x="5.9"
        y="5.5"
        width="2.2"
        height="6.5"
        rx="0.7"
        fill="currentColor"
        className={activeBars >= 2 ? activeClass : mutedClass}
      />
      <rect
        x="9.8"
        y="2.5"
        width="2.2"
        height="9.5"
        rx="0.7"
        fill="currentColor"
        className={activeBars >= 3 ? activeClass : mutedClass}
      />
    </svg>
  );
}

export function ItemTypeIcon({ type, className }: { type: ItemType; className?: string }) {
  if (type === 'requirement') {
    return (
      <Bookmark
        size={14}
        strokeWidth={1.9}
        aria-hidden="true"
        data-item-type-icon="requirement"
        className={cn('shrink-0 text-[var(--ws-violet-fg)]', className)}
      />
    );
  }
  if (type === 'defect') {
    return (
      <Bug
        size={14}
        strokeWidth={1.9}
        aria-hidden="true"
        data-item-type-icon="defect"
        className={cn('shrink-0 text-[var(--ws-rose-fg)]', className)}
      />
    );
  }
  return (
    <CheckSquare
      size={14}
      strokeWidth={1.9}
      aria-hidden="true"
      data-item-type-icon="task"
      className={cn('shrink-0 text-[var(--ws-slate-fg)]', className)}
    />
  );
}
