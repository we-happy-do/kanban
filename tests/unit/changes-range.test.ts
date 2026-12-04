import { expect, test } from 'vitest';
import {
  detectRangePreset,
  isoToLocalDate,
  localDatesToIsoRange,
  presetToLocalDates,
} from '../../src/ui/reporting/range';

test('localDatesToIsoRange converts inclusive local dates to exclusive [from, to) ISO range with timezone offset', () => {
  expect(localDatesToIsoRange('2026-12-01', '2026-12-04', -480)).toEqual({
    from: '2026-12-01T00:00:00+08:00',
    to: '2026-12-05T00:00:00+08:00',
  });

  // Handles month/year rollover and negative/zero UTC offsets
  expect(localDatesToIsoRange('2026-12-31', '2026-12-31', 0)).toEqual({
    from: '2026-12-31T00:00:00+00:00',
    to: '2027-01-01T00:00:00+00:00',
  });
  expect(localDatesToIsoRange('2026-02-28', '2026-02-28', 300)).toEqual({
    from: '2026-02-28T00:00:00-05:00',
    to: '2026-03-01T00:00:00-05:00',
  });
  // Half-hour timezone offset (e.g. India UTC+05:30 => offsetMinutes = -330)
  expect(localDatesToIsoRange('2026-06-15', '2026-06-15', -330)).toEqual({
    from: '2026-06-15T00:00:00+05:30',
    to: '2026-06-16T00:00:00+05:30',
  });
});

test('presetToLocalDates computes today, 7d, week, and iteration local date bounds', () => {
  // 2026-12-04 is a Friday
  const friday = new Date(2026, 11, 4, 14, 30, 0);
  expect(presetToLocalDates('today', friday)).toEqual({
    startDate: '2026-12-04',
    endDate: '2026-12-04',
  });
  expect(presetToLocalDates('7d', friday)).toEqual({
    startDate: '2026-11-28',
    endDate: '2026-12-04',
  });
  expect(presetToLocalDates('week', friday)).toEqual({
    startDate: '2026-11-30',
    endDate: '2026-12-04',
  });

  // Sunday (2026-12-06) should start on Monday 2026-11-30
  const sunday = new Date(2026, 11, 6, 9, 0, 0);
  expect(presetToLocalDates('week', sunday)).toEqual({
    startDate: '2026-11-30',
    endDate: '2026-12-06',
  });

  // Monday (2026-11-30) should start on Monday 2026-11-30
  const monday = new Date(2026, 10, 30, 8, 0, 0);
  expect(presetToLocalDates('week', monday)).toEqual({
    startDate: '2026-11-30',
    endDate: '2026-11-30',
  });

  expect(
    presetToLocalDates('iteration', friday, {
      startsOn: '2026-12-01',
      endsOn: '2026-12-14',
    }),
  ).toEqual({
    startDate: '2026-12-01',
    endDate: '2026-12-14',
  });
});

test('isoToLocalDate and detectRangePreset round-trip inclusive local dates and detect presets', () => {
  expect(isoToLocalDate('2026-12-01T00:00:00+08:00', -480)).toBe('2026-12-01');
  expect(isoToLocalDate('2026-12-05T00:00:00+08:00', -480, true)).toBe('2026-12-04');
  expect(isoToLocalDate('not-a-date', -480)).toBeNull();

  const friday = new Date(2026, 11, 4, 14, 30, 0);
  const iteration = { startsOn: '2026-12-01', endsOn: '2026-12-14' };
  const todayIso = localDatesToIsoRange('2026-12-04', '2026-12-04', -480);
  const iterIso = localDatesToIsoRange('2026-12-01', '2026-12-14', -480);

  expect(detectRangePreset(todayIso.from, todayIso.to, friday, -480, iteration)).toBe('today');
  expect(detectRangePreset(iterIso.from, iterIso.to, friday, -480, iteration)).toBe('iteration');
  expect(detectRangePreset('2026-12-02T00:00:00+08:00', '2026-12-04T00:00:00+08:00', friday, -480, iteration)).toBe(
    'custom',
  );
  expect(detectRangePreset('invalid', '2026-12-04T00:00:00+08:00', friday, -480)).toBe('custom');
});
