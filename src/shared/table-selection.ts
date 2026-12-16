import type { Id } from './contracts';

export type SelectionTriState = 'none' | 'partial' | 'all';

export function applyRowCheckboxSelection(
  selected: readonly Id[],
  visibleOrder: readonly Id[],
  targetId: Id,
  checked: boolean,
  shiftKey: boolean,
  lastAnchorId: Id | null,
  childIds: readonly Id[] = [],
): { next: Id[]; anchorId: Id } {
  const anchorIdx = shiftKey && lastAnchorId !== null ? visibleOrder.indexOf(lastAnchorId) : -1;
  const targetIdx = visibleOrder.indexOf(targetId);

  const rangeIds =
    shiftKey && anchorIdx !== -1 && targetIdx !== -1
      ? visibleOrder.slice(Math.min(anchorIdx, targetIdx), Math.max(anchorIdx, targetIdx) + 1)
      : [targetId, ...childIds];

  const selectedSet = new Set(selected);
  if (checked) {
    const next = [...selected];
    for (const id of rangeIds) {
      if (!selectedSet.has(id)) {
        selectedSet.add(id);
        next.push(id);
      }
    }
    return { next, anchorId: targetId };
  }

  const removeSet = new Set(rangeIds);
  return {
    next: selected.filter((id) => !removeSet.has(id)),
    anchorId: targetId,
  };
}

export function getSelectionTriState(selectedSet: ReadonlySet<Id>, groupIds: readonly Id[]): SelectionTriState {
  if (groupIds.length === 0) return 'none';
  let count = 0;
  for (const id of groupIds) {
    if (selectedSet.has(id)) count += 1;
  }
  if (count === 0) return 'none';
  return count === groupIds.length ? 'all' : 'partial';
}

export function toggleGroupSelection(selected: readonly Id[], groupIds: readonly Id[]): Id[] {
  if (groupIds.length === 0) return [...selected];
  const selectedSet = new Set(selected);
  const state = getSelectionTriState(selectedSet, groupIds);
  if (state === 'all') {
    const groupSet = new Set(groupIds);
    return selected.filter((id) => !groupSet.has(id));
  }
  const next = [...selected];
  for (const id of groupIds) {
    if (!selectedSet.has(id)) {
      selectedSet.add(id);
      next.push(id);
    }
  }
  return next;
}
