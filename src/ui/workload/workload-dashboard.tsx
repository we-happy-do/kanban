'use client';

import { Download } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SaveCapacityConfigInput } from '@/actions/workload';
import type { ErrorCode, Id } from '@/shared/contracts';
import type { TeamWorkloadResult, WorkloadDrilldownItem } from '@/server/reporting/workload';
import type { ItemDetailPayload } from '@/server/work-items/detail';
import type { WorkItem, WorkItemEditPatch } from '@/shared/work-item-types';
import {
  BREAKDOWN_SLICE_COLORS,
  buildProjectStackedWorkloadOption,
  buildWorkloadDonutOption,
  formatDaysValue,
  type WorkloadChartProject,
} from '@/ui/charts/chart-options';
import { PROJECT_PALETTE, projectChartColors } from '@/ui/charts/project-colors';
import { EChart, type EChartDatumClick } from '@/ui/charts/echart';
import { formatShortWeekRange } from '@/ui/date/date-utils';

import { useLocale } from '@/ui/i18n/locale-context';
import { registerMultiProjectDetailPrefetchLoader } from '@/ui/item-detail/detail-prefetch';
import { ItemDetailDrawer } from '@/ui/item-detail/item-detail-drawer';
import {
  DRAWER_QUERY_OPTIONS,
  SERVER_QUERY_OPTIONS,
  workloadQueryParsers,
  type WorkloadAlertFilter,
} from '@/ui/workspace/query-parsers';
import { notifySuccess } from '@/ui/workspace/toast';
import { CapacityModal, type CapacityModalMember } from './capacity-modal';
import { ITEM_TYPE_KEYS, type WorkloadQueryPatch, type WorkloadQueryState } from './workload-dashboard-shared';
import { WorkloadDrilldownPanel } from './workload-drilldown-panel';
import { WorkloadFilterCard } from './workload-filter-card';
import { WorkloadKpiSection } from './workload-kpi-section';
import { WeeklyHeatmap } from './weekly-heatmap';

export type { WorkloadAlertFilter, WorkloadQueryState };

type Props = {
  workload: TeamWorkloadResult;
  activeModalMembers: readonly CapacityModalMember[];
  queryState: WorkloadQueryState;
  effectiveMemberKey: string | null;
  drilldownItems: WorkloadDrilldownItem[];
  initialDrawerProjectId: Id | null;
  initialItemId: Id | null;
  initialDetail: ItemDetailPayload | null;
  saveCapacityAction: (input: SaveCapacityConfigInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  loadDetailAction: (
    projectId: Id,
    itemId: Id,
  ) => Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }>;
  saveDetailAction: (
    projectId: Id,
    itemId: Id,
    version: number,
    raw: WorkItemEditPatch,
  ) => Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>;
  archiveDetailAction: (
    projectId: Id,
    itemId: Id,
    version: number,
    restore: boolean,
    statusId?: Id,
  ) => Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>;
};

export function WorkloadDashboard({
  workload,
  activeModalMembers,
  queryState,
  effectiveMemberKey,
  drilldownItems,
  initialDrawerProjectId,
  initialItemId,
  initialDetail,
  saveCapacityAction,
  loadDetailAction,
  saveDetailAction,
  archiveDetailAction,
}: Props) {
  const router = useRouter();
  const [workloadQuery, setWorkloadQuery] = useQueryStates(workloadQueryParsers, {
    ...SERVER_QUERY_OPTIONS,
    scroll: false,
  });
  const barExportRef = useRef<(() => void) | null>(null);
  const { t } = useLocale();

  const [capacityModalOpen, setCapacityModalOpen] = useState(false);

  useEffect(() => registerMultiProjectDetailPrefetchLoader(loadDetailAction), [loadDetailAction]);

  const navigate = useCallback(
    (patch: WorkloadQueryPatch) => {
      const nextPeriod = patch.period ?? queryState.period;
      const nextMonth = patch.month ?? queryState.month;
      const nextWeek = patch.week ?? queryState.week;
      const nextProjects = patch.projectsParam ?? queryState.projectsParam;
      const nextType = patch.type ?? queryState.type;
      const nextStatus = patch.status ?? queryState.status;
      const nextOnlyOverloaded = patch.onlyOverloaded ?? queryState.onlyOverloaded;
      const nextMember = patch.member !== undefined ? patch.member : queryState.member;
      const nextWeekIdx = patch.weekIdx !== undefined ? patch.weekIdx : queryState.weekIdx;
      const nextProjectId = patch.projectId !== undefined ? patch.projectId : queryState.projectId;
      const nextAlert = patch.alert !== undefined ? patch.alert : queryState.alert;

      void setWorkloadQuery(
        {
          period: nextPeriod,
          month: nextPeriod === 'month' && nextMonth ? nextMonth : null,
          week: nextPeriod === 'week' && nextWeek ? nextWeek : null,
          projects: nextProjects,
          type: nextType,
          status: nextStatus,
          onlyOverloaded: nextOnlyOverloaded,
          alert: nextAlert,
          member: nextAlert ? null : nextMember,
          weekIdx: nextAlert || nextPeriod !== 'month' ? null : nextWeekIdx,
          projectId: nextAlert ? null : nextProjectId,
          item: null,
          drawerProject: null,
        },
        { ...SERVER_QUERY_OPTIONS, scroll: false },
      );
    },
    [queryState, setWorkloadQuery],
  );

  const projectColorMap = useMemo(() => projectChartColors(workload.visibleProjects), [workload.visibleProjects]);

  const chartProjects: WorkloadChartProject[] = useMemo(
    () =>
      workload.visibleProjects
        .filter((p) => workload.selectedProjectIds.includes(p.id))
        .map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          color: projectColorMap.get(p.id),
        })),
    [projectColorMap, workload.selectedProjectIds, workload.visibleProjects],
  );

  const stackedBarOption = useMemo(
    () =>
      buildProjectStackedWorkloadOption({
        t,
        members: workload.members,
        projects: chartProjects,
        companyStandardDays: workload.companyStandardDays,
      }),
    [chartProjects, t, workload.companyStandardDays, workload.members],
  );

  const projectDonutSlices = useMemo(
    () =>
      workload.projectBreakdown.map((p) => ({
        key: p.projectId,
        label: `${p.code} ${p.name}`,
        days: p.days,
        share: p.share,
        color: projectColorMap.get(p.projectId) ?? PROJECT_PALETTE[0],
      })),
    [projectColorMap, workload.projectBreakdown],
  );

  const projectDonutOption = useMemo(
    () => buildWorkloadDonutOption({ t, name: t('wl.dash.chart.byProject'), slices: projectDonutSlices }),
    [projectDonutSlices, t],
  );

  const typeDonutSlices = useMemo(
    () =>
      workload.typeBreakdown.map((ty) => ({
        key: ty.type,
        label: t(ITEM_TYPE_KEYS[ty.type]),
        days: ty.days,
        share: ty.share,
        color: BREAKDOWN_SLICE_COLORS[ty.type] ?? PROJECT_PALETTE[0],
      })),
    [t, workload.typeBreakdown],
  );

  const typeDonutOption = useMemo(
    () => buildWorkloadDonutOption({ t, name: t('wl.dash.chart.byType'), slices: typeDonutSlices }),
    [t, typeDonutSlices],
  );

  const requirementDeltaLabel = useMemo(() => {
    const req = workload.typeBreakdown.find((t) => t.type === 'requirement');
    if (!req || req.previousShare === null) return null;
    const diffPts = Math.round((req.share - req.previousShare) * 100);
    const prefix = t(workload.period === 'month' ? 'wl.dash.reqDelta.month' : 'wl.dash.reqDelta.week');
    if (diffPts === 0) return t('wl.dash.reqDelta.flat', { prefix });
    return t('wl.dash.reqDelta.pct', { prefix, pct: diffPts > 0 ? `+${diffPts}` : diffPts });
  }, [t, workload.period, workload.typeBreakdown]);

  const handleBarDatumClick = useCallback(
    (params: EChartDatumClick) => {
      const datum = params.data as { memberKey?: string; projectId?: Id } | undefined;
      if (!datum?.memberKey) return;
      navigate({
        member: datum.memberKey,
        projectId: datum.projectId ?? null,
        weekIdx: null,
        alert: null,
      });
    },
    [navigate],
  );

  const handleProjectDonutClick = useCallback(
    (params: EChartDatumClick) => {
      const datum = params.data as { key?: Id } | undefined;
      if (!datum?.key) return;
      navigate({
        projectId: datum.key,
        member: null,
        weekIdx: null,
        alert: null,
      });
    },
    [navigate],
  );

  const openDrawer = useCallback(
    (item: WorkloadDrilldownItem) => {
      void setWorkloadQuery({ drawerProject: item.projectId, item: item.id }, DRAWER_QUERY_OPTIONS);
    },
    [setWorkloadQuery],
  );

  const activeDrawerProject = workloadQuery.drawerProject?.trim() || null;

  const boundLoadDetail = useCallback(
    (itemId: Id) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, code: 'not_found' as const });
      return loadDetailAction(activeDrawerProject, itemId);
    },
    [activeDrawerProject, loadDetailAction],
  );

  const boundSaveDetail = useCallback(
    (itemId: Id, version: number, raw: WorkItemEditPatch) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, error: t('wl.dash.projectInvisible') });
      return saveDetailAction(activeDrawerProject, itemId, version, raw);
    },
    [activeDrawerProject, saveDetailAction, t],
  );

  const boundArchiveDetail = useCallback(
    (itemId: Id, version: number, restore: boolean, statusId?: Id) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, error: t('wl.dash.projectInvisible') });
      return archiveDetailAction(activeDrawerProject, itemId, version, restore, statusId);
    },
    [activeDrawerProject, archiveDetailAction, t],
  );

  const canOpenCapacityModal =
    workload.capacitySnapshot.canEditWorkspace || workload.capacitySnapshot.editableMemberIds.length > 0;

  const { kpis } = workload;
  const periodLabel =
    workload.period === 'month'
      ? workload.month
      : formatShortWeekRange(workload.range.startDate, workload.range.endDate);
  const barChartHeight = Math.max(220, workload.members.length * 44 + 72);

  return (
    <div className="wl-shell">
      {/* Page Title */}
      <div className="wl-page-head">
        <div>
          <h1 className="wl-page-title">{t('wl.dash.title')}</h1>
          <p className="wl-page-subtitle">
            {workload.visibleProjects.length > 0
              ? t('wl.dash.subtitle.some', { n: workload.selectedProjectIds.length })
              : t('wl.dash.subtitle.none')}
          </p>
        </div>
      </div>

      <WorkloadFilterCard
        workload={workload}
        periodLabel={periodLabel}
        navigate={navigate}
        canOpenCapacityModal={canOpenCapacityModal}
        onOpenCapacity={() => setCapacityModalOpen(true)}
      />

      {workload.visibleProjects.length === 0 ? (
        <section className="app-card wl-empty-state">
          <h2 className="wl-empty-title">{t('wl.dash.empty.title')}</h2>
          <p className="wl-empty-desc">{t('wl.dash.empty.desc')}</p>
          <Link href="/projects" className="ws-btn ws-btn-primary">
            {t('wl.dash.empty.back')}
          </Link>
        </section>
      ) : (
        <>
          <WorkloadKpiSection workload={workload} alertFilter={queryState.alert} navigate={navigate} />

          {/* Asymmetric 65% / 35% Split */}
          <div className="wl-split">
            <div className="wl-left-col">
              {/* Chart 1: Project-stacked member workload ranking */}
              <section className="app-card wl-chart-card">
                <header className="app-card-header">
                  <div>
                    <h2 className="app-card-title">{t('wl.dash.chart.rank')}</h2>
                  </div>
                  <button
                    type="button"
                    className="ws-btn wl-export-btn"
                    disabled={workload.members.length === 0}
                    onClick={() => barExportRef.current?.()}
                  >
                    <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                    {t('wl.dash.chart.export')}
                  </button>
                </header>
                <div className="wl-chart-body">
                  {workload.members.length === 0 ? (
                    <div className="wl-empty-block">
                      {workload.onlyOverloaded ? t('wl.dash.chart.noOverloaded') : t('wl.dash.chart.noData')}
                    </div>
                  ) : (
                    <EChart
                      option={stackedBarOption}
                      height={barChartHeight}
                      ariaLabel={t('wl.dash.chart.rankAria')}
                      exportFilename={`team-workload-${workload.period === 'month' ? workload.month : workload.weekStart}`}
                      hideExportButton
                      exportTriggerRef={barExportRef}
                      onDatumClick={handleBarDatumClick}
                    />
                  )}
                </div>
              </section>

              {/* Chart 2: W1-W5 Weekly Spike Heatmap (month view only) */}
              {workload.period === 'month' && (
                <WeeklyHeatmap
                  month={workload.month}
                  weekColumns={workload.weekColumns}
                  members={workload.members}
                  selectedMemberKey={effectiveMemberKey}
                  selectedWeekIdx={queryState.weekIdx}
                  onSelectCell={(memberKey, weekIndex) =>
                    navigate({ member: memberKey, weekIdx: weekIndex, projectId: null, alert: null })
                  }
                  onSelectMember={(memberKey) =>
                    navigate({ member: memberKey, weekIdx: null, projectId: null, alert: null })
                  }
                />
              )}

              {/* Chart 3: 2-Column Donut Sub-Grid */}
              <div className="wl-donut-grid">
                {/* Project Breakdown Donut */}
                <section className="app-card wl-donut-card">
                  <header className="app-card-header">
                    <h2 className="app-card-title">{t('wl.dash.chart.byProject')}</h2>
                    <span className="app-card-meta">
                      {t(workload.period === 'month' ? 'wl.dash.chart.reviewMonth' : 'wl.dash.chart.reviewWeek')}
                    </span>
                  </header>
                  <div className="wl-donut-body">
                    <div className="wl-donut-chart-wrap">
                      <EChart
                        option={projectDonutOption}
                        height={168}
                        ariaLabel={t('wl.dash.chart.byProject')}
                        hideExportButton
                        onDatumClick={handleProjectDonutClick}
                      />
                      <div className="wl-donut-center" aria-hidden="true">
                        <span className="wl-donut-center-label">{t('wl.dash.chart.total')}</span>
                        <span className="wl-donut-center-value">
                          {t('wl.dash.chart.days', { days: formatDaysValue(kpis.totalScheduledDays) })}
                        </span>
                      </div>
                    </div>
                    <ul className="wl-donut-legend">
                      {projectDonutSlices.length === 0 ? (
                        <li className="wl-donut-empty">{t('wl.dash.chart.noProjectDays')}</li>
                      ) : (
                        projectDonutSlices.map((slice) => (
                          <li key={slice.key}>
                            <button
                              type="button"
                              className={`wl-donut-legend-btn${queryState.projectId === slice.key ? ' is-active' : ''}`}
                              onClick={() =>
                                navigate({ projectId: slice.key, member: null, weekIdx: null, alert: null })
                              }
                            >
                              <span className="wl-donut-dot" style={{ background: slice.color }} aria-hidden="true" />
                              <span className="wl-donut-legend-name">{slice.label}</span>
                              <span className="wl-donut-legend-pct">{Math.round(slice.share * 100)}%</span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                </section>

                {/* Type Breakdown Donut */}
                <section className="app-card wl-donut-card">
                  <header className="app-card-header">
                    <h2 className="app-card-title">{t('wl.dash.chart.byType')}</h2>
                    {requirementDeltaLabel && <span className="wl-type-delta-meta">{requirementDeltaLabel}</span>}
                  </header>
                  <div className="wl-donut-body">
                    <div className="wl-donut-chart-wrap">
                      <EChart
                        option={typeDonutOption}
                        height={168}
                        ariaLabel={t('wl.dash.chart.byType')}
                        hideExportButton
                      />
                      <div className="wl-donut-center" aria-hidden="true">
                        <span className="wl-donut-center-label">{t('wl.dash.chart.scheduled')}</span>
                        <span className="wl-donut-center-value">
                          {t('wl.dash.chart.days', { days: formatDaysValue(kpis.totalScheduledDays) })}
                        </span>
                      </div>
                    </div>
                    <ul className="wl-donut-legend">
                      {typeDonutSlices.map((slice) => (
                        <li key={slice.key} className="wl-donut-legend-row">
                          <span className="wl-donut-dot" style={{ background: slice.color }} aria-hidden="true" />
                          <span className="wl-donut-legend-name">{slice.label}</span>
                          <span className="wl-donut-legend-days">
                            {t('wl.dash.chart.days', { days: formatDaysValue(slice.days) })}
                          </span>
                          <span className="wl-donut-legend-pct">{Math.round(slice.share * 100)}%</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              </div>
            </div>

            <WorkloadDrilldownPanel
              workload={workload}
              queryState={queryState}
              effectiveMemberKey={effectiveMemberKey}
              drilldownItems={drilldownItems}
              periodLabel={periodLabel}
              navigate={navigate}
              onOpenItem={openDrawer}
            />
          </div>
        </>
      )}

      {/* Capacity Settings Modal */}
      {canOpenCapacityModal && capacityModalOpen && (
        <CapacityModal
          key={`${workload.month}|open`}
          open={capacityModalOpen}
          month={workload.month}
          period={workload.period}
          snapshot={workload.capacitySnapshot}
          activeMembers={activeModalMembers}
          saveAction={saveCapacityAction}
          onClose={() => setCapacityModalOpen(false)}
          onSaved={() => {
            setCapacityModalOpen(false);
            notifySuccess(t('wl.dash.saved', { month: workload.month }));
            router.refresh();
          }}
        />
      )}

      {/* Cross-project Item Detail Drawer (keep mounted so dismissedInitialDetail survives close) */}
      <ItemDetailDrawer
        projectId={activeDrawerProject}
        initialItemId={activeDrawerProject === initialDrawerProjectId ? initialItemId : null}
        initialDetail={activeDrawerProject === initialDrawerProjectId ? initialDetail : null}
        loadDetailAction={boundLoadDetail}
        saveAction={boundSaveDetail}
        archiveAction={boundArchiveDetail}
      />
    </div>
  );
}
