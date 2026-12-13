import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Actor, Id } from '@/shared/contracts';
import {
  bootstrapAdmin,
  createAccount,
  disableAccount,
  listWorkspaceProjects,
  setProjectMembership,
  supplementProjectAdmin,
  updateWorkspaceProjectAdmin,
} from '../../src/server/accounts/admin';
import { changePassword, login, requireBusinessActor } from '../../src/server/accounts/auth';
import { db } from '../../src/server/db';
import { authenticateToken, issueToken, revokeToken } from '../../src/server/integrations/tokens';
import { createProject, getProject, listVisibleProjects, requireProject } from '../../src/server/projects/access';
import { listProjectCards, setProjectFavorite } from '../../src/server/projects/favorites';
import {
  deleteProject,
  getProjectDeletionSummary,
  setProjectArchived,
  updateProjectProfile,
} from '../../src/server/projects/lifecycle';
import { saveCapacityConfig } from '../../src/server/reporting/capacity';
import { getTeamWorkload } from '../../src/server/reporting/workload';
import { defaultView } from '../../src/server/views/queries';
import { rememberScope, saveView } from '../../src/server/views/preferences';
import { archiveItem, createItem, editItem } from '../../src/server/work-items/commands';
import { addChecklistItem, createComment } from '../../src/server/work-items/comments';
import { saveCustomField } from '../../src/server/work-items/custom-fields';
import { listMyWorkItems } from '../../src/server/work-items/my-tasks';
import { listStatuses, saveIteration, saveStatus } from '../../src/server/work-items/settings';
import {
  applyWorkflowTemplate,
  listWorkflowTemplates,
  saveWorkflowTemplate,
} from '../../src/server/work-items/templates';
import { saveWorkflowRules } from '../../src/server/work-items/workflows';
import { withTestDatabase } from '../support/setup-db';

const password = 'P6 lifecycle integration password 2026!';
let release: (() => Promise<void>) | undefined;
beforeEach(async () => {
  release = await withTestDatabase();
});
afterEach(async () => {
  await release?.();
  release = undefined;
});

async function seedWorkspaceAdmin(loginName = 'p6_root') {
  const { userId } = await bootstrapAdmin({ login: loginName, displayName: '工作区管理员', password });
  return { kind: 'user' as const, userId };
}

async function seedReadyUser(admin: Actor, loginName: string, displayName = `成员 ${loginName}`) {
  const { userId, credential } = await createAccount(admin, { login: loginName, displayName });
  const temp = await login(loginName, credential);
  const ready = await changePassword(temp.secret, password);
  const actor = await requireBusinessActor(ready.secret);
  return { userId, actor, displayName };
}

describe('P6 Phase A — project lifecycle services', () => {
  test('A1: project admin and non-member workspace admin can update profile; member/invalid/archived rejected', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'proj_admin', '项目管理员');
    const regular = await seedReadyUser(wsAdmin, 'regular_member', '普通成员');
    const project = await createProject(wsAdmin, {
      code: 'PROF',
      name: '初始项目名',
      adminUserId: projAdmin.userId,
    });
    await setProjectMembership(projAdmin.actor, project.id, regular.userId, 'member');

    const updated1 = await updateProjectProfile(projAdmin.actor, project.id, {
      name: '  新项目名称  ',
      description: '  负责核心结算链路  ',
      color: 'emerald',
    });
    expect(updated1).toMatchObject({
      id: project.id,
      code: 'PROF',
      name: '新项目名称',
      description: '负责核心结算链路',
      color: 'emerald',
      archivedAt: null,
    });

    const updated2 = await updateProjectProfile(wsAdmin, project.id, {
      name: '工作区改名',
      color: null,
    });
    expect(updated2).toMatchObject({
      name: '工作区改名',
      description: '负责核心结算链路',
      color: null,
    });

    await expect(updateProjectProfile(regular.actor, project.id, { name: '无权修改' })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(updateProjectProfile(projAdmin.actor, project.id, { name: '   ' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(
      updateProjectProfile(projAdmin.actor, project.id, { name: '合法', description: 'x'.repeat(501) }),
    ).rejects.toMatchObject({ code: 'invalid' });

    await setProjectArchived(projAdmin.actor, project.id, true);
    await expect(updateProjectProfile(projAdmin.actor, project.id, { name: '归档禁改' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(updateProjectProfile(wsAdmin, project.id, { name: '归档禁改2' })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  test('A2: physical deletion clears full project dependency graph, validates confirmCode, releases code, and spares shared/other assets', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'del_admin', '待删项目管理员');
    const member = await seedReadyUser(wsAdmin, 'del_member', '待删项目成员');

    const target = await createProject(wsAdmin, { code: 'DEMO', name: '待删除项目', adminUserId: projAdmin.userId });
    const control = await createProject(wsAdmin, { code: 'KEEP', name: '保留项目', adminUserId: projAdmin.userId });
    await setProjectMembership(projAdmin.actor, target.id, member.userId, 'member');

    await saveCapacityConfig(wsAdmin, { month: '2026-12', monthOverride: { workingDays: 22 } });

    const iter = await saveIteration(projAdmin.actor, target.id, {
      name: '12月迭代',
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    });
    const statuses = await listStatuses(projAdmin.actor, target.id);
    const extraStatus = await saveStatus(projAdmin.actor, target.id, { name: '评审中', category: 'started' });
    await saveWorkflowRules(projAdmin.actor, target.id, 'task', {
      enforceTransitions: true,
      transitions: [
        { fromStatusId: statuses[0].id, toStatusId: extraStatus.id },
        { fromStatusId: extraStatus.id, toStatusId: statuses[2].id },
      ],
    });
    const privateTpl = await saveWorkflowTemplate(projAdmin.actor, target.id, {
      name: '私有模板',
      shared: false,
    });
    await supplementProjectAdmin(wsAdmin, target.id, wsAdmin.userId);
    const sharedTpl = await saveWorkflowTemplate(wsAdmin, target.id, {
      name: '工作区共享模板',
      shared: true,
    });
    await applyWorkflowTemplate(projAdmin.actor, target.id, privateTpl.id);

    const field = await saveCustomField(projAdmin.actor, target.id, {
      name: '模块',
      fieldType: 'single_select',
      options: [{ id: '11111111-1111-4111-8111-111111111111', label: '支付' }],
    });
    const parent = await createItem(projAdmin.actor, target.id, {
      title: '父需求',
      type: 'requirement',
      scope: { kind: 'iteration', iterationId: iter.id },
      assigneeId: member.userId,
    });
    const child = await createItem(projAdmin.actor, target.id, {
      title: '子任务',
      type: 'task',
      scope: { kind: 'iteration', iterationId: iter.id },
      parentId: parent.id,
      assigneeId: member.userId,
    });
    await editItem(projAdmin.actor, target.id, child.id, child.version, {
      customFields: { [field.id]: '11111111-1111-4111-8111-111111111111' },
    });
    await createComment(member.actor, target.id, child.id, { body: '测试评论' });
    await addChecklistItem(member.actor, target.id, child.id, { title: '验收步骤' });
    await saveView(projAdmin.actor, target.id, { name: '团队视图', kind: 'team', config: defaultView });
    await rememberScope(member.actor, target.id, { kind: 'iteration', iterationId: iter.id });
    await setProjectFavorite(member.actor, target.id, true);
    const token = await issueToken(projAdmin.actor, target.id, {
      name: 'AI 令牌',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    await expect(getProjectDeletionSummary(projAdmin.actor, target.id)).rejects.toMatchObject({ code: 'forbidden' });
    const summary = await getProjectDeletionSummary(wsAdmin, target.id);
    expect(summary.counts).toEqual({
      activeItems: 2,
      archivedItems: 0,
      iterations: 1,
      activeMembers: 3,
      activeTokens: 1,
    });

    await expect(deleteProject(projAdmin.actor, target.id, 'DEMO')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(deleteProject(wsAdmin, target.id, 'demo')).rejects.toMatchObject({ code: 'invalid' });
    await expect(deleteProject(wsAdmin, target.id, '   ')).rejects.toMatchObject({ code: 'invalid' });
    expect((await getProject(projAdmin.actor, target.id)).code).toBe('DEMO');

    const deleted = await deleteProject(wsAdmin, target.id, ' DEMO ');
    expect(deleted).toEqual({ id: target.id, code: 'DEMO', name: '待删除项目' });

    await expect(getProject(projAdmin.actor, target.id)).rejects.toMatchObject({ code: 'not_found' });
    expect(await authenticateToken(token.secret)).toBeNull();
    const recreated = await createProject(wsAdmin, {
      code: 'DEMO',
      name: '复用代号新项目',
      adminUserId: projAdmin.userId,
    });
    expect(recreated.code).toBe('DEMO');

    expect((await getProject(projAdmin.actor, control.id)).code).toBe('KEEP');
    const templates = await listWorkflowTemplates(wsAdmin);
    expect(templates.some((t) => t.id === sharedTpl.id)).toBe(true);
    expect(templates.some((t) => t.isBuiltin)).toBe(true);
    const cap = await db.query('select working_days from workspace_month_capacities where month=$1', ['2026-12']);
    expect(cap.rowCount).toBe(1);
  });

  test('A3: archiving freezes writes, preserves read/scope/revokeToken/token-read, excludes my-tasks/workload, unblocks account disable, and requires ready admin to restore', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const soleAdmin = await seedReadyUser(wsAdmin, 'sole_admin', '唯一项目管理员');
    const successor = await seedReadyUser(wsAdmin, 'next_admin', '接任管理员');

    const project = await createProject(wsAdmin, {
      code: 'ARCH',
      name: '待归档项目',
      adminUserId: soleAdmin.userId,
    });
    const iter1 = await saveIteration(soleAdmin.actor, project.id, {
      name: '11月迭代',
      startsOn: '2026-11-01',
      endsOn: '2026-11-30',
    });
    const iter2 = await saveIteration(soleAdmin.actor, project.id, {
      name: '12月迭代',
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    });
    const item = await createItem(soleAdmin.actor, project.id, {
      title: '归档前工作项',
      scope: { kind: 'iteration', iterationId: iter2.id },
      assigneeId: soleAdmin.userId,
      startDate: '2026-12-02',
      dueDate: '2026-12-10',
      estimateDays: 3,
    });
    const token = await issueToken(soleAdmin.actor, project.id, {
      name: '只读令牌',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const tokenActor = (await authenticateToken(token.secret))!;

    expect((await listMyWorkItems(soleAdmin.actor)).items).toHaveLength(1);
    expect((await getTeamWorkload(soleAdmin.actor, { month: '2026-12' })).visibleProjects).toHaveLength(1);
    await expect(disableAccount(wsAdmin, soleAdmin.userId)).rejects.toMatchObject({ code: 'conflict' });

    const archived1 = await setProjectArchived(soleAdmin.actor, project.id, true);
    expect(archived1.archivedAt).not.toBeNull();
    const archived2 = await setProjectArchived(wsAdmin, project.id, true);
    expect(archived2.archivedAt).toBe(archived1.archivedAt);

    await expect(
      createItem(soleAdmin.actor, project.id, { title: '禁建', scope: { kind: 'backlog' } }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(editItem(soleAdmin.actor, project.id, item.id, item.version, { title: '禁改' })).rejects.toMatchObject(
      { code: 'conflict' },
    );
    await expect(createComment(soleAdmin.actor, project.id, item.id, { body: '禁评' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(saveStatus(soleAdmin.actor, project.id, { name: '禁态', category: 'started' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      issueToken(soleAdmin.actor, project.id, {
        name: '禁发令牌',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(setProjectMembership(soleAdmin.actor, project.id, successor.userId, 'member')).rejects.toMatchObject({
      code: 'conflict',
    });

    expect((await getProject(soleAdmin.actor, project.id)).archivedAt).not.toBeNull();
    expect(await listVisibleProjects(soleAdmin.actor)).toHaveLength(0);
    expect(await listVisibleProjects(soleAdmin.actor, { includeArchived: true })).toHaveLength(1);
    expect(await listVisibleProjects(tokenActor)).toHaveLength(1);

    await rememberScope(soleAdmin.actor, project.id, { kind: 'iteration', iterationId: iter1.id });
    const prefRows = await db.query('select 1 from range_preferences where project_id=$1 and user_id=$2', [
      project.id,
      soleAdmin.userId,
    ]);
    expect(prefRows.rowCount).toBe(0);

    await revokeToken(soleAdmin.actor, project.id, token.id);
    expect(await authenticateToken(token.secret)).toBeNull();

    expect((await listMyWorkItems(soleAdmin.actor)).items).toHaveLength(0);
    expect((await getTeamWorkload(soleAdmin.actor, { month: '2026-12' })).visibleProjects).toHaveLength(0);

    await disableAccount(wsAdmin, soleAdmin.userId);
    await expect(setProjectArchived(wsAdmin, project.id, false)).rejects.toMatchObject({ code: 'conflict' });

    await supplementProjectAdmin(wsAdmin, project.id, successor.userId);
    const restored = await setProjectArchived(wsAdmin, project.id, false);
    expect(restored.archivedAt).toBeNull();
    await expect(
      createItem(successor.actor, project.id, { title: '恢复后可建', scope: { kind: 'backlog' } }),
    ).resolves.toMatchObject({ title: '恢复后可建' });
  });

  test('A4: favorites sorting, summary counts, and visibility guard', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const user = await seedReadyUser(wsAdmin, 'fav_user', '收藏用户');
    const pA = await createProject(wsAdmin, { code: 'AAA', name: '项目 A', adminUserId: user.userId });
    const pB = await createProject(wsAdmin, { code: 'BBB', name: '项目 B', adminUserId: user.userId });
    const pC = await createProject(wsAdmin, { code: 'CCC', name: '项目 C', adminUserId: user.userId });
    const hidden = await createProject(wsAdmin, { code: 'HID', name: '不可见项目', adminUserId: wsAdmin.userId });

    const iter = await saveIteration(user.actor, pB.id, {
      name: '迭代 12 月',
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    });
    const statuses = await listStatuses(user.actor, pB.id);
    await createItem(user.actor, pB.id, {
      title: '进行中项',
      scope: { kind: 'iteration', iterationId: iter.id },
    });
    const item2 = await createItem(user.actor, pB.id, {
      title: '已完成项',
      scope: { kind: 'iteration', iterationId: iter.id },
    });
    await editItem(user.actor, pB.id, item2.id, item2.version, { statusId: statuses[2].id });

    await setProjectArchived(user.actor, pC.id, true);
    await setProjectFavorite(user.actor, pB.id, true);
    await setProjectFavorite(user.actor, pC.id, true);
    await expect(setProjectFavorite(user.actor, hidden.id, true)).rejects.toMatchObject({ code: 'not_found' });

    const cards = await listProjectCards(user.actor);
    expect(cards.map((c) => c.code)).toEqual(['BBB', 'AAA', 'CCC']);
    expect(cards[0]).toMatchObject({
      code: 'BBB',
      isFavorite: true,
      openItemCount: 1,
      activeIterationName: '迭代 12 月',
      memberCount: 1,
      canAdmin: true,
    });
    expect(cards[2]).toMatchObject({ code: 'CCC', isFavorite: true });
    expect(cards[2].archivedAt).not.toBeNull();

    await setProjectFavorite(user.actor, pB.id, false);
    expect((await listProjectCards(user.actor)).map((c) => c.code)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(pA.id).toBeTruthy();
  });

  test('进度覆盖全部迭代且排除归档项', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const { userId, actor } = await seedReadyUser(wsAdmin, 'progress_user', '进度成员');
    const project = await createProject(wsAdmin, {
      code: 'PRG',
      name: '进度统计项目',
      adminUserId: userId,
    });
    const iter = await saveIteration(actor, project.id, {
      name: '迭代一',
      startsOn: '2026-12-01',
      endsOn: '2026-12-15',
    });
    const statuses = await listStatuses(actor, project.id);
    const completedStatus = statuses.find((s) => s.category === 'completed')!;

    await createItem(actor, project.id, {
      title: '待办池未完成项',
      scope: { kind: 'backlog' },
    });
    const iterItem = await createItem(actor, project.id, {
      title: '迭代已完成项',
      scope: { kind: 'iteration', iterationId: iter.id },
    });
    await editItem(actor, project.id, iterItem.id, iterItem.version, { statusId: completedStatus.id });

    const archivedItem = await createItem(actor, project.id, {
      title: '已归档工作项',
      scope: { kind: 'iteration', iterationId: iter.id },
    });
    await archiveItem(actor, project.id, archivedItem.id, archivedItem.version);

    const card = (await listProjectCards(actor)).find((p) => p.id === project.id);
    expect(card).toMatchObject({ totalItemCount: 2, completedItemCount: 1, openItemCount: 1 });
  });

  test('A5: workspace admin can demote/remove supplemented project admins while preserving last active ready admin and work-item isolation', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const adminA = await seedReadyUser(wsAdmin, 'admin_a', '管理员甲');
    const adminB = await seedReadyUser(wsAdmin, 'admin_b', '管理员乙');
    const memberC = await seedReadyUser(wsAdmin, 'member_c', '普通成员丙');
    const pending = await createAccount(wsAdmin, { login: 'pending_d', displayName: '待激活丁' });

    const project = await createProject(wsAdmin, {
      code: 'ADM',
      name: '管理员测试项目',
      adminUserId: adminA.userId,
    });
    await setProjectMembership(adminA.actor, project.id, memberC.userId, 'member');
    await supplementProjectAdmin(wsAdmin, project.id, adminB.userId);
    await supplementProjectAdmin(wsAdmin, project.id, pending.userId);

    await expect(updateWorkspaceProjectAdmin(adminA.actor, project.id, adminB.userId, 'member')).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(updateWorkspaceProjectAdmin(wsAdmin, project.id, memberC.userId, null)).rejects.toMatchObject({
      code: 'not_found',
    });

    await updateWorkspaceProjectAdmin(wsAdmin, project.id, pending.userId, null);

    const concurrent = await Promise.allSettled([
      updateWorkspaceProjectAdmin(wsAdmin, project.id, adminA.userId, 'member'),
      updateWorkspaceProjectAdmin(wsAdmin, project.id, adminB.userId, null),
    ]);
    expect(concurrent.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(concurrent.filter((r) => r.status === 'rejected')).toHaveLength(1);

    const remainingAdmins = (await listWorkspaceProjects(wsAdmin)).find((p) => p.id === project.id)!.administrators;
    expect(remainingAdmins).toHaveLength(1);
    const survivorId: Id = remainingAdmins[0].id;

    await expect(updateWorkspaceProjectAdmin(wsAdmin, project.id, survivorId, null)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(requireProject(wsAdmin, project.id, 'read')).rejects.toMatchObject({ code: 'not_found' });

    await setProjectArchived(wsAdmin, project.id, true);
    await updateWorkspaceProjectAdmin(wsAdmin, project.id, survivorId, null);
    expect((await listWorkspaceProjects(wsAdmin)).find((p) => p.id === project.id)!.administrators).toEqual([]);
  });
});
