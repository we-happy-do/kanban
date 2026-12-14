import type { AnalyticsUnit } from '@/server/reporting/analytics';
import { accents, palette } from '../palette';
import type { ChartTranslate } from './chart-translate';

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

export const CHART_FONT =
  "'Inter Variable', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Segoe UI', 'HarmonyOS Sans SC', sans-serif";

export function escapeHtml(value: string): string {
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

export function formatUnitMetric(value: number | null | undefined, unit: AnalyticsUnit, t: ChartTranslate): string {
  const key = unit === 'days' ? 'ins.ch.metricDays' : 'ins.ch.metricItems';
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return t(key, { v: 0 });
  }
  return t(key, { v: unit === 'days' ? formatDaysValue(value) : Math.round(value) });
}

export function unitLabel(unit: AnalyticsUnit, t: ChartTranslate): string {
  return t(unit === 'days' ? 'ins.ch.unitPersonDays' : 'ins.ch.unitItems');
}
