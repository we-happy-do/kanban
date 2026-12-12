import { describe, expect, it } from 'vitest';
import { addIsoDays, buildAgendaDays, dueBucket, isIsoDate } from '../../src/shared/my-task-dates';

describe('my-task-dates', () => {
  it('跨年七日边界与无日期', () => {
    expect(
      ['2026-12-30', '2026-12-31', '2027-01-06', '2027-01-07', null].map((d) => dueBucket(d, '2026-12-31')),
    ).toEqual(['overdue', 'today', 'soon', 'later', 'none']);
  });

  it('handles_leap_year_and_day_1_through_6_boundaries_in_dueBucket', () => {
    expect(dueBucket('2024-02-28', '2024-02-29')).toBe('overdue');
    expect(dueBucket('2024-02-29', '2024-02-29')).toBe('today');
    expect(dueBucket('2024-03-01', '2024-02-29')).toBe('soon');
    expect(dueBucket('2024-03-06', '2024-02-29')).toBe('soon');
    expect(dueBucket('2024-03-07', '2024-02-29')).toBe('later');
    expect(dueBucket('2026-12-31', '2026-12-31')).toBe('today');
    expect(dueBucket('2027-01-01', '2026-12-31')).toBe('soon');
  });

  it('validates_real_calendar_iso_dates_and_adds_days_across_years', () => {
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-12-31')).toBe(true);
    expect(isIsoDate('')).toBe(false);
    expect(isIsoDate('2026-12-31T00:00:00Z')).toBe(false);

    expect(addIsoDays('2026-12-31', 0)).toBe('2026-12-31');
    expect(addIsoDays('2026-12-31', 3)).toBe('2027-01-03');
    expect(addIsoDays('2026-12-31', 6)).toBe('2027-01-06');
    expect(addIsoDays('2024-02-28', 1)).toBe('2024-02-29');
  });

  it('builds_seven_agenda_days_starting_from_today', () => {
    // 2026-12-31 is Thursday (周四)
    const days = buildAgendaDays('2026-12-31', [2, 0, 1, 0, 0, 3, 1]);
    expect(days).toEqual([
      { date: '2026-12-31', dayOfMonth: 31, month: 12, weekdayLabel: '今天', isToday: true, count: 2 },
      { date: '2027-01-01', dayOfMonth: 1, month: 1, weekdayLabel: '五', isToday: false, count: 0 },
      { date: '2027-01-02', dayOfMonth: 2, month: 1, weekdayLabel: '六', isToday: false, count: 1 },
      { date: '2027-01-03', dayOfMonth: 3, month: 1, weekdayLabel: '日', isToday: false, count: 0 },
      { date: '2027-01-04', dayOfMonth: 4, month: 1, weekdayLabel: '一', isToday: false, count: 0 },
      { date: '2027-01-05', dayOfMonth: 5, month: 1, weekdayLabel: '二', isToday: false, count: 3 },
      { date: '2027-01-06', dayOfMonth: 6, month: 1, weekdayLabel: '三', isToday: false, count: 1 },
    ]);
  });
});
