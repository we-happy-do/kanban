import { describe, expect, test } from 'vitest';
import { DomainError } from '../../src/server/contracts';
import { computeMonthWeeks } from '../../src/server/reporting/capacity-math';
import {
  computeSuppressedParentIds,
  countWeekdays,
  formatDays,
  interpolateEstimateDays,
  isWeekday,
  round2,
} from '../../src/server/reporting/interpolation';
import {
  DEFAULT_APP_TIMEZONE,
  dateRangeToUtcBounds,
  enumerateDates,
  isoWeekBounds,
  monthBounds,
  previousMonth,
  previousWeek,
  resolveTimezone,
  timestampToLocalDate,
  todayInTimezone,
} from '../../src/server/reporting/timezone';

describe('reporting interpolation and deduplication', () => {
  test('interpolates_cross_month_task_by_weekday_ratio', () => {
    // 2026-03 has 22 weekdays, 2026-04 has 22 weekdays, 2026-05 has 21 weekdays
    expect(countWeekdays('2026-03-01', '2026-03-31')).toBe(22);
    expect(countWeekdays('2026-04-01', '2026-04-30')).toBe(22);
    expect(countWeekdays('2026-05-01', '2026-05-31')).toBe(21);

    // 2026-03-01..2026-04-30 (44 weekdays, 44 days) => 22 in March + 22 in April = 44
    const marAprTask = { startDate: '2026-03-01', dueDate: '2026-04-30', estimateDays: 44 };
    const marAlloc = interpolateEstimateDays(marAprTask, '2026-03-01', '2026-03-31');
    const aprAlloc = interpolateEstimateDays(marAprTask, '2026-04-01', '2026-04-30');
    expect(marAlloc).toEqual({ overlaps: true, days: 22, unscheduled: false });
    expect(aprAlloc).toEqual({ overlaps: true, days: 22, unscheduled: false });
    expect(round2(marAlloc.days + aprAlloc.days)).toBe(44);

    // 2026-04-01..2026-05-31 (43 weekdays, 43 days) => 22 in April + 21 in May = 43
    const aprMayTask = { startDate: '2026-04-01', dueDate: '2026-05-31', estimateDays: 43 };
    const apr2 = interpolateEstimateDays(aprMayTask, '2026-04-01', '2026-04-30');
    const may2 = interpolateEstimateDays(aprMayTask, '2026-05-01', '2026-05-31');
    expect(apr2).toEqual({ overlaps: true, days: 22, unscheduled: false });
    expect(may2).toEqual({ overlaps: true, days: 21, unscheduled: false });
    expect(round2(apr2.days + may2.days)).toBe(43);

    // Non-overlapping window returns overlaps: false, days: 0
    expect(interpolateEstimateDays(marAprTask, '2026-05-01', '2026-05-31')).toEqual({
      overlaps: false,
      days: 0,
      unscheduled: false,
    });
  });

  test('handles_weekend_only_overlap_and_weekend_only_task', () => {
    // 2026-04-06 (Mon) .. 2026-04-12 (Sun) -> 5 weekdays; overlapping only Sat-Sun (04-11..04-12) yields 0 days
    const weekdayTask = { startDate: '2026-04-06', dueDate: '2026-04-12', estimateDays: 5 };
    expect(interpolateEstimateDays(weekdayTask, '2026-04-11', '2026-04-12')).toEqual({
      overlaps: true,
      days: 0,
      unscheduled: false,
    });

    // Weekend-only task split across month boundary: 2026-02-28 (Sat) .. 2026-03-01 (Sun), estimateDays: 2
    expect(isWeekday('2026-02-28')).toBe(false);
    expect(isWeekday('2026-03-01')).toBe(false);
    const weekendOnlyTask = { startDate: '2026-02-28', dueDate: '2026-03-01', estimateDays: 2 };
    expect(interpolateEstimateDays(weekendOnlyTask, '2026-02-01', '2026-02-28')).toEqual({
      overlaps: true,
      days: 1,
      unscheduled: false,
    });
    expect(interpolateEstimateDays(weekendOnlyTask, '2026-03-01', '2026-03-31')).toEqual({
      overlaps: true,
      days: 1,
      unscheduled: false,
    });
  });

  test('handles_single_sided_and_unscheduled_items', () => {
    // Only dueDate
    const dueOnly = { startDate: null, dueDate: '2026-04-15', estimateDays: 3.5 };
    expect(interpolateEstimateDays(dueOnly, '2026-04-01', '2026-04-30')).toEqual({
      overlaps: true,
      days: 3.5,
      unscheduled: false,
    });
    expect(interpolateEstimateDays(dueOnly, '2026-05-01', '2026-05-31')).toEqual({
      overlaps: false,
      days: 0,
      unscheduled: false,
    });

    // Only startDate
    const startOnly = { startDate: '2026-04-15', dueDate: null, estimateDays: 2 };
    expect(interpolateEstimateDays(startOnly, '2026-04-01', '2026-04-30')).toEqual({
      overlaps: true,
      days: 2,
      unscheduled: false,
    });
    expect(interpolateEstimateDays(startOnly, '2026-03-01', '2026-03-31')).toEqual({
      overlaps: false,
      days: 0,
      unscheduled: false,
    });

    // Both null -> unscheduled
    const unscheduled = { startDate: null, dueDate: null, estimateDays: 4 };
    expect(interpolateEstimateDays(unscheduled, '2026-04-01', '2026-04-30')).toEqual({
      overlaps: false,
      days: 0,
      unscheduled: true,
    });

    // Null estimateDays still reports overlaps: true when scheduled inside window
    const unestimated = { startDate: '2026-04-06', dueDate: '2026-04-10', estimateDays: null };
    expect(interpolateEstimateDays(unestimated, '2026-04-01', '2026-04-30')).toEqual({
      overlaps: true,
      days: 0,
      unscheduled: false,
    });
  });

  test('sum_of_month_weeks_equals_month_total_after_dedup', () => {
    const weeks = computeMonthWeeks('2026-04');
    expect(weeks.map((w) => w.label)).toEqual(['W1', 'W2', 'W3', 'W4', 'W5']);

    // Task spanning 3 weeks in 2026-04 with non-integer per-day rate (e.g. 7 days over 13 weekdays)
    const task = { startDate: '2026-04-02', dueDate: '2026-04-20', estimateDays: 7 };
    const monthAlloc = interpolateEstimateDays(task, '2026-04-01', '2026-04-30');
    const weekSum = weeks.reduce(
      (sum, bucket) => sum + interpolateEstimateDays(task, bucket.clippedStart, bucket.clippedEnd).days,
      0,
    );

    expect(round2(weekSum)).toBe(round2(monthAlloc.days));
    expect(round2(monthAlloc.days)).toBe(7);

    // Cross-month task clipped to 2026-04 also sums identically across W1..W5
    const crossTask = { startDate: '2026-03-20', dueDate: '2026-04-17', estimateDays: 10 };
    const crossMonthAlloc = interpolateEstimateDays(crossTask, '2026-04-01', '2026-04-30');
    const crossWeekSum = weeks.reduce(
      (sum, bucket) => sum + interpolateEstimateDays(crossTask, bucket.clippedStart, bucket.clippedEnd).days,
      0,
    );
    expect(round2(crossWeekSum)).toBe(round2(crossMonthAlloc.days));
  });

  test('computeSuppressedParentIds_suppresses_parent_with_in_scope_child_only', () => {
    const items = [
      { id: 'parent-with-child', parentId: null },
      { id: 'child-unestimated', parentId: 'parent-with-child' },
      { id: 'parent-without-in-scope-child', parentId: null },
      { id: 'orphan-child-whose-parent-is-out-of-scope', parentId: 'out-of-scope-parent' },
    ];

    const suppressed = computeSuppressedParentIds(items);
    expect(suppressed.has('parent-with-child')).toBe(true);
    expect(suppressed.has('parent-without-in-scope-child')).toBe(false);
    expect(suppressed.has('out-of-scope-parent')).toBe(false);
    expect(suppressed.size).toBe(1);
  });

  test('round2 and formatDays handle rounding, trimming, negative zero, and non-finite inputs', () => {
    expect(round2(1.235)).toBe(1.24);
    expect(round2(1.234)).toBe(1.23);
    expect(Object.is(round2(-0.001), 0)).toBe(true);
    expect(round2(Number.NaN)).toBe(0);
    expect(round2(Number.POSITIVE_INFINITY)).toBe(0);

    expect(formatDays(21)).toBe('21');
    expect(formatDays(21.0)).toBe('21');
    expect(formatDays(18.5)).toBe('18.5');
    expect(formatDays(0.2)).toBe('0.2');
    expect(formatDays(0)).toBe('0');
    expect(formatDays(-0.01)).toBe('0');
    expect(formatDays(Number.NaN)).toBe('0');
  });

  test('timezone_helpers_normalize_weeks_months_and_reject_invalid_tz', () => {
    expect(DEFAULT_APP_TIMEZONE).toBe('Asia/Shanghai');
    expect(resolveTimezone('UTC')).toBe('UTC');
    expect(resolveTimezone('Asia/Shanghai')).toBe('Asia/Shanghai');

    expect(() => resolveTimezone('Mars/Olympus')).toThrow(DomainError);
    try {
      resolveTimezone('Mars/Olympus');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('invalid');
    }
    expect(() => resolveTimezone('')).toThrow(DomainError);

    // Monday-Sunday normalization
    expect(isoWeekBounds('2026-04-08')).toEqual({ weekStart: '2026-04-06', weekEnd: '2026-04-12' });
    expect(isoWeekBounds('2026-04-06')).toEqual({ weekStart: '2026-04-06', weekEnd: '2026-04-12' });
    expect(isoWeekBounds('2026-04-12')).toEqual({ weekStart: '2026-04-06', weekEnd: '2026-04-12' });
    expect(previousWeek('2026-04-06')).toEqual({ weekStart: '2026-03-30', weekEnd: '2026-04-05' });

    // Leap-year February & month transitions
    expect(monthBounds('2024-02')).toEqual({ monthStart: '2024-02-01', monthEnd: '2024-02-29' });
    expect(monthBounds('2026-02')).toEqual({ monthStart: '2026-02-01', monthEnd: '2026-02-28' });
    expect(previousMonth('2026-01')).toEqual({
      month: '2025-12',
      monthStart: '2025-12-01',
      monthEnd: '2025-12-31',
    });
    expect(() => monthBounds('2026-13')).toThrow(DomainError);

    // Timezone date conversion & UTC bounds
    const utcInstant = new Date('2026-04-01T16:30:00.000Z');
    expect(todayInTimezone('Asia/Shanghai', utcInstant)).toBe('2026-04-02');
    expect(todayInTimezone('UTC', utcInstant)).toBe('2026-04-01');
    expect(timestampToLocalDate('2026-04-01T16:30:00.000Z', 'Asia/Shanghai')).toBe('2026-04-02');

    const shBounds = dateRangeToUtcBounds('2026-04-01', '2026-04-01', 'Asia/Shanghai');
    expect(shBounds.fromUtc.toISOString()).toBe('2026-03-31T16:00:00.000Z');
    expect(shBounds.toUtc.toISOString()).toBe('2026-04-01T16:00:00.000Z');

    expect(enumerateDates('2026-03-30', '2026-04-02')).toEqual([
      '2026-03-30',
      '2026-03-31',
      '2026-04-01',
      '2026-04-02',
    ]);
    expect(enumerateDates('2026-04-05', '2026-04-01')).toEqual([]);
  });
});
