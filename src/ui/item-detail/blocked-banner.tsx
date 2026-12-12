'use client';

import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { Id } from '@/shared/contracts';
import type { WorkItemLinkItem } from '@/shared/work-item-links';

type Props = {
  mode: 'page' | 'drawer';
  projectId: Id;
  blockers: WorkItemLinkItem[];
};

/**
 * Top warning banner displayed on active uncompleted items that have unfinished upstream blockers.
 */
export function BlockedBanner({ mode, projectId, blockers }: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (blockers.length === 0) return null;

  function itemHref(targetId: Id): string {
    if (mode === 'drawer') {
      const next = new URLSearchParams(searchParams?.toString() ?? '');
      next.set('item', targetId);
      const qs = next.toString();
      const base = pathname ?? `/projects/${projectId}`;
      return qs ? `${base}?${qs}` : base;
    }
    return `/projects/${projectId}/items/${targetId}`;
  }

  const visible = blockers.slice(0, 3);
  const remaining = blockers.length - visible.length;

  return (
    <div
      role="status"
      aria-label="前置依赖阻塞预警"
      className="mb-4 flex items-start gap-2.5 rounded-[var(--ws-radius-sm)] border border-warning-border bg-warning-surface px-3.5 py-2.5 text-[13px] text-warning"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={2} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="font-medium">当前被 {blockers.length} 个未完成前置项阻塞：</span>
        {visible.map((blocker, idx) => (
          <span key={blocker.id} className="inline-flex min-w-0 max-w-full items-center">
            {idx > 0 && (
              <span className="mr-1.5 text-warning" aria-hidden="true">
                、
              </span>
            )}
            <Link
              href={itemHref(blocker.target.id)}
              scroll={mode !== 'drawer'}
              data-detail-scroll={mode === 'drawer' ? 'false' : undefined}
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded px-1 py-0.5 font-medium text-warning underline decoration-warning underline-offset-2 hover:bg-warning-surface"
            >
              <span className="shrink-0 font-mono text-xs">{blocker.target.shortNumber}</span>
              <span className="truncate">{blocker.target.title}</span>
              <span className="shrink-0 text-xs font-normal text-warning">（{blocker.target.statusName}）</span>
            </Link>
          </span>
        ))}
        {remaining > 0 && <span className="text-xs text-warning">… 等共 {blockers.length} 项</span>}
      </div>
    </div>
  );
}
