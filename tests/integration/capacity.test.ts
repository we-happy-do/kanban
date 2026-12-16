import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { db } from '../../src/server/db';
import { bootstrapAdmin, createAccount, disableAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { DomainError, type Actor } from '@/shared/contracts';
import { issueToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { saveIteration } from '../../src/server/work-items/settings';
import * as analytics from '../../src/server/reporting/analytics';
import * as capacity from '../../src/server/reporting/capacity';

let clean: () => Promise<void>;
let adminActor: Extract<Actor, { kind: 'user' }>;

beforeAll(async () => {
  clean = await withTestDatabase();
  adminActor = {
    kind: 'user',
    ...(await bootstrapAdmin({
      login: 'cap-root',
      displayName: '工作区管理员',
      password: 'Capacity root password 2026!',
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

test('resolves_three_tier_capacity_and_updates_iteration_analytics', async () => {
  const m1 = await createActivatedUser('cap-m1', '成员 M1');
  const m2 = await createActivatedUser('cap-m2', '成员 M2');

  const project = await createProject(adminActor, {
    code: 'CAPTIER',
    name: '容量三级覆盖项目',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, project.id, m1.userId, 'member');
  await setProjectMembership(adminActor, project.id, m2.userId, 'member');

  const iteration = await saveIteration(adminActor, project.id, {
    name: '十月迭代',
    startsOn: '2026-10-01',
    endsOn: '2026-10-31',
  });
  const scope = { kind: 'iteration' as const, iterationId: iteration.id };

  await createItem(adminActor, project.id, {
    title: 'M1 十月任务',
    scope,
    assigneeId: m1.userId,
    startDate: '2026-10-12',
    dueDate: '2026-10-16',
    estimateDays: 1,
  });
  await createItem(adminActor, project.id, {
    title: 'M2 十月任务',
    scope,
    assigneeId: m2.userId,
    startDate: '2026-10-12',
    dueDate: '2026-10-16',
    estimateDays: 10,
  });

  // 1. Default 21 / 5
  const initialSnapshot = await capacity.getMonthCapacitySnapshot(adminActor, '2026-10', [m1.userId, m2.userId]);
  expect(initialSnapshot.defaults).toEqual({ defaultMonthlyCapacity: 21, defaultWeeklyCapacity: 5 });
  expect(initialSnapshot.monthOverride).toBeNull();
  expect(initialSnapshot.effectiveCompanyDays).toBe(21);
  expect(initialSnapshot.memberOverrides).toEqual({});

  const initialReport = await analytics.getIterationAnalytics(adminActor, project.id, iteration.id, {
    period: 'month',
    month: '2026-10',
    type: 'task',
    tz: 'Asia/Shanghai',
    now: new Date('2026-10-15T04:00:00Z'),
  });
  expect(initialReport.benchmarkCapacityDays).toBe(21);
  expect(initialReport.members.find((m) => m.assigneeId === m1.userId)).toMatchObject({
    capacityDays: 21,
    status: 'available',
  });
  expect(initialReport.members.find((m) => m.assigneeId === m2.userId)).toMatchObject({
    capacityDays: 21,
    status: 'available',
  });

  // 2. Workspace admin sets 2026-10 company override to 18 and M1 override to 0 (全月休假)
  const monthOv = await capacity.upsertWorkspaceMonthCapacity(adminActor, { month: '2026-10', workingDays: 18 });
  expect(monthOv).toEqual({ month: '2026-10', workingDays: 18 });

  const memberOv = await capacity.upsertMemberMonthCapacity(adminActor, {
    userId: m1.userId,
    month: '2026-10',
    availableDays: 0,
    note: '全月休假',
  });
  expect(memberOv).toEqual({ userId: m1.userId, month: '2026-10', availableDays: 0, note: '全月休假' });

  const overriddenReport = await analytics.getIterationAnalytics(adminActor, project.id, iteration.id, {
    period: 'month',
    month: '2026-10',
    type: 'task',
    tz: 'Asia/Shanghai',
    now: new Date('2026-10-15T04:00:00Z'),
  });
  expect(overriddenReport.benchmarkCapacityDays).toBe(18);
  expect(overriddenReport.members.find((m) => m.assigneeId === m2.userId)).toMatchObject({
    capacityDays: 18,
    status: 'available',
  });
  expect(overriddenReport.members.find((m) => m.assigneeId === m1.userId)).toMatchObject({
    assignedDays: 1,
    capacityDays: 0,
    loadRate: null,
    status: 'overloaded',
  });

  // 3. Resetting overrides restores 21
  expect(await capacity.upsertWorkspaceMonthCapacity(adminActor, { month: '2026-10', workingDays: null })).toBeNull();
  expect(
    await capacity.upsertMemberMonthCapacity(adminActor, {
      userId: m1.userId,
      month: '2026-10',
      availableDays: null,
    }),
  ).toBeNull();

  const restoredReport = await analytics.getIterationAnalytics(adminActor, project.id, iteration.id, {
    period: 'month',
    month: '2026-10',
    type: 'task',
    tz: 'Asia/Shanghai',
    now: new Date('2026-10-15T04:00:00Z'),
  });
  expect(restoredReport.benchmarkCapacityDays).toBe(21);
  expect(restoredReport.members.find((m) => m.assigneeId === m1.userId)).toMatchObject({
    capacityDays: 21,
    status: 'available',
  });
  expect(restoredReport.members.find((m) => m.assigneeId === m2.userId)).toMatchObject({
    capacityDays: 21,
    status: 'available',
  });
});

test('enforces_capacity_mutation_permissions', async () => {
  const projAAdmin = await createActivatedUser('cap-pa-admin', '项目 A 管理员');
  const memberA = await createActivatedUser('cap-mem-a', '项目 A 成员');
  const memberB = await createActivatedUser('cap-mem-b', '项目 B 成员');
  const regularMember = await createActivatedUser('cap-reg', '普通成员');

  const projectA = await createProject(adminActor, {
    code: 'CAPPA',
    name: '项目 A',
    adminUserId: adminActor.userId,
  });
  const projectB = await createProject(adminActor, {
    code: 'CAPPB',
    name: '项目 B',
    adminUserId: adminActor.userId,
  });

  await setProjectMembership(adminActor, projectA.id, projAAdmin.userId, 'admin');
  await setProjectMembership(adminActor, projectA.id, memberA.userId, 'member');
  await setProjectMembership(adminActor, projectA.id, regularMember.userId, 'member');
  await setProjectMembership(adminActor, projectB.id, memberB.userId, 'member');

  const issued = await issueToken(adminActor, projectA.id, {
    name: 'CAP read token',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const tokenActor: Actor = {
    kind: 'token',
    tokenId: issued.id,
    projectId: projectA.id,
    allowComments: false,
    scope: 'read_only',
  };

  // Workspace admin can update defaults (22 / 5), month override (18), and any active account's member override
  const updatedDefaults = await capacity.updateWorkspaceCapacityDefaults(adminActor, {
    defaultMonthlyCapacity: 22,
    defaultWeeklyCapacity: 5,
  });
  expect(updatedDefaults).toEqual({ defaultMonthlyCapacity: 22, defaultWeeklyCapacity: 5 });

  expect(await capacity.upsertWorkspaceMonthCapacity(adminActor, { month: '2026-11', workingDays: 18 })).toEqual({
    month: '2026-11',
    workingDays: 18,
  });
  expect(
    await capacity.upsertMemberMonthCapacity(adminActor, {
      userId: memberB.userId,
      month: '2026-11',
      availableDays: 16,
      note: '年假两天',
    }),
  ).toEqual({
    userId: memberB.userId,
    month: '2026-11',
    availableDays: 16,
    note: '年假两天',
  });

  // Project A admin: forbidden on workspace defaults & month override
  await expectForbidden(
    capacity.updateWorkspaceCapacityDefaults(projAAdmin, {
      defaultMonthlyCapacity: 20,
      defaultWeeklyCapacity: 5,
    }),
  );
  await expectForbidden(
    capacity.upsertWorkspaceMonthCapacity(projAAdmin, {
      month: '2026-11',
      workingDays: 19,
    }),
  );

  // Project A admin: succeeds on project A member
  expect(
    await capacity.upsertMemberMonthCapacity(projAAdmin, {
      userId: memberA.userId,
      month: '2026-11',
      availableDays: 15,
      note: '培训 3 天',
    }),
  ).toEqual({
    userId: memberA.userId,
    month: '2026-11',
    availableDays: 15,
    note: '培训 3 天',
  });

  // Project A admin: forbidden on member who is ONLY in project B
  await expectForbidden(
    capacity.upsertMemberMonthCapacity(projAAdmin, {
      userId: memberB.userId,
      month: '2026-11',
      availableDays: 10,
      note: '跨项目越权',
    }),
  );

  // Snapshot permission flags for project A admin
  const paSnapshot = await capacity.getMonthCapacitySnapshot(projAAdmin, '2026-11', [memberA.userId, memberB.userId]);
  expect(paSnapshot.canEditWorkspace).toBe(false);
  expect(paSnapshot.editableMemberIds).toEqual([memberA.userId]);

  // After project A admin exits project A, forbidden for project A member too
  await setProjectMembership(adminActor, projectA.id, projAAdmin.userId, null);
  await expectForbidden(
    capacity.upsertMemberMonthCapacity(projAAdmin, {
      userId: memberA.userId,
      month: '2026-11',
      availableDays: 12,
    }),
  );

  // Regular member: forbidden on all capacity mutations
  await expectForbidden(
    capacity.updateWorkspaceCapacityDefaults(regularMember, {
      defaultMonthlyCapacity: 20,
      defaultWeeklyCapacity: 4,
    }),
  );
  await expectForbidden(
    capacity.upsertWorkspaceMonthCapacity(regularMember, {
      month: '2026-11',
      workingDays: 19,
    }),
  );
  await expectForbidden(
    capacity.upsertMemberMonthCapacity(regularMember, {
      userId: memberA.userId,
      month: '2026-11',
      availableDays: 14,
    }),
  );

  // Read-only token: forbidden on all capacity mutations
  await expectForbidden(
    capacity.updateWorkspaceCapacityDefaults(tokenActor, {
      defaultMonthlyCapacity: 20,
      defaultWeeklyCapacity: 4,
    }),
  );
  await expectForbidden(
    capacity.upsertWorkspaceMonthCapacity(tokenActor, {
      month: '2026-11',
      workingDays: 19,
    }),
  );
  await expectForbidden(
    capacity.upsertMemberMonthCapacity(tokenActor, {
      userId: memberA.userId,
      month: '2026-11',
      availableDays: 14,
    }),
  );
});

test('rolls_back_save_capacity_config_atomically_on_mid_batch_failure', async () => {
  const mOk = await createActivatedUser('cap-atom-ok', '原子性有效成员');
  const mDisabled = await createActivatedUser('cap-atom-off', '原子性停用成员');
  await disableAccount(adminActor, mDisabled.userId);

  const before = await capacity.getMonthCapacitySnapshot(adminActor, '2026-12', [mOk.userId, mDisabled.userId]);
  expect(before.monthOverride).toBeNull();
  expect(before.memberOverrides).toEqual({});

  await expect(
    capacity.saveCapacityConfig(adminActor, {
      month: '2026-12',
      defaults: { defaultMonthlyCapacity: 19, defaultWeeklyCapacity: 4.5 },
      monthOverride: { workingDays: 17 },
      memberOverrides: [
        { userId: mOk.userId, availableDays: 12, note: '半月休假' },
        { userId: mDisabled.userId, availableDays: 10, note: '已停用成员' },
      ],
    }),
  ).rejects.toMatchObject({ code: 'not_found' });

  const afterFailure = await capacity.getMonthCapacitySnapshot(adminActor, '2026-12', [mOk.userId, mDisabled.userId]);
  expect(afterFailure.defaults).toEqual(before.defaults);
  expect(afterFailure.monthOverride).toBeNull();
  expect(afterFailure.memberOverrides).toEqual({});

  await capacity.saveCapacityConfig(adminActor, {
    month: '2026-12',
    defaults: { defaultMonthlyCapacity: 20, defaultWeeklyCapacity: 4.5 },
    monthOverride: { workingDays: 17 },
    memberOverrides: [{ userId: mOk.userId, availableDays: 12, note: '半月休假' }],
  });

  const afterSuccess = await capacity.getMonthCapacitySnapshot(adminActor, '2026-12', [mOk.userId]);
  expect(afterSuccess.defaults).toEqual({ defaultMonthlyCapacity: 20, defaultWeeklyCapacity: 4.5 });
  expect(afterSuccess.monthOverride).toEqual({ month: '2026-12', workingDays: 17 });
  expect(afterSuccess.memberOverrides[mOk.userId]).toEqual({
    userId: mOk.userId,
    month: '2026-12',
    availableDays: 12,
    note: '半月休假',
  });
});

test('preserves_unchanged_default_field_during_concurrent_partial_saves', async () => {
  // Baseline: 21 / 5
  await capacity.updateWorkspaceCapacityDefaults(adminActor, {
    defaultMonthlyCapacity: 21,
    defaultWeeklyCapacity: 5,
  });

  // Admin A only changes monthly capacity to 22
  await capacity.saveCapacityConfig(adminActor, {
    month: '2026-12',
    defaults: { defaultMonthlyCapacity: 22 },
  });

  // Admin B (who opened modal before A saved) only changes weekly capacity to 4.5
  await capacity.saveCapacityConfig(adminActor, {
    month: '2026-12',
    defaults: { defaultWeeklyCapacity: 4.5 },
  });

  const snapshot = await capacity.getMonthCapacitySnapshot(adminActor, '2026-12', []);
  expect(snapshot.defaults).toEqual({
    defaultMonthlyCapacity: 22,
    defaultWeeklyCapacity: 4.5,
  });
});

test('resolves_cross_month_weekly_capacity_for_historical_iteration', async () => {
  await capacity.updateWorkspaceCapacityDefaults(adminActor, {
    defaultMonthlyCapacity: 22,
    defaultWeeklyCapacity: 5,
  });
  const member = await createActivatedUser('cap-xmonth', '跨月成员');
  const project = await createProject(adminActor, {
    code: 'CAPXM',
    name: '跨月容量回归项目',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, project.id, member.userId, 'member');

  // 历史迭代 2026-09-01 ~ 2026-09-03，未指定 week 时默认统计周为 2026-08-31 ~ 2026-09-06（横跨 8 月与 9 月）
  const iter = await saveIteration(adminActor, project.id, {
    name: '跨月历史迭代',
    startsOn: '2026-09-01',
    endsOn: '2026-09-03',
  });
  await capacity.upsertMemberMonthCapacity(adminActor, {
    userId: member.userId,
    month: '2026-08',
    availableDays: 0,
    note: '八月休假',
  });
  await capacity.upsertMemberMonthCapacity(adminActor, {
    userId: member.userId,
    month: '2026-09',
    availableDays: 22,
    note: '九月满勤',
  });

  const result = await analytics.getIterationAnalytics(adminActor, project.id, iter.id, {
    period: 'week',
    now: new Date('2026-12-15T04:00:00Z'),
  });
  const row = result.members.find((m) => m.assigneeId === member.userId);
  expect(row).toBeDefined();
  // 2026-08-31 (周一, 8月容量0 -> 0天) + 2026-09-01..09-04 (4个工作日, 9月满勤 -> 4天) = 4天
  expect(row?.capacityDays).toBe(4);
});

test('clamps_historical_iteration_default_month_and_week_sql_queries_to_iteration_window', async () => {
  const member = await createActivatedUser('cap-hist', '历史迭代成员');
  const project = await createProject(adminActor, {
    code: 'CAPHIST',
    name: '历史迭代查询边界项目',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, project.id, member.userId, 'member');

  // 2026-09-01 ~ 2026-09-04 历史迭代，在 2026-12-15 查看默认月/周统计
  const iter = await saveIteration(adminActor, project.id, {
    name: '九月历史迭代',
    startsOn: '2026-09-01',
    endsOn: '2026-09-04',
  });
  await capacity.upsertMemberMonthCapacity(adminActor, {
    userId: member.userId,
    month: '2026-08',
    availableDays: 10,
    note: '八月',
  });
  await capacity.upsertMemberMonthCapacity(adminActor, {
    userId: member.userId,
    month: '2026-09',
    availableDays: 20,
    note: '九月',
  });
  await capacity.upsertMemberMonthCapacity(adminActor, {
    userId: member.userId,
    month: '2026-11',
    availableDays: 15,
    note: '十一月无关月份',
  });
  await capacity.upsertMemberMonthCapacity(adminActor, {
    userId: member.userId,
    month: '2026-12',
    availableDays: 12,
    note: '十二月无关月份',
  });

  const item = await createItem(adminActor, project.id, {
    title: '历史任务',
    type: 'task',
    scope: { kind: 'iteration', iterationId: iter.id },
    assigneeId: member.userId,
    startDate: '2026-09-01',
    dueDate: '2026-09-04',
    estimateDays: 2,
  });
  // 将创建事件改回 2026-09-01，并插入 2026-09-20（在 09-06 周之后、09-30 月之内）与 2026-11-15（无关后期事件）
  await db.query(`update work_item_events set occurred_at = '2026-09-01T08:00:00Z' where item_id = $1`, [item.id]);
  for (const ts of ['2026-09-20T08:00:00Z', '2026-11-15T08:00:00Z']) {
    await db.query(
      `insert into work_item_events (id, project_id, item_id, actor_id, change_id, kind, occurred_at, before_snapshot, after_snapshot)
       select gen_random_uuid(), project_id, item_id, actor_id, gen_random_uuid(), kind, $2::timestamptz, before_snapshot, after_snapshot
       from work_item_events where item_id = $1 limit 1`,
      [item.id, ts],
    );
  }

  const rawQuery = db.query.bind(db);
  const captureWaveResults = async (period: 'month' | 'week') => {
    let eventRows: { occurredAt: Date }[] = [];
    let memberOverrideMonths: string[] = [];
    const spy = vi.spyOn(db, 'query').mockImplementation((async (text: string, values?: unknown[]) => {
      const res = await rawQuery(text, values);
      if (text.includes('from work_item_events e')) {
        eventRows = res.rows as { occurredAt: Date }[];
      }
      if (text.includes('member_month_capacities mm')) {
        const first = res.rows[0] as { memberOverrides?: { month: string }[] } | undefined;
        memberOverrideMonths = (first?.memberOverrides ?? []).map((o) => o.month).sort();
      }
      return res;
    }) as typeof db.query);
    try {
      const report = await analytics.getIterationAnalytics(adminActor, project.id, iter.id, {
        period,
        now: new Date('2026-12-15T04:00:00Z'),
      });
      return { report, eventRows, memberOverrideMonths };
    } finally {
      spy.mockRestore();
    }
  };

  // 默认月视图（2026-09）：SQL 仅扫到 09-30+2d，包含 09-01 与 09-20，排除 11-15；容量仅加载 2026-09
  const monthRes = await captureWaveResults('month');
  expect(monthRes.report.range.month).toBe('2026-09');
  expect(monthRes.eventRows.map((e) => e.occurredAt.toISOString())).toEqual([
    '2026-09-01T08:00:00.000Z',
    '2026-09-20T08:00:00.000Z',
  ]);
  expect(monthRes.memberOverrideMonths).toEqual(['2026-09']);

  // 默认周视图（2026-08-31 ~ 2026-09-06）：SQL 仅扫到 09-06+2d，排除 09-20 与 11-15；容量仅加载 2026-08 与 2026-09
  const weekRes = await captureWaveResults('week');
  expect(weekRes.report.range.startDate).toBe('2026-08-31');
  expect(weekRes.report.range.endDate).toBe('2026-09-06');
  expect(weekRes.eventRows.map((e) => e.occurredAt.toISOString())).toEqual(['2026-09-01T08:00:00.000Z']);
  expect(weekRes.memberOverrideMonths).toEqual(['2026-08', '2026-09']);
});
