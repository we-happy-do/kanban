'use client';

import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

type Props = {
  count: number;
  compact?: boolean;
  className?: string;
};

/**
 * Compact pill indicating how many unfinished upstream blockers currently block a work item.
 */
export function BlockedBadge({ count, compact = false, className }: Props) {
  if (count <= 0) return null;

  return (
    <span
      title={`有 ${count} 个未完成前置依赖`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded border border-warning-border bg-warning-surface font-medium whitespace-nowrap text-warning tabular-nums',
        compact ? 'px-1.5 py-0 text-[11px] leading-[18px]' : 'px-1.5 py-0.5 text-[11px] leading-tight',
        className,
      )}
    >
      <AlertTriangle className={compact ? 'size-3 shrink-0' : 'size-3.5 shrink-0'} strokeWidth={2} aria-hidden="true" />
      <span>阻塞 {count}</span>
    </span>
  );
}
