import { domainLabel } from '@/shared/i18n/domain';
import type { ItemType } from '@/shared/contracts';
import { PROJECT_PALETTE } from './project-colors';
import { accents, palette, type AccentColor } from '../palette';
import type {
  AnalyticsMemberRow,
  AnalyticsUnit,
  StatusBreakdownSlice,
  TypeBreakdownSlice,
} from '@/server/reporting/analytics';
import type { BurndownPoint, DailyTrendPoint } from '@/server/reporting/burndown';
import { CHART_COLORS, CHART_FONT, escapeHtml, formatDaysValue, formatUnitMetric, unitLabel } from './chart-base';
import type { ChartTranslate } from './chart-translate';
import type { EChartsCoreOption } from './echarts-setup';

export { formatWorkloadEndLabel } from './workload-chart-media';
export { CHART_COLORS, formatDaysValue, formatUnitMetric } from './chart-base';
export {
  buildProjectStackedWorkloadOption,
  buildWorkloadDonutOption,
  type WorkloadChartProject,
  type WorkloadDonutSlice,
} from './workload-chart-options';

function shortDate(iso: string): string {
  return iso.length >= 10 ? iso.slice(5) : iso;
}

function resolveHighlightIndices(
  dates: readonly string[],
  highlightRange: { startDate: string; endDate: string; label?: string } | null | undefined,
  t: ChartTranslate,
): { startIndex: number; endIndex: number; label: string } | null {
  if (!highlightRange || dates.length === 0) return null;
  let startIndex = -1;
  let endIndex = -1;
  for (let i = 0; i < dates.length; i += 1) {
    const d = dates[i]!;
    if (d >= highlightRange.startDate && d <= highlightRange.endDate) {
      if (startIndex === -1) startIndex = i;
      endIndex = i;
    }
  }
  if (startIndex === -1 || endIndex === -1) return null;
  return {
    startIndex,
    endIndex,
    label: highlightRange.label ?? t('ins.ch.highlightDefault'),
  };
}

export function buildBurndownOption(params: {
  t: ChartTranslate;
  points: readonly BurndownPoint[];
  unit: AnalyticsUnit;
  highlightRange?: { startDate: string; endDate: string; label?: string } | null;
}): EChartsCoreOption {
  const { t, points, unit, highlightRange } = params;
  const dates = points.map((p) => p.date);
  const labels = dates.map(shortDate);
  const remainingData = points.map((p) => (unit === 'days' ? p.remainingDays : p.remainingCount));
  const idealData = points.map((p) => (unit === 'days' ? p.idealDays : p.idealCount));
  const unitSuffix = unitLabel(unit, t);
  const highlight = resolveHighlightIndices(dates, highlightRange, t);

  return {
    animation: false,
    textStyle: { fontFamily: CHART_FONT, color: CHART_COLORS.textSecondary },
    grid: { top: 20, right: 20, bottom: 44, left: 16, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: CHART_COLORS.surface,
      borderColor: CHART_COLORS.border,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.text, fontSize: 12 },
      valueFormatter: (val: unknown) => {
        if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
        return formatUnitMetric(val, unit, t);
      },
    },
    legend: {
      bottom: 2,
      right: 12,
      icon: 'roundRect',
      itemWidth: 12,
      itemHeight: 3,
      textStyle: { fontSize: 12, color: CHART_COLORS.textSecondary },
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: labels,
      axisLine: { lineStyle: { color: CHART_COLORS.border } },
      axisTick: { show: false },
      axisLabel: { color: CHART_COLORS.textMuted, fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      min: 0,
      minInterval: unit === 'count' ? 1 : undefined,
      splitLine: { lineStyle: { color: CHART_COLORS.gridLine } },
      axisLabel: {
        color: CHART_COLORS.textMuted,
        fontSize: 11,
        formatter: (value: number) => (unit === 'days' ? formatDaysValue(value) : String(Math.round(value))),
      },
    },
    series: [
      {
        name: t('ins.ch.remaining', { unit: unitSuffix }),
        type: 'line',
        data: remainingData,
        smooth: false,
        connectNulls: false,
        symbol: 'circle',
        symbolSize: 5,
        showSymbol: points.length <= 21,
        itemStyle: { color: CHART_COLORS.primary },
        lineStyle: { color: CHART_COLORS.primary, width: 2.5 },
        areaStyle: { color: palette['chart-highlight'] },
        ...(highlight
          ? {
              markArea: {
                silent: true,
                itemStyle: { color: CHART_COLORS.highlightBand },
                label: {
                  show: true,
                  position: 'insideTopLeft',
                  color: CHART_COLORS.primary,
                  fontSize: 11,
                  padding: [4, 6],
                },
                data: [[{ name: highlight.label, xAxis: highlight.startIndex }, { xAxis: highlight.endIndex }]],
              },
            }
          : {}),
      },
      {
        name: t('ins.ch.idealBaseline'),
        type: 'line',
        data: idealData,
        smooth: false,
        showSymbol: false,
        itemStyle: { color: CHART_COLORS.unstarted },
        lineStyle: { color: CHART_COLORS.unstarted, width: 1.5, type: 'dashed' },
      },
    ],
  };
}

export function buildBurnupOption(params: {
  t: ChartTranslate;
  points: readonly BurndownPoint[];
  unit: AnalyticsUnit;
  highlightRange?: { startDate: string; endDate: string; label?: string } | null;
}): EChartsCoreOption {
  const { t, points, unit, highlightRange } = params;
  const dates = points.map((p) => p.date);
  const labels = dates.map(shortDate);
  const completedData = points.map((p) => (unit === 'days' ? p.completedDays : p.completedCount));
  const totalData = points.map((p) => (unit === 'days' ? p.totalDays : p.totalCount));
  const unitSuffix = unitLabel(unit, t);
  const highlight = resolveHighlightIndices(dates, highlightRange, t);

  return {
    animation: false,
    textStyle: { fontFamily: CHART_FONT, color: CHART_COLORS.textSecondary },
    grid: { top: 20, right: 20, bottom: 44, left: 16, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: CHART_COLORS.surface,
      borderColor: CHART_COLORS.border,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.text, fontSize: 12 },
      valueFormatter: (val: unknown) => {
        if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
        return formatUnitMetric(val, unit, t);
      },
    },
    legend: {
      bottom: 2,
      right: 12,
      icon: 'roundRect',
      itemWidth: 12,
      itemHeight: 3,
      textStyle: { fontSize: 12, color: CHART_COLORS.textSecondary },
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: labels,
      axisLine: { lineStyle: { color: CHART_COLORS.border } },
      axisTick: { show: false },
      axisLabel: { color: CHART_COLORS.textMuted, fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      min: 0,
      minInterval: unit === 'count' ? 1 : undefined,
      splitLine: { lineStyle: { color: CHART_COLORS.gridLine } },
      axisLabel: {
        color: CHART_COLORS.textMuted,
        fontSize: 11,
        formatter: (value: number) => (unit === 'days' ? formatDaysValue(value) : String(Math.round(value))),
      },
    },
    series: [
      {
        name: t('ins.ch.cumulativeDone', { unit: unitSuffix }),
        type: 'line',
        data: completedData,
        smooth: false,
        connectNulls: false,
        symbol: 'circle',
        symbolSize: 5,
        showSymbol: points.length <= 21,
        itemStyle: { color: CHART_COLORS.completed },
        lineStyle: { color: CHART_COLORS.completed, width: 2.5 },
        areaStyle: { color: palette['chart-completed'] },
        ...(highlight
          ? {
              markArea: {
                silent: true,
                itemStyle: { color: CHART_COLORS.highlightBand },
                label: {
                  show: true,
                  position: 'insideTopLeft',
                  color: CHART_COLORS.primary,
                  fontSize: 11,
                  padding: [4, 6],
                },
                data: [[{ name: highlight.label, xAxis: highlight.startIndex }, { xAxis: highlight.endIndex }]],
              },
            }
          : {}),
      },
      {
        name: t('ins.ch.totalScope', { unit: unitSuffix }),
        type: 'line',
        data: totalData,
        smooth: false,
        connectNulls: false,
        showSymbol: false,
        itemStyle: { color: CHART_COLORS.textMuted },
        lineStyle: { color: CHART_COLORS.textMuted, width: 1.5, type: 'dashed' },
      },
    ],
  };
}

export function buildDailyTrendOption(params: {
  t: ChartTranslate;
  points: readonly DailyTrendPoint[];
  unit: AnalyticsUnit;
}): EChartsCoreOption {
  const { t, points, unit } = params;
  const labels = points.map((p) => shortDate(p.date));
  const completedData = points.map((p) => (unit === 'days' ? p.completedDays : p.completedCount));
  const createdData = points.map((p) => (unit === 'days' ? p.createdDays : p.createdCount));
  const unitSuffix = unitLabel(unit, t);

  return {
    animation: false,
    textStyle: { fontFamily: CHART_FONT, color: CHART_COLORS.textSecondary },
    grid: { top: 20, right: 20, bottom: 44, left: 16, containLabel: true },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: CHART_COLORS.surface,
      borderColor: CHART_COLORS.border,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.text, fontSize: 12 },
      valueFormatter: (val: unknown) => {
        if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
        return formatUnitMetric(val, unit, t);
      },
    },
    legend: {
      bottom: 2,
      right: 12,
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { fontSize: 12, color: CHART_COLORS.textSecondary },
    },
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { lineStyle: { color: CHART_COLORS.border } },
      axisTick: { show: false },
      axisLabel: { color: CHART_COLORS.textMuted, fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      min: 0,
      minInterval: unit === 'count' ? 1 : undefined,
      splitLine: { lineStyle: { color: CHART_COLORS.gridLine } },
      axisLabel: {
        color: CHART_COLORS.textMuted,
        fontSize: 11,
        formatter: (value: number) => (unit === 'days' ? formatDaysValue(value) : String(Math.round(value))),
      },
    },
    series: [
      {
        name: t('ins.ch.dailyDone', { unit: unitSuffix }),
        type: 'bar',
        data: completedData,
        barMaxWidth: 18,
        itemStyle: { color: CHART_COLORS.completed, borderRadius: [3, 3, 0, 0] },
      },
      {
        name: t('ins.ch.dailyCreated', { unit: unitSuffix }),
        type: 'bar',
        data: createdData,
        barMaxWidth: 18,
        itemStyle: { color: CHART_COLORS.started, borderRadius: [3, 3, 0, 0] },
      },
    ],
  };
}

export const STATUS_SLICE_COLORS: Record<StatusBreakdownSlice['key'], AccentColor> = {
  completed: CHART_COLORS.completed,
  started: CHART_COLORS.started,
  unstarted: CHART_COLORS.unstarted,
  overdue: CHART_COLORS.danger,
};

export function buildStatusDonutOption(params: {
  t: ChartTranslate;
  slices: readonly StatusBreakdownSlice[];
  unit: AnalyticsUnit;
}): EChartsCoreOption {
  const { t, slices, unit } = params;
  const values = slices.map((slice) => ({
    key: slice.key,
    name: domainLabel(slice.label, t('locale.id') === 'en' ? 'en' : 'zh-CN'),
    value: unit === 'days' ? slice.days : slice.count,
    days: slice.days,
    count: slice.count,
    itemStyle: { color: STATUS_SLICE_COLORS[slice.key] },
  }));
  const total = values.reduce((sum, item) => sum + item.value, 0);

  return {
    animation: false,
    textStyle: { fontFamily: CHART_FONT },
    tooltip: {
      trigger: 'item',
      backgroundColor: CHART_COLORS.surface,
      borderColor: CHART_COLORS.border,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.text, fontSize: 12 },
      formatter: (raw: unknown) => {
        const p = raw as { name?: string; data?: { days?: number; count?: number }; percent?: number };
        if (total <= 0 || !p.data) return t('ins.ch.noData');
        const pct = Number.isFinite(p.percent) ? `${p.percent}%` : '0%';
        return `${escapeHtml(p.name ?? '')}<br/>${t('ins.ch.donutTip', { days: formatDaysValue(p.data.days), count: p.data.count ?? 0, pct })}`;
      },
    },
    series: [
      {
        name: t('ins.ch.statusDistribution'),
        type: 'pie',
        radius: ['60%', '84%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: false,
        label: { show: false },
        labelLine: { show: false },
        data:
          total > 0
            ? values
            : [
                {
                  name: t('ins.ch.noData'),
                  value: 1,
                  itemStyle: { color: CHART_COLORS.placeholder },
                  tooltip: { show: false },
                },
              ],
      },
    ],
  };
}

export const BREAKDOWN_SLICE_COLORS: Record<ItemType, AccentColor> &
  Record<string, AccentColor | typeof accents.slate.fg> = {
  requirement: accents.violet.dot,
  task: accents.slate.dot,
  defect: CHART_COLORS.danger,
  urgent: CHART_COLORS.danger,
  high: CHART_COLORS.high,
  normal: accents.slate.fg,
  low: CHART_COLORS.unstarted,
};

export function buildBreakdownDonutOption(params: {
  t: ChartTranslate;
  slices: readonly TypeBreakdownSlice[];
  unit: AnalyticsUnit;
}): EChartsCoreOption {
  const { t, slices, unit } = params;
  const values = slices.map((slice, index) => ({
    key: slice.key,
    name: domainLabel(slice.label, t('locale.id') === 'en' ? 'en' : 'zh-CN'),
    value: unit === 'days' ? slice.days : slice.count,
    days: slice.days,
    count: slice.count,
    itemStyle: {
      color: BREAKDOWN_SLICE_COLORS[slice.key] ?? PROJECT_PALETTE[index % PROJECT_PALETTE.length],
    },
  }));
  const total = values.reduce((sum, item) => sum + item.value, 0);

  return {
    animation: false,
    textStyle: { fontFamily: CHART_FONT },
    tooltip: {
      trigger: 'item',
      backgroundColor: CHART_COLORS.surface,
      borderColor: CHART_COLORS.border,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.text, fontSize: 12 },
      formatter: (raw: unknown) => {
        const p = raw as { name?: string; data?: { days?: number; count?: number }; percent?: number };
        if (total <= 0 || !p.data) return t('ins.ch.noData');
        const pct = Number.isFinite(p.percent) ? `${p.percent}%` : '0%';
        return `${escapeHtml(p.name ?? '')}<br/>${t('ins.ch.donutTip', { days: formatDaysValue(p.data.days), count: p.data.count ?? 0, pct })}`;
      },
    },
    series: [
      {
        name: t('ins.ch.breakdownStructure'),
        type: 'pie',
        radius: ['60%', '84%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: false,
        label: { show: false },
        labelLine: { show: false },
        data:
          total > 0
            ? values
            : [
                {
                  name: t('ins.ch.noData'),
                  value: 1,
                  itemStyle: { color: CHART_COLORS.placeholder },
                  tooltip: { show: false },
                },
              ],
      },
    ],
  };
}

export function buildMemberStackedBarOption(params: {
  t: ChartTranslate;
  members: readonly AnalyticsMemberRow[];
  unit: AnalyticsUnit;
  benchmarkCapacityDays?: number | null;
}): EChartsCoreOption {
  const { t, members, unit, benchmarkCapacityDays } = params;
  const categories = members.map((m) =>
    m.assigneeId === null
      ? t('wl.dash.item.unassigned')
      : !m.active
        ? t('ins.ch.departedName', { name: m.displayName })
        : m.displayName,
  );

  const completedSeries = members.map((m) => ({
    value: unit === 'days' ? m.completedDays : m.completed,
    assigneeId: m.assigneeId,
  }));
  const startedSeries = members.map((m) => ({
    value: unit === 'days' ? m.startedDays : m.started,
    assigneeId: m.assigneeId,
  }));
  const unstartedSeries = members.map((m) => ({
    value: unit === 'days' ? m.unstartedDays : m.unstarted,
    assigneeId: m.assigneeId,
  }));

  const maxAssigned = members.reduce((max, m) => Math.max(max, unit === 'days' ? m.assignedDays : m.total), 0);
  const showBenchmark =
    unit === 'days' &&
    benchmarkCapacityDays !== null &&
    benchmarkCapacityDays !== undefined &&
    Number.isFinite(benchmarkCapacityDays) &&
    benchmarkCapacityDays > 0;
  const xAxisMax = showBenchmark ? Math.ceil(Math.max(maxAssigned, benchmarkCapacityDays) * 1.15) : undefined;

  return {
    animation: false,
    textStyle: { fontFamily: CHART_FONT, color: CHART_COLORS.textSecondary },
    grid: { top: showBenchmark ? 64 : 44, right: 24, bottom: 26, left: 10, containLabel: true },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: CHART_COLORS.surface,
      borderColor: CHART_COLORS.border,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.text, fontSize: 12 },
      formatter: (raw: unknown) => {
        const list = Array.isArray(raw) ? raw : [];
        const first = list[0] as { dataIndex?: number; axisValueLabel?: string } | undefined;
        const idx = first?.dataIndex ?? -1;
        const row = idx >= 0 ? members[idx] : undefined;
        if (!row) return '';
        const title = escapeHtml(
          first?.axisValueLabel ?? (row.assigneeId === null ? t('wl.dash.item.unassigned') : row.displayName),
        );
        if (unit === 'days') {
          const capText =
            row.capacityDays === null
              ? '—'
              : row.status === 'overloaded' && row.loadRate === null
                ? t('ins.ch.capOverloaded', { v: formatDaysValue(row.capacityDays) })
                : t('ins.ch.capRate', {
                    v: formatDaysValue(row.capacityDays),
                    pct: Math.round((row.loadRate ?? 0) * 100),
                  });
          return [
            `<strong>${title}</strong>`,
            t('ins.ch.tipLineDays', { label: t('ins.ch.statusCompleted'), v: formatDaysValue(row.completedDays) }),
            t('ins.ch.tipLineDays', { label: t('ins.ch.statusStarted'), v: formatDaysValue(row.startedDays) }),
            t('ins.ch.tipLineDays', { label: t('ins.ch.statusUnstarted'), v: formatDaysValue(row.unstartedDays) }),
            t('ins.ch.tipTotalCapacity', { assigned: formatDaysValue(row.assignedDays), cap: capText }),
          ].join('<br/>');
        }
        return [
          `<strong>${title}</strong>`,
          t('ins.ch.tipLineItems', { label: t('ins.ch.statusCompleted'), v: row.completed }),
          t('ins.ch.tipLineItems', { label: t('ins.ch.statusStarted'), v: row.started }),
          t('ins.ch.tipLineItems', { label: t('ins.ch.statusUnstarted'), v: row.unstarted }),
          t('ins.ch.tipTotalItems', { v: row.total }),
        ].join('<br/>');
      },
    },
    legend: {
      top: 0,
      right: 8,
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { fontSize: 12, color: CHART_COLORS.textSecondary },
    },
    xAxis: {
      type: 'value',
      min: 0,
      max: xAxisMax,
      minInterval: unit === 'count' ? 1 : undefined,
      splitLine: { lineStyle: { color: CHART_COLORS.gridLine } },
      axisLabel: {
        color: CHART_COLORS.textMuted,
        fontSize: 11,
        formatter: (value: number) =>
          unit === 'days'
            ? t('ins.ch.axisDays', { v: formatDaysValue(value) })
            : t('ins.ch.axisItems', { v: Math.round(value) }),
      },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: categories,
      axisLine: { lineStyle: { color: CHART_COLORS.border } },
      axisTick: { show: false },
      axisLabel: {
        color: CHART_COLORS.text,
        fontSize: 12,
        width: 110,
        overflow: 'truncate',
      },
    },
    series: [
      {
        name: t('ins.ch.statusCompleted'),
        type: 'bar',
        stack: 'total',
        barMaxWidth: 20,
        itemStyle: { color: CHART_COLORS.completed },
        data: completedSeries,
        ...(showBenchmark
          ? {
              markLine: {
                silent: true,
                symbol: 'none',
                lineStyle: { color: CHART_COLORS.danger, type: 'dashed', width: 1.5 },
                label: {
                  show: true,
                  position: 'start',
                  formatter: t('ins.ch.benchmarkLabel', { v: formatDaysValue(benchmarkCapacityDays) }),
                  color: palette['danger-fg'],
                  backgroundColor: palette['danger-bg'],
                  borderColor: palette['danger-border'],
                  borderWidth: 1,
                  borderRadius: 4,
                  padding: [2, 6],
                  fontSize: 11,
                },
                data: [{ xAxis: benchmarkCapacityDays }],
              },
            }
          : {}),
      },
      {
        name: t('ins.ch.statusStarted'),
        type: 'bar',
        stack: 'total',
        barMaxWidth: 20,
        itemStyle: { color: CHART_COLORS.started },
        data: startedSeries,
      },
      {
        name: t('ins.ch.statusUnstarted'),
        type: 'bar',
        stack: 'total',
        barMaxWidth: 20,
        itemStyle: { color: CHART_COLORS.unstarted, borderRadius: [0, 3, 3, 0] },
        data: unstartedSeries,
      },
    ],
  };
}
