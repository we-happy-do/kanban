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
import type { WorkloadMemberRow } from '@/server/reporting/workload';
import type { EChartsCoreOption } from './echarts-setup';
import { formatWorkloadEndLabel, wrapWorkloadStackedResponsive } from './workload-chart-media';

export { formatWorkloadEndLabel } from './workload-chart-media';

export const CHART_COLORS = {
  primary: palette.primary,
  completed: accents.emerald.dot,
  started: accents.blue.dot,
  unstarted: accents.slate.dot,
  danger: accents.rose.dot,
  high: accents.orange.dot,
  border: palette.border,
  gridLine: palette['surface-hover'],
  text: palette.text,
  textSecondary: palette['text-secondary'],
  textMuted: palette['text-muted'],
  surface: palette.surface,
  highlightBand: palette['chart-highlight'],
  placeholder: palette.border,
} as const;

const CHART_FONT =
  "'Inter Variable', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Segoe UI', 'HarmonyOS Sans SC', sans-serif";

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatDaysValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatUnitMetric(value: number | null | undefined, unit: AnalyticsUnit): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return unit === 'days' ? '0 人天' : '0 项';
  }
  return unit === 'days' ? `${formatDaysValue(value)} 人天` : `${Math.round(value)} 项`;
}

function shortDate(iso: string): string {
  return iso.length >= 10 ? iso.slice(5) : iso;
}

function resolveHighlightIndices(
  dates: readonly string[],
  highlightRange?: { startDate: string; endDate: string; label?: string } | null,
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
    label: highlightRange.label ?? '当期区间',
  };
}

export function buildBurndownOption(params: {
  points: readonly BurndownPoint[];
  unit: AnalyticsUnit;
  highlightRange?: { startDate: string; endDate: string; label?: string } | null;
}): EChartsCoreOption {
  const { points, unit, highlightRange } = params;
  const dates = points.map((p) => p.date);
  const labels = dates.map(shortDate);
  const remainingData = points.map((p) => (unit === 'days' ? p.remainingDays : p.remainingCount));
  const idealData = points.map((p) => (unit === 'days' ? p.idealDays : p.idealCount));
  const unitSuffix = unit === 'days' ? '人天' : '项';
  const highlight = resolveHighlightIndices(dates, highlightRange);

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
        return unit === 'days' ? `${formatDaysValue(val)} ${unitSuffix}` : `${Math.round(val)} ${unitSuffix}`;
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
        name: `实际剩余${unitSuffix}`,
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
        name: '理想基准线（工作日阶梯）',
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
  points: readonly BurndownPoint[];
  unit: AnalyticsUnit;
  highlightRange?: { startDate: string; endDate: string; label?: string } | null;
}): EChartsCoreOption {
  const { points, unit, highlightRange } = params;
  const dates = points.map((p) => p.date);
  const labels = dates.map(shortDate);
  const completedData = points.map((p) => (unit === 'days' ? p.completedDays : p.completedCount));
  const totalData = points.map((p) => (unit === 'days' ? p.totalDays : p.totalCount));
  const unitSuffix = unit === 'days' ? '人天' : '项';
  const highlight = resolveHighlightIndices(dates, highlightRange);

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
        return unit === 'days' ? `${formatDaysValue(val)} ${unitSuffix}` : `${Math.round(val)} ${unitSuffix}`;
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
        name: `累计完成${unitSuffix}`,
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
        name: `总范围${unitSuffix}`,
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
  points: readonly DailyTrendPoint[];
  unit: AnalyticsUnit;
}): EChartsCoreOption {
  const { points, unit } = params;
  const labels = points.map((p) => shortDate(p.date));
  const completedData = points.map((p) => (unit === 'days' ? p.completedDays : p.completedCount));
  const createdData = points.map((p) => (unit === 'days' ? p.createdDays : p.createdCount));
  const unitSuffix = unit === 'days' ? '人天' : '项';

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
        return unit === 'days' ? `${formatDaysValue(val)} ${unitSuffix}` : `${Math.round(val)} ${unitSuffix}`;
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
        name: `当日完成${unitSuffix}`,
        type: 'bar',
        data: completedData,
        barMaxWidth: 18,
        itemStyle: { color: CHART_COLORS.completed, borderRadius: [3, 3, 0, 0] },
      },
      {
        name: `当日新增${unitSuffix}`,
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
  slices: readonly StatusBreakdownSlice[];
  unit: AnalyticsUnit;
}): EChartsCoreOption {
  const { slices, unit } = params;
  const values = slices.map((slice) => ({
    key: slice.key,
    name: slice.label,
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
        if (total <= 0 || !p.data) return '暂无数据';
        const pct = Number.isFinite(p.percent) ? `${p.percent}%` : '0%';
        return `${escapeHtml(p.name ?? '')}<br/>${formatDaysValue(p.data.days)} 人天 · ${p.data.count ?? 0} 项 (${pct})`;
      },
    },
    series: [
      {
        name: '状态分布',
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
                  name: '暂无数据',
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
  slices: readonly TypeBreakdownSlice[];
  unit: AnalyticsUnit;
}): EChartsCoreOption {
  const { slices, unit } = params;
  const values = slices.map((slice, index) => ({
    key: slice.key,
    name: slice.label,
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
        if (total <= 0 || !p.data) return '暂无数据';
        const pct = Number.isFinite(p.percent) ? `${p.percent}%` : '0%';
        return `${escapeHtml(p.name ?? '')}<br/>${formatDaysValue(p.data.days)} 人天 · ${p.data.count ?? 0} 项 (${pct})`;
      },
    },
    series: [
      {
        name: '投向结构',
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
                  name: '暂无数据',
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
  members: readonly AnalyticsMemberRow[];
  unit: AnalyticsUnit;
  benchmarkCapacityDays?: number | null;
}): EChartsCoreOption {
  const { members, unit, benchmarkCapacityDays } = params;
  const categories = members.map((m) =>
    m.assigneeId !== null && !m.active ? `${m.displayName}（已退出）` : m.displayName,
  );
  const unitSuffix = unit === 'days' ? '天' : '项';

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
        const title = escapeHtml(first?.axisValueLabel ?? row.displayName);
        if (unit === 'days') {
          const capText =
            row.capacityDays === null
              ? '—'
              : row.status === 'overloaded' && row.loadRate === null
                ? `${formatDaysValue(row.capacityDays)} 天（超标）`
                : `${formatDaysValue(row.capacityDays)} 天（${Math.round((row.loadRate ?? 0) * 100)}%）`;
          return [
            `<strong>${title}</strong>`,
            `已完成：${formatDaysValue(row.completedDays)} 天`,
            `进行中：${formatDaysValue(row.startedDays)} 天`,
            `未开始：${formatDaysValue(row.unstartedDays)} 天`,
            `合计 / 容量：${formatDaysValue(row.assignedDays)} 天 / ${capText}`,
          ].join('<br/>');
        }
        return [
          `<strong>${title}</strong>`,
          `已完成：${row.completed} 项`,
          `进行中：${row.started} 项`,
          `未开始：${row.unstarted} 项`,
          `总数：${row.total} 项`,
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
          unit === 'days' ? `${formatDaysValue(value)}${unitSuffix}` : `${Math.round(value)}${unitSuffix}`,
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
        name: '已完成',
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
                  formatter: `${formatDaysValue(benchmarkCapacityDays)} 天基准`,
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
        name: '进行中',
        type: 'bar',
        stack: 'total',
        barMaxWidth: 20,
        itemStyle: { color: CHART_COLORS.started },
        data: startedSeries,
      },
      {
        name: '未开始',
        type: 'bar',
        stack: 'total',
        barMaxWidth: 20,
        itemStyle: { color: CHART_COLORS.unstarted, borderRadius: [0, 3, 3, 0] },
        data: unstartedSeries,
      },
    ],
  };
}

export type WorkloadChartProject = {
  id: string;
  code: string;
  name: string;
  color?: AccentColor;
};

export function buildProjectStackedWorkloadOption(params: {
  members: readonly WorkloadMemberRow[];
  projects: readonly WorkloadChartProject[];
  companyStandardDays: number;
}): EChartsCoreOption {
  const { members, projects, companyStandardDays } = params;
  const categories = members.map((m) => {
    if (m.assigneeId === null) return m.displayName;
    if (!m.active) return `${m.displayName}（已退出）`;
    if (m.hasPersonalOverride && m.capacityDays !== null) {
      return `${m.displayName} (${formatDaysValue(m.capacityDays)}天)`;
    }
    return m.displayName;
  });

  const maxAssigned = members.reduce((max, m) => Math.max(max, m.assignedDays), 0);
  const showBenchmark = Number.isFinite(companyStandardDays) && companyStandardDays > 0;
  const xAxisMax = showBenchmark
    ? Math.ceil(Math.max(maxAssigned, companyStandardDays) * 1.15)
    : Math.max(5, Math.ceil(maxAssigned * 1.15));

  const activeProjects = projects.filter((proj) => members.some((m) => (m.byProject[proj.id] ?? 0) > 0));
  const seriesProjects = activeProjects.length > 0 ? activeProjects : projects.slice(0, 1);

  const benchmarkMarkLine = showBenchmark
    ? {
        silent: true,
        symbol: 'none',
        lineStyle: { color: CHART_COLORS.danger, type: 'dashed' as const, width: 1.5 },
        label: {
          show: true,
          position: 'start' as const,
          formatter: `${formatDaysValue(companyStandardDays)} 天标准线`,
          color: palette['danger-fg'],
          backgroundColor: palette['danger-bg'],
          borderColor: palette['danger-border'],
          borderWidth: 1,
          borderRadius: 4,
          padding: [2, 6],
          fontSize: 11,
        },
        data: [{ xAxis: companyStandardDays }],
      }
    : undefined;

  const projectSeries = seriesProjects.map((proj, projIdx) => {
    const color = proj.color ?? PROJECT_PALETTE[projIdx % PROJECT_PALETTE.length];
    return {
      name: `${proj.code} ${proj.name}`,
      type: 'bar' as const,
      stack: 'workload',
      barMaxWidth: 22,
      itemStyle: { color },
      data: members.map((m) => ({
        value: m.byProject[proj.id] ?? 0,
        memberKey: m.assigneeId ?? 'unassigned',
        projectId: proj.id,
      })),
    };
  });

  const summarySeries = {
    id: '__summary__',
    name: '__summary__',
    type: 'bar' as const,
    stack: 'workload',
    barMaxWidth: 22,
    silent: false,
    tooltip: { show: false },
    itemStyle: { color: 'transparent' },
    data: members.map((m) => ({
      value: 0,
      memberKey: m.assigneeId ?? 'unassigned',
      label: {
        show: true,
        position: 'right' as const,
        distance: 8,
        width: 196,
        overflow: 'truncate' as const,
        formatter: formatWorkloadEndLabel(m),
        color: m.status === 'overloaded' ? palette['danger-fg'] : CHART_COLORS.textSecondary,
        fontWeight: m.status === 'overloaded' ? 600 : 500,
        fontSize: 11,
      },
    })),
    ...(benchmarkMarkLine ? { markLine: benchmarkMarkLine } : {}),
  };

  return wrapWorkloadStackedResponsive(
    {
      animation: false,
      textStyle: { fontFamily: CHART_FONT, color: CHART_COLORS.textSecondary },
      grid: { top: showBenchmark ? 56 : 48, right: 212, bottom: 26, left: 10, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: CHART_COLORS.surface,
        borderColor: CHART_COLORS.border,
        borderWidth: 1,
        textStyle: { color: CHART_COLORS.text, fontSize: 12 },
        formatter: (raw: unknown) => {
          const list = Array.isArray(raw) ? raw : [];
          const first = list[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? -1;
          const row = idx >= 0 ? members[idx] : undefined;
          if (!row) return '';
          const lines: string[] = [
            `<strong>${escapeHtml(row.displayName)}${row.assigneeId !== null && !row.active ? '（已退出）' : ''}</strong>`,
          ];
          for (const proj of seriesProjects) {
            const days = row.byProject[proj.id] ?? 0;
            if (days > 0) {
              lines.push(`${escapeHtml(proj.code)} ${escapeHtml(proj.name)}：${formatDaysValue(days)} 天`);
            }
          }
          if (row.capacityDays !== null) {
            const rateText =
              row.loadRate === null
                ? '超标'
                : `${Math.round(row.loadRate * 100)}%${row.status === 'overloaded' ? ' · 超标' : ''}`;
            lines.push(
              `合计 / 容量：${formatDaysValue(row.assignedDays)} / ${formatDaysValue(row.capacityDays)} 天（${rateText}）`,
            );
            if (row.hasPersonalOverride && row.capacityNote) {
              lines.push(`个人微调备注：${escapeHtml(row.capacityNote)}`);
            }
          } else {
            lines.push(`当期已排：${formatDaysValue(row.assignedDays)} 天（${row.itemCount} 项）`);
          }
          return lines.join('<br/>');
        },
      },
      legend: {
        top: 0,
        left: 8,
        right: 8,
        type: 'scroll',
        itemWidth: 10,
        itemHeight: 10,
        data: projectSeries.map((s) => s.name),
        textStyle: { fontSize: 12, color: CHART_COLORS.textSecondary },
      },
      xAxis: {
        type: 'value',
        min: 0,
        max: xAxisMax,
        splitLine: { lineStyle: { color: CHART_COLORS.gridLine } },
        axisLabel: {
          color: CHART_COLORS.textMuted,
          fontSize: 11,
          formatter: (value: number) => `${formatDaysValue(value)}天`,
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
          width: 120,
          overflow: 'truncate',
        },
      },
      series: [...projectSeries, summarySeries],
    },
    members,
    companyStandardDays,
  );
}

export type WorkloadDonutSlice = {
  key: string;
  label: string;
  days: number;
  share: number;
  color: AccentColor;
};

export function buildWorkloadDonutOption(params: {
  name: string;
  slices: readonly WorkloadDonutSlice[];
}): EChartsCoreOption {
  const { name, slices } = params;
  const values = slices
    .filter((s) => s.days > 0)
    .map((s) => ({
      key: s.key,
      name: s.label,
      value: s.days,
      days: s.days,
      share: s.share,
      itemStyle: { color: s.color },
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
        const p = raw as { name?: string; data?: { days?: number; share?: number }; percent?: number };
        if (total <= 0 || !p.data) return '暂无数据';
        const pct = Number.isFinite(p.percent) ? `${p.percent}%` : `${Math.round((p.data.share ?? 0) * 100)}%`;
        return `${escapeHtml(p.name ?? '')}<br/>${formatDaysValue(p.data.days)} 人天 (${pct})`;
      },
    },
    series: [
      {
        name,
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
                  name: '暂无数据',
                  value: 1,
                  itemStyle: { color: CHART_COLORS.placeholder },
                  tooltip: { show: false },
                },
              ],
      },
    ],
  };
}
