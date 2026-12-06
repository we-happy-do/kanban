import { afterAll, beforeAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, disableAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { DomainError, type Actor } from '../../src/server/contracts';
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
