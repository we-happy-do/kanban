import type { Actor, Id } from '@/shared/contracts';
import {
  getProject,
  listProjectMembers,
  withProjectAccessScope,
  type ProjectMember,
  type ProjectRef,
} from '../projects/access';
import { listItemAttachments } from './attachments';
import { getItem } from './commands';
import { listItemChecklists, listItemComments, listRichItemEvents } from './comments';
import { listCustomFields, loadItemFieldValues } from './custom-fields';
import { getItemParent, listItemChildren, type ItemProgress } from './hierarchy';
import { listItemLinks } from './links';
import { listIterations, listStatuses } from './settings';
import { getProjectWorkflowConfig } from './workflows';
import type { CustomFieldDef, Iteration, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';

export type ItemDetailSharedContext = {
  project: ProjectRef;
  statuses: Status[];
  members: ProjectMember[];
  iterations: Iteration[];
  workflow: ProjectWorkflowConfig;
  customFields: CustomFieldDef[];
  currentUserId: Id;
  isProjectAdmin: boolean;
};

export type ItemDetailDynamicPayload = Awaited<ReturnType<typeof loadItemDetailDynamic>>;
export type ItemDetailPayload = Awaited<ReturnType<typeof loadItemDetailPayload>>;

/**
 * Loads only item-specific detail data (comments, checklists, activities, hierarchy,
 * custom field values, attachments, links), skipping project-level metadata that the
 * workspace page already has in memory.
 */
export async function loadItemDetailDynamic(actor: Extract<Actor, { kind: 'user' }>, projectId: Id, itemId: Id) {
  return withProjectAccessScope(async () => {
    const item = await getItem(actor, projectId, itemId);
    const [comments, checklists, activities, parent, children, fieldValuesMap, attachments, links] = await Promise.all([
      listItemComments(actor, projectId, itemId),
      listItemChecklists(actor, projectId, itemId),
      listRichItemEvents(actor, projectId, itemId),
      item.parentId ? getItemParent(actor, projectId, item.parentId) : Promise.resolve(null),
      listItemChildren(actor, projectId, itemId),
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
      comments: comments.items,
      commentsNextCursor: comments.nextCursor,
      checklists,
      activities,
      parent,
      children,
      childProgress,
      customFieldValues: fieldValuesMap.get(itemId) ?? {},
      attachments,
      links,
    };
  });
}

export async function loadItemDetailPayload(
  actor: Extract<Actor, { kind: 'user' }>,
  projectId: Id,
  itemId: Id,
  sharedContext?: Omit<ItemDetailSharedContext, 'currentUserId' | 'isProjectAdmin'>,
) {
  return withProjectAccessScope(async () => {
    if (sharedContext) {
      const dynamic = await loadItemDetailDynamic(actor, projectId, itemId);
      return {
        ...dynamic,
        ...sharedContext,
        currentUserId: actor.userId,
        isProjectAdmin: sharedContext.members.some(
          (member) => member.id === actor.userId && member.active && member.role === 'admin',
        ),
      };
    }
    const [dynamic, project, statuses, members, iterations, workflow, customFields] = await Promise.all([
      loadItemDetailDynamic(actor, projectId, itemId),
      getProject(actor, projectId),
      listStatuses(actor, projectId),
      listProjectMembers(actor, projectId),
      listIterations(actor, projectId),
      getProjectWorkflowConfig(actor, projectId),
      listCustomFields(actor, projectId),
    ]);
    return {
      ...dynamic,
      project,
      statuses,
      members,
      iterations,
      currentUserId: actor.userId,
      isProjectAdmin: members.some((member) => member.id === actor.userId && member.active && member.role === 'admin'),
      workflow,
      customFields,
    };
  });
}
