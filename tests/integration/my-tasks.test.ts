import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Actor } from '../../src/server/contracts';
import { addProjectMember, bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { db } from '../../src/server/db';
import { authenticateToken, issueToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { archiveItem, createItem, editItem, getItem } from '../../src/server/work-items/commands';
import { listMyWorkItems, updateMyTaskStatus } from '../../src/server/work-items/my-tasks';
import { listStatuses, saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { saveWorkflowRules } from '../../src/server/work-items/workflows';
import { withTestDatabase } from '../support/setup-db';

let cleanup: () => Promise<void>;
let admin: Extract<Actor, { kind: 'user' }>;
let member: Extract<Actor, { kind: 'user' }>;
let peer: Extract<Actor, { kind: 'user' }>;

async function pgDateOffset(days: number): Promise<string> {
  const {
    rows: [row],
  } = await db.query<{ d: string }>('select (current_date + $1::int)::text as d', [days]);
  return row.d;
}

async function createReadyUser(loginName: string, displayName: string, password: string) {
  const { userId, credential } = await createAccount(admin, { login: loginName, displayName });
  await changePassword((await login(loginName, credential)).secret, password);
  return { kind: 'user' as const, userId };
}

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({
    login: 'my-tasks-root',
    displayName: '工作区管理员',
    password: 'MyTasks root pass 2026!',
  });
  admin = { kind: 'user', userId };
  member = await createReadyUser('my-tasks-alice', '小艾', 'MyTasks alice pass 2026!');
  peer = await createReadyUser('my-tasks-bob', '小博', 'MyTasks bob pass 2026!');
});

afterAll(async () => {
  await cleanup?.();
});

async function setupProject(code: string, name: string) {
  const project = await createProject(admin, { code, name, adminUserId: admin.userId });
  const statuses = await listStatuses(admin, project.id);
  return {
    project,
    open: statuses.find((s) => s.category === 'unstarted')!,
    doing: statuses.find((s) => s.category === 'started')!,
    done: statuses.find((s) => s.category === 'completed')!,
  };
}

test('lists_only_active_project_and_unarchived_scope_items_with_independent_kpis', async () => {
  const dev = await setupProject('DEV', '核心研发');
  const ops = await setupProject('OPS', '运维保障');
  const exited = await setupProject('EXITED', '已退出项目');
  const foreign = await setupProject('FOREIGN', '外部项目');

  await addProjectMember(admin, dev.project.id, 'my-tasks-alice');
  await addProjectMember(admin, ops.project.id, 'my-tasks-alice');
  await addProjectMember(admin, exited.project.id, 'my-tasks-alice');

  const today = await pgDateOffset(0);
  const overdueDate = await pgDateOffset(-2);
  const dueIn3Days = await pgDateOffset(3);
  const dueIn5Days = await pgDateOffset(5);

  const activeIter = await saveIteration(admin, dev.project.id, {
    name: 'Sprint 1',
    startsOn: overdueDate,
    endsOn: dueIn5Days,
  });
  const archivedIter = await saveIteration(admin, dev.project.id, {
    name: 'Sprint 0',
    startsOn: overdueDate,
    endsOn: today,
  });

  // DEV-1: backlog, unstarted, overdue
  const devBacklogOverdue = await createItem(admin, dev.project.id, {
    title: '修复登录鉴权边界',
    scope: { kind: 'backlog' },
    statusId: dev.open.id,
    assigneeId: member.userId,
    priority: 'urgent',
    dueDate: overdueDate,
  });
  // DEV-2: active iteration, started, due in 3 days (counts in dueSoonOrOverdueCount)
  const devActiveDue3 = await createItem(admin, dev.project.id, {
    title: '实现工作台筛选栏',
    scope: { kind: 'iteration', iterationId: activeIter.id },
    statusId: dev.doing.id,
    assigneeId: member.userId,
    priority: 'high',
    dueDate: dueIn3Days,
  });
  // DEV-3: archived iteration, unstarted, overdue -> MUST be excluded from both items & summary
  const devArchivedIterItem = await createItem(admin, dev.project.id, {
    title: '历史迭代旧任务',
    scope: { kind: 'iteration', iterationId: archivedIter.id },
    statusId: dev.open.id,
    assigneeId: member.userId,
    dueDate: overdueDate,
  });
  await setIterationArchived(admin, dev.project.id, archivedIter.id, true);

  // DEV-4: archived work item -> MUST be excluded from both items & summary
  const devArchivedItem = await createItem(admin, dev.project.id, {
    title: '已归档工作项',
    scope: { kind: 'backlog' },
    statusId: dev.open.id,
    assigneeId: member.userId,
    dueDate: overdueDate,
  });
  await archiveItem(admin, dev.project.id, devArchivedItem.id, devArchivedItem.version);

  // DEV-5: completed item with overdue date -> excluded from default 'open' and dueSoonOrOverdueCount, shown in 'completed'
  const devCompleted = await createItem(admin, dev.project.id, {
    title: '已完成需求评审',
    scope: { kind: 'backlog' },
    statusId: dev.done.id,
    assigneeId: member.userId,
    dueDate: overdueDate,
  });

  // OPS-1: backlog, unstarted, due in 5 days (NOT due soon/overdue)
  const opsDue5 = await createItem(admin, ops.project.id, {
    title: '巡检备份脚本',
    scope: { kind: 'backlog' },
    statusId: ops.open.id,
    assigneeId: member.userId,
    priority: 'low',
    dueDate: dueIn5Days,
  });

  // EXITED-1: assigned to member before exiting project -> MUST be excluded from both items & summary
  const exitedItem = await createItem(admin, exited.project.id, {
    title: '已退出项目的旧任务',
    scope: { kind: 'backlog' },
    statusId: exited.open.id,
    assigneeId: member.userId,
    dueDate: overdueDate,
  });
  await setProjectMembership(admin, exited.project.id, member.userId, null);

  // Read-only token must get forbidden
  const issued = await issueToken(admin, dev.project.id, {
    name: '只读令牌',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const tokenActor = await authenticateToken(issued.secret);
  expect(tokenActor).not.toBeNull();
  await expect(listMyWorkItems(tokenActor!)).rejects.toMatchObject({ code: 'forbidden' });

  // Filtering to exited or foreign project gets not_found
  await expect(listMyWorkItems(member, { projectId: exited.project.id })).rejects.toMatchObject({
    code: 'not_found',
  });
  await expect(listMyWorkItems(member, { projectId: foreign.project.id })).rejects.toMatchObject({
    code: 'not_found',
  });

  // Default query: category='open', all active projects
  const base = await listMyWorkItems(member);
  expect(base.projects.map((p) => p.code)).toEqual(['DEV', 'OPS']);
  expect(base.summary).toEqual({
    pendingCount: 2, // DEV-1, OPS-1
    inProgressCount: 1, // DEV-2
    dueSoonOrOverdueCount: 2, // DEV-1 (overdue), DEV-2 (due in 3 days); OPS-1 is due in 5 days, DEV-5 is completed
  });
  const baseIds = base.items.map((item) => item.id);
  expect(baseIds).toEqual([devBacklogOverdue.id, devActiveDue3.id, opsDue5.id]);
  expect(baseIds).not.toContain(devArchivedIterItem.id);
  expect(baseIds).not.toContain(devArchivedItem.id);
  expect(baseIds).not.toContain(devCompleted.id);
  expect(baseIds).not.toContain(exitedItem.id);

  // Switching category='completed' filters items while summary stays aggregated over all visible projects
  const completedRes = await listMyWorkItems(member, { category: 'completed' });
  expect(completedRes.items.map((item) => item.id)).toEqual([devCompleted.id]);
  expect(completedRes.summary).toEqual(base.summary);

  // Switching overdueOnly=true filters items to strictly overdue (< CURRENT_DATE) while summary stays unchanged
  const overdueRes = await listMyWorkItems(member, { overdueOnly: true });
  expect(overdueRes.items.map((item) => item.id)).toEqual([devBacklogOverdue.id]);
  expect(overdueRes.summary).toEqual(base.summary);

  // Search by short number 'DEV-1' filters items while summary stays unchanged
  const searchRes = await listMyWorkItems(member, { search: 'DEV-1' });
  expect(searchRes.items.map((item) => item.id)).toEqual([devBacklogOverdue.id]);
  expect(searchRes.summary).toEqual(base.summary);

  // Scoping to a single project updates summary to that project scope only, still independent of search/category
  const devScoped = await listMyWorkItems(member, { projectId: dev.project.id, search: 'DEV-1' });
  expect(devScoped.items.map((item) => item.id)).toEqual([devBacklogOverdue.id]);
  expect(devScoped.summary).toEqual({
    pendingCount: 1, // DEV-1
    inProgressCount: 1, // DEV-2
    dueSoonOrOverdueCount: 2, // DEV-1, DEV-2
  });
});

test('updateMyTaskStatus_rejects_reassigned_or_archived_iteration_items_and_enforces_workflow_rules', async () => {
  const { project, open, doing, done } = await setupProject('WFMY', '工作台流转');
  await addProjectMember(admin, project.id, 'my-tasks-alice');
  await addProjectMember(admin, project.id, 'my-tasks-bob');

  const today = await pgDateOffset(0);
  const nextWeek = await pgDateOffset(7);
  const iter = await saveIteration(admin, project.id, {
    name: 'Iter Archive Test',
    startsOn: today,
    endsOn: nextWeek,
  });

  // 1. Reassigned item -> conflict
  const reassignedItem = await createItem(admin, project.id, {
    title: '将被转派的任务',
    scope: { kind: 'backlog' },
    statusId: open.id,
    assigneeId: member.userId,
  });
  const afterReassign = await editItem(admin, project.id, reassignedItem.id, reassignedItem.version, {
    assigneeId: peer.userId,
  });
  // Even with latest version, item is no longer assigned to `member` -> conflict
  await expect(
    updateMyTaskStatus(member, project.id, reassignedItem.id, afterReassign.version, doing.id),
  ).rejects.toMatchObject({ code: 'conflict' });
  // Stale version also rejects with conflict
  await expect(
    updateMyTaskStatus(member, project.id, reassignedItem.id, reassignedItem.version, doing.id),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await getItem(admin, project.id, reassignedItem.id)).statusId).toBe(open.id);

  // 2. Item in an archived iteration -> conflict
  const iterItem = await createItem(admin, project.id, {
    title: '将在归档迭代中的任务',
    scope: { kind: 'iteration', iterationId: iter.id },
    statusId: open.id,
    assigneeId: member.userId,
  });
  await setIterationArchived(admin, project.id, iter.id, true);
  await expect(updateMyTaskStatus(member, project.id, iterItem.id, iterItem.version, doing.id)).rejects.toMatchObject({
    code: 'conflict',
  });
  expect((await getItem(admin, project.id, iterItem.id)).statusId).toBe(open.id);

  // 3. Workflow transition rules under enforce_transitions = true
  await saveWorkflowRules(admin, project.id, 'task', {
    enforceTransitions: true,
    transitions: [{ fromStatusId: open.id, toStatusId: doing.id }],
  });
  const wfItem = await createItem(admin, project.id, {
    title: '受流转约束的任务',
    scope: { kind: 'backlog' },
    type: 'task',
    statusId: open.id,
    assigneeId: member.userId,
  });

  // Illegal transition: open -> done must reject with 'invalid'
  await expect(updateMyTaskStatus(member, project.id, wfItem.id, wfItem.version, done.id)).rejects.toMatchObject({
    code: 'invalid',
  });
  expect((await getItem(admin, project.id, wfItem.id)).statusId).toBe(open.id);

  // Legal transition: open -> doing succeeds & increments version
  const updated = await updateMyTaskStatus(member, project.id, wfItem.id, wfItem.version, doing.id);
  expect(updated.statusId).toBe(doing.id);
  expect(updated.version).toBe(wfItem.version + 1);

  // Read-only token must get forbidden
  const issued = await issueToken(admin, project.id, {
    name: '只读写入拒绝令牌',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const tokenActor = await authenticateToken(issued.secret);
  await expect(updateMyTaskStatus(tokenActor!, project.id, wfItem.id, updated.version, open.id)).rejects.toMatchObject({
    code: 'forbidden',
  });
});
