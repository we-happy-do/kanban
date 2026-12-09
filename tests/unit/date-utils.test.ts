import { describe, expect, it } from 'vitest';
import {
  formatIsoDate,
  formatItemDateRange,
  formatLocalIsoDateTime,
  formatRelativeZh,
  formatShortWeekRange,
  formatTimezoneOffset,
  parseDateTimeDraft,
  parseIsoDateStrict,
  quickDatePresets,
  stepIsoDate,
  stepIsoMonth,
} from '../../src/ui/date/date-utils';

describe('date-utils', () => {
  it('rejects_impossible_calendar_dates_and_non_iso_strings', () => {
    expect(parseIsoDateStrict('2026-02-30')).toBeNull();
    expect(parseIsoDateStrict('2026-02-29')).toBeNull();
    expect(parseIsoDateStrict('2026-13-01')).toBeNull();
    expect(parseIsoDateStrict('2026-00-10')).toBeNull();
    expect(parseIsoDateStrict('abc')).toBeNull();
    expect(parseIsoDateStrict('')).toBeNull();
    expect(parseIsoDateStrict('2026-1-6')).toBeNull();

    const valid = parseIsoDateStrict('2026-12-06');
    expect(valid).toBeInstanceOf(Date);
    expect(valid ? formatIsoDate(valid) : null).toBe('2026-12-06');

    const leap = parseIsoDateStrict('2024-02-29');
    expect(leap).toBeInstanceOf(Date);
    expect(leap ? formatIsoDate(leap) : null).toBe('2024-02-29');
  });

  it('steps_months_and_dates_across_year_and_leap_boundaries', () => {
    expect(stepIsoMonth('2026-01', -1)).toBe('2025-12');
    expect(stepIsoMonth('2026-12', 1)).toBe('2027-01');
    expect(stepIsoMonth('2026-03', -1)).toBe('2026-02');

    expect(stepIsoDate('2024-02-28', 1)).toBe('2024-02-29');
    expect(stepIsoDate('2024-02-29', 1)).toBe('2024-03-01');
    expect(stepIsoDate('2025-02-28', 1)).toBe('2025-03-01');
    expect(stepIsoDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(stepIsoDate('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('formats_chinese_relative_timestamps_deterministically', () => {
    // Fixed reference time: 2026-12-06 16:00:00 local time
    const now = new Date(2026, 11, 6, 16, 0, 0);

    const thirtySecondsAgo = new Date(now.getTime() - 30_000).toISOString();
    expect(formatRelativeZh(thirtySecondsAgo, now)).toBe('刚刚');

    const slightlyFuture = new Date(now.getTime() + 15_000).toISOString();
    expect(formatRelativeZh(slightlyFuture, now)).toBe('刚刚');

    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60_000).toISOString();
    expect(formatRelativeZh(fiveMinutesAgo, now)).toBe('5 分钟前');

    const twoHoursAgo = new Date(now.getTime() - 2 * 3_600_000).toISOString();
    expect(formatRelativeZh(twoHoursAgo, now)).toBe('2 小时前');

    const yesterday = new Date(2026, 11, 5, 14, 20, 0).toISOString();
    expect(formatRelativeZh(yesterday, now)).toBe('昨天 14:20');

    const dayBeforeYesterday = new Date(2026, 11, 4, 9, 5, 0).toISOString();
    expect(formatRelativeZh(dayBeforeYesterday, now)).toBe('前天 09:05');

    const sameYearOlder = new Date(2026, 10, 12, 10, 0, 0).toISOString();
    expect(formatRelativeZh(sameYearOlder, now)).toBe('11月12日');

    const previousYear = new Date(2025, 11, 20, 10, 0, 0).toISOString();
    expect(formatRelativeZh(previousYear, now)).toBe('2025-12-20');
  });

  it('formats_short_week_range_item_date_range_and_quick_presets', () => {
    expect(formatShortWeekRange('2026-11-30', '2026-12-06')).toBe('11/30–12/06');
    expect(formatItemDateRange('2026-12-01', '2026-12-10')).toBe('12-01 ~ 12-10');
    expect(formatItemDateRange(null, '2026-12-10')).toBe('截止 12-10');
    expect(formatItemDateRange('2026-12-01', null)).toBe('开始 12-01');
    expect(formatItemDateRange(null, null)).toBeNull();

    // 2026-12-02 is a Wednesday
    const wednesday = new Date(2026, 11, 2, 10, 0, 0);
    expect(quickDatePresets(wednesday)).toEqual([
      { label: '今天', value: '2026-12-02' },
      { label: '本周五', value: '2026-12-04' },
      { label: '本月末', value: '2026-12-31' },
    ]);
  });

  it('formats_timezone_offsets_and_local_iso_datetimes', () => {
    expect(formatTimezoneOffset(-480)).toBe('+08:00');
    expect(formatTimezoneOffset(-330)).toBe('+05:30');
    expect(formatTimezoneOffset(210)).toBe('-03:30');
    expect(formatTimezoneOffset(300)).toBe('-05:00');
    expect(formatTimezoneOffset(0)).toBe('+00:00');

    const sampleDate = new Date(2026, 11, 9, 10, 0, 0);
    expect(formatLocalIsoDateTime(sampleDate, 23, 59, -480)).toBe('2026-12-09T23:59:00+08:00');
    expect(formatLocalIsoDateTime(sampleDate, 9, 5, 300)).toBe('2026-12-09T09:05:00-05:00');
    expect(formatLocalIsoDateTime(sampleDate, 0, 30, 'Z')).toBe('2026-12-09T00:30:00Z');
    expect(formatLocalIsoDateTime(sampleDate, 14, 15, '+05:30')).toBe('2026-12-09T14:15:00+05:30');

    const targetMoment = new Date(2026, 6, 15, 23, 59);
    expect(formatLocalIsoDateTime(new Date(2026, 6, 15), 23, 59)).toBe(
      `2026-07-15T23:59:00${formatTimezoneOffset(targetMoment.getTimezoneOffset())}`,
    );
  });

  it('parses_datetime_drafts_and_preserves_explicit_offsets', () => {
    const utcDraft = parseDateTimeDraft('2027-06-01T00:00:00Z');
    expect(utcDraft.date ? formatIsoDate(utcDraft.date) : null).toBe('2027-06-01');
    expect(utcDraft.hour).toBe('00');
    expect(utcDraft.minute).toBe('00');
    expect(utcDraft.offset).toBe('Z');

    const minusFive = parseDateTimeDraft('2027-06-01T14:30:00-05:00');
    expect(minusFive.hour).toBe('14');
    expect(minusFive.minute).toBe('30');
    expect(minusFive.offset).toBe('-05:00');

    const fractionalIndia = parseDateTimeDraft('2027-06-01T09:15:45.500+05:30');
    expect(fractionalIndia.hour).toBe('09');
    expect(fractionalIndia.minute).toBe('15');
    expect(fractionalIndia.offset).toBe('+05:30');

    const dateOnly = parseDateTimeDraft('2027-06-01');
    expect(dateOnly.date ? formatIsoDate(dateOnly.date) : null).toBe('2027-06-01');
    expect(dateOnly.hour).toBe('23');
    expect(dateOnly.minute).toBe('59');
    expect(dateOnly.offset).toBeNull();

    const impossibleDate = parseDateTimeDraft('2027-02-30T12:00:00Z');
    expect(impossibleDate.date).toBeNull();
    expect(impossibleDate.offset).toBeNull();

    const invalidOffset = parseDateTimeDraft('2027-06-01T12:00:00+99:99');
    expect(invalidOffset.date ? formatIsoDate(invalidOffset.date) : null).toBe('2027-06-01');
    expect(invalidOffset.offset).toBeNull();

    expect(parseDateTimeDraft('invalid')).toEqual({ date: null, hour: '23', minute: '59', offset: null });
  });
});
