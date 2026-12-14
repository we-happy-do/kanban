'use client';

import Link from 'next/link';
import type { MessageKey } from '@/shared/i18n';
import { formatQuickFilters, type QuickFilterKey } from '@/shared/quick-filters';
import { useLocale } from '@/ui/i18n/locale-context';

const quickFilterOptions: readonly { key: QuickFilterKey; labelKey: MessageKey }[] = [
  { key: 'mine', labelKey: 'board.qfMine' },
  { key: 'open', labelKey: 'board.qfOpen' },
  { key: 'overdue', labelKey: 'board.qfOverdue' },
  { key: 'high', labelKey: 'board.qfHigh' },
  { key: 'blocked', labelKey: 'board.qfBlocked' },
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
  const { t } = useLocale();
  const activeSet = new Set(active);
  const options = quickFilterOptions.filter((option) => includeOpen || option.key !== 'open');
  const hasVisibleActive = options.some((option) => activeSet.has(option.key));
  const resetKeys = includeOpen ? [] : active.filter((key) => key === 'open');

  return (
    <div className="ws-qf-bar gap-1 min-[1760px]:gap-1.5" role="group" aria-label={t('board.quickFilterAria')}>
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
            {t(option.labelKey)}
          </Link>
        );
      })}
      {hasVisibleActive && (
        <Link href={buildQuickFilterHref(href, resetKeys)} className="ws-qf-reset" prefetch={false}>
          {t('board.qfReset')}
        </Link>
      )}
    </div>
  );
}
