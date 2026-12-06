import { afterAll, beforeAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';
import { archiveItem, createItem, editItem, moveItems } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { db } from '../../src/server/db';

let clean: () => Promise<void>;
let actor: { kind: 'user'; userId: string };
let analytics: typeof import('../../src/server/reporting/analytics');
let memberStats: typeof import('../../src/server/reporting/members');

const backlog = { kind: 'backlog' } as const;

beforeAll(async () => {
  clean = await withTestDatabase();
  actor = {
    kind: 'user',
    ...(await bootstrapAdmin({ login: 'root', displayName: '管理者', password: 'Analytics test password 2026!' })),
  };
  analytics = await import('../../src/server/reporting/analytics');
  memberStats = await import('../../src/server/reporting/members');
});

afterAll(async () => {
  await clean?.();
});

async function setupProject(code: string, startsOn = '2026-04-01', endsOn = '2026-04-30') {
  const { id: projectId } = await createProject(actor, { code, name: `项目-${code}`, adminUserId: actor.userId });
  const { id: iterationId } = await saveIteration(actor, projectId, {
    name: `迭代-${code}`,
    startsOn,
    endsOn,
  });
  const statuses = await listStatuses(actor, projectId);
  const unstarted = statuses.find((s) => s.category === 'unstarted')!;
  const started = statuses.find((s) => s.category === 'started')!;
  const completed = statuses.find((s) => s.category === 'completed')!;
  return {
    projectId,
    iterationId,
    scope: { kind: 'iteration', iterationId } as const,
    unstarted,
    started,
    completed,
  };
}

async function setEventTime(itemId: string, kind: string, iso: string, occurrence = 1) {
  await db.query(
    `with target as (
      select id from work_item_events
      where item_id = $1 and kind = $2
      order by occurred_at asc, id asc
      offset $3 limit 1
    )
    update work_item_events set occurred_at = $4::timestamptz
    where id in (select id from target)`,
    [itemId, kind, occurrence - 1, iso],
  );
}

test('iteration_period_includes_slipped_and_unscheduled_items_at_full_days', async () => {
  const { projectId, iterationId, scope } = await setupProject('ITERFULL', '2026-04-01', '2026-04-30');

  const slipped = await createItem(actor, projectId, {
    title: '延期任务',
    scope,
    assigneeId: actor.userId,
    dueDate: '2026-05-05',
    estimateDays: 4,
  });
  const unscheduled = await createItem(actor, projectId, {
    title: '未排期任务',
    scope,
    assigneeId: actor.userId,
    estimateDays: 3,
  });
  const inRange = await createItem(actor, projectId, {
    title: '迭代内任务',
    scope,
    assigneeId: actor.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-10',
    estimateDays: 2,
  });

  for (const item of [slipped, unscheduled, inRange]) {
    await setEventTime(item.id, 'created', '2026-04-01T02:00:00Z');
  }

  const now = new Date('2026-04-15T04:00:00Z');
  const report = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'task',
    tz: 'Asia/Shanghai',
    now,
  });

  const legacy = await memberStats.getIterationMemberStats(actor, projectId, iterationId, 'task');
  const legacyTotalDays = legacy.members.reduce((sum, m) => sum + m.estimateDays.total, 0);

  expect(report.kpis.plannedDays).toBe(9);
  expect(legacyTotalDays).toBe(9);
  expect(report.effectiveUnit).toBe('days');
  expect(report.autoFallbackToCount).toBe(false);
  expect(report.kpis.previousDeliveredDays).toBeNull();

  const apr15 = report.burndown.find((p) => p.date === '2026-04-15');
  expect(apr15?.totalDays).toBe(9);
  expect(apr15?.remainingDays).toBe(9);
});

test('month_and_week_periods_interpolate_and_scope_alerts_without_suppressed_parents', async () => {
  const { projectId, iterationId, scope } = await setupProject('MONALRT', '2026-04-01', '2026-06-30');

  const parentReq = await createItem(actor, projectId, {
    title: '父需求',
    type: 'requirement',
    scope,
    assigneeId: actor.userId,
    estimateDays: 10,
  });
  const childAprEst = await createItem(actor, projectId, {
    title: '四月子任务（有估分）',
    type: 'task',
    scope,
    parentId: parentReq.id,
    assigneeId: actor.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-10',
    estimateDays: 3,
  });
  const childAprNoEst = await createItem(actor, projectId, {
    title: '四月子任务（无估分）',
    type: 'task',
    scope,
    parentId: parentReq.id,
    assigneeId: actor.userId,
    startDate: '2026-04-13',
    dueDate: '2026-04-17',
  });
  const juneNoEst = await createItem(actor, projectId, {
    title: '六月远期任务（无估分）',
    type: 'task',
    scope,
    assigneeId: actor.userId,
    startDate: '2026-06-01',
    dueDate: '2026-06-05',
  });
  const standaloneUnscheduled = await createItem(actor, projectId, {
    title: '独立未排期任务',
    type: 'task',
    scope,
    assigneeId: actor.userId,
    estimateDays: 2,
  });

  const now = new Date('2026-04-15T04:00:00Z');
  const aprilReport = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'month',
    month: '2026-04',
    type: 'all',
    tz: 'Asia/Shanghai',
    now,
  });

  expect(aprilReport.kpis.plannedDays).toBe(3);
  expect(aprilReport.alerts.unestimatedCount).toBe(1);
  expect(aprilReport.alerts.unscheduledCount).toBe(1);
  expect(aprilReport.alerts.unscheduledDays).toBe(2);

  // Drilldown alerts exclude suppressed parent and June task
  const unestimatedDrill = await analytics.listAnalyticsDrilldownItems(actor, projectId, iterationId, {
    period: 'month',
    month: '2026-04',
    type: 'all',
    filter: 'unestimated',
    tz: 'Asia/Shanghai',
    now,
  });
  expect(unestimatedDrill.items.map((i) => i.id)).toEqual([childAprNoEst.id]);

  const unscheduledDrill = await analytics.listAnalyticsDrilldownItems(actor, projectId, iterationId, {
    period: 'month',
    month: '2026-04',
    type: 'all',
    filter: 'unscheduled',
    tz: 'Asia/Shanghai',
    now,
  });
  expect(unscheduledDrill.items.map((i) => i.id)).toEqual([standaloneUnscheduled.id]);

  // Verify week period interpolates childAprEst (Mon Apr 6 - Fri Apr 10)
  const weekReport = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'week',
    week: '2026-04-08', // Wed -> normalizes to Mon 2026-04-06
    type: 'all',
    tz: 'Asia/Shanghai',
    now,
  });
  expect(weekReport.range.startDate).toBe('2026-04-06');
  expect(weekReport.range.endDate).toBe('2026-04-12');
  expect(weekReport.kpis.plannedDays).toBe(3);
  expect(weekReport.alerts.unestimatedCount).toBe(0);
  expect(juneNoEst.id).toBeTruthy();
  expect(childAprEst.id).toBeTruthy();
});

test('burndown_replays_events_with_weekday_ideal_line_and_future_nulls', async () => {
  // 10-day iteration: Mon 2026-04-06 to Wed 2026-04-15 (includes weekend Apr 11-12)
  const { projectId, iterationId, scope, completed } = await setupProject('BURNDN', '2026-04-06', '2026-04-15');

  let t1 = await createItem(actor, projectId, { title: '任务1', scope, estimateDays: 4 });
  const t2 = await createItem(actor, projectId, { title: '任务2', scope, estimateDays: 3 });
  const t3 = await createItem(actor, projectId, { title: '任务3', scope, estimateDays: 2 });

  // All 3 created on Apr 6
  await setEventTime(t1.id, 'created', '2026-04-06T02:00:00Z');
  await setEventTime(t2.id, 'created', '2026-04-06T02:05:00Z');
  await setEventTime(t3.id, 'created', '2026-04-06T02:10:00Z');

  // t1 completed on Apr 8
  t1 = await editItem(actor, projectId, t1.id, t1.version, { statusId: completed.id });
  await setEventTime(t1.id, 'status', '2026-04-08T06:00:00Z');

  // t2 moved out to backlog on Apr 9
  await moveItems(actor, projectId, { ids: [t2.id], source: scope, target: backlog });
  await setEventTime(t2.id, 'moved', '2026-04-09T06:00:00Z');

  // t3 archived on Apr 10
  await archiveItem(actor, projectId, t3.id, t3.version);
  await setEventTime(t3.id, 'archived', '2026-04-10T06:00:00Z');

  // Now is mid-iteration: Fri 2026-04-10 18:00 Asia/Shanghai
  const now = new Date('2026-04-10T10:00:00Z');
  const report = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'task',
    tz: 'Asia/Shanghai',
    now,
  });

  expect(report.burndown).toHaveLength(10);

  const byDate = new Map(report.burndown.map((p) => [p.date, p]));

  // Apr 6: 3 items, 9 days total, 0 completed
  expect(byDate.get('2026-04-06')).toMatchObject({
    totalDays: 9,
    completedDays: 0,
    remainingDays: 9,
    totalCount: 3,
    completedCount: 0,
    remainingCount: 3,
  });

  // Apr 8: t1 completed (4d)
  expect(byDate.get('2026-04-08')).toMatchObject({
    totalDays: 9,
    completedDays: 4,
    remainingDays: 5,
    totalCount: 3,
    completedCount: 1,
    remainingCount: 2,
  });

  // Apr 9: t2 moved out (-3d)
  expect(byDate.get('2026-04-09')).toMatchObject({
    totalDays: 6,
    completedDays: 4,
    remainingDays: 2,
    totalCount: 2,
    completedCount: 1,
    remainingCount: 1,
  });

  // Apr 10: t3 archived (-2d)
  expect(byDate.get('2026-04-10')).toMatchObject({
    totalDays: 4,
    completedDays: 4,
    remainingDays: 0,
    totalCount: 1,
    completedCount: 1,
    remainingCount: 0,
  });

  // Future dates (> 2026-04-10) have null actuals
  for (const futureDate of ['2026-04-11', '2026-04-12', '2026-04-13', '2026-04-14', '2026-04-15']) {
    const pt = byDate.get(futureDate)!;
    expect(pt.remainingDays).toBeNull();
    expect(pt.totalDays).toBeNull();
    expect(pt.completedDays).toBeNull();
    expect(pt.remainingCount).toBeNull();
    expect(pt.totalCount).toBeNull();
    expect(pt.completedCount).toBeNull();
  }

  // Weekend days keep ideal line flat (Sat Apr 11 & Sun Apr 12 equal Fri Apr 10)
  expect(byDate.get('2026-04-11')!.idealDays).toBe(byDate.get('2026-04-10')!.idealDays);
  expect(byDate.get('2026-04-12')!.idealDays).toBe(byDate.get('2026-04-10')!.idealDays);
  expect(byDate.get('2026-04-15')!.idealDays).toBe(0);
  expect(byDate.get('2026-04-15')!.idealCount).toBe(0);

  // Invariant: remaining + completed === total on every observed day
  for (const pt of report.burndown) {
    if (pt.totalDays !== null) {
      expect(Math.round((pt.remainingDays! + pt.completedDays!) * 100) / 100).toBe(pt.totalDays);
      expect(pt.remainingCount! + pt.completedCount!).toBe(pt.totalCount);
    }
  }
});

test('delivered_days_uses_full_estimate_and_reconciles_end_of_period_reopen', async () => {
  const { projectId, iterationId, scope, unstarted, completed } = await setupProject(
    'DELIVR',
    '2026-03-15',
    '2026-04-30',
  );

  // Overdue task (dueDate 2026-03-31, 5d) completed on 2026-04-02
  let overdueTask = await createItem(actor, projectId, {
    title: '逾期后四月完成',
    scope,
    assigneeId: actor.userId,
    dueDate: '2026-03-31',
    estimateDays: 5,
  });
  await setEventTime(overdueTask.id, 'created', '2026-03-20T02:00:00Z');
  overdueTask = await editItem(actor, projectId, overdueTask.id, overdueTask.version, { statusId: completed.id });
  await setEventTime(overdueTask.id, 'status', '2026-04-02T04:00:00Z', 1);

  // Reopened task (3d) completed Apr 5 then reopened Apr 6
  let reopenedTask = await createItem(actor, projectId, {
    title: '完成后重开',
    scope,
    assigneeId: actor.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-10',
    estimateDays: 3,
  });
  await setEventTime(reopenedTask.id, 'created', '2026-04-01T02:00:00Z');
  reopenedTask = await editItem(actor, projectId, reopenedTask.id, reopenedTask.version, { statusId: completed.id });
  await setEventTime(reopenedTask.id, 'status', '2026-04-05T04:00:00Z', 1);
  reopenedTask = await editItem(actor, projectId, reopenedTask.id, reopenedTask.version, { statusId: unstarted.id });
  await setEventTime(reopenedTask.id, 'status', '2026-04-06T04:00:00Z', 2);

  const now = new Date('2026-04-30T10:00:00Z');

  const aprilReport = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'month',
    month: '2026-04',
    type: 'task',
    tz: 'Asia/Shanghai',
    now,
  });
  expect(aprilReport.kpis.deliveredDays).toBe(5);
  expect(aprilReport.kpis.deliveredCount).toBe(1);
  expect(aprilReport.kpis.previousDeliveredDays).toBe(0);

  const iterReport = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'task',
    tz: 'Asia/Shanghai',
    now,
  });
  expect(iterReport.kpis.deliveredDays).toBe(5);
  expect(iterReport.kpis.previousDeliveredDays).toBeNull();
  expect(iterReport.kpis.previousDeliveredCount).toBeNull();
});

test('exempts_exited_members_and_unassigned_from_overload', async () => {
  const { projectId, iterationId, scope } = await setupProject('EXEMPT', '2026-04-01', '2026-04-30');

  const departed = await createAccount(actor, { login: 'departed_an', displayName: '已退出成员' });
  await setProjectMembership(actor, projectId, departed.userId, 'member');

  // Assign heavy workload (30d > 21d) to departed member, unassigned, and active actor
  await createItem(actor, projectId, {
    title: '离职成员重任务',
    scope,
    assigneeId: departed.userId,
    estimateDays: 30,
  });
  await createItem(actor, projectId, {
    title: '未分配重任务',
    scope,
    assigneeId: null,
    estimateDays: 30,
  });
  await createItem(actor, projectId, {
    title: '在职成员重任务',
    scope,
    assigneeId: actor.userId,
    estimateDays: 25,
  });

  // Remove departed from project
  await setProjectMembership(actor, projectId, departed.userId, null);

  const report = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'task',
    tz: 'Asia/Shanghai',
    now: new Date('2026-04-15T04:00:00Z'),
  });

  const departedRow = report.members.find((m) => m.assigneeId === departed.userId);
  const unassignedRow = report.members.find((m) => m.assigneeId === null);
  const activeRow = report.members.find((m) => m.assigneeId === actor.userId);

  expect(departedRow).toMatchObject({
    active: false,
    assignedDays: 30,
    capacityDays: null,
    loadRate: null,
    status: null,
  });
  expect(unassignedRow).toMatchObject({
    assigneeId: null,
    assignedDays: 30,
    capacityDays: null,
    loadRate: null,
    status: null,
  });
  expect(activeRow).toMatchObject({
    active: true,
    assignedDays: 25,
    capacityDays: 21,
    status: 'overloaded',
  });
  expect(activeRow!.loadRate).toBeCloseTo(25 / 21, 4);

  // Ordering: active first, then exited, then unassigned last
  expect(report.members.map((m) => m.assigneeId)).toEqual([actor.userId, departed.userId, null]);
});

test('parent_with_only_archived_or_other_iteration_children_is_not_suppressed', async () => {
  const { projectId, iterationId, scope } = await setupProject('PARNSP', '2026-04-01', '2026-04-30');
  const { id: otherIterId } = await saveIteration(actor, projectId, {
    name: '其他迭代',
    startsOn: '2026-05-01',
    endsOn: '2026-05-31',
  });

  const parentReq = await createItem(actor, projectId, {
    title: '未被抑制父需求',
    type: 'requirement',
    scope,
    assigneeId: actor.userId,
    startDate: '2026-04-01',
    dueDate: '2026-04-10',
    estimateDays: 6,
  });
  const archivedChild = await createItem(actor, projectId, {
    title: '归档子任务',
    type: 'task',
    scope,
    parentId: parentReq.id,
    estimateDays: 2,
  });
  await archiveItem(actor, projectId, archivedChild.id, archivedChild.version);

  await createItem(actor, projectId, {
    title: '其他迭代子任务',
    type: 'task',
    scope: { kind: 'iteration', iterationId: otherIterId },
    parentId: parentReq.id,
    estimateDays: 4,
  });

  const report = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'all',
    tz: 'Asia/Shanghai',
    now: new Date('2026-04-15T04:00:00Z'),
  });

  expect(report.kpis.plannedDays).toBe(6);
  expect(report.kpis.totalCount).toBe(1);
});

test('empty_iteration_and_unestimated_auto_fallback_have_no_nan_or_infinity', async () => {
  const { projectId, iterationId, scope, started, completed } = await setupProject(
    'EMPTYF',
    '2026-04-01',
    '2026-04-10',
  );

  const emptyReport = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'task',
    tz: 'Asia/Shanghai',
    now: new Date('2026-04-05T04:00:00Z'),
  });

  expect(emptyReport.effectiveUnit).toBe('count');
  expect(emptyReport.autoFallbackToCount).toBe(true);
  expect(emptyReport.kpis.plannedDays).toBe(0);
  expect(emptyReport.kpis.completionRateDays).toBeNull();
  expect(emptyReport.kpis.completionRateCount).toBeNull();
  expect(JSON.stringify(emptyReport)).not.toMatch(/NaN|Infinity/);

  // Add unestimated tasks across all 4 mutually exclusive status slices
  await createItem(actor, projectId, { title: '已完成', scope, statusId: completed.id, priority: 'high' });
  await createItem(actor, projectId, {
    title: '进行中正常',
    scope,
    statusId: started.id,
    dueDate: '2026-04-10',
    priority: 'urgent',
  });
  await createItem(actor, projectId, {
    title: '未开始正常',
    scope,
    dueDate: '2026-04-10',
    priority: 'normal',
  });
  await createItem(actor, projectId, {
    title: '进行中已逾期',
    scope,
    statusId: started.id,
    dueDate: '2026-04-03',
    priority: 'low',
  });

  const populated = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'task',
    tz: 'Asia/Shanghai',
    now: new Date('2026-04-05T04:00:00Z'),
  });

  expect(populated.effectiveUnit).toBe('count');
  expect(populated.autoFallbackToCount).toBe(true);
  expect(populated.statusBreakdown.map((s) => [s.key, s.count])).toEqual([
    ['completed', 1],
    ['started', 1],
    ['unstarted', 1],
    ['overdue', 1],
  ]);
  expect(populated.typeBreakdown.mode).toBe('priority');
  expect(populated.typeBreakdown.slices.map((s) => [s.key, s.count])).toEqual([
    ['urgent', 1],
    ['high', 1],
    ['normal', 1],
    ['low', 1],
  ]);

  // Explicit unit override is respected
  const explicitDays = await analytics.getIterationAnalytics(actor, projectId, iterationId, {
    period: 'iteration',
    type: 'task',
    unit: 'days',
    tz: 'Asia/Shanghai',
    now: new Date('2026-04-05T04:00:00Z'),
  });
  expect(explicitDays.effectiveUnit).toBe('days');
  expect(explicitDays.autoFallbackToCount).toBe(false);
});
