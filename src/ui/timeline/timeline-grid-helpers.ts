import type { TimelineDayColumn, TimelineHeaderSpan, TimelineViewport } from '@/shared/timeline-model';

const MS_PER_DAY = 86_400_000;
const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;

function isoWeekNumber(mondayMs: number): number {
  const thu = new Date(mondayMs + 3 * MS_PER_DAY);
  const jan4 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 4));
  const jan4MondayMs = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * MS_PER_DAY;
  return Math.floor((mondayMs - jan4MondayMs) / (7 * MS_PER_DAY)) + 1;
}

/**
 * Extends the rendered timeline grid to fill wide desktop containers and complete partial trailing week columns.
 */
export function extendViewportGrid(viewport: TimelineViewport, minWidth: number) {
  const { pxPerDay, scale } = viewport;
  const baseExtra = minWidth > viewport.totalWidth ? Math.ceil((minWidth - viewport.totalWidth) / pxPerDay) : 0;
  const targetDays =
    scale === 'week' ? Math.ceil((viewport.totalDays + baseExtra) / 7) * 7 : viewport.totalDays + baseExtra;
  const extraDays = targetDays - viewport.totalDays;
  if (extraDays <= 0) {
    return {
      totalWidth: viewport.totalWidth,
      days: viewport.days,
      topHeaders: viewport.topHeaders,
      subHeaders: viewport.subHeaders,
    };
  }
  const [y, m, d] = viewport.endDate.split('-').map(Number);
  const endMs = Date.UTC(y, m - 1, d);
  const days: TimelineDayColumn[] = [...viewport.days];
  const topHeaders: TimelineHeaderSpan[] = viewport.topHeaders.map((s) => ({ ...s }));
  const subHeaders: TimelineHeaderSpan[] = viewport.subHeaders.map((s) => ({ ...s }));
  for (let i = 1; i <= extraDays; i += 1) {
    const idx = viewport.totalDays + i - 1;
    const ms = endMs + i * MS_PER_DAY;
    const dt = new Date(ms);
    const iso = dt.toISOString().slice(0, 10);
    const weekday = dt.getUTCDay();
    const day: TimelineDayColumn = {
      date: iso,
      dayOfMonth: dt.getUTCDate(),
      weekday,
      isWeekend: weekday === 0 || weekday === 6,
      x: idx * pxPerDay,
    };
    days.push(day);
    const topKey = iso.slice(0, 7);
    const lastTop = topHeaders[topHeaders.length - 1];
    if (lastTop && lastTop.key === topKey) lastTop.width += pxPerDay;
    else {
      topHeaders.push({
        key: topKey,
        label: `${dt.getUTCFullYear()}年${dt.getUTCMonth() + 1}月`,
        x: day.x,
        width: pxPerDay,
      });
    }

    if (scale === 'day') {
      subHeaders.push({
        key: iso,
        label: String(day.dayOfMonth),
        subLabel: WEEKDAY_ZH[weekday],
        x: day.x,
        width: pxPerDay,
        isWeekend: day.isWeekend,
      });
    } else {
      const weekIdx = Math.floor(idx / 7);
      const weekKey = `w-${weekIdx}`;
      const lastSub = subHeaders[subHeaders.length - 1];
      if (lastSub && lastSub.key === weekKey) lastSub.width += pxPerDay;
      else {
        subHeaders.push({
          key: weekKey,
          label: `W${isoWeekNumber(ms)} · ${dt.getUTCMonth() + 1}/${dt.getUTCDate()}`,
          x: day.x,
          width: pxPerDay,
        });
      }
    }
  }
  return { totalWidth: targetDays * pxPerDay, days, topHeaders, subHeaders };
}
