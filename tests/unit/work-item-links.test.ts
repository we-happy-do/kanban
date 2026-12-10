import { describe, expect, test } from 'vitest';
import { boardQuickFilters, parseQuickFilters } from '@/shared/quick-filters';
import {
  LINK_MAX_PER_ITEM,
  createWorkItemLinkSchema,
  deleteWorkItemLinkSchema,
  isBlockedStatusTransition,
  linkDirectionLabels,
  normalizeLinkEdge,
  resolveLinkDirection,
  workItemLinkDirections,
  workItemLinkTypes,
} from '@/shared/work-item-links';

const idA = '11111111-1111-4111-8111-111111111111';
const idB = '22222222-2222-4222-8222-222222222222';
const idC = '33333333-3333-4333-8333-333333333333';

describe('work-item-links shared contracts', () => {
  test('exposes constants, labels, and zod schemas', () => {
    expect(LINK_MAX_PER_ITEM).toBe(50);
    expect(workItemLinkTypes).toEqual(['blocks', 'relates_to']);
    expect(workItemLinkDirections).toEqual(['blocks', 'blocked_by', 'relates_to']);
    expect(linkDirectionLabels).toEqual({
      blocked_by: '前置依赖（被阻塞）',
      blocks: '阻塞以下工作项',
      relates_to: '普通关联',
    });

    expect(
      createWorkItemLinkSchema.parse({
        itemId: idA,
        targetItemId: idB,
        direction: 'blocked_by',
      }),
    ).toEqual({
      itemId: idA,
      targetItemId: idB,
      direction: 'blocked_by',
    });

    expect(
      createWorkItemLinkSchema.safeParse({
        itemId: idA,
        targetItemId: idB,
        direction: 'invalid',
      }).success,
    ).toBe(false);

    expect(
      deleteWorkItemLinkSchema.parse({
        itemId: idA,
        linkId: idC,
      }),
    ).toEqual({
      itemId: idA,
      linkId: idC,
    });
  });

  test('normalizeLinkEdge normalizes directed and undirected edges', () => {
    expect(normalizeLinkEdge(idA, idB, 'blocked_by')).toEqual({
      linkType: 'blocks',
      sourceId: idB,
      targetId: idA,
    });

    expect(normalizeLinkEdge(idA, idB, 'blocks')).toEqual({
      linkType: 'blocks',
      sourceId: idA,
      targetId: idB,
    });

    expect(normalizeLinkEdge(idB, idA, 'relates_to')).toEqual({
      linkType: 'relates_to',
      sourceId: idA,
      targetId: idB,
    });
    expect(normalizeLinkEdge(idA, idB, 'relates_to')).toEqual(normalizeLinkEdge(idB, idA, 'relates_to'));
  });

  test('resolveLinkDirection inverts blocks when itemId is target and preserves undirected types', () => {
    expect(resolveLinkDirection(idA, idB, idA, 'blocks')).toBe('blocked_by');
    expect(resolveLinkDirection(idA, idA, idB, 'blocks')).toBe('blocks');
    expect(resolveLinkDirection(idA, idA, idB, 'relates_to')).toBe('relates_to');
    expect(resolveLinkDirection(idB, idA, idB, 'relates_to')).toBe('relates_to');
  });

  test('isBlockedStatusTransition detects entering started or completed while blocked', () => {
    expect(isBlockedStatusTransition('unstarted', 'started', 1)).toBe(true);
    expect(isBlockedStatusTransition('unstarted', 'completed', 2)).toBe(true);
    expect(isBlockedStatusTransition('started', 'completed', 1)).toBe(true);
    expect(isBlockedStatusTransition('completed', 'started', 1)).toBe(true);

    expect(isBlockedStatusTransition('started', 'started', 1)).toBe(false);
    expect(isBlockedStatusTransition('completed', 'completed', 1)).toBe(false);
    expect(isBlockedStatusTransition('started', 'unstarted', 1)).toBe(false);
    expect(isBlockedStatusTransition('completed', 'unstarted', 1)).toBe(false);

    expect(isBlockedStatusTransition('unstarted', 'started', 0)).toBe(false);
    expect(isBlockedStatusTransition('unstarted', 'completed', 0)).toBe(false);
    expect(isBlockedStatusTransition('started', 'completed', 0)).toBe(false);
  });

  test('quick filters include blocked and board retains it', () => {
    expect(parseQuickFilters('mine,blocked,open')).toEqual(['mine', 'open', 'blocked']);
    expect(boardQuickFilters(['open', 'blocked'])).toEqual(['blocked']);
  });
});
