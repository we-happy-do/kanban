import { z } from 'zod';
import { idSchema, type Id, type ItemType, type Scope, type StatusCategory, type StatusColor } from './contracts';

export const LINK_MAX_PER_ITEM = 50;

export const workItemLinkTypes = ['blocks', 'relates_to'] as const;
export type WorkItemLinkType = (typeof workItemLinkTypes)[number];

export const workItemLinkDirections = ['blocks', 'blocked_by', 'relates_to'] as const;
export type WorkItemLinkDirection = (typeof workItemLinkDirections)[number];

export const workItemLinkTypeSchema = z.enum(workItemLinkTypes);
export const workItemLinkDirectionSchema = z.enum(workItemLinkDirections);

export const linkDirectionLabels: Record<WorkItemLinkDirection, string> = {
  blocked_by: '前置依赖（被阻塞）',
  blocks: '阻塞以下工作项',
  relates_to: '普通关联',
};

export type WorkItemLinkTarget = {
  id: Id;
  number: number;
  shortNumber: string;
  title: string;
  type: ItemType;
  statusId: Id;
  statusName: string;
  statusCategory: StatusCategory;
  statusColor: StatusColor | null;
  scope: Scope;
  iterationName: string | null;
  archivedAt: string | null;
};

export type WorkItemLinkItem = {
  id: Id;
  linkType: WorkItemLinkType;
  direction: WorkItemLinkDirection;
  target: WorkItemLinkTarget;
  createdAt: string;
};

export type LinkCandidate = {
  id: Id;
  number: number;
  shortNumber: string;
  title: string;
  type: ItemType;
  statusId: Id;
  statusName: string;
  statusCategory: StatusCategory;
  statusColor: StatusColor | null;
  scope: Scope;
  iterationName: string | null;
};

export const createWorkItemLinkSchema = z.strictObject({
  itemId: idSchema,
  targetItemId: idSchema,
  direction: workItemLinkDirectionSchema,
});
export type CreateWorkItemLinkInput = z.infer<typeof createWorkItemLinkSchema>;

export const deleteWorkItemLinkSchema = z.strictObject({
  itemId: idSchema,
  linkId: idSchema,
});
export type DeleteWorkItemLinkInput = z.infer<typeof deleteWorkItemLinkSchema>;

/**
 * Maps a UI link direction (relative to `itemId`) to its canonical persisted edge.
 */
export function normalizeLinkEdge(
  itemId: Id,
  targetItemId: Id,
  direction: WorkItemLinkDirection,
): { linkType: WorkItemLinkType; sourceId: Id; targetId: Id } {
  if (direction === 'blocks') {
    return { linkType: 'blocks', sourceId: itemId, targetId: targetItemId };
  }
  if (direction === 'blocked_by') {
    return { linkType: 'blocks', sourceId: targetItemId, targetId: itemId };
  }
  const [sourceId, targetId] =
    itemId.toLowerCase() <= targetItemId.toLowerCase() ? [itemId, targetItemId] : [targetItemId, itemId];
  return { linkType: direction, sourceId, targetId };
}

/**
 * Resolves a stored edge to the direction relative to `itemId`.
 */
export function resolveLinkDirection(
  itemId: Id,
  _sourceId: Id,
  targetId: Id,
  linkType: WorkItemLinkType,
): WorkItemLinkDirection {
  if (linkType !== 'blocks') return linkType;
  return itemId.toLowerCase() === targetId.toLowerCase() ? 'blocked_by' : 'blocks';
}

/**
 * Returns true when transitioning a blocked item into `started` or `completed` from another category.
 */
export function isBlockedStatusTransition(
  currentCategory: StatusCategory,
  targetCategory: StatusCategory,
  activeBlockerCount: number,
): boolean {
  if (activeBlockerCount <= 0) return false;
  if (targetCategory === currentCategory) return false;
  return targetCategory === 'started' || targetCategory === 'completed';
}
