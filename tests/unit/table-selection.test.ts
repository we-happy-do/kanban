import { expect, test } from 'vitest';
import { applyRowCheckboxSelection, getSelectionTriState, toggleGroupSelection } from '@/shared/table-selection';

test('toggles_single_row_and_updates_anchor_without_shift', () => {
  const visible = ['a', 'b', 'c', 'd'];
  const r1 = applyRowCheckboxSelection([], visible, 'b', true, false, null);
  expect(r1).toEqual({ next: ['b'], anchorId: 'b' });

  const r2 = applyRowCheckboxSelection(r1.next, visible, 'b', false, false, r1.anchorId);
  expect(r2).toEqual({ next: [], anchorId: 'b' });
});

test('shift_click_selects_visible_range_forward_and_backward_excluding_collapsed_hidden_ids', () => {
  // Suppose 'b1' and 'b2' are collapsed children omitted from visibleOrder.
  const visible = ['a', 'b', 'c', 'd'];
  const forward = applyRowCheckboxSelection(['a'], visible, 'c', true, true, 'a');
  expect(forward).toEqual({ next: ['a', 'b', 'c'], anchorId: 'c' });

  const backward = applyRowCheckboxSelection(['d'], visible, 'b', true, true, 'd');
  expect(backward).toEqual({ next: ['d', 'b', 'c'], anchorId: 'b' });
});

test('shift_click_unchecks_range_and_falls_back_when_anchor_is_hidden', () => {
  const visible = ['a', 'b', 'c', 'd'];
  const unchecked = applyRowCheckboxSelection(['a', 'b', 'c', 'd'], visible, 'c', false, true, 'b');
  expect(unchecked).toEqual({ next: ['a', 'd'], anchorId: 'c' });

  // Hidden anchor 'x' falls back to single toggle of 'c'.
  const fallback = applyRowCheckboxSelection(['a'], visible, 'c', true, true, 'x');
  expect(fallback).toEqual({ next: ['a', 'c'], anchorId: 'c' });
});

test('computes_group_tri_state_and_toggles_group_selection', () => {
  expect(getSelectionTriState(new Set(), ['a', 'b'])).toBe('none');
  expect(getSelectionTriState(new Set(['a']), ['a', 'b'])).toBe('partial');
  expect(getSelectionTriState(new Set(['a', 'b', 'c']), ['a', 'b'])).toBe('all');
  expect(getSelectionTriState(new Set(['a']), [])).toBe('none');

  // Partial -> select all in group while preserving outside selections.
  expect(toggleGroupSelection(['z', 'a'], ['a', 'b', 'c'])).toEqual(['z', 'a', 'b', 'c']);
  // All -> unselect all in group while preserving outside selections.
  expect(toggleGroupSelection(['z', 'a', 'b', 'c'], ['a', 'b', 'c'])).toEqual(['z']);
});

test('勾选和取消父任务时联动子项，保留其他任务并避免重复选择', () => {
  const order = ['p', 'a', 'b', 'other'];
  const children = ['a', 'b'];
  const selected = applyRowCheckboxSelection(['other', 'a'], order, 'p', true, false, null, children);
  expect(selected).toEqual({ next: ['other', 'a', 'p', 'b'], anchorId: 'p' });
  expect(applyRowCheckboxSelection(selected.next, order, 'p', false, false, 'p', children).next).toEqual(['other']);
  expect(applyRowCheckboxSelection(['a'], order, 'p', true, true, 'a', children).next).toEqual(['a', 'p']);
});
