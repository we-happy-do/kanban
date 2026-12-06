import { describe, expect, test } from 'vitest';
import {
  classifyLoadStatus,
  computeIterationCapacityDays,
  computeMonthWeeks,
  computeWeekCellCapacity,
  computeWeekPeriodCapacity,
  type MonthCapacityLookup,
} from '../../src/server/reporting/capacity-math';
import { countWeekdays, round2 } from '../../src/server/reporting/interpolation';

describe('reporting capacity math', () => {
  test('computes_iteration_and_week_capacities_with_and_without_overrides', () => {
    const standardLookup: MonthCapacityLookup = () => ({ effectiveDays: 21, hasOverride: false });

    // 3 full standard months (21d/mo) = 63
    expect(computeIterationCapacityDays('2026-01-01', '2026-03-31', standardLookup)).toBe(63);

    // Single full standard month = 21
    expect(computeIterationCapacityDays('2026-04-01', '2026-04-30', standardLookup)).toBe(21);

    // Standard week without override = exact defaultWeeklyDays (5)
    expect(computeWeekPeriodCapacity('2026-04-06', '2026-04-12', 5, standardLookup)).toBe(5);

    // Cross-month week without override = exact defaultWeeklyDays (5)
    expect(computeWeekPeriodCapacity('2026-03-30', '2026-04-05', 5, standardLookup)).toBe(5);

    // Holiday month override (18d in 2026-05, which has 21 weekdays)
    const holidayLookup: MonthCapacityLookup = (month) =>
      month === '2026-05' ? { effectiveDays: 18, hasOverride: true } : { effectiveDays: 21, hasOverride: false };

    const mayWeekdays = countWeekdays('2026-05-01', '2026-05-31');
    expect(mayWeekdays).toBe(21);

    // Week inside holiday month scales proportionally: 5 * (18 / 21)
    const holidayWeekCap = computeWeekPeriodCapacity('2026-05-04', '2026-05-10', 5, holidayLookup);
    expect(round2(holidayWeekCap)).toBe(round2((18 * 5) / 21));

    // W1..W5 cell capacities in holiday month sum to 18
    const mayWeeks = computeMonthWeeks('2026-05');
    expect(mayWeeks.every((w) => w.workdaysInMonth > 0)).toBe(true);
    const cellSum = mayWeeks.reduce(
      (sum, bucket) => sum + computeWeekCellCapacity(18, mayWeekdays, bucket.workdaysInMonth),
      0,
    );
    expect(round2(cellSum)).toBe(18);

    // March 2026 starts on Sunday (2026-03-01): that partial week has 0 workdays and must be excluded
    const marWeeks = computeMonthWeeks('2026-03');
    expect(marWeeks.every((w) => w.workdaysInMonth > 0)).toBe(true);
    expect(marWeeks[0]?.clippedStart).toBe('2026-03-02');
    expect(marWeeks[0]?.label).toBe('W1');

    // Zero workdays / zero capacity guards never produce NaN or Infinity
    expect(computeWeekCellCapacity(21, 0, 5)).toBe(0);
    expect(computeWeekCellCapacity(0, 21, 5)).toBe(0);
    expect(computeIterationCapacityDays('2026-04-10', '2026-04-01', standardLookup)).toBe(0);
  });

  test('classifies_load_status_safely_including_zero_capacity_and_null_capacity', () => {
    // 21.5 / 21 -> overloaded
    const overloaded = classifyLoadStatus(21.5, 21);
    expect(overloaded.status).toBe('overloaded');
    expect(round2(overloaded.loadRate!)).toBe(1.02);

    // 21 / 21 -> healthy (inclusive upper bound)
    expect(classifyLoadStatus(21, 21)).toEqual({ loadRate: 1, status: 'healthy' });

    // 16.8 / 21 -> healthy (inclusive lower bound 0.8)
    const healthyLow = classifyLoadStatus(16.8, 21);
    expect(healthyLow.status).toBe('healthy');
    expect(round2(healthyLow.loadRate!)).toBe(0.8);

    // 16.7 / 21 -> available (< 0.8)
    const available = classifyLoadStatus(16.7, 21);
    expect(available.status).toBe('available');
    expect(available.loadRate!).toBeLessThan(0.8);

    // C = 0, assigned = 1 -> loadRate: null, status: 'overloaded' (no Infinity / NaN)
    expect(classifyLoadStatus(1, 0)).toEqual({ loadRate: null, status: 'overloaded' });

    // C = 0, assigned = 0 -> loadRate: 0, status: 'available' (no NaN)
    expect(classifyLoadStatus(0, 0)).toEqual({ loadRate: 0, status: 'available' });

    // C = null (inactive / unassigned) -> loadRate: null, status: null
    expect(classifyLoadStatus(10, null)).toEqual({ loadRate: null, status: null });
    expect(classifyLoadStatus(0, null)).toEqual({ loadRate: null, status: null });
  });
});
