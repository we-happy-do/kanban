import type { WorkloadMemberRow } from '@/server/reporting/workload';
import type { ChartTranslate } from './chart-translate';
import type { EChartsCoreOption } from './echarts-setup';

function formatDaysCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatWorkloadEndLabel(row: WorkloadMemberRow, t: ChartTranslate): string {
  const assigned = formatDaysCompact(row.assignedDays);
  if (row.capacityDays === null) {
    return t('ins.ch.endDays', { v: assigned });
  }
  const cap = formatDaysCompact(row.capacityDays);
  if (row.status === 'overloaded') {
    if (row.loadRate === null) {
      return t('ins.ch.endOverloaded', { a: assigned, c: cap });
    }
    return t('ins.ch.endOverloadedRate', { a: assigned, c: cap, pct: Math.round(row.loadRate * 100) });
  }
  const pct = row.loadRate === null ? 0 : Math.round(row.loadRate * 100);
  return t('ins.ch.endRate', { a: assigned, c: cap, pct });
}

function formatMobileEndLabel(row: WorkloadMemberRow, t: ChartTranslate): string {
  const assigned = formatDaysCompact(row.assignedDays);
  if (row.capacityDays === null) {
    return t('ins.ch.endCompactDays', { a: assigned });
  }
  if (row.loadRate === null) {
    return t('ins.ch.endCompactOverloaded', { a: assigned });
  }
  return t('ins.ch.endCompactRate', { a: assigned, pct: Math.round(row.loadRate * 100) });
}

export function wrapWorkloadStackedResponsive(
  baseOption: EChartsCoreOption,
  members: readonly WorkloadMemberRow[],
  companyStandardDays: number,
  t: ChartTranslate,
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
                  formatter: formatMobileEndLabel(m, t),
                  fontSize: 10,
                },
              })),
              ...(showBenchmark
                ? {
                    markLine: {
                      label: {
                        position: 'start' as const,
                        formatter: t('ins.ch.standardCompact', { v: formatDaysCompact(companyStandardDays) }),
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
