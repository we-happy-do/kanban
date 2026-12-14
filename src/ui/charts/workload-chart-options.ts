import { palette, type AccentColor } from '../palette';
import type { WorkloadMemberRow } from '@/server/reporting/workload';
import { CHART_COLORS, CHART_FONT, escapeHtml, formatDaysValue } from './chart-base';
import type { ChartTranslate } from './chart-translate';
import type { EChartsCoreOption } from './echarts-setup';
import { PROJECT_PALETTE } from './project-colors';
import { formatWorkloadEndLabel, wrapWorkloadStackedResponsive } from './workload-chart-media';

export type WorkloadChartProject = {
  id: string;
  code: string;
  name: string;
  color?: AccentColor;
};

export function buildProjectStackedWorkloadOption(params: {
  t: ChartTranslate;
  members: readonly WorkloadMemberRow[];
  projects: readonly WorkloadChartProject[];
  companyStandardDays: number;
}): EChartsCoreOption {
  const { t, members, projects, companyStandardDays } = params;
  const categories = members.map((m) => {
    if (m.assigneeId === null) return t('wl.dash.item.unassigned');
    if (!m.active) return t('ins.ch.departedName', { name: m.displayName });
    if (m.hasPersonalOverride && m.capacityDays !== null) {
      return t('ins.ch.nameWithCapacity', { name: m.displayName, v: formatDaysValue(m.capacityDays) });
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
          formatter: t('ins.ch.standardLabel', { v: formatDaysValue(companyStandardDays) }),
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
        formatter: formatWorkloadEndLabel(m, t),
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
            `<strong>${escapeHtml(row.assigneeId === null ? t('wl.dash.item.unassigned') : row.displayName)}${row.assigneeId !== null && !row.active ? t('ins.ch.departedSuffix') : ''}</strong>`,
          ];
          for (const proj of seriesProjects) {
            const days = row.byProject[proj.id] ?? 0;
            if (days > 0) {
              lines.push(
                t('ins.ch.tipProjectDays', {
                  code: escapeHtml(proj.code),
                  name: escapeHtml(proj.name),
                  v: formatDaysValue(days),
                }),
              );
            }
          }
          if (row.capacityDays !== null) {
            const rateText =
              row.loadRate === null
                ? t('ins.ch.overloaded')
                : row.status === 'overloaded'
                  ? t('ins.ch.rateOverloaded', { pct: Math.round(row.loadRate * 100) })
                  : `${Math.round(row.loadRate * 100)}%`;
            lines.push(
              t('ins.ch.tipAssignedCapacity', {
                assigned: formatDaysValue(row.assignedDays),
                cap: formatDaysValue(row.capacityDays),
                rate: rateText,
              }),
            );
            if (row.hasPersonalOverride && row.capacityNote) {
              lines.push(t('ins.ch.tipCapacityNote', { note: escapeHtml(row.capacityNote) }));
            }
          } else {
            lines.push(t('ins.ch.tipScheduled', { days: formatDaysValue(row.assignedDays), count: row.itemCount }));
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
          formatter: (value: number) => t('ins.ch.axisDays', { v: formatDaysValue(value) }),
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
    t,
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
  t: ChartTranslate;
  name: string;
  slices: readonly WorkloadDonutSlice[];
}): EChartsCoreOption {
  const { t, name, slices } = params;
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
        if (total <= 0 || !p.data) return t('ins.ch.noData');
        const pct = Number.isFinite(p.percent) ? `${p.percent}%` : `${Math.round((p.data.share ?? 0) * 100)}%`;
        return `${escapeHtml(p.name ?? '')}<br/>${t('ins.ch.donutTipDays', { days: formatDaysValue(p.data.days), pct })}`;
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
