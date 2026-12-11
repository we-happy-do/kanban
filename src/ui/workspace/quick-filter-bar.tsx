import Link from 'next/link';
import { formatQuickFilters, type QuickFilterKey } from '@/shared/quick-filters';

const quickFilterOptions: readonly { key: QuickFilterKey; label: string }[] = [
  { key: 'mine', label: '我负责的' },
  { key: 'open', label: '未完成' },
  { key: 'overdue', label: '已逾期' },
  { key: 'high', label: '高优' },
  { key: 'blocked', label: '已阻塞' },
];

function buildQuickFilterHref(href: string, nextKeys: readonly QuickFilterKey[]): string {
  const [pathname, query = ''] = href.split('?');
  const next = new URLSearchParams(query);
  const formatted = formatQuickFilters(nextKeys);
  if (formatted) next.set('qf', formatted);
  else next.delete('qf');
  next.delete('cursor');
  const qs = next.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function QuickFilterBar({
  active,
  href,
  includeOpen,
}: {
  active: QuickFilterKey[];
  href: string;
  includeOpen: boolean;
}) {
  const activeSet = new Set(active);
  const options = quickFilterOptions.filter((option) => includeOpen || option.key !== 'open');
  const hasVisibleActive = options.some((option) => activeSet.has(option.key));
  const resetKeys = includeOpen ? [] : active.filter((key) => key === 'open');

  return (
    <div className="ws-qf-bar gap-1 min-[1760px]:gap-1.5" role="group" aria-label="快捷筛选">
      {options.map((option) => {
        const isActive = activeSet.has(option.key);
        const nextKeys = isActive ? active.filter((key) => key !== option.key) : [...active, option.key];
        return (
          <Link
            key={option.key}
            href={buildQuickFilterHref(href, nextKeys)}
            className="ws-qf-pill px-2 min-[1760px]:px-3"
            data-active={isActive ? 'true' : undefined}
            aria-current={isActive ? 'true' : undefined}
            prefetch={false}
          >
            {option.label}
          </Link>
        );
      })}
      {hasVisibleActive && (
        <Link href={buildQuickFilterHref(href, resetKeys)} className="ws-qf-reset" prefetch={false}>
          重置
        </Link>
      )}
    </div>
  );
}
