'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import type { Id, Page, TypeFilter } from '@/server/contracts';
import type {
  AnalyticsDrilldownItem,
  AnalyticsMemberRow,
  AnalyticsPeriod,
  AnalyticsUnit,
  DrilldownFilter,
  IterationAnalytics,
  StatusBreakdownSlice,
} from '@/server/reporting/analytics';
import type { Status } from '@/server/work-items/types';
import {
  BREAKDOWN_SLICE_COLORS,
  buildBreakdownDonutOption,
  buildBurndownOption,
  buildBurnupOption,
  buildDailyTrendOption,
  buildMemberStackedBarOption,
  buildStatusDonutOption,
  formatDaysValue,
  PROJECT_PALETTE,
  STATUS_SLICE_COLORS,
} from '@/ui/charts/chart-options';
import { EChart, type EChartDatumClick } from '@/ui/charts/echart';
import { formatCompletionRate } from './summary';

export type StatsQueryState = {
  scope: Id;
  type: TypeFilter;
  period: AnalyticsPeriod;
  month?: string;
  week?: string;
  explicitUnit?: AnalyticsUnit;
  assigneeParam?: string;
  filter?: DrilldownFilter;
  cursor?: string;
};

type Props = {
  project: { id: Id; code: string; name: string };
  analytics: IterationAnalytics;
  statuses: Status[];
  queryState: StatsQueryState;
  selectedMember: AnalyticsMemberRow | null;
  activeFilter: DrilldownFilter;
  drilldownActive: boolean;
  details: Page<AnalyticsDrilldownItem> | null;
};

const STATS_TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: 'task', label: '任务' },
  { value: 'requirement', label: '需求' },
  { value: 'defect', label: '缺陷' },
  { value: 'all', label: '全部（父子防重算）' },
];

const FILTER_LABELS: Record<DrilldownFilter, string> = {
  all: '全部',
  completed: '已完成',
  open: '未完成',
  overdue: '已逾期',
  unscheduled: '未排日期',
  unestimated: '未填预估人天',
};

function stepMonth(month: string, delta: -1 | 1): string {
  const parts = month.split('-');
  const year = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isInteger(year) || !Number.isInteger(m)) return month;
  const total = year * 12 + (m - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (((total % 12) + 12) % 12) + 1;
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
}

function stepDateIso(iso: string, deltaDays: number): string {
  const parts = iso.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return iso;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatShortWeekRange(startIso: string, endIso: string): string {
  const s = startIso.length >= 10 ? `${Number(startIso.slice(5, 7))}/${startIso.slice(8, 10)}` : startIso;
  const e = endIso.length >= 10 ? `${Number(endIso.slice(5, 7))}/${endIso.slice(8, 10)}` : endIso;
  return `${s}–${e}`;
}

function formatItemDateRange(startDate: string | null, dueDate: string | null): string | null {
  const short = (d: string) => (d.length >= 10 ? d.slice(5) : d);
  if (startDate && dueDate) return `${short(startDate)} ~ ${short(dueDate)}`;
  if (dueDate) return `截止 ${short(dueDate)}`;
  if (startDate) return `开始 ${short(startDate)}`;
  return null;
}

function formatDeltaBadge(
  current: number,
  previous: number | null,
  period: AnalyticsPeriod,
  unit: AnalyticsUnit,
): { text: string; tone: 'positive' | 'negative' | 'neutral' } | null {
  if (previous === null || !Number.isFinite(previous) || !Number.isFinite(current)) return null;
  const prefix = period === 'month' ? '较上月' : '较上周';
  if (previous === 0) {
    if (current === 0) return { text: `${prefix} 持平`, tone: 'neutral' };
    const unitLabel = unit === 'days' ? `${formatDaysValue(current)}天` : `${Math.round(current)}项`;
    return { text: `${prefix} +${unitLabel}`, tone: 'positive' };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (!Number.isFinite(pct) || pct === 0) return { text: `${prefix} 持平`, tone: 'neutral' };
  if (pct > 0) return { text: `${prefix} +${pct}%`, tone: 'positive' };
  return { text: `${prefix} ${pct}%`, tone: 'negative' };
}

function buildStatsHref(
  basePath: string,
  current: StatsQueryState,
  patch: Partial<{
    type: TypeFilter;
    period: AnalyticsPeriod;
    month: string | null;
    week: string | null;
    unit: AnalyticsUnit | null;
    a: string | null;
    filter: DrilldownFilter | null;
    cursor: string | null;
    item: Id | null;
  }>,
): string {
  const nextPeriod = patch.period !== undefined ? patch.period : current.period;
  const nextType = patch.type !== undefined ? patch.type : current.type;
  const nextMonth = patch.month !== undefined ? patch.month : (current.month ?? null);
  const nextWeek = patch.week !== undefined ? patch.week : (current.week ?? null);
  const nextUnit = patch.unit !== undefined ? patch.unit : (current.explicitUnit ?? null);
  const nextA = patch.a !== undefined ? patch.a : (current.assigneeParam ?? null);
  const nextFilter = patch.filter !== undefined ? patch.filter : (current.filter ?? null);
  const resetCursor =
    patch.type !== undefined ||
    patch.period !== undefined ||
    patch.month !== undefined ||
    patch.week !== undefined ||
    patch.a !== undefined ||
    patch.filter !== undefined;
  const nextCursor = patch.cursor !== undefined ? patch.cursor : resetCursor ? null : (current.cursor ?? null);

  const qs = new URLSearchParams();
  qs.set('scope', current.scope);
  qs.set('type', nextType);
  if (nextPeriod !== 'iteration') {
    qs.set('period', nextPeriod);
  }
  if (nextPeriod === 'month' && nextMonth) {
    qs.set('month', nextMonth);
  }
  if (nextPeriod === 'week' && nextWeek) {
    qs.set('week', nextWeek);
  }
  if (nextUnit) {
    qs.set('unit', nextUnit);
  }
  if (nextA) {
    qs.set('a', nextA);
  }
  if (nextFilter && (nextFilter !== 'all' || nextA)) {
    if (nextFilter !== 'all') qs.set('filter', nextFilter);
  }
  if (nextCursor) {
    qs.set('cursor', nextCursor);
  }
  if (patch.item) {
    qs.set('item', patch.item);
  }
  return `${basePath}?${qs.toString()}`;
}

export function ProjectStatsDashboard({
  project,
  analytics,
  statuses,
  queryState,
  selectedMember,
  activeFilter,
  drilldownActive,
  details,
}: Props) {
  const router = useRouter();
  const [progressTab, setProgressTab] = useState<'burndown' | 'burnup' | 'daily'>('burndown');
  const progressExportRef = useRef<(() => void) | null>(null);

  const basePath = `/projects/${project.id}/stats`;
  const unit = analytics.effectiveUnit;
  const { kpis, alerts, period, range, iteration } = analytics;
  const statusById = useMemo(() => new Map(statuses.map((s) => [s.id, s])), [statuses]);

  const highlightRange = useMemo(() => {
    if (period === 'iteration') return null;
    return {
      startDate: range.startDate,
      endDate: range.endDate,
      label: period === 'month' ? `${range.month} 统计区间` : '本周统计区间',
    };
  }, [period, range.endDate, range.month, range.startDate]);

  const progressOption = useMemo(() => {
    if (progressTab === 'daily') {
      return buildDailyTrendOption({ points: analytics.dailyTrend, unit });
    }
    if (progressTab === 'burnup') {
      return buildBurnupOption({ points: analytics.burndown, unit, highlightRange });
    }
    return buildBurndownOption({ points: analytics.burndown, unit, highlightRange });
  }, [analytics.burndown, analytics.dailyTrend, highlightRange, progressTab, unit]);

  const statusDonutOption = useMemo(
    () => buildStatusDonutOption({ slices: analytics.statusBreakdown, unit }),
    [analytics.statusBreakdown, unit],
  );

  const breakdownDonutOption = useMemo(
    () => buildBreakdownDonutOption({ slices: analytics.typeBreakdown.slices, unit }),
    [analytics.typeBreakdown.slices, unit],
  );

  const memberBarOption = useMemo(
    () =>
      buildMemberStackedBarOption({
        members: analytics.members,
        unit,
        benchmarkCapacityDays: analytics.benchmarkCapacityDays,
      }),
    [analytics.benchmarkCapacityDays, analytics.members, unit],
  );

  const primaryCompletionRate = unit === 'days' ? kpis.completionRateDays : kpis.completionRateCount;
  const primaryCompletionPercent =
    primaryCompletionRate === null || !Number.isFinite(primaryCompletionRate)
      ? 0
      : Math.min(100, Math.max(0, primaryCompletionRate * 100));

  const periodPrefix = period === 'month' ? '本月' : period === 'week' ? '本周' : '当期';
  const deltaBadge =
    period === 'iteration'
      ? null
      : formatDeltaBadge(
          unit === 'days' ? kpis.deliveredDays : kpis.deliveredCount,
          unit === 'days' ? kpis.previousDeliveredDays : kpis.previousDeliveredCount,
          period,
          unit,
        );

  const breakdownTotal = useMemo(
    () => analytics.typeBreakdown.slices.reduce((sum, s) => sum + (unit === 'days' ? s.days : s.count), 0),
    [analytics.typeBreakdown.slices, unit],
  );

  const handleStatusSliceClick = (params: EChartDatumClick) => {
    const data = params.data as { key?: StatusBreakdownSlice['key'] } | undefined;
    if (!data?.key) return;
    const nextFilter: DrilldownFilter =
      data.key === 'completed' ? 'completed' : data.key === 'overdue' ? 'overdue' : 'open';
    router.push(buildStatsHref(basePath, queryState, { a: null, filter: nextFilter }), { scroll: false });
  };

  const handleMemberBarClick = (params: EChartDatumClick) => {
    const data = params.data as { assigneeId?: Id | null } | undefined;
    if (!data || !('assigneeId' in data)) return;
    const key = data.assigneeId ?? 'unassigned';
    router.push(buildStatsHref(basePath, queryState, { a: key, filter: 'all' }), { scroll: false });
  };

  const statusFilterHref = (key: StatusBreakdownSlice['key']) => {
    const nextFilter: DrilldownFilter = key === 'completed' ? 'completed' : key === 'overdue' ? 'overdue' : 'open';
    return buildStatsHref(basePath, queryState, { a: null, filter: nextFilter });
  };

  const activeMonth = range.month ?? iteration.startsOn.slice(0, 7);
  const activeWeekStart = range.weekStart ?? iteration.startsOn;
  const hasAlerts = alerts.unestimatedCount > 0 || alerts.unscheduledCount > 0;
  const defaultAlertFilter: DrilldownFilter = alerts.unestimatedCount > 0 ? 'unestimated' : 'unscheduled';

  const progressExportName = `${project.code}-${iteration.name}-${progressTab}`;
  const memberChartHeight = Math.max(190, analytics.members.length * 40 + 64);

  const detailTitle = selectedMember
    ? `${selectedMember.displayName} · ${FILTER_LABELS[activeFilter]}明细`
    : drilldownActive
      ? `${FILTER_LABELS[activeFilter]}明细`
      : '成员明细';

  return (
    <>
      {/* 1. Top Global Control Bar */}
      <section className="app-card report-filter-bar" aria-label="统计筛选控制条">
        <div className="report-controls-row">
          <div className="report-controls-left">
            <div className="report-segment" role="group" aria-label="统计周期">
              <Link
                href={buildStatsHref(basePath, queryState, { period: 'week', month: null, week: null })}
                className="report-segment-link"
                aria-current={period === 'week' ? 'page' : undefined}
              >
                本周
              </Link>
              <Link
                href={buildStatsHref(basePath, queryState, { period: 'month', month: null, week: null })}
                className="report-segment-link"
                aria-current={period === 'month' ? 'page' : undefined}
              >
                按月
              </Link>
              <Link
                href={buildStatsHref(basePath, queryState, { period: 'iteration', month: null, week: null })}
                className="report-segment-link"
                aria-current={period === 'iteration' ? 'page' : undefined}
              >
                整迭代
              </Link>
            </div>

            {period === 'month' && (
              <div className="report-stepper" role="group" aria-label="月份切换">
                <Link
                  href={buildStatsHref(basePath, queryState, { period: 'month', month: stepMonth(activeMonth, -1) })}
                  className="report-stepper-link"
                  aria-label="上月"
                >
                  ‹ 上月
                </Link>
                <span className="report-stepper-label">{activeMonth}</span>
                <Link
                  href={buildStatsHref(basePath, queryState, { period: 'month', month: stepMonth(activeMonth, 1) })}
                  className="report-stepper-link"
                  aria-label="下月"
                >
                  下月 ›
                </Link>
              </div>
            )}

            {period === 'week' && (
              <div className="report-stepper" role="group" aria-label="周次切换">
                <Link
                  href={buildStatsHref(basePath, queryState, {
                    period: 'week',
                    week: stepDateIso(activeWeekStart, -7),
                  })}
                  className="report-stepper-link"
                  aria-label="上周"
                >
                  ‹ 上周
                </Link>
                <span className="report-stepper-label">{formatShortWeekRange(range.startDate, range.endDate)}</span>
                <Link
                  href={buildStatsHref(basePath, queryState, {
                    period: 'week',
                    week: stepDateIso(activeWeekStart, 7),
                  })}
                  className="report-stepper-link"
                  aria-label="下周"
                >
                  下周 ›
                </Link>
              </div>
            )}

            <div className="report-type-select-wrap">
              <label htmlFor="stats-type" className="report-inline-label">
                统计类型
              </label>
              <select
                id="stats-type"
                name="type"
                value={queryState.type}
                className="app-select report-type-select"
                onChange={(event) => {
                  const nextType = event.target.value as TypeFilter;
                  router.push(buildStatsHref(basePath, queryState, { type: nextType }));
                }}
              >
                {STATS_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="report-controls-right">
            <div className="report-segment" role="group" aria-label="统计单位">
              <Link
                href={buildStatsHref(basePath, queryState, { unit: 'days' })}
                className="report-segment-link"
                aria-current={unit === 'days' ? 'page' : undefined}
              >
                按人天
              </Link>
              <Link
                href={buildStatsHref(basePath, queryState, { unit: 'count' })}
                className="report-segment-link"
                aria-current={unit === 'count' ? 'page' : undefined}
              >
                按事项数
              </Link>
            </div>
          </div>
        </div>

        {analytics.autoFallbackToCount && (
          <div className="report-info-banner" role="status">
            当前迭代尚未填写预估人天，已暂按事项数展示；补填人天后将自动按人天统计。
          </div>
        )}

        {hasAlerts && (
          <div className="report-alert-strip" role="region" aria-label="数据完整性提醒">
            <div className="report-alert-items">
              <span className="report-alert-prefix">数据提醒：</span>
              {alerts.unestimatedCount > 0 && (
                <Link
                  href={buildStatsHref(basePath, queryState, { a: null, filter: 'unestimated' })}
                  className="report-alert-link"
                >
                  未填预估人天 {alerts.unestimatedCount} 项
                </Link>
              )}
              {alerts.unestimatedCount > 0 && alerts.unscheduledCount > 0 && (
                <span className="report-alert-sep" aria-hidden="true">
                  ·
                </span>
              )}
              {alerts.unscheduledCount > 0 && (
                <Link
                  href={buildStatsHref(basePath, queryState, { a: null, filter: 'unscheduled' })}
                  className="report-alert-link"
                >
                  未排日期 {alerts.unscheduledCount} 项
                  {alerts.unscheduledDays > 0 ? `（共 ${formatDaysValue(alerts.unscheduledDays)} 人天）` : ''}
                </Link>
              )}
            </div>
            <Link
              href={buildStatsHref(basePath, queryState, { a: null, filter: defaultAlertFilter })}
              className="report-alert-cta"
            >
              点击补填 →
            </Link>
          </div>
        )}
      </section>

      {/* 2. 4-Card KPI Summary Strip */}
      <section className="report-kpi-grid report-kpi-grid-4" aria-label="统计汇总">
        <div className="app-card report-kpi-card">
          <div className="report-kpi-top">
            <span className="report-kpi-label">{periodPrefix}计划总量</span>
            <span className="app-chip">
              {STATS_TYPE_OPTIONS.find((o) => o.value === queryState.type)?.label ?? '任务'}
            </span>
          </div>
          <div className="report-kpi-value-row">
            <span className="report-kpi-value">
              {unit === 'days' ? formatDaysValue(kpis.plannedDays) : kpis.totalCount}
              <span className="report-kpi-unit">{unit === 'days' ? '人天' : '项'}</span>
            </span>
          </div>
          <span className="report-kpi-sub">
            {unit === 'days' ? `共 ${kpis.totalCount} 项工作` : `共 ${formatDaysValue(kpis.plannedDays)} 人天`}
          </span>
        </div>

        <div className="app-card report-kpi-card">
          <div className="report-kpi-top">
            <span className="report-kpi-label">已完成</span>
            <span className="report-kpi-rate-badge">{formatCompletionRate(primaryCompletionRate)}</span>
          </div>
          <div className="report-kpi-value-row">
            <span className="report-kpi-value report-kpi-value-primary">
              {unit === 'days' ? formatDaysValue(kpis.completedDays) : kpis.completedCount}
              <span className="report-kpi-unit">{unit === 'days' ? '人天' : '项'}</span>
            </span>
          </div>
          <div className="report-progress" aria-hidden="true">
            <div className="report-progress-fill" style={{ width: `${primaryCompletionPercent}%` }} />
          </div>
          <span className="report-kpi-sub">
            {unit === 'days'
              ? `事项 ${kpis.completedCount} / ${kpis.totalCount}（${formatCompletionRate(kpis.completionRateCount)}）`
              : `人天 ${formatDaysValue(kpis.completedDays)} / ${formatDaysValue(kpis.plannedDays)}`}
          </span>
        </div>

        <div className="app-card report-kpi-card">
          <div className="report-kpi-top">
            <span className="report-kpi-label">未完成（含已逾期）</span>
            {kpis.overdueCount > 0 && (
              <Link
                href={buildStatsHref(basePath, queryState, { a: null, filter: 'overdue' })}
                className="report-overdue-badge"
              >
                其中已逾期 {kpis.overdueCount} 项
              </Link>
            )}
          </div>
          <div className="report-kpi-value-row">
            <span className="report-kpi-value">
              {unit === 'days' ? formatDaysValue(kpis.openDays) : kpis.openCount}
              <span className="report-kpi-unit">{unit === 'days' ? '人天' : '项'}</span>
            </span>
          </div>
          <span className="report-kpi-sub">
            {unit === 'days' ? `剩余待推进 ${kpis.openCount} 项` : `剩余 ${formatDaysValue(kpis.openDays)} 人天`}
          </span>
        </div>

        <div className="app-card report-kpi-card">
          <div className="report-kpi-top">
            <span className="report-kpi-label">{periodPrefix}实际交付</span>
            {period === 'iteration' ? (
              <span className="app-chip">剩余 {analytics.remainingWorkdays} 个工作日</span>
            ) : (
              deltaBadge && (
                <span className="report-delta-badge" data-tone={deltaBadge.tone}>
                  {deltaBadge.text}
                </span>
              )
            )}
          </div>
          <div className="report-kpi-value-row">
            <span className="report-kpi-value">
              {unit === 'days' ? formatDaysValue(kpis.deliveredDays) : kpis.deliveredCount}
              <span className="report-kpi-unit">{unit === 'days' ? '人天' : '项'}</span>
            </span>
          </div>
          <span className="report-kpi-sub">
            {period === 'iteration'
              ? unit === 'days'
                ? analytics.requiredDailyBurnDays !== null
                  ? `日均需完成 ${formatDaysValue(analytics.requiredDailyBurnDays)} 人天`
                  : '迭代已结束'
                : analytics.requiredDailyBurnCount !== null
                  ? `日均需完成 ${formatDaysValue(analytics.requiredDailyBurnCount)} 项`
                  : '迭代已结束'
              : unit === 'days'
                ? `当期实际完成 ${kpis.deliveredCount} 项`
                : `当期实际完成 ${formatDaysValue(kpis.deliveredDays)} 人天`}
          </span>
        </div>
      </section>

      {/* 3. Core Charts Grid */}
      <section className="report-charts-grid" aria-label="统计图表区">
        {/* Card 1: Full-width Progress Curve */}
        <article className="app-card report-chart-card report-chart-full">
          <div className="app-card-header report-chart-header">
            <div className="report-chart-title-group">
              <h2 className="app-card-title">迭代进度曲线</h2>
              <span className="app-card-meta">
                {iteration.startsOn} ~ {iteration.endsOn}
              </span>
            </div>
            <div className="report-chart-actions">
              <div className="report-segment" role="group" aria-label="曲线视图切换">
                <button
                  type="button"
                  className="report-segment-btn"
                  data-active={progressTab === 'burndown' ? 'true' : undefined}
                  onClick={() => setProgressTab('burndown')}
                >
                  燃尽图
                </button>
                <button
                  type="button"
                  className="report-segment-btn"
                  data-active={progressTab === 'burnup' ? 'true' : undefined}
                  onClick={() => setProgressTab('burnup')}
                >
                  燃起图
                </button>
                <button
                  type="button"
                  className="report-segment-btn"
                  data-active={progressTab === 'daily' ? 'true' : undefined}
                  onClick={() => setProgressTab('daily')}
                >
                  每日趋势
                </button>
              </div>
              <button type="button" className="chart-export-btn" onClick={() => progressExportRef.current?.()}>
                导出图片
              </button>
            </div>
          </div>
          <div className="app-card-body">
            <EChart
              option={progressOption}
              height={260}
              ariaLabel={
                progressTab === 'burndown'
                  ? '迭代燃尽图'
                  : progressTab === 'burnup'
                    ? '迭代燃起图'
                    : '当期每日完成与新增趋势柱状图'
              }
              exportFilename={progressExportName}
              hideExportButton
              exportTriggerRef={progressExportRef}
            />
          </div>
        </article>

        {/* Card 2: Status Distribution Donut */}
        <article className="app-card report-chart-card">
          <div className="app-card-header">
            <h2 className="app-card-title">已完成 vs 未完成状态分布</h2>
            <span className="app-card-meta">点击扇区筛选明细</span>
          </div>
          <div className="app-card-body report-donut-layout">
            <div className="report-donut-box">
              <EChart
                option={statusDonutOption}
                height={176}
                ariaLabel="已完成与未完成状态分布环形图"
                onDatumClick={handleStatusSliceClick}
              />
              <div className="report-donut-center" aria-hidden="true">
                <span className="report-donut-center-value">{formatCompletionRate(primaryCompletionRate)}</span>
                <span className="report-donut-center-label">已完成</span>
              </div>
            </div>
            <ul className="report-donut-legend">
              {analytics.statusBreakdown.map((slice) => (
                <li key={slice.key} className="report-donut-legend-item">
                  <Link href={statusFilterHref(slice.key)} className="report-donut-legend-link">
                    <span className="report-legend-left">
                      <span
                        className="report-legend-dot"
                        style={{ backgroundColor: STATUS_SLICE_COLORS[slice.key] }}
                        aria-hidden="true"
                      />
                      <span className="report-legend-name">{slice.label}</span>
                    </span>
                    <span
                      className="report-legend-val"
                      data-danger={slice.key === 'overdue' && slice.count > 0 ? 'true' : undefined}
                    >
                      {formatDaysValue(slice.days)} 人天 · {slice.count} 项
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </article>

        {/* Card 3: Effort / Type or Priority Breakdown Donut */}
        <article className="app-card report-chart-card">
          <div className="app-card-header">
            <h2 className="app-card-title">
              {analytics.typeBreakdown.mode === 'type' ? '人力投向结构（按类型）' : '人力投向结构（按优先级）'}
            </h2>
            <span className="app-card-meta">{unit === 'days' ? '按人天占比' : '按事项数占比'}</span>
          </div>
          <div className="app-card-body report-donut-layout">
            <div className="report-donut-box">
              <EChart
                option={breakdownDonutOption}
                height={176}
                ariaLabel={analytics.typeBreakdown.mode === 'type' ? '按工作项类型分布环形图' : '按优先级分布环形图'}
              />
              <div className="report-donut-center" aria-hidden="true">
                <span className="report-donut-center-value">
                  {unit === 'days' ? formatDaysValue(breakdownTotal) : Math.round(breakdownTotal)}
                </span>
                <span className="report-donut-center-label">{unit === 'days' ? '总人天' : '总事项'}</span>
              </div>
            </div>
            <ul className="report-donut-legend">
              {analytics.typeBreakdown.slices.map((slice, idx) => {
                const sliceVal = unit === 'days' ? slice.days : slice.count;
                const pct =
                  breakdownTotal > 0 && Number.isFinite(sliceVal)
                    ? `${Math.round((sliceVal / breakdownTotal) * 100)}%`
                    : '0%';
                const color = BREAKDOWN_SLICE_COLORS[slice.key] ?? PROJECT_PALETTE[idx % PROJECT_PALETTE.length];
                return (
                  <li key={slice.key} className="report-donut-legend-item">
                    <div className="report-donut-legend-row">
                      <span className="report-legend-left">
                        <span className="report-legend-dot" style={{ backgroundColor: color }} aria-hidden="true" />
                        <span className="report-legend-name">
                          {slice.label} {pct}
                        </span>
                      </span>
                      <span className="report-legend-val">
                        {unit === 'days' ? `${formatDaysValue(slice.days)} 人天` : `${slice.count} 项`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </article>

        {/* Card 4: Full-width Member Stacked Bar */}
        <article className="app-card report-chart-card report-chart-full">
          <div className="app-card-header">
            <h2 className="app-card-title">本项目成员负载与完成分布</h2>
            <span className="app-card-meta">
              {unit === 'days'
                ? `周期基准容量：${formatDaysValue(analytics.benchmarkCapacityDays)} 天 · 点击柱条查看成员明细`
                : '点击柱条查看成员明细'}
            </span>
          </div>
          <div className="app-card-body">
            {analytics.members.length > 0 ? (
              <EChart
                option={memberBarOption}
                height={memberChartHeight}
                ariaLabel="本项目成员负载与完成分布横向堆叠柱状图"
                onDatumClick={handleMemberBarClick}
              />
            ) : (
              <p className="report-empty-text">当前周期暂无成员工作项分布。</p>
            )}
          </div>
        </article>
      </section>

      {/* 4. Master-Detail Split: Member Table & Drilldown */}
      <div className="report-split">
        <section className="app-card">
          <div className="app-card-header">
            <h2 className="app-card-title">成员完成情况</h2>
            <span className="app-card-meta">共 {analytics.members.length} 项统计对象</span>
          </div>
          <div className="ws-scroll-x">
            <table className="app-table report-members-table">
              <thead>
                <tr>
                  <th>负责人</th>
                  <th className="report-num-col">已排人天 / 负载率</th>
                  <th className="report-num-col">已完成</th>
                  <th className="report-num-col">未完成</th>
                  <th className="report-num-col">总数</th>
                  <th>完成率</th>
                </tr>
              </thead>
              <tbody>
                {analytics.members.length ? (
                  analytics.members.map((m) => {
                    const key = m.assigneeId ?? 'unassigned';
                    const isSelected = selectedMember !== null && selectedMember.assigneeId === m.assigneeId;
                    const ratePercent =
                      m.rate === null || !Number.isFinite(m.rate) ? 0 : Math.min(100, Math.max(0, m.rate * 100));
                    const initial = m.assigneeId === null ? '—' : (Array.from(m.displayName.trim())[0] ?? '—');

                    let loadText = '—';
                    let loadTone: 'overloaded' | 'healthy' | 'available' | 'muted' = 'muted';
                    if (m.capacityDays !== null) {
                      if (m.status === 'overloaded') {
                        loadTone = 'overloaded';
                        loadText =
                          m.loadRate === null || !Number.isFinite(m.loadRate)
                            ? '超标'
                            : `${Math.round(m.loadRate * 100)}%`;
                      } else if (m.capacityDays === 0 && m.assignedDays === 0) {
                        loadTone = 'available';
                        loadText = '休假 / 0%';
                      } else if (m.loadRate !== null && Number.isFinite(m.loadRate)) {
                        loadTone = m.status === 'healthy' ? 'healthy' : 'available';
                        loadText = `${Math.round(m.loadRate * 100)}%`;
                      }
                    }

                    return (
                      <tr key={key} data-selected={isSelected ? 'true' : undefined}>
                        <th scope="row">
                          <div className="report-member-cell">
                            <span
                              className="report-avatar"
                              aria-hidden="true"
                              data-unassigned={m.assigneeId === null ? 'true' : undefined}
                              data-inactive={!m.active ? 'true' : undefined}
                            >
                              {initial}
                            </span>
                            <span className="report-member-name">
                              {m.displayName}
                              {!m.active && '（已退出）'}
                            </span>
                          </div>
                        </th>
                        <td className="report-num-col">
                          <span className="report-load-cell">
                            <span className="report-load-days">{formatDaysValue(m.assignedDays)} 天</span>
                            <span className="report-load-rate" data-tone={loadTone}>
                              {loadText}
                            </span>
                          </span>
                        </td>
                        <td className="report-num-col">
                          <Link
                            href={buildStatsHref(basePath, queryState, { a: key, filter: 'completed' })}
                            className="report-count-link"
                          >
                            {m.completed}
                          </Link>
                        </td>
                        <td className="report-num-col">
                          <Link
                            href={buildStatsHref(basePath, queryState, { a: key, filter: 'open' })}
                            className="report-count-link"
                          >
                            {m.open}
                          </Link>
                        </td>
                        <td className="report-num-col">
                          <Link
                            href={buildStatsHref(basePath, queryState, { a: key, filter: 'all' })}
                            className="report-count-link"
                          >
                            {m.total}
                          </Link>
                        </td>
                        <td>
                          <div className="report-rate-cell">
                            <div className="report-progress" aria-hidden="true">
                              <div className="report-progress-fill" style={{ width: `${ratePercent}%` }} />
                            </div>
                            <span className="report-rate-text">{formatCompletionRate(m.rate)}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="report-empty-cell">
                      当前迭代暂无符合条件的成员统计。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="app-card report-detail-card">
          {drilldownActive && details ? (
            <>
              <div className="app-card-header report-detail-header">
                <h2 className="app-card-title">{detailTitle}</h2>
                <div className="report-detail-header-actions">
                  {selectedMember ? (
                    <div className="report-segment">
                      <Link
                        href={buildStatsHref(basePath, queryState, {
                          a: selectedMember.assigneeId ?? 'unassigned',
                          filter: 'all',
                        })}
                        className="report-segment-link"
                        aria-current={activeFilter === 'all' ? 'page' : undefined}
                      >
                        全部
                      </Link>
                      <Link
                        href={buildStatsHref(basePath, queryState, {
                          a: selectedMember.assigneeId ?? 'unassigned',
                          filter: 'completed',
                        })}
                        className="report-segment-link"
                        aria-current={activeFilter === 'completed' ? 'page' : undefined}
                      >
                        已完成
                      </Link>
                      <Link
                        href={buildStatsHref(basePath, queryState, {
                          a: selectedMember.assigneeId ?? 'unassigned',
                          filter: 'open',
                        })}
                        className="report-segment-link"
                        aria-current={activeFilter === 'open' ? 'page' : undefined}
                      >
                        未完成
                      </Link>
                    </div>
                  ) : (
                    <Link
                      href={buildStatsHref(basePath, queryState, { a: null, filter: null })}
                      className="report-clear-filter"
                    >
                      清除筛选
                    </Link>
                  )}
                </div>
              </div>
              <div className="app-card-body">
                {details.items.length ? (
                  <ul className="report-detail-list">
                    {details.items.map((item) => {
                      const stage = statusById.get(item.statusId);
                      const dateText = formatItemDateRange(item.startDate, item.dueDate);
                      return (
                        <li key={item.id} className="report-detail-item">
                          <div className="report-detail-item-main">
                            <Link
                              href={buildStatsHref(basePath, queryState, { item: item.id })}
                              scroll={false}
                              className="report-detail-link"
                            >
                              {project.code}-{item.number} · {item.title}
                            </Link>
                            <div className="report-detail-meta">
                              {dateText && (
                                <span className="report-detail-date" data-overdue={item.isOverdue ? 'true' : undefined}>
                                  {dateText}
                                </span>
                              )}
                              {item.estimateDays !== null && (
                                <span className="report-detail-estimate">
                                  {formatDaysValue(item.estimateDays)} 天
                                  {period !== 'iteration' &&
                                  !item.suppressedByChildren &&
                                  item.allocatedDays !== item.estimateDays
                                    ? `（当期 ${formatDaysValue(item.allocatedDays)} 天）`
                                    : ''}
                                </span>
                              )}
                              {item.suppressedByChildren && (
                                <span className="report-detail-suppressed">
                                  已拆分 {item.childCount} 个子任务，按子任务统计人天（不重复累加）
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="report-detail-pills">
                            {stage && (
                              <span className="ws-status-pill" data-category={stage.category}>
                                {stage.name}
                              </span>
                            )}
                            {item.isOverdue && <span className="report-overdue-pill">已逾期</span>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="report-empty-text">没有匹配的工作项。</p>
                )}
              </div>
              {details.nextCursor && (
                <div className="app-card-footer report-card-footer-end">
                  <Link
                    href={buildStatsHref(basePath, queryState, { cursor: details.nextCursor })}
                    className="report-next-link"
                  >
                    下一页明细
                  </Link>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="app-card-header">
                <h2 className="app-card-title">成员明细</h2>
              </div>
              <div className="app-card-body">
                <p className="report-empty-text">
                  点击左侧表格中的「已完成」「未完成」或「总数」数字，或点击上方图表与提醒条，查看对应工作项明细并就地编辑。
                </p>
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
