import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Actor } from '@/shared/contracts';
import { addProjectMember, bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { db } from '../../src/server/db';
import { authenticateToken, issueToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { archiveItem, createItem, editItem, getItem } from '../../src/server/work-items/commands';
import { setProjectArchived } from '../../src/server/projects/lifecycle';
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
  expect(base.today).toBe(today);
  expect(base.projects.map((p) => p.code)).toEqual(['DEV', 'OPS']);
  expect(base.summary).toEqual({
    pendingCount: 2, // DEV-1, OPS-1
    inProgressCount: 1, // DEV-2
    dueSoonOrOverdueCount: 2, // DEV-1 (overdue), DEV-2 (due in 3 days); OPS-1 is due in 5 days, DEV-5 is completed
    overdueCount: 1, // DEV-1
    dueByDay: [0, 0, 0, 1, 0, 1, 0], // DEV-2 (+3), OPS-1 (+5)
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
    overdueCount: 1, // DEV-1
    dueByDay: [0, 0, 0, 1, 0, 0, 0], // DEV-2 (+3)
  });
});

test('computes_7_day_agenda_counts_alongside_3_day_kpi_and_filters_open_items_by_dueOn', async () => {
  const agd = await setupProject('AGD', '七日日程验证');
  const agdArchProj = await setupProject('AGDARCH', '归档日程项目');
  await addProjectMember(admin, agd.project.id, 'my-tasks-bob');
  await addProjectMember(admin, agdArchProj.project.id, 'my-tasks-bob');

  const today = await pgDateOffset(0);
  const dMinus1 = await pgDateOffset(-1);
  const d3 = await pgDateOffset(3);
  const d4 = await pgDateOffset(4);
  const d6 = await pgDateOffset(6);
  const d7 = await pgDateOffset(7);

  const archivedIter = await saveIteration(admin, agd.project.id, {
    name: '已归档日程迭代',
    startsOn: dMinus1,
    endsOn: d7,
  });

  // 7 open items at -1, 0, 3, 4, 6, 7, and null
  const itemMinus1 = await createItem(admin, agd.project.id, {
    title: '日程逾期项',
    scope: { kind: 'backlog' },
    statusId: agd.open.id,
    assigneeId: peer.userId,
    dueDate: dMinus1,
  });
  const item0 = await createItem(admin, agd.project.id, {
    title: '日程今天项',
    scope: { kind: 'backlog' },
    statusId: agd.doing.id,
    assigneeId: peer.userId,
    dueDate: today,
  });
  const item3 = await createItem(admin, agd.project.id, {
    title: '日程第三天项',
    scope: { kind: 'backlog' },
    statusId: agd.open.id,
    assigneeId: peer.userId,
    dueDate: d3,
  });
  const item4 = await createItem(admin, agd.project.id, {
    title: '日程第四天项',
    scope: { kind: 'backlog' },
    statusId: agd.open.id,
    assigneeId: peer.userId,
    dueDate: d4,
  });
  const item6 = await createItem(admin, agd.project.id, {
    title: '日程第六天项',
    scope: { kind: 'backlog' },
    statusId: agd.open.id,
    assigneeId: peer.userId,
    dueDate: d6,
  });
  const item7 = await createItem(admin, agd.project.id, {
    title: '日程第七天项',
    scope: { kind: 'backlog' },
    statusId: agd.open.id,
    assigneeId: peer.userId,
    dueDate: d7,
  });
  const itemNone = await createItem(admin, agd.project.id, {
    title: '日程无日期项',
    scope: { kind: 'backlog' },
    statusId: agd.open.id,
    assigneeId: peer.userId,
  });

  // Completed & archived noise
  await createItem(admin, agd.project.id, {
    title: '已完成今天干扰项',
    scope: { kind: 'backlog' },
    statusId: agd.done.id,
    assigneeId: peer.userId,
    dueDate: today,
  });
  await createItem(admin, agd.project.id, {
    title: '已完成逾期干扰项',
    scope: { kind: 'backlog' },
    statusId: agd.done.id,
    assigneeId: peer.userId,
    dueDate: dMinus1,
  });
  const archivedItem = await createItem(admin, agd.project.id, {
    title: '已归档工作项干扰',
    scope: { kind: 'backlog' },
    statusId: agd.open.id,
    assigneeId: peer.userId,
    dueDate: today,
  });
  await archiveItem(admin, agd.project.id, archivedItem.id, archivedItem.version);
  await createItem(admin, agd.project.id, {
    title: '已归档迭代干扰',
    scope: { kind: 'iteration', iterationId: archivedIter.id },
    statusId: agd.open.id,
    assigneeId: peer.userId,
    dueDate: d4,
  });
  await setIterationArchived(admin, agd.project.id, archivedIter.id, true);
  await createItem(admin, agdArchProj.project.id, {
    title: '已归档项目干扰',
    scope: { kind: 'backlog' },
    statusId: agdArchProj.open.id,
    assigneeId: peer.userId,
    dueDate: d3,
  });
  await setProjectArchived(admin, agdArchProj.project.id, true);

  const base = await listMyWorkItems(peer);
  expect(base.today).toBe(today);
  expect(base.summary).toEqual({
    pendingCount: 6,
    inProgressCount: 1,
    dueSoonOrOverdueCount: 3, // -1, 0, 3
    overdueCount: 1, // -1
    dueByDay: [1, 0, 0, 1, 1, 0, 1], // 0, 3, 4, 6 -> sum = 4
  });
  expect(base.summary.dueByDay.reduce((sum, n) => sum + n, 0)).toBe(4);
  expect(new Set(base.items.map((item) => item.id))).toEqual(
    new Set([itemMinus1.id, item0.id, item3.id, item4.id, item6.id, item7.id, itemNone.id]),
  );

  // Single-day filter returns only matching open item and does not alter summary
  const day0 = await listMyWorkItems(peer, { dueOn: today });
  expect(day0.items.map((item) => item.id)).toEqual([item0.id]);
  expect(day0.summary).toEqual(base.summary);

  const day7 = await listMyWorkItems(peer, { dueOn: d7 });
  expect(day7.items.map((item) => item.id)).toEqual([item7.id]);
  expect(day7.summary).toEqual(base.summary);

  // dueOn restricts to open (non-completed) items even when category='completed'
  const day0Completed = await listMyWorkItems(peer, { dueOn: today, category: 'completed' });
  expect(day0Completed.items).toEqual([]);
  expect(day0Completed.summary).toEqual(base.summary);

  // Invalid dueOn rejects with DomainError('invalid')
  await expect(listMyWorkItems(peer, { dueOn: '2026-02-30' })).rejects.toMatchObject({ code: 'invalid' });
  await expect(listMyWorkItems(peer, { dueOn: 'not-a-date' })).rejects.toMatchObject({ code: 'invalid' });
  await expect(listMyWorkItems(peer, { dueOn: '' })).rejects.toMatchObject({ code: 'invalid' });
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
