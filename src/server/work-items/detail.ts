import 'server-only';
import type { Actor, Id } from '../contracts';
import { getProject, listProjectMembers } from '../projects/access';
import { getItem } from './commands';
import { listItemChecklists, listItemComments, listRichItemEvents } from './comments';
import { listIterations, listStatuses } from './settings';
import { getProjectWorkflowConfig } from './workflows';

export type ItemDetailPayload = Awaited<ReturnType<typeof loadItemDetailPayload>>;

export async function loadItemDetailPayload(actor: Extract<Actor, { kind: 'user' }>, projectId: Id, itemId: Id) {
  const item = await getItem(actor, projectId, itemId);
  const [project, statuses, members, iterations, comments, checklists, activities, workflow] = await Promise.all([
    getProject(actor, projectId),
    listStatuses(actor, projectId),
    listProjectMembers(actor, projectId),
    listIterations(actor, projectId),
    listItemComments(actor, projectId, itemId),
    listItemChecklists(actor, projectId, itemId),
    listRichItemEvents(actor, projectId, itemId),
    getProjectWorkflowConfig(actor, projectId),
  ]);
  return {
    item,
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
  };
}
