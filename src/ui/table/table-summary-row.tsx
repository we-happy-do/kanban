'use client';

import { cn } from '@/lib/utils';
import { formatDays } from '@/shared/board-model';
import type { TableSummary } from '@/shared/table-summary';
import type { ColumnKey } from '@/shared/view-config';

function formatDedupTooltip(dedupedParentCount: number): string | undefined {
  return dedupedParentCount > 0 ? `已自动去重 ${dedupedParentCount} 个含子任务父项的预估人天` : undefined;
}

/** Compact Leaf-First estimate subtotal appended to `<details className="work-group"> <summary>`. */
export function GroupSummaryBadge({ summary }: { summary: TableSummary }) {
  if (summary.estimateDaysCount <= 0) return null;
  const tooltip = formatDedupTooltip(summary.dedupedParentCount);

  return (
    <span
      title={tooltip}
      className={cn(
        'ml-1.5 text-xs font-normal text-[var(--ws-text-secondary)] tabular-nums',
        tooltip && 'cursor-help underline decoration-dotted underline-offset-2',
      )}
    >
      · 预估 {formatDays(summary.estimateDaysSum)}天
    </span>
  );
}

/** Column-aligned `<tfoot>` summary row for flat table views (covers full unpaginated filter scope). */
export function FlatSummaryFooter({
  summary,
  columns,
  titlePinned,
  locked,
}: {
  summary: TableSummary;
  columns: readonly ColumnKey[];
  titlePinned: boolean;
  locked: boolean;
}) {
  if (summary.totalCount <= 0) return null;
  const tooltip = formatDedupTooltip(summary.dedupedParentCount);
  const cellBaseClass =
    'border-t border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-[10px] py-[7px] text-start align-middle text-xs';

  return (
    <tfoot>
      <tr>
        {!locked && <td className={cn(cellBaseClass, 'work-col-check')} />}
        {columns.map((column) => {
          if (column === 'title') {
            return (
              <td
                key={column}
                className={cn(
                  cellBaseClass,
                  'work-title font-semibold whitespace-nowrap text-[var(--ws-text)] tabular-nums',
                  titlePinned && 'work-table-pinned bg-[var(--ws-surface)]',
                )}
              >
                合计（共 {summary.totalCount} 项）
              </td>
            );
          }
          if (column === 'estimateDays') {
            return (
              <td
                key={column}
                className={cn(
                  cellBaseClass,
                  'font-semibold whitespace-nowrap tabular-nums',
                  summary.estimateDaysCount > 0 ? 'text-[var(--ws-text)]' : 'text-[var(--ws-text-secondary)]',
                )}
              >
                <span
                  title={tooltip}
                  className={cn(tooltip && 'cursor-help underline decoration-dotted underline-offset-2')}
                >
                  {summary.estimateDaysCount > 0 ? `${formatDays(summary.estimateDaysSum)}天` : '—'}
                </span>
              </td>
            );
          }
          return <td key={column} className={cellBaseClass} />;
        })}
        <td className={cn(cellBaseClass, 'work-col-action')} />
      </tr>
    </tfoot>
  );
}

/** Compact grand-total bar rendered below all `<details className="work-group">` blocks in grouped mode. */
export function GroupedSummaryBar({ summary }: { summary: TableSummary }) {
  if (summary.totalCount <= 0) return null;
  const tooltip = formatDedupTooltip(summary.dedupedParentCount);

  return (
    <div
      role="region"
      aria-label="表格汇总"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-3 py-2 text-[13px] text-[var(--ws-text)]"
    >
      <span
        title={summary.estimateDaysCount === 0 ? tooltip : undefined}
        className={cn(
          'font-semibold tabular-nums',
          summary.estimateDaysCount === 0 && tooltip && 'cursor-help underline decoration-dotted underline-offset-2',
        )}
      >
        总计：共 {summary.totalCount} 项
      </span>
      {summary.estimateDaysCount > 0 && (
        <span
          title={tooltip}
          className={cn(
            'text-[var(--ws-text-secondary)] tabular-nums',
            tooltip && 'cursor-help underline decoration-dotted underline-offset-2',
          )}
        >
          · 预估 {formatDays(summary.estimateDaysSum)}天
        </span>
      )}
    </div>
  );
}
