'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { MonthWeekBucket } from '@/server/reporting/capacity-math';
import type { WorkloadMemberRow } from '@/server/reporting/workload';
import { formatDaysValue } from '@/ui/charts/chart-options';
import { formatShortWeekRange } from '@/ui/date/date-utils';
import { useLocale } from '@/ui/i18n/locale-context';

type Props = {
  month: string;
  weekColumns: readonly MonthWeekBucket[];
  members: readonly WorkloadMemberRow[];
  selectedMemberKey: string | null;
  selectedWeekIdx: number | null;
  onSelectCell: (memberKey: string, weekIndex: number) => void;
  onSelectMember: (memberKey: string) => void;
};

export function WeeklyHeatmap({
  month,
  weekColumns,
  members,
  selectedMemberKey,
  selectedWeekIdx,
  onSelectCell,
  onSelectMember,
}: Props) {
  const { t } = useLocale();
  if (weekColumns.length === 0) return null;

  const lastWeekIdx = weekColumns[weekColumns.length - 1]?.index ?? weekColumns.length;

  return (
    <section className="app-card wl-heatmap-card" aria-label={t('wl.hm.ariaMatrix')}>
      <header className="app-card-header wl-heatmap-header">
        <h2 className="app-card-title">{t('wl.hm.title', { month, last: lastWeekIdx })}</h2>
        <div className="wl-heatmap-legend" aria-label={t('wl.hm.ariaLegend')}>
          <span className="wl-legend-item">
            <span className="wl-legend-swatch wl-heat-available" aria-hidden="true" />
            <span>{t('wl.hm.legendAvailable')}</span>
          </span>
          <span className="wl-legend-item">
            <span className="wl-legend-swatch wl-heat-healthy" aria-hidden="true" />
            <span>{t('wl.hm.legendHealthy')}</span>
          </span>
          <span className="wl-legend-item">
            <span className="wl-legend-swatch wl-heat-overloaded" aria-hidden="true" />
            <span>{t('wl.hm.legendOverloaded')}</span>
          </span>
        </div>
      </header>

      {members.length === 0 ? (
        <div className="wl-empty-block">{t('wl.hm.empty')}</div>
      ) : (
        <div className="ws-scroll-x">
          <table className="wl-heatmap-table">
            <thead>
              <tr>
                <th scope="col" className="wl-hm-member-col">
                  {t('wl.hm.colMember')}
                </th>
                {weekColumns.map((bucket) => (
                  <th key={bucket.index} scope="col" className="wl-hm-week-col">
                    <div className="wl-hm-week-title">{bucket.label}</div>
                    <div className="wl-hm-week-sub">
                      ({formatShortWeekRange(bucket.clippedStart, bucket.clippedEnd)} ·{' '}
                      {t('wl.hm.workdays', { n: bucket.workdaysInMonth })})
                    </div>
                  </th>
                ))}
                <th scope="col" className="wl-hm-total-col">
                  {t('wl.hm.colTotal')}
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const memberKey = member.assigneeId ?? 'unassigned';
                const rowSelected = selectedMemberKey === memberKey && selectedWeekIdx === null;
                return (
                  <tr key={memberKey} className={rowSelected ? 'wl-hm-row-active' : undefined}>
                    <th scope="row" className="wl-hm-member-cell">
                      {member.capacityNote ? (
                        <Tooltip>
                          <TooltipTrigger
                            type="button"
                            className="wl-hm-member-btn"
                            onClick={() => onSelectMember(memberKey)}
                          >
                            <span className="wl-hm-member-name">
                              {member.assigneeId === null ? t('wl.dash.item.unassigned') : member.displayName}
                            </span>
                            {member.assigneeId === null ? (
                              <span className="wl-mini-tag wl-mini-tag-muted">{t('wl.hm.tagUnassigned')}</span>
                            ) : !member.active ? (
                              <span className="wl-mini-tag wl-mini-tag-muted">{t('wl.hm.tagInactive')}</span>
                            ) : member.hasPersonalOverride ? (
                              <span className="wl-mini-tag wl-mini-tag-info">{t('wl.hm.tagOverride')}</span>
                            ) : null}
                          </TooltipTrigger>
                          <TooltipContent>{t('wl.hm.overrideNote', { note: member.capacityNote })}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <button type="button" className="wl-hm-member-btn" onClick={() => onSelectMember(memberKey)}>
                          <span className="wl-hm-member-name">
                            {member.assigneeId === null ? t('wl.dash.item.unassigned') : member.displayName}
                          </span>
                          {member.assigneeId === null ? (
                            <span className="wl-mini-tag wl-mini-tag-muted">{t('wl.hm.tagUnassigned')}</span>
                          ) : !member.active ? (
                            <span className="wl-mini-tag wl-mini-tag-muted">{t('wl.hm.tagInactive')}</span>
                          ) : member.hasPersonalOverride ? (
                            <span className="wl-mini-tag wl-mini-tag-info">{t('wl.hm.tagOverride')}</span>
                          ) : null}
                        </button>
                      )}
                    </th>

                    {member.weeks.map((cell) => {
                      const isSelected = selectedMemberKey === memberKey && selectedWeekIdx === cell.weekIndex;
                      const toneClass =
                        cell.status === 'overloaded'
                          ? 'wl-heat-overloaded'
                          : cell.status === 'healthy'
                            ? 'wl-heat-healthy'
                            : cell.status === 'available'
                              ? cell.assignedDays === 0
                                ? 'wl-heat-zero'
                                : 'wl-heat-available'
                              : 'wl-heat-neutral';

                      const capText =
                        cell.capacityDays !== null
                          ? t('wl.hm.daysSpaced', { n: formatDaysValue(cell.capacityDays) })
                          : '—';
                      const rateText =
                        cell.loadRate !== null
                          ? `${Math.round(cell.loadRate * 100)}%`
                          : cell.status === 'overloaded'
                            ? t('wl.hm.overCap')
                            : '—';

                      return (
                        <td key={cell.weekIndex} className="wl-hm-cell-td">
                          <Tooltip>
                            <TooltipTrigger
                              type="button"
                              className={`wl-hm-cell ${toneClass}${isSelected ? ' wl-hm-cell-selected' : ''}`}
                              aria-pressed={isSelected}
                              onClick={() => onSelectCell(memberKey, cell.weekIndex)}
                            >
                              <span>{t('wl.hm.days', { n: formatDaysValue(cell.assignedDays) })}</span>
                              {cell.status === 'overloaded' && (
                                <span className="wl-hm-spike-tag">{t('wl.hm.spike')}</span>
                              )}
                            </TooltipTrigger>
                            <TooltipContent>
                              {t('wl.hm.cellTip', {
                                name: member.assigneeId === null ? t('wl.dash.item.unassigned') : member.displayName,
                                label: cell.label,
                                assigned: formatDaysValue(cell.assignedDays),
                                cap: capText,
                                rate: rateText,
                              })}
                            </TooltipContent>
                          </Tooltip>
                        </td>
                      );
                    })}

                    <td
                      className={`wl-hm-total-cell${member.status === 'overloaded' ? ' wl-hm-total-overloaded' : ''}`}
                    >
                      {member.capacityDays !== null ? (
                        <>
                          {t('wl.hm.days', { n: formatDaysValue(member.assignedDays) })} (
                          {member.loadRate !== null ? `${Math.round(member.loadRate * 100)}%` : t('wl.hm.overCap')})
                        </>
                      ) : (
                        <>{t('wl.hm.days', { n: formatDaysValue(member.assignedDays) })}</>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
