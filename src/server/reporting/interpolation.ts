import type { Id } from '@/shared/contracts';
import { parseIsoDateToUtcMs } from './timezone';

const MS_PER_DAY = 86_400_000;

export type SchedulableItem = {
  id: Id;
  parentId: Id | null;
  startDate: string | null;
  dueDate: string | null;
  estimateDays: number | null;
};

export type WindowAllocation = {
  overlaps: boolean;
  days: number;
  unscheduled: boolean;
};

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function formatDays(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  const normalized = rounded === 0 ? 0 : rounded;
  return Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1);
}

export function isWeekday(dateStr: string): boolean {
  const day = new Date(parseIsoDateToUtcMs(dateStr)).getUTCDay();
  return day >= 1 && day <= 5;
}

function countCalendarDays(startDate: string, endDate: string): number {
  const startMs = parseIsoDateToUtcMs(startDate);
  const endMs = parseIsoDateToUtcMs(endDate);
  if (startMs > endMs) return 0;
  return Math.floor((endMs - startMs) / MS_PER_DAY) + 1;
}

export function countWeekdays(startDate: string, endDate: string): number {
  const startMs = parseIsoDateToUtcMs(startDate);
  const endMs = parseIsoDateToUtcMs(endDate);
  if (startMs > endMs) return 0;

  const totalDays = Math.floor((endMs - startMs) / MS_PER_DAY) + 1;
  const fullWeeks = Math.floor(totalDays / 7);
  const remaining = totalDays % 7;
  const startDay = new Date(startMs).getUTCDay();

  let weekdays = fullWeeks * 5;
  for (let i = 0; i < remaining; i += 1) {
    const day = (startDay + i) % 7;
    if (day >= 1 && day <= 5) {
      weekdays += 1;
    }
  }
  return weekdays;
}

export function interpolateEstimateDays(
  item: Pick<SchedulableItem, 'startDate' | 'dueDate' | 'estimateDays'>,
  windowStart: string,
  windowEnd: string,
): WindowAllocation {
  const { startDate, dueDate, estimateDays } = item;
  const effectiveEstimate =
    estimateDays !== null && Number.isFinite(estimateDays) && estimateDays > 0 ? estimateDays : 0;

  if (startDate === null && dueDate === null) {
    return { overlaps: false, days: 0, unscheduled: true };
  }

  if (startDate !== null && dueDate !== null) {
    if (startDate > dueDate) {
      return { overlaps: false, days: 0, unscheduled: false };
    }
    const overlapStart = startDate > windowStart ? startDate : windowStart;
    const overlapEnd = dueDate < windowEnd ? dueDate : windowEnd;
    if (overlapStart > overlapEnd) {
      return { overlaps: false, days: 0, unscheduled: false };
    }
    if (effectiveEstimate === 0) {
      return { overlaps: true, days: 0, unscheduled: false };
    }

    const totalWeekdays = countWeekdays(startDate, dueDate);
    if (totalWeekdays > 0) {
      const overlapWeekdays = countWeekdays(overlapStart, overlapEnd);
      return {
        overlaps: true,
        days: (effectiveEstimate * overlapWeekdays) / totalWeekdays,
        unscheduled: false,
      };
    }

    const totalCal = countCalendarDays(startDate, dueDate);
    const overlapCal = countCalendarDays(overlapStart, overlapEnd);
    return {
      overlaps: true,
      days: totalCal > 0 ? (effectiveEstimate * overlapCal) / totalCal : 0,
      unscheduled: false,
    };
  }

  const anchorDate = dueDate ?? startDate!;
  const inWindow = anchorDate >= windowStart && anchorDate <= windowEnd;
  return {
    overlaps: inWindow,
    days: inWindow ? effectiveEstimate : 0,
    unscheduled: false,
  };
}

export function computeSuppressedParentIds(items: readonly Pick<SchedulableItem, 'id' | 'parentId'>[]): Set<Id> {
  const itemIds = new Set<Id>();
  for (const item of items) {
    itemIds.add(item.id);
  }

  const suppressed = new Set<Id>();
  for (const item of items) {
    if (item.parentId !== null && item.parentId !== item.id && itemIds.has(item.parentId)) {
      suppressed.add(item.parentId);
    }
  }
  return suppressed;
}
