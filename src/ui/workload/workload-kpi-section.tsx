'use client';

import { ArrowRight } from 'lucide-react';
import type { TeamWorkloadResult } from '@/server/reporting/workload';
import { formatDaysValue } from '@/ui/charts/chart-options';
import { useLocale } from '@/ui/i18n/locale-context';
import type { WorkloadAlertFilter } from '@/ui/workspace/query-parsers';
import { formatDeltaBadge, type WorkloadNavigate } from './workload-dashboard-shared';

type Props = {
  workload: TeamWorkloadResult;
  alertFilter: WorkloadAlertFilter | null;
  navigate: WorkloadNavigate;
};

export function WorkloadKpiSection({ workload, alertFilter, navigate }: Props) {
  const { t } = useLocale();
  const { kpis, alerts } = workload;
  const scheduledDelta = formatDeltaBadge(t, kpis.totalScheduledDays, kpis.previousScheduledDays, workload.period);
  const teamLoadPercent = kpis.teamLoadRate !== null ? kpis.teamLoadRate * 100 : null;
  const teamLoadTone =
    teamLoadPercent === null
      ? 'neutral'
      : teamLoadPercent > 100
        ? 'overloaded'
        : teamLoadPercent >= 80
          ? 'healthy'
          : 'available';
  const showAlertBanner = alerts.unscheduledCount > 0 || alerts.unestimatedCount > 0;
  const toggleOverloaded = () => navigate({ onlyOverloaded: !workload.onlyOverloaded, member: null, weekIdx: null });

  return (
    <>
      {/* 4 KPI Cards */}
      <section className="app-card divide-x divide-border wl-kpi-grid" aria-label={t('wl.dash.kpi.aria')}>
        <article className="wl-kpi-card">
          <div className="wl-kpi-top">
            <span className="wl-kpi-label">{t('wl.dash.kpi.available')}</span>
          </div>
          <div className="wl-kpi-value">
            {t('wl.dash.kpi.personDays', { value: formatDaysValue(kpis.totalAvailableDays) })}
          </div>
          <div className="wl-kpi-sub">
            {t('wl.dash.kpi.members', { n: kpis.activeMemberCount })}
            {kpis.overriddenMemberCount > 0 ? t('wl.dash.kpi.leave', { n: kpis.overriddenMemberCount }) : ''}
          </div>
        </article>

        <article className="wl-kpi-card">
          <div className="wl-kpi-top">
            <span className="wl-kpi-label">{t('wl.dash.kpi.scheduled')}</span>
          </div>
          <div className="wl-kpi-value">
            {t('wl.dash.kpi.personDays', { value: formatDaysValue(kpis.totalScheduledDays) })}
          </div>
          <div className="wl-kpi-sub">
            {kpis.unassignedDays > 0 && (
              <span>{t('wl.dash.kpi.unassigned', { days: formatDaysValue(kpis.unassignedDays) })}</span>
            )}
            <span className={`wl-delta wl-delta-${scheduledDelta.tone}`}>{scheduledDelta.text}</span>
          </div>
        </article>

        <article className="wl-kpi-card">
          <div className="wl-kpi-top">
            <span className="wl-kpi-label">{t('wl.dash.kpi.loadRate')}</span>
            <span className="wl-kpi-threshold">{t('wl.dash.kpi.threshold')}</span>
          </div>
          <div className={`wl-kpi-value${teamLoadTone === 'overloaded' ? ' wl-kpi-value-danger' : ''}`}>
            {teamLoadPercent !== null ? `${teamLoadPercent.toFixed(1)}%` : '—'}
          </div>
          <div className="wl-progress-track" aria-hidden="true">
            <div
              className={`wl-progress-fill wl-progress-${teamLoadTone}`}
              style={{ width: `${Math.min(100, Math.max(0, teamLoadPercent ?? 0))}%` }}
            />
          </div>
        </article>

        <button
          type="button"
          className={`wl-kpi-card wl-kpi-card-btn${
            kpis.overloadedCount > 0 ? ' wl-kpi-card-danger' : ''
          }${workload.onlyOverloaded ? ' wl-kpi-card-active' : ''}`}
          aria-pressed={workload.onlyOverloaded}
          onClick={toggleOverloaded}
        >
          <div className="wl-kpi-top">
            <span className="wl-kpi-label">{t('wl.dash.kpi.overloadedCount')}</span>
          </div>
          <div className={`wl-kpi-value${kpis.overloadedCount > 0 ? ' wl-kpi-value-danger' : ''}`}>
            {t('wl.dash.kpi.people', { n: kpis.overloadedCount })}
          </div>
          <div className="wl-kpi-sub wl-kpi-cta">
            {workload.onlyOverloaded ? (
              t('wl.dash.kpi.filtered')
            ) : (
              <>
                {t('wl.dash.kpi.clickFilter')}
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </>
            )}
          </div>
        </button>
      </section>

      {/* Completeness Alert Banner */}
      {showAlertBanner && (
        <div className="wl-alert-banner" role="region" aria-label={t('wl.dash.alert.aria')}>
          <div className="wl-alert-items">
            <span className="wl-alert-prefix">{t('wl.dash.alert.prefix')}</span>
            {alerts.unscheduledCount > 0 && (
              <button
                type="button"
                className={`wl-alert-link${alertFilter === 'unscheduled' ? ' is-active' : ''}`}
                onClick={() => navigate({ alert: 'unscheduled', member: null, weekIdx: null, projectId: null })}
              >
                {t('wl.dash.alert.unscheduled', {
                  n: alerts.unscheduledCount,
                  days: formatDaysValue(alerts.unscheduledDays),
                })}
              </button>
            )}
            {alerts.unscheduledCount > 0 && alerts.unestimatedCount > 0 && (
              <span className="wl-alert-sep" aria-hidden="true">
                ·
              </span>
            )}
            {alerts.unestimatedCount > 0 && (
              <button
                type="button"
                className={`wl-alert-link${alertFilter === 'unestimated' ? ' is-active' : ''}`}
                onClick={() => navigate({ alert: 'unestimated', member: null, weekIdx: null, projectId: null })}
              >
                {t('wl.dash.alert.unestimated', { n: alerts.unestimatedCount })}
              </button>
            )}
          </div>
          <button
            type="button"
            className="wl-alert-cta"
            onClick={() =>
              navigate({
                alert: alerts.unscheduledCount > 0 ? 'unscheduled' : 'unestimated',
                member: null,
                weekIdx: null,
                projectId: null,
              })
            }
          >
            {t('wl.dash.alert.expand')}
            <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
