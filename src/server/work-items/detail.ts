import type { Actor, Id } from '@/shared/contracts';
import { getProject, listProjectMembers } from '../projects/access';
import { listItemAttachments } from './attachments';
import { getItem } from './commands';
import { listItemChecklists, listItemComments, listRichItemEvents } from './comments';
import { listCustomFields, loadItemFieldValues } from './custom-fields';
import { getItemParent, listItemChildren, type ItemProgress } from './hierarchy';
import { listItemLinks } from './links';
import { listIterations, listStatuses } from './settings';
import { getProjectWorkflowConfig } from './workflows';

export type ItemDetailPayload = Awaited<ReturnType<typeof loadItemDetailPayload>>;

export async function loadItemDetailPayload(actor: Extract<Actor, { kind: 'user' }>, projectId: Id, itemId: Id) {
  const item = await getItem(actor, projectId, itemId);
  const [
    project,
    statuses,
    members,
    iterations,
    comments,
    checklists,
    activities,
    workflow,
    parent,
    children,
    customFields,
    fieldValuesMap,
    attachments,
    links,
  ] = await Promise.all([
    getProject(actor, projectId),
    listStatuses(actor, projectId),
    listProjectMembers(actor, projectId),
    listIterations(actor, projectId),
    listItemComments(actor, projectId, itemId),
    listItemChecklists(actor, projectId, itemId),
    listRichItemEvents(actor, projectId, itemId),
    getProjectWorkflowConfig(actor, projectId),
    item.parentId ? getItemParent(actor, projectId, item.parentId) : Promise.resolve(null),
    listItemChildren(actor, projectId, itemId),
    listCustomFields(actor, projectId),
    loadItemFieldValues(actor, projectId, [itemId]),
    listItemAttachments(actor, projectId, itemId),
    listItemLinks(actor, projectId, itemId),
  ]);
  const activeChildren = children.filter((child) => !child.archivedAt);
  const estimateRolledUp = activeChildren.length > 0;
  const rolledUpEstimateDays =
    estimateRolledUp && activeChildren.some((child) => child.estimateDays !== null)
      ? Math.round(activeChildren.reduce((sum, child) => sum + (child.estimateDays ?? 0), 0) * 100) / 100
      : null;
  const effectiveItem = estimateRolledUp ? { ...item, estimateDays: rolledUpEstimateDays } : item;
  const childProgress: ItemProgress | null =
    activeChildren.length > 0
      ? {
          completed: activeChildren.filter((child) => child.statusCategory === 'completed').length,
          total: activeChildren.length,
        }
      : null;
  return {
    item: effectiveItem,
    estimateRolledUp,
    project,
    statuses,
    members,
    iterations,
    currentUserId: actor.userId,
    isProjectAdmin: members.some((member) => member.id === actor.userId && member.active && member.role === 'admin'),
    comments: comments.items,
    commentsNextCursor: comments.nextCursor,
    checklists,
    activities,
    workflow,
    parent,
    children,
    childProgress,
    customFields,
    customFieldValues: fieldValuesMap.get(itemId) ?? {},
    attachments,
    links,
  };
}
