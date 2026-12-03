import { expect, test } from 'vitest';
import {
  changeCategoryTone,
  formatCompletionRate,
  summarizeMemberStats,
} from '../../src/ui/reporting/summary';

test('summarizeMemberStats returns zeroed summary with null rate for empty members', () => {
  expect(summarizeMemberStats([])).toEqual({
    total: 0,
    completed: 0,
    rate: null,
    ratePercent: 0,
  });
});

test('summarizeMemberStats aggregates totals, completion rate, and ratePercent', () => {
  expect(
    summarizeMemberStats([
      { total: 8, completed: 6 },
      { total: 4, completed: 3 },
    ]),
  ).toEqual({
    total: 12,
    completed: 9,
    rate: 0.75,
    ratePercent: 75,
  });
});

test('formatCompletionRate formats null, non-finite, and numeric rates cleanly', () => {
  expect(formatCompletionRate(null)).toBe('—');
  expect(formatCompletionRate(Number.NaN)).toBe('—');
  expect(formatCompletionRate(Number.POSITIVE_INFINITY)).toBe('—');
  expect(formatCompletionRate(0.625)).toBe('62.5%');
  expect(formatCompletionRate(1)).toBe('100%');
});

test('changeCategoryTone maps reporting change categories and event kinds to semantic tones', () => {
  expect(changeCategoryTone('completed')).toBe('success');
  expect(changeCategoryTone('archived')).toBe('danger');
  expect(changeCategoryTone('moved_in')).toBe('primary');
  expect(changeCategoryTone('created')).toBe('muted');
});
