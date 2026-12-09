import type { WorkloadMemberRow } from '@/server/reporting/workload';
import type { EChartsCoreOption } from './echarts-setup';

function formatDaysCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatWorkloadEndLabel(row: WorkloadMemberRow): string {
  const assigned = formatDaysCompact(row.assignedDays);
  if (row.capacityDays === null) {
    return `${assigned} 天`;
  }
  const cap = formatDaysCompact(row.capacityDays);
  if (row.status === 'overloaded') {
    if (row.loadRate === null) {
      return `${assigned} / ${cap} 天 (超标)`;
    }
    return `${assigned} / ${cap} 天 (${Math.round(row.loadRate * 100)}% · 超标)`;
  }
  const pct = row.loadRate === null ? 0 : Math.round(row.loadRate * 100);
  return `${assigned} / ${cap} 天 (${pct}%)`;
}

function formatMobileEndLabel(row: WorkloadMemberRow): string {
  const assigned = formatDaysCompact(row.assignedDays);
  if (row.capacityDays === null) {
    return `${assigned}天`;
  }
  if (row.loadRate === null) {
    return `${assigned}天 超标`;
  }
  return `${assigned}天 ${Math.round(row.loadRate * 100)}%`;
}

export function wrapWorkloadStackedResponsive(
  baseOption: EChartsCoreOption,
  members: readonly WorkloadMemberRow[],
  companyStandardDays: number,
): EChartsCoreOption {
  const showBenchmark = Number.isFinite(companyStandardDays) && companyStandardDays > 0;
  return {
    baseOption,
    media: [
      {
        query: { maxWidth: 480 },
        option: {
          grid: { top: 48, right: 86, bottom: 26, left: 6, containLabel: true },
          xAxis: {
            splitNumber: 3,
            axisLabel: { fontSize: 10 },
          },
          yAxis: {
            axisLabel: {
              width: 64,
              fontSize: 11,
              overflow: 'truncate',
            },
          },
          series: [
            {
              id: '__summary__',
              data: members.map((m) => ({
                value: 0,
                memberKey: m.assigneeId ?? 'unassigned',
                label: {
                  show: true,
                  position: 'right' as const,
                  distance: 6,
                  formatter: formatMobileEndLabel(m),
                  fontSize: 10,
                },
              })),
              ...(showBenchmark
                ? {
                    markLine: {
                      label: {
                        position: 'start' as const,
                        formatter: `${formatDaysCompact(companyStandardDays)}天标准`,
                        fontSize: 10,
                        padding: [1, 4],
                      },
                    },
                  }
                : {}),
            },
          ],
        },
      },
    ],
  };
}
