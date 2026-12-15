import { describe, expect, test } from 'vitest';
import {
  classifyLoadStatus,
  computeIterationCapacityDays,
  computeMonthWeeks,
  computeWeekCellCapacity,
  computeWeekPeriodCapacity,
  type MonthCapacityLookup,
} from '../../src/server/reporting/capacity-math';
import { countWeekdays, interpolateEstimateDays, round2 } from '../../src/server/reporting/interpolation';
import { dateRangeToUtcBounds, timestampToLocalDate } from '../../src/server/reporting/timezone';
import { buildIterationWaveQueryPlan } from '../../src/server/reporting/workload-cache';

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

    // March 2026 starts on Sunday (2026-03-01): no separate 0-workday column, and leading Sunday is absorbed into W1
    const marWeeks = computeMonthWeeks('2026-03');
    expect(marWeeks.every((w) => w.workdaysInMonth > 0)).toBe(true);
    expect(marWeeks[0]?.clippedStart).toBe('2026-03-01');
    expect(marWeeks[0]?.workdaysInMonth).toBe(5);
    expect(marWeeks[0]?.label).toBe('W1');

    // August 2026 starts on Saturday (2026-08-01..08-02): absorbed into W1 so pure-weekend tasks remain visible & summable
    const augWeeks = computeMonthWeeks('2026-08');
    expect(augWeeks.every((w) => w.workdaysInMonth > 0)).toBe(true);
    expect(augWeeks[0]?.clippedStart).toBe('2026-08-01');
    expect(augWeeks[0]?.clippedEnd).toBe('2026-08-09');
    expect(augWeeks[0]?.workdaysInMonth).toBe(5);
    expect(augWeeks[augWeeks.length - 1]?.clippedEnd).toBe('2026-08-31');
    const weekendOnlyDays = augWeeks.reduce(
      (sum, bucket) =>
        sum +
        interpolateEstimateDays(
          { startDate: '2026-08-01', dueDate: '2026-08-02', estimateDays: 2 },
          bucket.clippedStart,
          bucket.clippedEnd,
        ).days,
      0,
    );
    expect(round2(weekendOnlyDays)).toBe(2);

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

  test('computes_exact_utc_bounds_across_midnight_dst_transitions', () => {
    // America/Sao_Paulo sprang forward from 2018-11-04 00:00 (-03:00) to 01:00 (-02:00)
    const { fromUtc, toUtc } = dateRangeToUtcBounds('2018-11-01', '2018-11-03', 'America/Sao_Paulo');
    expect(fromUtc.toISOString()).toBe('2018-11-01T03:00:00.000Z');
    // Upper bound must be 2018-11-04T03:00:00.000Z (first instant of 2018-11-04), NOT 02:00:00Z (2018-11-03 23:00)
    expect(toUtc.toISOString()).toBe('2018-11-04T03:00:00.000Z');

    // Event at 2018-11-03 23:30 BRT (2018-11-04T02:30:00Z) must fall strictly before toUtc
    const lateEvent = new Date('2018-11-04T02:30:00.000Z');
    expect(timestampToLocalDate(lateEvent, 'America/Sao_Paulo')).toBe('2018-11-03');
    expect(lateEvent.getTime()).toBeLessThan(toUtc.getTime());

    // Fall-back at midnight: America/Sao_Paulo 2019-02-17 00:00 (-02:00 -> -03:00)
    const fallBack = dateRangeToUtcBounds('2019-02-16', '2019-02-16', 'America/Sao_Paulo');
    expect(fallBack.toUtc.toISOString()).toBe('2019-02-17T03:00:00.000Z');
  });

  test('builds_tight_wave1_sql_bounds_for_historical_and_explicit_periods', () => {
    const iterPlan = buildIterationWaveQueryPlan('p1', 'i1', 'iteration', '2026-12-15');
    expect(iterPlan.eventsUpperDateSql).toBe('i.ends_on');
    expect(iterPlan.eventsParams).toEqual(['p1', 'i1']);
    expect(iterPlan.capacityScope).toEqual({ period: 'iteration' });

    // Default month (including whitespace-only month) clamps anchor via least(i.ends_on, $3::date) in SQL
    const defaultMonthPlan = buildIterationWaveQueryPlan('p1', 'i1', 'month', '2026-12-15', '   ');
    expect(defaultMonthPlan.eventsUpperDateSql).toContain("date_trunc('month', least(i.ends_on, $3::date))");
    expect(defaultMonthPlan.eventsParams).toEqual(['p1', 'i1', '2026-12-15']);
    expect(defaultMonthPlan.capacityScope).toEqual({ period: 'month', today: '2026-12-15' });

    // Explicit month uses exact monthEnd & single-month capacity scope
    const explicitMonthPlan = buildIterationWaveQueryPlan('p1', 'i1', 'month', '2026-12-15', '2026-09');
    expect(explicitMonthPlan.eventsUpperDateSql).toBe('greatest(i.ends_on, $3::date)');
    expect(explicitMonthPlan.eventsParams).toEqual(['p1', 'i1', '2026-09-30']);
    expect(explicitMonthPlan.capacityScope).toEqual({
      period: 'month',
      today: '2026-12-15',
      explicitMonth: '2026-09',
    });

    // Default week (including whitespace-only week) clamps anchor via least(i.ends_on, $3::date) in SQL
    const defaultWeekPlan = buildIterationWaveQueryPlan('p1', 'i1', 'week', '2026-12-15', undefined, ' ');
    expect(defaultWeekPlan.eventsUpperDateSql).toContain("date_trunc('week', least(i.ends_on, $3::date))");
    expect(defaultWeekPlan.eventsParams).toEqual(['p1', 'i1', '2026-12-15']);
    expect(defaultWeekPlan.capacityScope).toEqual({ period: 'week', today: '2026-12-15' });

    // Explicit cross-month week uses exact weekStart..weekEnd bounds
    const explicitWeekPlan = buildIterationWaveQueryPlan('p1', 'i1', 'week', '2026-12-15', undefined, '2026-09-02');
    expect(explicitWeekPlan.eventsUpperDateSql).toBe('greatest(i.ends_on, $3::date)');
    expect(explicitWeekPlan.eventsParams).toEqual(['p1', 'i1', '2026-09-06']);
    expect(explicitWeekPlan.capacityScope).toEqual({
      period: 'week',
      today: '2026-12-15',
      explicitWeekStart: '2026-08-31',
      explicitWeekEnd: '2026-09-06',
    });
  });
});
