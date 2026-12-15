'use client';

import { ArrowRight, X } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import type { TeamWorkloadResult, WorkloadDrilldownItem } from '@/server/reporting/workload';
import { formatDaysValue } from '@/ui/charts/chart-options';
import { formatItemDateRange } from '@/ui/date/date-utils';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { resolveStatusColor } from '@/ui/workspace/status-colors';
import {
  cancelItemDetailPrefetch,
  prefetchItemDetailNow,
  scheduleItemDetailPrefetch,
} from '@/ui/item-detail/detail-prefetch';
import { ITEM_TYPE_KEYS, type WorkloadNavigate, type WorkloadQueryState } from './workload-dashboard-shared';

type Props = {
  workload: TeamWorkloadResult;
  queryState: WorkloadQueryState;
  effectiveMemberKey: string | null;
  drilldownItems: WorkloadDrilldownItem[];
  periodLabel: string;
  navigate: WorkloadNavigate;
  onOpenItem: (item: WorkloadDrilldownItem) => void;
};

export function WorkloadDrilldownPanel({
  workload,
  queryState,
  effectiveMemberKey,
  drilldownItems,
  periodLabel,
  navigate,
  onOpenItem,
}: Props) {
  const { t } = useLocale();

  const selectedMemberRow = useMemo(() => {
    if (!effectiveMemberKey) return null;
    return workload.members.find((m) => (m.assigneeId ?? 'unassigned') === effectiveMemberKey) ?? null;
  }, [effectiveMemberKey, workload.members]);

  const selectedWeekBucket = useMemo(() => {
    if (queryState.weekIdx === null || workload.period !== 'month') return null;
    return workload.weekColumns.find((w) => w.index === queryState.weekIdx) ?? null;
  }, [queryState.weekIdx, workload.period, workload.weekColumns]);

  const selectedWeekCell = useMemo(() => {
    if (!selectedMemberRow || queryState.weekIdx === null || workload.period !== 'month') return null;
    return selectedMemberRow.weeks.find((w) => w.weekIndex === queryState.weekIdx) ?? null;
  }, [queryState.weekIdx, selectedMemberRow, workload.period]);

  const drilldownLoadMetrics = selectedWeekCell ?? selectedMemberRow;

  const selectedProjectRef = useMemo(() => {
    if (!queryState.projectId) return null;
    return workload.visibleProjects.find((p) => p.id === queryState.projectId) ?? null;
  }, [queryState.projectId, workload.visibleProjects]);

  const hasExplicitDrilldown = Boolean(
    queryState.alert || queryState.member || queryState.weekIdx !== null || queryState.projectId,
  );

  // Drilldown header text
  let drilldownTitle = t('wl.dash.drill.title.default', { period: periodLabel });
  let drilldownSubtitle = t('wl.dash.drill.sub.default');
  if (queryState.alert === 'unscheduled') {
    drilldownTitle = t('wl.dash.drill.title.unscheduled', { n: drilldownItems.length });
    drilldownSubtitle = t('wl.dash.drill.sub.unscheduled');
  } else if (queryState.alert === 'unestimated') {
    drilldownTitle = t('wl.dash.drill.title.unestimated', { n: drilldownItems.length });
    drilldownSubtitle = t('wl.dash.drill.sub.unestimated');
  } else if (selectedMemberRow) {
    drilldownTitle = t('wl.dash.drill.title.member', {
      name: selectedMemberRow.assigneeId === null ? t('wl.dash.item.unassigned') : selectedMemberRow.displayName,
      period: selectedWeekBucket ? `${workload.month} ${selectedWeekBucket.label}` : periodLabel,
    });
    const distinctProjects = new Set(drilldownItems.map((i) => i.projectId)).size;
    drilldownSubtitle = t('wl.dash.drill.sub.member', { n: distinctProjects });
  } else if (selectedProjectRef) {
    drilldownTitle = t('wl.dash.drill.title.project', {
      project: `${selectedProjectRef.code} ${selectedProjectRef.name}`,
      period: periodLabel,
    });
    drilldownSubtitle = t('wl.dash.drill.sub.project', { n: drilldownItems.length });
  }

  return (
    <aside className="app-card wl-drilldown-panel" aria-label={t('wl.dash.drill.aria')}>
      <header className="wl-drilldown-header">
        <div className="wl-drilldown-title-row">
          <h2 className="wl-drilldown-title">{drilldownTitle}</h2>
          {hasExplicitDrilldown && (
            <button
              type="button"
              className="wl-link-btn"
              onClick={() => navigate({ member: null, weekIdx: null, projectId: null, alert: null })}
            >
              {t('wl.dash.drill.reset')}
            </button>
          )}
        </div>

        {selectedMemberRow && drilldownLoadMetrics && !queryState.alert && (
          <div className="wl-drilldown-badges">
            {drilldownLoadMetrics.capacityDays !== null ? (
              <span
                className={`wl-load-badge${
                  drilldownLoadMetrics.status === 'overloaded'
                    ? ' wl-load-badge-overloaded'
                    : drilldownLoadMetrics.status === 'healthy'
                      ? ' wl-load-badge-healthy'
                      : ' wl-load-badge-available'
                }`}
              >
                {t('wl.dash.badge.load', {
                  week: selectedWeekCell ? `${selectedWeekCell.label} ` : '',
                  assigned: formatDaysValue(drilldownLoadMetrics.assignedDays),
                  cap: formatDaysValue(drilldownLoadMetrics.capacityDays),
                  rate:
                    drilldownLoadMetrics.loadRate !== null
                      ? `${Math.round(drilldownLoadMetrics.loadRate * 100)}%`
                      : t('wl.dash.badge.over'),
                })}
                {drilldownLoadMetrics.status === 'overloaded' && drilldownLoadMetrics.loadRate !== null
                  ? t('wl.dash.badge.overSuffix')
                  : ''}
              </span>
            ) : (
              <span className="wl-load-badge wl-load-badge-neutral">
                {selectedWeekCell
                  ? t('wl.dash.badge.scheduledWeek', {
                      label: selectedWeekCell.label,
                      days: formatDaysValue(drilldownLoadMetrics.assignedDays),
                    })
                  : t('wl.dash.badge.scheduledPeriod', { days: formatDaysValue(drilldownLoadMetrics.assignedDays) })}
              </span>
            )}
            {selectedMemberRow.hasPersonalOverride && selectedMemberRow.capacityNote && (
              <span className="wl-note-badge">{t('wl.dash.badge.note', { note: selectedMemberRow.capacityNote })}</span>
            )}
            {selectedProjectRef && (
              <button type="button" className="wl-filter-chip" onClick={() => navigate({ projectId: null })}>
                {t('wl.dash.badge.project', { code: selectedProjectRef.code })}
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <p className="wl-drilldown-subtitle">{drilldownSubtitle}</p>
      </header>

      <div className="wl-drilldown-list-wrap">
        {drilldownItems.length === 0 ? (
          <div className="wl-empty-block">{t('wl.dash.item.empty')}</div>
        ) : (
          <ul className="wl-drilldown-list">
            {drilldownItems.map((item) => (
              <li key={item.id} className="wl-task-card">
                <div className="wl-task-top">
                  <div className="wl-task-title-group">
                    <span className="ws-project-code">{item.projectCode}</span>
                    <button
                      type="button"
                      className="wl-task-title-btn"
                      onMouseEnter={() => scheduleItemDetailPrefetch(item.projectId, item.id)}
                      onMouseLeave={() => cancelItemDetailPrefetch(item.projectId, item.id)}
                      onPointerDown={() => prefetchItemDetailNow(item.projectId, item.id)}
                      onClick={() => onOpenItem(item)}
                    >
                      {item.projectCode}-{item.number} · {item.title}
                    </button>
                  </div>
                  <span
                    className="ws-status-pill wl-status-pill"
                    data-category={item.statusCategory}
                    data-status-color={resolveStatusColor(item.statusColor, item.statusCategory)}
                  >
                    {statusLabel(item.statusName, t)}
                  </span>
                </div>

                <div className="wl-task-meta">
                  <span className="wl-task-date">
                    {formatItemDateRange(item.startDate, item.dueDate, t) ?? t('wl.dash.item.unscheduledDate')}
                  </span>
                  {(!selectedMemberRow || queryState.alert) && (
                    <span className="wl-task-assignee">{item.assigneeName ?? t('wl.dash.item.unassigned')}</span>
                  )}
                  {item.suppressedByChildren ? (
                    <span className="wl-suppressed-badge">{t('wl.dash.item.suppressed', { n: item.childCount })}</span>
                  ) : item.totalEstimateDays === null ? (
                    <span className="wl-days-badge wl-days-badge-warn">{t('wl.dash.item.noEstimate')}</span>
                  ) : (
                    <span className="wl-days-badge">
                      {t('wl.dash.item.days', {
                        total: formatDaysValue(item.totalEstimateDays),
                        period: formatDaysValue(item.periodDays),
                      })}
                    </span>
                  )}
                </div>

                <div className="wl-task-foot">
                  <span className="wl-task-type-tag">{t(ITEM_TYPE_KEYS[item.type])}</span>
                  <Link href={`/projects/${item.projectId}`} className="wl-project-link">
                    {t('wl.dash.item.enter')}
                    <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
