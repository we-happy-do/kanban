import { afterAll, beforeAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { DomainError, type Actor } from '@/shared/contracts';
import { issueToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { createItem, editItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { round2 } from '../../src/server/reporting/interpolation';
import * as workload from '../../src/server/reporting/workload';

let clean: () => Promise<void>;
let adminActor: Extract<Actor, { kind: 'user' }>;

beforeAll(async () => {
  clean = await withTestDatabase();
  adminActor = {
    kind: 'user',
    ...(await bootstrapAdmin({
      login: 'wl-root',
      displayName: '工作区管理员',
      password: 'Workload root password 2026!',
    })),
  };
});

afterAll(async () => {
  await clean?.();
});

async function createActivatedUser(loginName: string, displayName: string): Promise<Extract<Actor, { kind: 'user' }>> {
  const { userId, credential } = await createAccount(adminActor, { login: loginName, displayName });
  const tempSession = await login(loginName, credential);
  await changePassword(tempSession.secret, `Password-${loginName}-2026!`);
  return { kind: 'user', userId };
}

async function expectForbidden(promise: Promise<unknown>) {
  await expect(promise).rejects.toMatchObject({ code: 'forbidden' });
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('forbidden');
  }
}

test('isolates_cross_project_visibility_even_for_workspace_admin', async () => {
  const u1 = await createActivatedUser('wl-u1', '跨项目成员 U1');
  const uZero = await createActivatedUser('wl-zero', '无项目成员');

  const projectA = await createProject(adminActor, {
    code: 'WLA',
    name: '项目 A',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, projectA.id, u1.userId, 'member');

  // Workspace admin is NOT a member of Project B
  const projectB = await createProject(adminActor, {
    code: 'WLB',
    name: '项目 B',
    adminUserId: u1.userId,
  });

  const iterA = await saveIteration(adminActor, projectA.id, {
    name: 'A-四月迭代',
    startsOn: '2026-04-01',
    endsOn: '2026-04-30',
  });
  const iterB = await saveIteration(u1, projectB.id, {
    name: 'B-四月迭代',
    startsOn: '2026-04-01',
    endsOn: '2026-04-30',
  });

  await createItem(adminActor, projectA.id, {
    title: 'A 项任务',
    scope: { kind: 'iteration', iterationId: iterA.id },
    assigneeId: u1.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-10',
    estimateDays: 5,
  });
  await createItem(u1, projectB.id, {
    title: 'B 项任务',
    scope: { kind: 'iteration', iterationId: iterB.id },
    assigneeId: u1.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-17',
    estimateDays: 12,
  });

  // Workspace admin sees ONLY Project A even if requesting Project B explicitly
  const adminResult = await workload.getTeamWorkload(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [projectA.id, projectB.id],
    tz: 'Asia/Shanghai',
    now: new Date('2026-04-15T04:00:00Z'),
  });
  expect(adminResult.visibleProjects.map((p) => p.id)).toContain(projectA.id);
  expect(adminResult.visibleProjects.map((p) => p.id)).not.toContain(projectB.id);
  expect(adminResult.selectedProjectIds).toEqual([projectA.id]);
  expect(adminResult.kpis.totalScheduledDays).toBe(5);
  expect(adminResult.projectBreakdown.map((p) => p.projectId)).toEqual([projectA.id]);

  const adminDrilldownB = await workload.listWorkloadDrilldownItems(adminActor, {
    period: 'month',
    month: '2026-04',
    projectId: projectB.id,
  });
  expect(adminDrilldownB).toEqual([]);

  // U1 sees both Project A and Project B
  const u1Result = await workload.getTeamWorkload(u1, {
    period: 'month',
    month: '2026-04',
    projectIds: [projectA.id, projectB.id],
  });
  expect(u1Result.selectedProjectIds.sort()).toEqual([projectA.id, projectB.id].sort());
  expect(u1Result.kpis.totalScheduledDays).toBe(17);

  // User with zero projects gets valid empty result with zero NaN
  const zeroResult = await workload.getTeamWorkload(uZero, {
    period: 'month',
    month: '2026-04',
  });
  expect(zeroResult.visibleProjects).toEqual([]);
  expect(zeroResult.selectedProjectIds).toEqual([]);
  expect(zeroResult.kpis.teamLoadRate).toBeNull();
  expect(zeroResult.kpis.totalScheduledDays).toBe(0);
  expect(zeroResult.kpis.totalAvailableDays).toBe(0);
  expect(zeroResult.members).toEqual([]);
  expect(Number.isNaN(zeroResult.kpis.totalScheduledDays)).toBe(false);

  // Read-only token is rejected with DomainError('forbidden')
  const issued = await issueToken(adminActor, projectA.id, {
    name: 'wl-ro',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    allowComments: false,
  });
  const tokenActor: Actor = {
    kind: 'token',
    tokenId: issued.id,
    projectId: projectA.id,
    allowComments: false,
    scope: 'read_only',
  };
  await expectForbidden(workload.getTeamWorkload(tokenActor, { period: 'month', month: '2026-04' }));
  await expectForbidden(workload.listWorkloadDrilldownItems(tokenActor, { period: 'month', month: '2026-04' }));
});

test('excludes_undated_backlog_and_archived_iterations_but_includes_dated_backlog', async () => {
  const m = await createActivatedUser('wl-noise-m', '降噪成员');
  const project = await createProject(adminActor, {
    code: 'WLNOISE',
    name: '待办与归档降噪项目',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, project.id, m.userId, 'member');

  const activeIter = await saveIteration(adminActor, project.id, {
    name: '活跃四月迭代',
    startsOn: '2026-04-01',
    endsOn: '2026-04-30',
  });
  const archivedIter = await saveIteration(adminActor, project.id, {
    name: '已归档四月迭代',
    startsOn: '2026-04-01',
    endsOn: '2026-04-30',
  });

  // 1. Undated backlog task (5d) -> MUST be completely excluded
  await createItem(adminActor, project.id, {
    title: '未排期待办任务',
    scope: { kind: 'backlog' },
    assigneeId: m.userId,
    estimateDays: 5,
  });

  // 2. Dated backlog task (dueDate in April, estimateDays: null) -> included in unestimatedCount
  const datedBacklog = await createItem(adminActor, project.id, {
    title: '已排期未估分待办',
    scope: { kind: 'backlog' },
    assigneeId: m.userId,
    dueDate: '2026-04-15',
  });

  // 3. Active iteration undated task (3d) -> included in unscheduledCount & unscheduledDays
  const activeUndated = await createItem(adminActor, project.id, {
    title: '活跃迭代未排期任务',
    scope: { kind: 'iteration', iterationId: activeIter.id },
    assigneeId: m.userId,
    estimateDays: 3,
  });

  // 4. Archived iteration dated task (10d in April) -> MUST be excluded after archiving
  await createItem(adminActor, project.id, {
    title: '归档迭代已排期任务',
    scope: { kind: 'iteration', iterationId: archivedIter.id },
    assigneeId: m.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-17',
    estimateDays: 10,
  });
  await setIterationArchived(adminActor, project.id, archivedIter.id, true);

  const result = await workload.getTeamWorkload(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
  });

  expect(result.alerts.unscheduledCount).toBe(1);
  expect(result.alerts.unscheduledDays).toBe(3);
  expect(result.alerts.unestimatedCount).toBe(1);
  expect(result.kpis.totalScheduledDays).toBe(0);

  const unscheduledDrilldown = await workload.listWorkloadDrilldownItems(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
    alert: 'unscheduled',
  });
  expect(unscheduledDrilldown.map((i) => i.id)).toEqual([activeUndated.id]);

  const unestimatedDrilldown = await workload.listWorkloadDrilldownItems(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
    alert: 'unestimated',
  });
  expect(unestimatedDrilldown.map((i) => i.id)).toEqual([datedBacklog.id]);
});

test('detects_single_week_spike_and_preserves_w1_w5_sum_and_dedup_on_open_filter', async () => {
  const zhou = await createActivatedUser('wl-zhou', '周工程师');
  const dedupUser = await createActivatedUser('wl-dedup', '去重测试成员');

  const project = await createProject(adminActor, {
    code: 'WLSPIKE',
    name: '周撞期与父子去重项目',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, project.id, zhou.userId, 'member');
  await setProjectMembership(adminActor, project.id, dedupUser.userId, 'member');

  const iter = await saveIteration(adminActor, project.id, {
    name: '四五月大迭代',
    startsOn: '2026-04-01',
    endsOn: '2026-05-31',
  });
  const scope = { kind: 'iteration' as const, iterationId: iter.id };

  // Zhou: 18d across April (18 / 21 = 85.7%, healthy), with 6.5d spike in W2 (Apr 6-12)
  await createItem(adminActor, project.id, {
    title: 'W1 任务',
    scope,
    assigneeId: zhou.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-03',
    estimateDays: 2.5,
  });
  const w2Task1 = await createItem(adminActor, project.id, {
    title: 'W2 撞期任务一',
    scope,
    assigneeId: zhou.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-08',
    estimateDays: 3.5,
  });
  const w2Task2 = await createItem(adminActor, project.id, {
    title: 'W2 撞期任务二',
    scope,
    assigneeId: zhou.userId,
    startDate: '2026-04-09',
    dueDate: '2026-04-10',
    estimateDays: 3,
  });
  await createItem(adminActor, project.id, {
    title: 'W3 任务',
    scope,
    assigneeId: zhou.userId,
    startDate: '2026-04-13',
    dueDate: '2026-04-17',
    estimateDays: 4,
  });
  await createItem(adminActor, project.id, {
    title: 'W4 任务',
    scope,
    assigneeId: zhou.userId,
    startDate: '2026-04-20',
    dueDate: '2026-04-24',
    estimateDays: 3,
  });
  await createItem(adminActor, project.id, {
    title: 'W5 任务',
    scope,
    assigneeId: zhou.userId,
    startDate: '2026-04-27',
    dueDate: '2026-04-30',
    estimateDays: 2,
  });

  // Parent requirement (20d, Apr-May) + completed April child C1 (10d) + open May child C2 (10d)
  const statuses = await listStatuses(adminActor, project.id);
  const completedStatus = statuses.find((s) => s.category === 'completed')!;

  const parentReq = await createItem(adminActor, project.id, {
    type: 'requirement',
    title: '跨月父需求',
    scope,
    assigneeId: dedupUser.userId,
    startDate: '2026-04-01',
    dueDate: '2026-05-29',
    estimateDays: 20,
  });
  const child1 = await createItem(adminActor, project.id, {
    type: 'task',
    parentId: parentReq.id,
    title: '四月已完成子任务 C1',
    scope,
    assigneeId: dedupUser.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-17',
    estimateDays: 10,
  });
  await editItem(adminActor, project.id, child1.id, child1.version, {
    statusId: completedStatus.id,
  });
  await createItem(adminActor, project.id, {
    type: 'task',
    parentId: parentReq.id,
    title: '五月未完成子任务 C2',
    scope,
    assigneeId: dedupUser.userId,
    startDate: '2026-05-04',
    dueDate: '2026-05-15',
    estimateDays: 10,
  });

  // Verify Zhou W2 spike & W1-W5 sum parity
  const activeResult = await workload.getTeamWorkload(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
    type: 'all',
    statusScope: 'active',
  });
  const zhouRow = activeResult.members.find((m) => m.assigneeId === zhou.userId)!;
  expect(zhouRow.assignedDays).toBe(18);
  expect(zhouRow.capacityDays).toBe(21);
  expect(zhouRow.status).toBe('healthy');
  expect(round2(zhouRow.weeks.reduce((sum, w) => sum + w.assignedDays, 0))).toBe(18);

  const w2Column = activeResult.weekColumns.find((c) => c.clippedStart === '2026-04-06')!;
  expect(w2Column.index).toBe(2);
  const w2Cell = zhouRow.weeks.find((w) => w.weekIndex === w2Column.index)!;
  expect(w2Cell.assignedDays).toBe(6.5);
  expect(w2Cell.status).toBe('overloaded');

  const w2Drilldown = await workload.listWorkloadDrilldownItems(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
    member: zhou.userId,
    weekIndex: w2Column.index,
  });
  expect(w2Drilldown.map((i) => i.id).sort()).toEqual([w2Task1.id, w2Task2.id].sort());
  expect(round2(w2Drilldown.reduce((sum, i) => sum + i.periodDays, 0))).toBe(6.5);

  // Active filter: dedupUser has 10d from C1 (parent suppressed)
  const dedupActiveRow = activeResult.members.find((m) => m.assigneeId === dedupUser.userId)!;
  expect(dedupActiveRow.assignedDays).toBe(10);

  // Open filter: dedupUser MUST have 0d (NOT 10d — parent stays suppressed)
  const openResult = await workload.getTeamWorkload(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
    type: 'all',
    statusScope: 'open',
  });
  const dedupOpenRow = openResult.members.find((m) => m.assigneeId === dedupUser.userId)!;
  expect(dedupOpenRow.assignedDays).toBe(0);
});

test('sorts_overloaded_top_exempts_unassigned_and_exited_and_computes_team_demand', async () => {
  const mOverHigh = await createActivatedUser('wl-oh', '高超标成员');
  const mOverLow = await createActivatedUser('wl-ol', '轻超标成员');
  const mHealthy = await createActivatedUser('wl-ok', '健康成员');
  const mAvail = await createActivatedUser('wl-av', '空闲成员');
  const mExited = await createActivatedUser('wl-ex', '已退出成员');

  const project = await createProject(adminActor, {
    code: 'WLSORT',
    name: '排序与豁免测试项目',
    adminUserId: adminActor.userId,
  });
  for (const user of [mOverHigh, mOverLow, mHealthy, mAvail, mExited]) {
    await setProjectMembership(adminActor, project.id, user.userId, 'member');
  }

  const iter = await saveIteration(adminActor, project.id, {
    name: '四月排期迭代',
    startsOn: '2026-04-01',
    endsOn: '2026-04-30',
  });
  const scope = { kind: 'iteration' as const, iterationId: iter.id };

  await createItem(adminActor, project.id, {
    title: '高超标任务',
    scope,
    assigneeId: mOverHigh.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-30',
    estimateDays: 26,
  });
  await createItem(adminActor, project.id, {
    title: '轻超标任务',
    scope,
    assigneeId: mOverLow.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-30',
    estimateDays: 22,
  });
  await createItem(adminActor, project.id, {
    title: '健康任务',
    scope,
    assigneeId: mHealthy.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-30',
    estimateDays: 18,
  });
  await createItem(adminActor, project.id, {
    title: '空闲任务',
    scope,
    assigneeId: mAvail.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-30',
    estimateDays: 5,
  });
  await createItem(adminActor, project.id, {
    title: '已退出成员任务',
    scope,
    assigneeId: mExited.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-30',
    estimateDays: 25,
  });
  await createItem(adminActor, project.id, {
    title: '未分配任务',
    scope,
    assigneeId: null,
    startDate: '2026-04-06',
    dueDate: '2026-04-10',
    estimateDays: 4,
  });

  // Remove mExited from project
  await setProjectMembership(adminActor, project.id, mExited.userId, null);

  const result = await workload.getTeamWorkload(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
  });

  // Overloaded active members ranked first by loadRate desc, exited & unassigned at bottom
  expect(result.members.map((m) => m.assigneeId)).toEqual([
    mOverHigh.userId,
    mOverLow.userId,
    mHealthy.userId,
    mAvail.userId,
    adminActor.userId,
    mExited.userId,
    null,
  ]);

  const exitedRow = result.members.find((m) => m.assigneeId === mExited.userId)!;
  expect(exitedRow).toMatchObject({
    active: false,
    assignedDays: 25,
    capacityDays: null,
    loadRate: null,
    status: null,
  });

  const unassignedRow = result.members.find((m) => m.assigneeId === null)!;
  expect(unassignedRow).toMatchObject({
    active: false,
    assignedDays: 4,
    capacityDays: null,
    loadRate: null,
    status: null,
  });

  // KPIs: overloadedCount excludes exited & unassigned; totalScheduledDays & teamLoadRate include unassignedDays
  expect(result.kpis.overloadedCount).toBe(2);
  expect(result.kpis.unassignedDays).toBe(4);
  expect(result.kpis.totalScheduledDays).toBe(100);
  expect(result.kpis.activeMemberCount).toBe(5);
  expect(result.kpis.totalAvailableDays).toBe(105);
  expect(result.kpis.teamLoadRate).toBeCloseTo(100 / 105, 6);

  // onlyOverloaded: true excludes exited & unassigned
  const overloadedOnly = await workload.getTeamWorkload(adminActor, {
    period: 'month',
    month: '2026-04',
    projectIds: [project.id],
    onlyOverloaded: true,
  });
  expect(overloadedOnly.members.map((m) => m.assigneeId)).toEqual([mOverHigh.userId, mOverLow.userId]);
  expect(overloadedOnly.kpis.overloadedCount).toBe(2);
});
