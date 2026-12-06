import { countWeekdays, isWeekday } from './interpolation';
import { addUtcDays, enumerateDates, isoWeekBounds, monthBounds } from './timezone';

export type LoadStatus = 'available' | 'healthy' | 'overloaded';

export type MonthWeekBucket = {
  index: number;
  label: string;
  weekStart: string;
  weekEnd: string;
  clippedStart: string;
  clippedEnd: string;
  workdaysInMonth: number;
};

export type MonthCapacityLookup = (month: string) => { effectiveDays: number; hasOverride: boolean };

export function computeMonthWeeks(month: string): MonthWeekBucket[] {
  const { monthStart, monthEnd } = monthBounds(month);
  let { weekStart, weekEnd } = isoWeekBounds(monthStart);

  const buckets: MonthWeekBucket[] = [];
  while (weekStart <= monthEnd) {
    const clippedStart = weekStart < monthStart ? monthStart : weekStart;
    const clippedEnd = weekEnd > monthEnd ? monthEnd : weekEnd;
    const workdaysInMonth = countWeekdays(clippedStart, clippedEnd);

    if (workdaysInMonth > 0) {
      const index = buckets.length + 1;
      buckets.push({
        index,
        label: `W${index}`,
        weekStart,
        weekEnd,
        clippedStart,
        clippedEnd,
        workdaysInMonth,
      });
    }

    weekStart = addUtcDays(weekStart, 7);
    weekEnd = addUtcDays(weekStart, 6);
  }

  if (buckets.length > 0) {
    // Absorb leading/trailing 0-workday weekend days into W1 / last week so
    // the buckets cover the entire calendar month without adding empty 0-capacity columns.
    if (buckets[0].clippedStart > monthStart) {
      buckets[0].clippedStart = monthStart;
    }
    const last = buckets[buckets.length - 1];
    if (last.clippedEnd < monthEnd) {
      last.clippedEnd = monthEnd;
    }
  }

  return buckets;
}

export function computeWeekCellCapacity(
  monthCapacityDays: number,
  monthTotalWorkdays: number,
  workdaysInMonth: number,
): number {
  if (
    !Number.isFinite(monthCapacityDays) ||
    !Number.isFinite(monthTotalWorkdays) ||
    !Number.isFinite(workdaysInMonth) ||
    monthCapacityDays <= 0 ||
    monthTotalWorkdays <= 0 ||
    workdaysInMonth <= 0
  ) {
    return 0;
  }
  return (monthCapacityDays * workdaysInMonth) / monthTotalWorkdays;
}

export function computeWeekPeriodCapacity(
  weekStart: string,
  weekEnd: string,
  defaultWeeklyDays: number,
  lookup: MonthCapacityLookup,
): number {
  const weekdays = enumerateDates(weekStart, weekEnd).filter(isWeekday);
  if (weekdays.length === 0) return 0;

  const monthCache = new Map<string, { effectiveDays: number; hasOverride: boolean; totalWorkdays: number }>();
  let anyOverride = false;

  for (const dateStr of weekdays) {
    const month = dateStr.slice(0, 7);
    if (!monthCache.has(month)) {
      const resolved = lookup(month);
      const { monthStart, monthEnd } = monthBounds(month);
      const totalWorkdays = countWeekdays(monthStart, monthEnd);
      monthCache.set(month, {
        effectiveDays: resolved.effectiveDays,
        hasOverride: resolved.hasOverride,
        totalWorkdays,
      });
      if (resolved.hasOverride) {
        anyOverride = true;
      }
    }
  }

  if (!anyOverride) {
    return Number.isFinite(defaultWeeklyDays) && defaultWeeklyDays > 0 ? defaultWeeklyDays : 0;
  }

  let total = 0;
  for (const dateStr of weekdays) {
    const info = monthCache.get(dateStr.slice(0, 7))!;
    if (Number.isFinite(info.effectiveDays) && info.effectiveDays > 0 && info.totalWorkdays > 0) {
      total += info.effectiveDays / info.totalWorkdays;
    }
  }
  return total;
}

function enumerateMonths(startMonth: string, endMonth: string): string[] {
  const [startYear, startM] = startMonth.split('-').map(Number);
  const [endYear, endM] = endMonth.split('-').map(Number);

  const months: string[] = [];
  let year = startYear;
  let month = startM;
  while (year < endYear || (year === endYear && month <= endM)) {
    months.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

export function computeIterationCapacityDays(startsOn: string, endsOn: string, lookup: MonthCapacityLookup): number {
  if (startsOn > endsOn) return 0;

  const months = enumerateMonths(startsOn.slice(0, 7), endsOn.slice(0, 7));
  let total = 0;

  for (const month of months) {
    const { monthStart, monthEnd } = monthBounds(month);
    const totalWorkdays = countWeekdays(monthStart, monthEnd);
    if (totalWorkdays <= 0) continue;

    const overlapStart = startsOn > monthStart ? startsOn : monthStart;
    const overlapEnd = endsOn < monthEnd ? endsOn : monthEnd;
    if (overlapStart > overlapEnd) continue;

    const overlapWorkdays = countWeekdays(overlapStart, overlapEnd);
    if (overlapWorkdays <= 0) continue;

    const { effectiveDays } = lookup(month);
    if (!Number.isFinite(effectiveDays) || effectiveDays <= 0) continue;

    total += (effectiveDays * overlapWorkdays) / totalWorkdays;
  }

  return total;
}

export function classifyLoadStatus(
  assignedDays: number,
  capacityDays: number | null,
): { loadRate: number | null; status: LoadStatus | null } {
  if (capacityDays === null || !Number.isFinite(capacityDays)) {
    return { loadRate: null, status: null };
  }

  const assigned = Number.isFinite(assignedDays) && assignedDays > 0 ? assignedDays : 0;

  if (capacityDays <= 0) {
    if (assigned > 0) {
      return { loadRate: null, status: 'overloaded' };
    }
    return { loadRate: 0, status: 'available' };
  }

  const loadRate = assigned / capacityDays;
  if (loadRate > 1) {
    return { loadRate, status: 'overloaded' };
  }
  if (loadRate >= 0.8) {
    return { loadRate, status: 'healthy' };
  }
  return { loadRate, status: 'available' };
}
