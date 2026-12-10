import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Actor, Id } from '@/shared/contracts';
import { withTestDatabase } from '../support/setup-db';
import {
  bootstrapAdmin,
  createAccount,
  setProjectMembership,
  setWorkspaceAdmin,
} from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { db } from '../../src/server/db';
import { createProject, listProjectMembers } from '../../src/server/projects/access';
import { getIterationAnalytics } from '../../src/server/reporting/analytics';
import { getIterationMemberStats } from '../../src/server/reporting/members';
import { getTeamWorkload } from '../../src/server/reporting/workload';
import { bulkUpdateItems, createItem, editItem } from '../../src/server/work-items/commands';
import { saveIteration } from '../../src/server/work-items/settings';

const PASSWORD = 'LocalAdminTestPassword2026!';

let cleanup: () => Promise<void>;
let localAdminActor: Extract<Actor, { kind: 'user' }>;
let leadUserId: Id;
let memberUserId: Id;
let projectId: Id;
let iterationId: Id;

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId: adminId } = await bootstrapAdmin({
    login: 'admin',
    displayName: '本地管理员',
    password: PASSWORD,
  });
  localAdminActor = { kind: 'user', userId: adminId };

  // Another workspace admin with a non-admin login should still be assignable.
  const lead = await createAccount(localAdminActor, { login: 'lead', displayName: '研发主管' });
  const leadSession = await login('lead', lead.credential);
  await changePassword(leadSession.secret, PASSWORD);
  await setWorkspaceAdmin(localAdminActor, lead.userId, true);
  leadUserId = lead.userId;

  const member = await createAccount(localAdminActor, { login: 'alice', displayName: '张爱丽' });
  const memberSession = await login('alice', member.credential);
  await changePassword(memberSession.secret, PASSWORD);
  memberUserId = member.userId;

  const project = await createProject(localAdminActor, {
    code: 'LAD',
    name: '本地管理员排除测试项目',
    adminUserId: localAdminActor.userId,
  });
  projectId = project.id;
  await setProjectMembership(localAdminActor, projectId, leadUserId, 'admin');
  await setProjectMembership(localAdminActor, projectId, memberUserId, 'member');

  const iter = await saveIteration(localAdminActor, projectId, {
    name: 'Sprint 1',
    startsOn: '2026-10-01',
    endsOn: '2026-10-14',
  });
  iterationId = iter.id;
});

afterAll(async () => {
  await cleanup?.();
});

describe('default local admin (login=admin) excluded from assignees', () => {
  test('listProjectMembers marks only login=admin as non-assignable while keeping active=true', async () => {
    const members = await listProjectMembers(localAdminActor, projectId);
    const localAdmin = members.find((m) => m.id === localAdminActor.userId);
    const lead = members.find((m) => m.id === leadUserId);
    const regular = members.find((m) => m.id === memberUserId);

    expect(localAdmin).toMatchObject({ active: true, assignable: false, role: 'admin' });
    expect(lead).toMatchObject({ active: true, assignable: true, role: 'admin' });
    expect(regular).toMatchObject({ active: true, assignable: true, role: 'member' });
  });

  test('createItem, editItem, and bulkUpdateItems reject assigning to login=admin but allow other workspace admins', async () => {
    const scope = { kind: 'iteration' as const, iterationId };

    await expect(
      createItem(localAdminActor, projectId, {
        title: '不应分配给本地管理员',
        scope,
        assigneeId: localAdminActor.userId,
      }),
    ).rejects.toMatchObject({ code: 'invalid' });

    const createdForLead = await createItem(localAdminActor, projectId, {
      title: '可分配给其他工作区管理员',
      scope,
      assigneeId: leadUserId,
      startDate: '2026-10-02',
      dueDate: '2026-10-05',
      estimateDays: 2,
    });
    expect(createdForLead.assigneeId).toBe(leadUserId);

    const createdForMember = await createItem(localAdminActor, projectId, {
      title: '可分配给普通成员',
      scope,
      assigneeId: memberUserId,
      startDate: '2026-10-02',
      dueDate: '2026-10-06',
      estimateDays: 3,
    });

    await expect(
      editItem(localAdminActor, projectId, createdForMember.id, createdForMember.version, {
        assigneeId: localAdminActor.userId,
      }),
    ).rejects.toMatchObject({ code: 'invalid' });

    await expect(
      bulkUpdateItems(localAdminActor, projectId, {
        ids: [createdForMember.id],
        operation: { kind: 'assignee', assigneeId: localAdminActor.userId },
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  test('member stats, analytics, and team workload exclude login=admin when it has no tasks', async () => {
    const memberStats = await getIterationMemberStats(localAdminActor, projectId, iterationId, 'all');
    expect(memberStats.members.map((m) => m.assigneeId)).not.toContain(localAdminActor.userId);
    expect(memberStats.members.map((m) => m.assigneeId)).toEqual(expect.arrayContaining([leadUserId, memberUserId]));

    const analytics = await getIterationAnalytics(localAdminActor, projectId, iterationId, {
      type: 'all',
      period: 'iteration',
      now: new Date('2026-10-05T08:00:00Z'),
    });
    expect(analytics.members.map((m) => m.assigneeId)).not.toContain(localAdminActor.userId);
    expect(analytics.members.map((m) => m.assigneeId)).toEqual(expect.arrayContaining([leadUserId, memberUserId]));

    const workload = await getTeamWorkload(localAdminActor, {
      period: 'month',
      month: '2026-10',
      type: 'all',
      now: new Date('2026-10-05T08:00:00Z'),
    });
    expect(workload.members.map((m) => m.assigneeId)).not.toContain(localAdminActor.userId);
    expect(workload.members.map((m) => m.assigneeId)).toEqual(expect.arrayContaining([leadUserId, memberUserId]));
    expect(workload.kpis.activeMemberCount).toBe(2);
  });

  test('historical task already assigned to login=admin remains editable (non-assignee fields) and visible in stats/workload without capacity inflation', async () => {
    const scope = { kind: 'iteration' as const, iterationId };
    const item = await createItem(localAdminActor, projectId, {
      title: '历史任务',
      scope,
      startDate: '2026-10-03',
      dueDate: '2026-10-04',
      estimateDays: 1,
    });
    // Simulate pre-existing historical assignment directly in DB.
    await db.query('update work_items set assignee_id=$1 where id=$2', [localAdminActor.userId, item.id]);

    const edited = await editItem(localAdminActor, projectId, item.id, item.version, {
      title: '历史任务（改标题）',
    });
    expect(edited.title).toBe('历史任务（改标题）');
    expect(edited.assigneeId).toBe(localAdminActor.userId);

    const memberStats = await getIterationMemberStats(localAdminActor, projectId, iterationId, 'all');
    expect(memberStats.members.find((m) => m.assigneeId === localAdminActor.userId)?.total).toBe(1);

    const analytics = await getIterationAnalytics(localAdminActor, projectId, iterationId, {
      type: 'all',
      period: 'iteration',
      now: new Date('2026-10-05T08:00:00Z'),
    });
    const analyticsRow = analytics.members.find((m) => m.assigneeId === localAdminActor.userId);
    expect(analyticsRow).toMatchObject({ total: 1, capacityDays: null, loadRate: null, status: null });

    const workload = await getTeamWorkload(localAdminActor, {
      period: 'month',
      month: '2026-10',
      type: 'all',
      now: new Date('2026-10-05T08:00:00Z'),
    });
    const workloadRow = workload.members.find((m) => m.assigneeId === localAdminActor.userId);
    expect(workloadRow).toMatchObject({ itemCount: 1, active: false, capacityDays: null, loadRate: null });
    expect(workload.kpis.activeMemberCount).toBe(2);
  });
});
