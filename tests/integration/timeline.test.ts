import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mockCookieGet = vi.fn();
const mockHeaderGet = vi.fn();
const mockRevalidatePath = vi.fn();
const mockRedirect = vi.fn((url: string): never => {
  const err = new Error(`NEXT_REDIRECT:${url}`);
  (err as Error & { digest: string }).digest = `NEXT_REDIRECT;replace;${url};307;`;
  throw err;
});

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: mockCookieGet })),
  headers: vi.fn(async () => ({ get: mockHeaderGet })),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args) }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => mockRedirect(url), notFound: vi.fn() }));

import { updateTimelineScheduleAction } from '@/actions/timeline';
import { bootstrapAdmin, createAccount, disableAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, configuredAppUrl, login, requireBusinessActor, SESSION_COOKIE } from '@/server/accounts/auth';
import { db } from '@/server/db';
import { authenticateToken, issueToken } from '@/server/integrations/tokens';
import { createProject } from '@/server/projects/access';
import { setProjectArchived } from '@/server/projects/lifecycle';
import { resolveTimezone, todayInTimezone } from '@/server/reporting/timezone';
import { queryTimeline } from '@/server/views/timeline';
import { archiveItem, createItem, editItem } from '@/server/work-items/commands';
import { saveCustomField } from '@/server/work-items/custom-fields';
import { createWorkItemLink } from '@/server/work-items/links';
import { listStatuses, saveIteration, setIterationArchived } from '@/server/work-items/settings';
import { DomainError, type Actor, type Id, type Scope } from '@/shared/contracts';
import { TIMELINE_MAX_ITEMS } from '@/shared/timeline-model';
import { withTestDatabase } from '../support/setup-db';

const PASSWORD = 'Timeline-integration-password-2026!';
const backlog: Scope = { kind: 'backlog' };
const iterationScope = (iterationId: Id): Scope => ({ kind: 'iteration', iterationId });

let release: (() => Promise<void>) | undefined;
let currentCookie = '';
let currentOrigin = '';

async function seedWorkspaceAdmin() {
  const { userId } = await bootstrapAdmin({ login: 'tl_ws_admin', displayName: '时间线管理员', password: PASSWORD });
  const temp = await login('tl_ws_admin', PASSWORD);
  const actor = await requireBusinessActor(temp.secret);
  return { userId, actor, cookie: temp.secret };
}

async function seedReadyUser(admin: Actor, loginName: string, displayName: string) {
  const { userId, credential } = await createAccount(admin, { login: loginName, displayName });
  const temp = await login(loginName, credential);
  const ready = await changePassword(temp.secret, PASSWORD);
  const actor = await requireBusinessActor(ready.secret);
  return { userId, actor, cookie: ready.secret };
}

beforeEach(async () => {
  release = await withTestDatabase();
  currentCookie = '';
  currentOrigin = configuredAppUrl().origin;
  mockCookieGet.mockImplementation((name: string) =>
    name === SESSION_COOKIE && currentCookie ? { value: currentCookie } : undefined,
  );
  mockHeaderGet.mockImplementation((name: string) => (name.toLowerCase() === 'origin' ? currentOrigin : null));
  mockRevalidatePath.mockClear();
  mockRedirect.mockClear();
});

afterEach(async () => {
  await release?.();
  release = undefined;
});

describe('queryTimeline & updateTimelineScheduleAction', () => {
  test('returns scheduled + unscheduled active items, blockedByCount, hasActiveChildInScope (Review Focus #4), in-scope edges, and 500-item truncation', async () => {
    const ws = await seedWorkspaceAdmin();
    const alice = await seedReadyUser(ws.actor, 'tl_alice', 'Alice');
    const bob = await seedReadyUser(ws.actor, 'tl_bob', 'Bob');
    const project = await createProject(ws.actor, { code: 'TLQ', name: '时间线查询项目', adminUserId: alice.userId });
    await setProjectMembership(alice.actor, project.id, bob.userId, 'member');

    const sprint = await saveIteration(alice.actor, project.id, {
      name: '迭代 1',
      startsOn: '2026-11-01',
      endsOn: '2026-11-14',
    });
    const scope = iterationScope(sprint.id);
    const statuses = await listStatuses(alice.actor, project.id);
    const doneStatus = statuses.find((s) => s.category === 'completed')!;

    // Parent assigned to Alice (no own dates); active child assigned to Bob (scheduled); plus archived & backlog children
    const parentAlice = await createItem(alice.actor, project.id, {
      title: '父需求 Alice',
      type: 'requirement',
      scope,
      assigneeId: alice.userId,
      estimateDays: 10,
    });
    const childBob = await createItem(alice.actor, project.id, {
      title: '子任务 Bob',
      type: 'task',
      scope,
      parentId: parentAlice.id,
      assigneeId: bob.userId,
      startDate: '2026-11-03',
      dueDate: '2026-11-06',
      estimateDays: 4,
    });
    const archivedChild = await createItem(alice.actor, project.id, {
      title: '已归档子任务',
      type: 'task',
      scope,
      parentId: parentAlice.id,
      assigneeId: bob.userId,
    });
    await archiveItem(alice.actor, project.id, archivedChild.id, archivedChild.version);

    // Parent whose only child was archived -> hasActiveChildInScope must be false
    const parentOnlyArchivedChild = await createItem(alice.actor, project.id, {
      title: '无活跃子项父需求',
      type: 'requirement',
      scope,
      assigneeId: alice.userId,
      startDate: '2026-11-02',
      dueDate: '2026-11-04',
      estimateDays: 3,
    });
    const deadChild = await createItem(alice.actor, project.id, {
      title: '死子项',
      scope,
      parentId: parentOnlyArchivedChild.id,
    });
    await archiveItem(alice.actor, project.id, deadChild.id, deadChild.version);

    // Parent in sprint whose child is in backlog -> hasActiveChildInScope in sprint must be false
    const parentDiffScope = await createItem(alice.actor, project.id, {
      title: '跨范围子项父需求',
      type: 'requirement',
      scope,
      assigneeId: alice.userId,
    });
    await createItem(alice.actor, project.id, {
      title: '待办池子项',
      scope: backlog,
      parentId: parentDiffScope.id,
      startDate: '2026-11-05',
      dueDate: '2026-11-07',
    });

    const unscheduledItem = await createItem(alice.actor, project.id, {
      title: '未排期任务',
      scope,
      assigneeId: alice.userId,
    });
    const completedBlocker = await createItem(alice.actor, project.id, {
      title: '已完成前置',
      scope,
      statusId: doneStatus.id,
      startDate: '2026-11-01',
      dueDate: '2026-11-02',
    });
    const archivedBlocker = await createItem(alice.actor, project.id, {
      title: '已归档前置',
      scope,
      startDate: '2026-11-01',
      dueDate: '2026-11-02',
    });
    const backlogItem = await createItem(alice.actor, project.id, {
      title: '待办池阻塞源',
      scope: backlog,
      startDate: '2026-11-01',
      dueDate: '2026-11-02',
    });

    const link = (itemId: Id, targetItemId: Id, direction: 'blocks' | 'relates_to') =>
      createWorkItemLink(alice.actor, project.id, { itemId, targetItemId, direction });

    const edge1 = await link(childBob.id, unscheduledItem.id, 'blocks');
    const edgeCompleted = await link(completedBlocker.id, unscheduledItem.id, 'blocks');
    await link(archivedBlocker.id, unscheduledItem.id, 'blocks');
    await archiveItem(alice.actor, project.id, archivedBlocker.id, archivedBlocker.version);
    await link(backlogItem.id, unscheduledItem.id, 'blocks');
    await link(parentAlice.id, unscheduledItem.id, 'relates_to');

    const full = await queryTimeline(alice.actor, project.id, scope, { filters: {} });
    expect(full.truncated).toBe(false);
    expect(full.totalCount).toBe(6);
    expect(full.todayIso).toBe(todayInTimezone(resolveTimezone()));
    expect(full.items.map((i) => i.id)).toEqual(
      expect.arrayContaining([
        parentAlice.id,
        childBob.id,
        parentOnlyArchivedChild.id,
        parentDiffScope.id,
        unscheduledItem.id,
        completedBlocker.id,
      ]),
    );
    expect(full.items.some((i) => [archivedChild.id, archivedBlocker.id, backlogItem.id].includes(i.id))).toBe(false);

    const fullById = new Map(full.items.map((i) => [i.id, i]));
    expect(fullById.get(parentAlice.id)).toMatchObject({
      hasActiveChildInScope: true,
      childProgress: { completed: 0, total: 1 },
      blockedByCount: 0,
    });
    expect(fullById.get(parentOnlyArchivedChild.id)?.hasActiveChildInScope).toBe(false);
    expect(fullById.get(parentDiffScope.id)?.hasActiveChildInScope).toBe(false);
    expect(fullById.get(unscheduledItem.id)?.blockedByCount).toBe(2);
    expect(fullById.get(childBob.id)).toMatchObject({
      parentId: parentAlice.id,
      parentNumber: parentAlice.number,
      parentArchived: false,
    });
    expect(full.edges).toEqual(
      expect.arrayContaining([
        { id: edge1.id, sourceId: childBob.id, targetId: unscheduledItem.id },
        { id: edgeCompleted.id, sourceId: completedBlocker.id, targetId: unscheduledItem.id },
      ]),
    );
    expect(full.edges).toHaveLength(2);

    // Review Focus #4: partial assignee filter excludes childBob, yet parentAlice.hasActiveChildInScope stays true
    const aliceOnly = await queryTimeline(alice.actor, project.id, scope, { filters: { assignees: [alice.userId] } });
    expect(aliceOnly.totalCount).toBe(4);
    expect(aliceOnly.items.some((i) => i.id === childBob.id)).toBe(false);
    expect(aliceOnly.items.find((i) => i.id === parentAlice.id)?.hasActiveChildInScope).toBe(true);
    expect(aliceOnly.edges).toEqual([]);

    // Truncation (> TIMELINE_MAX_ITEMS = 500) + edge filtering across truncation boundary
    const truncSprint = await saveIteration(alice.actor, project.id, {
      name: '大规模迭代',
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    });
    const defaultStatusId = statuses.find((s) => s.isDefault)!.id;
    const bulkValues: string[] = [];
    const bulkParams: unknown[] = [project.id, defaultStatusId, truncSprint.id];
    const generatedIds: Id[] = [];
    const totalSeeded = TIMELINE_MAX_ITEMS + 3;
    for (let idx = 1; idx <= totalSeeded; idx += 1) {
      const id = crypto.randomUUID();
      generatedIds.push(id);
      const startDate = idx <= TIMELINE_MAX_ITEMS ? '2026-12-05' : '2026-12-20';
      const pId = `$${bulkParams.push(id)}`;
      const pNum = `$${bulkParams.push(1000 + idx)}`;
      const pTitle = `$${bulkParams.push(`批量项 ${idx}`)}`;
      const pDate = `$${bulkParams.push(startDate)}`;
      bulkValues.push(
        `(${pId}::uuid, $1, ${pNum}::int, ${pTitle}, 'task', $2, 'normal', ${pDate}::date, ${pDate}::date, $3)`,
      );
    }
    await db.query(
      `insert into work_items(id, project_id, number, title, type, status_id, priority, start_date, due_date, iteration_id)
       values ${bulkValues.join(',')}`,
      bulkParams,
    );
    await db.query('update project_counters set last_number = $2 where project_id = $1', [
      project.id,
      1000 + totalSeeded,
    ]);
    const inLimitEdge = await link(generatedIds[0], generatedIds[1], 'blocks');
    await link(generatedIds[0], generatedIds[TIMELINE_MAX_ITEMS], 'blocks');

    const truncatedResult = await queryTimeline(alice.actor, project.id, iterationScope(truncSprint.id), {
      filters: {},
    });
    expect(truncatedResult.truncated).toBe(true);
    expect(truncatedResult.totalCount).toBe(totalSeeded);
    expect(truncatedResult.items).toHaveLength(TIMELINE_MAX_ITEMS);
    expect(truncatedResult.edges).toEqual([
      { id: inLimitEdge.id, sourceId: generatedIds[0], targetId: generatedIds[1] },
    ]);
  });

  test('respects search, filters, quickFilters (blocked), and project read permissions', async () => {
    const ws = await seedWorkspaceAdmin();
    const admin = await seedReadyUser(ws.actor, 'tlp_admin', '权限管理员');
    const member = await seedReadyUser(ws.actor, 'tlp_member', '普通成员');
    const exited = await seedReadyUser(ws.actor, 'tlp_exited', '退出成员');
    const disabled = await seedReadyUser(ws.actor, 'tlp_disabled', '停用成员');
    const outsider = await seedReadyUser(ws.actor, 'tlp_outsider', '外部用户');

    const project = await createProject(ws.actor, { code: 'TLP', name: '权限筛选项目', adminUserId: admin.userId });
    await setProjectMembership(admin.actor, project.id, member.userId, 'member');
    await setProjectMembership(admin.actor, project.id, exited.userId, 'member');
    await setProjectMembership(admin.actor, project.id, exited.userId, null);
    await setProjectMembership(admin.actor, project.id, disabled.userId, 'member');
    await disableAccount(ws.actor, disabled.userId);

    const otherProject = await createProject(ws.actor, {
      code: 'TLOT',
      name: '其他项目',
      adminUserId: outsider.userId,
    });
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const readOnlyToken = (await authenticateToken(
      (await issueToken(admin.actor, project.id, { name: '只读时间线令牌', expiresAt, allowComments: false })).secret,
    ))!;
    const otherToken = (await authenticateToken(
      (await issueToken(outsider.actor, otherProject.id, { name: '跨项目令牌', expiresAt, allowComments: false }))
        .secret,
    ))!;

    const field = await saveCustomField(admin.actor, project.id, {
      name: '模块',
      fieldType: 'single_select',
      options: [{ label: '核心', enabled: true }],
    });
    const coreOptId = field.options[0].id;
    const itemA = await createItem(admin.actor, project.id, {
      title: '支付网关对接',
      type: 'requirement',
      priority: 'urgent',
      scope: backlog,
      assigneeId: member.userId,
      startDate: '2026-11-01',
      dueDate: '2026-11-05',
    });
    await editItem(admin.actor, project.id, itemA.id, itemA.version, { customFields: { [field.id]: coreOptId } });
    const itemB = await createItem(admin.actor, project.id, {
      title: '网关压测',
      type: 'task',
      priority: 'high',
      scope: backlog,
      assigneeId: admin.userId,
      startDate: '2026-11-06',
      dueDate: '2026-11-08',
    });
    await createWorkItemLink(admin.actor, project.id, {
      itemId: itemA.id,
      targetItemId: itemB.id,
      direction: 'blocks',
    });

    const byCode = await queryTimeline(member.actor, project.id, backlog, {
      filters: {},
      search: `${project.code}-${itemA.number}`,
    });
    expect(byCode.items.map((i) => i.id)).toEqual([itemA.id]);

    const byCustomAndPriority = await queryTimeline(member.actor, project.id, backlog, {
      filters: { priorities: ['urgent'], customFields: { [field.id]: [coreOptId] } },
    });
    expect(byCustomAndPriority.items.map((i) => i.id)).toEqual([itemA.id]);

    const onlyBlocked = await queryTimeline(member.actor, project.id, backlog, {
      filters: {},
      quickFilters: ['blocked'],
    });
    expect(onlyBlocked.items.map((i) => i.id)).toEqual([itemB.id]);
    expect(onlyBlocked.items[0].blockedByCount).toBe(1);

    const tokenRes = await queryTimeline(readOnlyToken, project.id, backlog, { filters: {} });
    expect(tokenRes.items).toHaveLength(2);

    for (const denied of [outsider.actor, exited.actor, disabled.actor, otherToken]) {
      await expect(queryTimeline(denied, project.id, backlog, { filters: {} })).rejects.toThrowError(DomainError);
      await expect(queryTimeline(denied, project.id, backlog, { filters: {} })).rejects.toMatchObject({
        code: 'not_found',
      });
    }
  });

  test('updateTimelineScheduleAction validates dates, enforces version/archive contracts, and allows archived-iteration edits', async () => {
    const ws = await seedWorkspaceAdmin();
    const admin = await seedReadyUser(ws.actor, 'tla_admin', '行动管理员');
    const member = await seedReadyUser(ws.actor, 'tla_member', '行动成员');
    const outsider = await seedReadyUser(ws.actor, 'tla_outsider', '行动外部人');

    const project = await createProject(ws.actor, { code: 'TLA', name: '排期动作测试项目', adminUserId: admin.userId });
    await setProjectMembership(admin.actor, project.id, member.userId, 'member');

    const sprint = await saveIteration(admin.actor, project.id, {
      name: '将被归档的迭代',
      startsOn: '2026-11-01',
      endsOn: '2026-11-14',
    });
    const item = await createItem(admin.actor, project.id, { title: '待排期工作项', scope: iterationScope(sprint.id) });
    const archivedItem = await createItem(admin.actor, project.id, { title: '已归档工作项', scope: backlog });
    const archivedAfter = await archiveItem(admin.actor, project.id, archivedItem.id, archivedItem.version);

    // 1. Unauthenticated -> redirects to /login
    await expect(
      updateTimelineScheduleAction(project.id, item.id, item.version, {
        startDate: '2026-11-02',
        dueDate: '2026-11-05',
      }),
    ).rejects.toThrow('NEXT_REDIRECT:/login');

    // 2. Cross-origin -> forbidden error
    currentCookie = member.cookie;
    currentOrigin = 'https://evil.example';
    expect(
      await updateTimelineScheduleAction(project.id, item.id, item.version, {
        startDate: '2026-11-02',
        dueDate: '2026-11-05',
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    // 3. Valid update -> succeeds, bumps version, revalidates all 4 paths
    currentOrigin = configuredAppUrl().origin;
    const okRes = await updateTimelineScheduleAction(project.id, item.id, item.version, {
      startDate: '2026-11-02',
      dueDate: '2026-11-05',
    });
    expect(okRes.ok).toBe(true);
    if (!okRes.ok) throw new Error('expected ok');
    expect(okRes.item).toMatchObject({ startDate: '2026-11-02', dueDate: '2026-11-05', version: item.version + 1 });
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${project.id}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${project.id}/stats`);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/workload');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/my-tasks');

    // 4. Rejects startDate > dueDate & invalid date string
    expect(
      await updateTimelineScheduleAction(project.id, item.id, okRes.item.version, {
        startDate: '2026-11-10',
        dueDate: '2026-11-05',
      }),
    ).toEqual({ ok: false, error: expect.stringContaining('开始日期') });
    expect(
      await updateTimelineScheduleAction(project.id, item.id, okRes.item.version, {
        startDate: '2026-02-30',
        dueDate: null,
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    // 5. Rejects stale version & archived work item & non-member
    expect(
      await updateTimelineScheduleAction(project.id, item.id, item.version, {
        startDate: '2026-11-03',
        dueDate: '2026-11-06',
      }),
    ).toEqual({ ok: false, error: expect.any(String) });
    expect(
      await updateTimelineScheduleAction(project.id, archivedAfter.id, archivedAfter.version, {
        startDate: '2026-11-01',
        dueDate: '2026-11-02',
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    currentCookie = outsider.cookie;
    expect(
      await updateTimelineScheduleAction(project.id, item.id, okRes.item.version, {
        startDate: '2026-11-03',
        dueDate: '2026-11-06',
      }),
    ).toEqual({ ok: false, error: expect.any(String) });

    // 6. Archived-iteration parity: ALLOWS editing existing active item in an archived iteration
    await setIterationArchived(admin.actor, project.id, sprint.id, true);
    currentCookie = member.cookie;
    const archivedIterRes = await updateTimelineScheduleAction(project.id, item.id, okRes.item.version, {
      startDate: '2026-11-04',
      dueDate: null,
    });
    expect(archivedIterRes.ok).toBe(true);
    if (!archivedIterRes.ok) throw new Error('expected ok in archived iteration');
    expect(archivedIterRes.item).toMatchObject({
      startDate: '2026-11-04',
      dueDate: null,
      version: okRes.item.version + 1,
    });

    // 7. Rejects archived project
    await setProjectArchived(admin.actor, project.id, true);
    expect(
      await updateTimelineScheduleAction(project.id, item.id, archivedIterRes.item.version, {
        startDate: '2026-11-05',
        dueDate: '2026-11-08',
      }),
    ).toEqual({ ok: false, error: expect.stringContaining('归档') });
  });
});
