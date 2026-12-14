'use client';

import { cn } from '@/lib/utils';
import { useLocale } from '../i18n/locale-context';
import { formatDays } from '@/shared/board-model';
import type { TableSummary } from '@/shared/table-summary';

/** Compact Leaf-First estimate subtotal appended to `<details className="work-group"> <summary>`. */
export function GroupSummaryBadge({ summary }: { summary: TableSummary }) {
  const { t } = useLocale();
  if (summary.estimateDaysCount <= 0) return null;

  return (
    <span className="ml-1.5 text-xs font-normal text-[var(--ws-text-secondary)] tabular-nums">
      · {t('tbl.row.estimateDays')} {formatDays(summary.estimateDaysSum)}
    </span>
  );
}

/** One-line grand total shown beside the quick-create row (flat and grouped views, full filter scope). */
export function TableSummaryInline({ summary, className }: { summary: TableSummary; className?: string }) {
  const { t } = useLocale();
  if (summary.totalCount <= 0) return null;

  return (
    <p
      role="note"
      aria-label={t('tbl.row.summaryAria')}
      className={cn(
        'm-0 shrink-0 text-[length:var(--ws-density-control-font,13px)] whitespace-nowrap text-[var(--ws-text-secondary)] tabular-nums',
        className,
      )}
    >
      {t('tbl.row.summaryTotalBefore')}
      <span className="font-semibold text-[var(--ws-text)]">{summary.totalCount}</span>
      {t('tbl.row.summaryTotalAfter')}
      {summary.estimateDaysCount > 0 && (
        <>
          {' '}
          · {t('tbl.row.estimateDays')}{' '}
          <span className="font-semibold text-[var(--ws-text)]">{formatDays(summary.estimateDaysSum)}</span>
        </>
      )}
    </p>
  );
}
