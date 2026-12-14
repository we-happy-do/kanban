'use client';

import { ArrowLeft, ArrowRight, Calendar, ChevronDown, Settings } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Id, TypeFilter } from '@/shared/contracts';
import type { TeamWorkloadResult } from '@/server/reporting/workload';
import { formatDaysValue } from '@/ui/charts/chart-options';
import { stepIsoDate, stepIsoMonth } from '@/ui/date/date-utils';
import { useLocale } from '@/ui/i18n/locale-context';
import { TYPE_OPTION_KEYS, type WorkloadNavigate } from './workload-dashboard-shared';

type Props = {
  workload: TeamWorkloadResult;
  periodLabel: string;
  navigate: WorkloadNavigate;
  canOpenCapacityModal: boolean;
  onOpenCapacity: () => void;
};

export function WorkloadFilterCard({ workload, periodLabel, navigate, canOpenCapacityModal, onOpenCapacity }: Props) {
  const { t } = useLocale();
  const [projectPopoverOpen, setProjectPopoverOpen] = useState(false);
  const [projectDraft, setProjectDraft] = useState<Id[]>(workload.selectedProjectIds);
  const { kpis } = workload;

  const allProjectsSelected =
    workload.visibleProjects.length > 0 && workload.selectedProjectIds.length === workload.visibleProjects.length;

  const projectButtonLabel = useMemo(() => {
    if (workload.visibleProjects.length === 0) return t('wl.dash.filter.projNone');
    if (allProjectsSelected) return t('wl.dash.filter.projAll', { n: workload.visibleProjects.length });
    if (workload.selectedProjectIds.length === 1) {
      const only = workload.visibleProjects.find((p) => p.id === workload.selectedProjectIds[0]);
      return only ? t('wl.dash.filter.projOne', { code: only.code }) : t('wl.dash.filter.projOneFallback');
    }
    return t('wl.dash.filter.projSome', {
      n: workload.selectedProjectIds.length,
      total: workload.visibleProjects.length,
    });
  }, [allProjectsSelected, t, workload.selectedProjectIds, workload.visibleProjects]);

  const applyProjectFilter = () => {
    const nextIds =
      projectDraft.length === 0 || projectDraft.length === workload.visibleProjects.length ? [] : projectDraft;
    setProjectPopoverOpen(false);
    navigate({ projectsParam: nextIds, projectId: null });
  };

  const isMonth = workload.period === 'month';

  return (
    <div role="region" aria-label={t('wl.dash.filter.region')}>
      <section className="app-card wl-filter-card" aria-label={t('wl.dash.filter.section')}>
        <div className="wl-filter-row">
          <div className="wl-filter-left">
            <div className="report-segment" role="group" aria-label={t('wl.dash.filter.periodGroup')}>
              <button
                type="button"
                className="report-segment-btn"
                data-active={isMonth ? 'true' : undefined}
                aria-pressed={isMonth}
                onClick={() => navigate({ period: 'month', weekIdx: null })}
              >
                {t('wl.dash.filter.month')}
              </button>
              <button
                type="button"
                className="report-segment-btn"
                data-active={workload.period === 'week' ? 'true' : undefined}
                aria-pressed={workload.period === 'week'}
                onClick={() => navigate({ period: 'week', weekIdx: null })}
              >
                {t('wl.dash.filter.week')}
              </button>
            </div>

            <div className="wl-stepper" aria-label={t('wl.dash.filter.stepper')}>
              <button
                type="button"
                className="wl-stepper-btn"
                onClick={() =>
                  isMonth
                    ? navigate({ month: stepIsoMonth(workload.month, -1), weekIdx: null })
                    : navigate({ week: stepIsoDate(workload.weekStart, -7), weekIdx: null })
                }
              >
                <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                {t(isMonth ? 'wl.dash.filter.prevMonth' : 'wl.dash.filter.prevWeek')}
              </button>
              <span className="wl-stepper-label">
                <Calendar size={14} strokeWidth={1.75} aria-hidden="true" />
                {t('wl.dash.filter.periodStd', {
                  period: periodLabel,
                  days: formatDaysValue(workload.companyStandardDays),
                })}
              </span>
              <button
                type="button"
                className="wl-stepper-btn"
                onClick={() =>
                  isMonth
                    ? navigate({ month: stepIsoMonth(workload.month, 1), weekIdx: null })
                    : navigate({ week: stepIsoDate(workload.weekStart, 7), weekIdx: null })
                }
              >
                {t(isMonth ? 'wl.dash.filter.nextMonth' : 'wl.dash.filter.nextWeek')}
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            {/* Project multi-select popover */}
            <Popover
              open={projectPopoverOpen}
              onOpenChange={(nextOpen) => {
                if (nextOpen) setProjectDraft(workload.selectedProjectIds);
                setProjectPopoverOpen(nextOpen);
              }}
            >
              <PopoverTrigger
                type="button"
                className="ws-btn wl-popover-trigger"
                disabled={workload.visibleProjects.length === 0}
              >
                <span>{projectButtonLabel}</span>
                <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
              </PopoverTrigger>
              <PopoverContent
                align="start"
                aria-label={t('wl.dash.filter.projAria')}
                className="flex w-[280px] flex-col gap-2.5 px-3 py-2.5"
              >
                <div className="wl-popover-head">
                  <span className="wl-popover-title">{t('wl.dash.filter.projTitle')}</span>
                  <button
                    type="button"
                    className="wl-link-btn"
                    onClick={() => setProjectDraft(workload.visibleProjects.map((p) => p.id))}
                  >
                    {t('wl.dash.filter.selectAll')}
                  </button>
                </div>
                <div className="wl-popover-list">
                  {workload.visibleProjects.map((proj) => {
                    const checked = projectDraft.includes(proj.id);
                    return (
                      <label key={proj.id} className="wl-popover-item">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setProjectDraft((prev) =>
                              e.target.checked ? [...prev, proj.id] : prev.filter((id) => id !== proj.id),
                            );
                          }}
                        />
                        <span className="ws-project-code">{proj.code}</span>
                        <span className="wl-popover-proj-name">{proj.name}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="wl-popover-foot">
                  <button type="button" className="ws-btn" onClick={() => setProjectPopoverOpen(false)}>
                    {t('wl.dash.filter.cancel')}
                  </button>
                  <button type="button" className="ws-btn ws-btn-primary" onClick={applyProjectFilter}>
                    {t('wl.dash.filter.apply')}
                  </button>
                </div>
              </PopoverContent>
            </Popover>

            {/* Type select */}
            <label className="wl-type-select-wrap">
              <span className="wl-inline-label">{t('wl.dash.filter.typeLabel')}</span>
              <select
                className="app-select wl-type-select"
                aria-label={t('wl.dash.filter.typeAria')}
                value={workload.type}
                onChange={(e) => navigate({ type: e.target.value as TypeFilter })}
              >
                {TYPE_OPTION_KEYS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.key)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="wl-filter-left flex-auto">
            <div className="report-segment" role="group" aria-label={t('wl.dash.filter.statusGroup')}>
              <button
                type="button"
                className="report-segment-btn"
                data-active={workload.statusScope === 'active' ? 'true' : undefined}
                aria-pressed={workload.statusScope === 'active'}
                onClick={() => navigate({ status: 'active' })}
              >
                {t('wl.dash.filter.withDone')}
              </button>
              <button
                type="button"
                className="report-segment-btn"
                data-active={workload.statusScope === 'open' ? 'true' : undefined}
                aria-pressed={workload.statusScope === 'open'}
                onClick={() => navigate({ status: 'open' })}
              >
                {t('wl.dash.filter.openOnly')}
              </button>
            </div>

            <button
              type="button"
              className={`wl-overloaded-pill${workload.onlyOverloaded ? ' is-active' : ''}`}
              aria-pressed={workload.onlyOverloaded}
              onClick={() => navigate({ onlyOverloaded: !workload.onlyOverloaded, member: null, weekIdx: null })}
            >
              <span className="wl-pill-dot" aria-hidden="true" />
              <span>{t('wl.dash.filter.onlyOverloaded', { n: kpis.overloadedCount })}</span>
            </button>
            {canOpenCapacityModal && (
              <div className="wl-filter-right ml-auto">
                <button
                  type="button"
                  className="ws-btn"
                  title={!isMonth ? t('wl.dash.filter.capacityTitle', { month: workload.month }) : undefined}
                  onClick={onOpenCapacity}
                >
                  <Settings size={14} strokeWidth={1.75} aria-hidden="true" />
                  {!isMonth
                    ? t('wl.dash.filter.capacityMonth', { month: workload.month })
                    : t('wl.dash.filter.capacity')}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
