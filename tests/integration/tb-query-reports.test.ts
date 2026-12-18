import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as postTbApi } from '@/app/api/tb/route';
import { addProjectMember, bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { issueToken } from '@/server/integrations/tokens';
import { issueWorkspaceToken } from '@/server/integrations/workspace-tokens';
import { createProject } from '@/server/projects/access';
import { setProjectArchived } from '@/server/projects/lifecycle';
import { addUtcDays, monthBounds, resolveTimezone, todayInTimezone } from '@/server/reporting/timezone';
import { createComment } from '@/server/work-items/comments';
import { createItem, editItem, moveItems } from '@/server/work-items/commands';
import { saveCustomField } from '@/server/work-items/custom-fields';
import { createWorkItemLink } from '@/server/work-items/links';
import { listStatuses, saveIteration, setIterationArchived } from '@/server/work-items/settings';
import { runTb } from '../../scripts/tb';
import { withTestDatabase } from '../support/setup-db';

type TbJsonResponse =
  | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

function makeRouteFetch(): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return postTbApi(new Request(url, init));
  };
}

async function execRemoteTb(argv: string[], token: string) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runTb(['--url', 'https://tb.lan', '--token', token, ...argv, '--json'], {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    stdinText: async () => '',
    fetchImpl: makeRouteFetch(),
    closeDbOnExit: false,
  });
  return { code, payload: JSON.parse(stdout.join('\n')) as TbJsonResponse, stderr: stderr.join('\n') };
}

async function execLocalTb(argv: string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runTb([...argv, '--target', 'test', '--json'], {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    stdinText: async () => '',
    closeDbOnExit: false,
  });
  return { code, payload: JSON.parse(stdout.join('\n')) as TbJsonResponse, stderr: stderr.join('\n') };
}

describe('tb cross-project query, comments list, and reports', () => {
  let clean: (() => Promise<void>) | undefined;
  let adminId: string;
  let aliceId: string;
  let bobId: string;
  let alpha: { id: string; code: string; name: string };
  let beta: { id: string; code: string; name: string };
  let omega: { id: string; code: string; name: string };
  let alphaActiveIter: { id: string; name: string };
  let alphaArchivedIter: { id: string; name: string };
  let betaActiveIter: { id: string; name: string };
  let wsReadOnlySecret: string;
  let wsCommentsSecret: string;
  let singleProjectSecret: string;
  let today: string;

  afterAll(async () => {
    await clean?.();
  });

  beforeEach(async () => {
    await clean?.();
    clean = await withTestDatabase();

    const root = await bootstrapAdmin({
      login: 'admin',
      displayName: '主管理员',
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });
    adminId = root.userId;
    const adminActor = { kind: 'user' as const, userId: adminId };

    const alice = await createAccount(adminActor, {
      login: 'alice_tm',
      displayName: 'Alice',
      email: 'alice@example.com',
    });
    await changePassword((await login('alice_tm', alice.credential)).secret, 'AlicePass123!');
    aliceId = alice.userId;

    const bob = await createAccount(adminActor, {
      login: 'bob_tm',
      displayName: 'Bob',
      email: 'bob@example.com',
    });
    await changePassword((await login('bob_tm', bob.credential)).secret, 'BobPass123!');
    bobId = bob.userId;

    today = todayInTimezone(resolveTimezone());
    const iterStart = addUtcDays(today, -7);
    const iterEnd = addUtcDays(today, 14);

    alpha = await createProject(adminActor, { code: 'ALPHA', name: '项目Alpha', adminUserId: adminId });
    beta = await createProject(adminActor, { code: 'BETA', name: '项目Beta', adminUserId: adminId });
    omega = await createProject(adminActor, { code: 'OMEGA', name: '已归档Omega', adminUserId: adminId });

    for (const proj of [alpha, beta, omega]) {
      await addProjectMember(adminActor, proj.id, 'alice_tm');
      await setProjectMembership(adminActor, proj.id, aliceId, 'member');
    }
    await addProjectMember(adminActor, alpha.id, 'bob_tm');
    await setProjectMembership(adminActor, alpha.id, bobId, 'member');

    alphaActiveIter = await saveIteration(adminActor, alpha.id, {
      name: 'Alpha-S1',
      startsOn: iterStart,
      endsOn: iterEnd,
    });
    alphaArchivedIter = await saveIteration(adminActor, alpha.id, {
      name: 'Alpha-S0',
      startsOn: addUtcDays(today, -21),
      endsOn: addUtcDays(today, -8),
    });

    betaActiveIter = await saveIteration(adminActor, beta.id, {
      name: 'Beta-S1',
      startsOn: iterStart,
      endsOn: iterEnd,
    });
    const betaArchivedIter = await saveIteration(adminActor, beta.id, {
      name: 'Beta-S0',
      startsOn: addUtcDays(today, -21),
      endsOn: addUtcDays(today, -8),
    });
    await setIterationArchived(adminActor, beta.id, betaArchivedIter.id, true);

    const omegaIter = await saveIteration(adminActor, omega.id, {
      name: 'Omega-S1',
      startsOn: iterStart,
      endsOn: iterEnd,
    });
    await createItem(adminActor, omega.id, {
      scope: { kind: 'iteration', iterationId: omegaIter.id },
      title: '已归档项目到期任务',
      assigneeId: aliceId,
      dueDate: addUtcDays(today, 2),
      estimateDays: 2,
    });
    await setProjectArchived(adminActor, omega.id, true);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    wsReadOnlySecret = (
      await issueWorkspaceToken(adminActor, {
        name: '全局巡检只读',
        expiresAt,
        scope: 'read_only',
        allowComments: false,
      })
    ).secret;
    wsCommentsSecret = (
      await issueWorkspaceToken(adminActor, {
        name: '全局含评论只读',
        expiresAt,
        scope: 'read_only',
        allowComments: true,
      })
    ).secret;
    singleProjectSecret = (
      await issueToken(adminActor, alpha.id, {
        name: '单项目只读',
        expiresAt,
        scope: 'read_only',
        allowComments: false,
      })
    ).secret;
  });

  it('queries_items_across_projects_with_due_in_days_open_blocked_and_tm_fields', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const duePlus1 = addUtcDays(today, 1);
    const duePlus2 = addUtcDays(today, 2);
    const duePlus5 = addUtcDays(today, 5);
    const dueMinus1 = addUtcDays(today, -1);

    const alphaStatuses = await listStatuses(adminActor, alpha.id);
    const alphaStarted = alphaStatuses.find((s) => s.category === 'started')!;
    const alphaDone = alphaStatuses.find((s) => s.category === 'completed')!;

    const modField = await saveCustomField(adminActor, alpha.id, {
      name: '模块',
      fieldType: 'single_select',
      required: false,
      options: [{ label: '核心' }, { label: '边缘' }],
    });
    const coreOpt = modField.options.find((o) => o.label === '核心')!;
    const edgeOpt = modField.options.find((o) => o.label === '边缘')!;

    // 1. ALPHA active: open due today+2, externalKey REQ-200, 模块=核心
    const dueSoonAlpha = await createItem(adminActor, alpha.id, {
      scope: { kind: 'iteration', iterationId: alphaActiveIter.id },
      title: 'Alpha即将到期任务',
      type: 'task',
      statusId: alphaStarted.id,
      assigneeId: aliceId,
      priority: 'high',
      startDate: today,
      dueDate: duePlus2,
      estimateDays: 2,
      externalKey: 'REQ-200',
      externalUrl: 'https://pm.lan/REQ-200',
      customFields: { [modField.id]: coreOpt.id },
    });

    // 2. ALPHA active: overdue (today-1) open task
    const overdueAlpha = await createItem(adminActor, alpha.id, {
      scope: { kind: 'iteration', iterationId: alphaActiveIter.id },
      title: 'Alpha已逾期任务',
      type: 'task',
      statusId: alphaStarted.id,
      assigneeId: bobId,
      priority: 'urgent',
      startDate: addUtcDays(today, -3),
      dueDate: dueMinus1,
      estimateDays: 1,
    });

    // 3. ALPHA active: completed task due today+2
    const doneAlpha = await createItem(adminActor, alpha.id, {
      scope: { kind: 'iteration', iterationId: alphaActiveIter.id },
      title: 'Alpha已完成任务',
      type: 'task',
      statusId: alphaDone.id,
      assigneeId: aliceId,
      dueDate: duePlus2,
      estimateDays: 1,
    });

    // 4. ALPHA active: blocked open task due today+5, 模块=边缘
    const blockedAlpha = await createItem(adminActor, alpha.id, {
      scope: { kind: 'iteration', iterationId: alphaActiveIter.id },
      title: 'Alpha被阻塞任务',
      type: 'defect',
      assigneeId: bobId,
      dueDate: duePlus5,
      estimateDays: 2,
      customFields: { [modField.id]: edgeOpt.id },
    });
    await createWorkItemLink(adminActor, alpha.id, {
      itemId: dueSoonAlpha.id,
      targetItemId: blockedAlpha.id,
      direction: 'blocks',
    });

    // 5. ALPHA active: unassigned & unscheduled & unestimated task with externalKey REQ-201
    const bareAlpha = await createItem(adminActor, alpha.id, {
      scope: { kind: 'iteration', iterationId: alphaActiveIter.id },
      title: 'Alpha无排期无负责人无估时',
      type: 'requirement',
      externalKey: 'REQ-201',
    });

    // 6. ALPHA archived iteration: open task due today+2 (excluded by default active scope)
    await createItem(adminActor, alpha.id, {
      scope: { kind: 'iteration', iterationId: alphaArchivedIter.id },
      title: 'Alpha已归档迭代任务',
      assigneeId: aliceId,
      dueDate: duePlus2,
      estimateDays: 1,
    });
    await setIterationArchived(adminActor, alpha.id, alphaArchivedIter.id, true);

    // 7. BETA active: open task due today+1, externalKey BUG-300
    const dueSoonBeta = await createItem(adminActor, beta.id, {
      scope: { kind: 'iteration', iterationId: betaActiveIter.id },
      title: 'Beta即将到期缺陷',
      type: 'defect',
      assigneeId: aliceId,
      priority: 'urgent',
      startDate: today,
      dueDate: duePlus1,
      estimateDays: 3,
      externalKey: 'BUG-300',
    });

    // 1) Cross-project --open --due-in-days 3 (default active projects & active scopes)
    const dueSoonRes = await execRemoteTb(['items', 'list', '--open', '--due-in-days', '3'], wsReadOnlySecret);
    expect(dueSoonRes.code).toBe(0);
    expect(dueSoonRes.payload.ok).toBe(true);
    if (!dueSoonRes.payload.ok) return;
    expect(dueSoonRes.payload.data.projects).toHaveLength(2);
    expect(dueSoonRes.payload.data.project).toBeUndefined();
    expect(dueSoonRes.payload.data.total).toBe(2);
    const dueSoonItems = dueSoonRes.payload.data.items as Array<Record<string, unknown>>;
    expect(dueSoonItems.map((i) => i.id)).toEqual([dueSoonBeta.id, dueSoonAlpha.id]);

    const alphaHit = dueSoonItems.find((i) => i.id === dueSoonAlpha.id)!;
    expect(alphaHit).toMatchObject({
      projectId: alpha.id,
      projectCode: 'ALPHA',
      projectName: '项目Alpha',
      shortNumber: `ALPHA-${dueSoonAlpha.number}`,
      assigneeLogin: 'alice_tm',
      statusName: alphaStarted.name,
      statusCategory: 'started',
      iterationName: 'Alpha-S1',
      externalKey: 'REQ-200',
      url: `https://tb.lan/projects/${alpha.id}/items/${dueSoonAlpha.id}`,
    });

    // 2) Add --include-overdue: hits overdueAlpha too, still excludes completed/archived
    const withOverdueRes = await execRemoteTb(
      ['items', 'list', '--open', '--due-in-days', '3', '--include-overdue'],
      wsReadOnlySecret,
    );
    expect(withOverdueRes.code).toBe(0);
    if (withOverdueRes.payload.ok) {
      const ids = (withOverdueRes.payload.data.items as Array<{ id: string }>).map((i) => i.id);
      expect(ids).toEqual([overdueAlpha.id, dueSoonBeta.id, dueSoonAlpha.id]);
    }

    // 3) --overdue
    const overdueRes = await execRemoteTb(['items', 'list', '--overdue'], wsReadOnlySecret);
    expect(overdueRes.code).toBe(0);
    if (overdueRes.payload.ok) {
      expect((overdueRes.payload.data.items as Array<{ id: string }>).map((i) => i.id)).toEqual([overdueAlpha.id]);
    }

    // 4) --blocked
    const blockedRes = await execRemoteTb(['items', 'list', '--blocked'], wsReadOnlySecret);
    expect(blockedRes.code).toBe(0);
    if (blockedRes.payload.ok) {
      expect((blockedRes.payload.data.items as Array<{ id: string }>).map((i) => i.id)).toEqual([blockedAlpha.id]);
    }

    // 5) --unassigned, --unscheduled, --unestimated
    for (const flag of ['--unassigned', '--unscheduled', '--unestimated']) {
      const res = await execRemoteTb(['items', 'list', flag], wsReadOnlySecret);
      expect(res.code).toBe(0);
      if (res.payload.ok) {
        expect((res.payload.data.items as Array<{ id: string }>).map((i) => i.id)).toEqual([bareAlpha.id]);
      }
    }

    // 6) --status-category unstarted,started
    const statusCatRes = await execRemoteTb(
      ['items', 'list', '--status-category', 'unstarted,started'],
      wsReadOnlySecret,
    );
    expect(statusCatRes.code).toBe(0);
    if (statusCatRes.payload.ok) {
      const ids = (statusCatRes.payload.data.items as Array<{ id: string }>).map((i) => i.id);
      expect(ids).not.toContain(doneAlpha.id);
      expect(ids).toContain(dueSoonAlpha.id);
      expect(ids).toContain(dueSoonBeta.id);
    }

    // 7) --external-key prefix & exact
    const extPrefixRes = await execRemoteTb(['items', 'list', '--external-key', 'REQ-*'], wsReadOnlySecret);
    expect(extPrefixRes.code).toBe(0);
    if (extPrefixRes.payload.ok) {
      const ids = (extPrefixRes.payload.data.items as Array<{ id: string }>).map((i) => i.id);
      expect(ids).toEqual([dueSoonAlpha.id, bareAlpha.id]);
    }

    // 8) --projects ALPHA (returns { projects, total, items })
    const projectsFilterRes = await execRemoteTb(['items', 'list', '--projects', 'ALPHA'], wsReadOnlySecret);
    expect(projectsFilterRes.code).toBe(0);
    if (projectsFilterRes.payload.ok) {
      expect(projectsFilterRes.payload.data.project).toBeUndefined();
      expect((projectsFilterRes.payload.data.projects as Array<{ code: string }>).map((p) => p.code)).toEqual([
        'ALPHA',
      ]);
      const items = projectsFilterRes.payload.data.items as Array<{ projectCode: string }>;
      expect(items.length).toBe(5);
      expect(items.every((i) => i.projectCode === 'ALPHA')).toBe(true);
    }

    // 9) Single-project --project ALPHA with --field "模块=核心" & repeatable --field
    const singleFieldRes = await execRemoteTb(
      ['items', 'list', '--project', 'ALPHA', '--field', '模块=核心'],
      wsReadOnlySecret,
    );
    expect(singleFieldRes.code).toBe(0);
    if (singleFieldRes.payload.ok) {
      expect((singleFieldRes.payload.data.project as { code: string }).code).toBe('ALPHA');
      expect(singleFieldRes.payload.data.projects).toBeUndefined();
      expect((singleFieldRes.payload.data.items as Array<{ id: string }>).map((i) => i.id)).toEqual([dueSoonAlpha.id]);
    }

    const multiFieldRes = await execRemoteTb(
      ['items', 'list', '--project', 'ALPHA', '--field', '模块=核心', '--field', '模块=边缘'],
      wsReadOnlySecret,
    );
    expect(multiFieldRes.code).toBe(0);
    if (multiFieldRes.payload.ok) {
      expect((multiFieldRes.payload.data.items as Array<{ id: string }>).map((i) => i.id)).toEqual([
        dueSoonAlpha.id,
        blockedAlpha.id,
      ]);
    }

    // 10) --due-after / --due-before closed interval (does not filter completed unless --open)
    const dueRangeRes = await execRemoteTb(
      ['items', 'list', '--project', 'ALPHA', '--due-after', duePlus2, '--due-before', duePlus2],
      wsReadOnlySecret,
    );
    expect(dueRangeRes.code).toBe(0);
    if (dueRangeRes.payload.ok) {
      expect((dueRangeRes.payload.data.items as Array<{ id: string }>).map((i) => i.id)).toEqual([
        dueSoonAlpha.id,
        doneAlpha.id,
      ]);
    }

    // Single-project token blocked on --projects
    const singleProjMultiRes = await execRemoteTb(['items', 'list', '--projects', 'ALPHA'], singleProjectSecret);
    expect(singleProjMultiRes.code).toBe(1);
    if (!singleProjMultiRes.payload.ok) {
      expect(singleProjMultiRes.payload.error.code).toBe('FORBIDDEN');
    }

    // 11) Cross-project --assignee by login, --limit with total preserved, --sort, --include-archived-projects, --scope all
    const assigneeRes = await execRemoteTb(
      ['items', 'list', '--open', '--assignee', 'alice_tm', '--sort', 'priority:desc,number:asc', '--limit', '1'],
      wsReadOnlySecret,
    );
    expect(assigneeRes.code).toBe(0);
    if (assigneeRes.payload.ok) {
      expect(assigneeRes.payload.data.total).toBe(2);
      const limited = assigneeRes.payload.data.items as Array<{ id: string }>;
      expect(limited).toHaveLength(1);
      expect(limited[0]?.id).toBe(dueSoonBeta.id);
    }

    const withArchProjRes = await execRemoteTb(
      ['items', 'list', '--open', '--due-in-days', '3', '--include-archived-projects'],
      wsReadOnlySecret,
    );
    expect(withArchProjRes.code).toBe(0);
    if (withArchProjRes.payload.ok) {
      expect((withArchProjRes.payload.data.projects as Array<{ code: string }>).map((p) => p.code)).toContain('OMEGA');
      expect(withArchProjRes.payload.data.total).toBe(3);
    }

    const scopeAllRes = await execRemoteTb(
      ['items', 'list', '--project', 'ALPHA', '--scope', 'all', '--open', '--due-in-days', '3'],
      wsReadOnlySecret,
    );
    expect(scopeAllRes.code).toBe(0);
    if (scopeAllRes.payload.ok) {
      expect(scopeAllRes.payload.data.total).toBe(2);
    }

    // 12) Empty-string filter flags and out-of-range --due-in-days must fail with INVALID_INPUT
    for (const argv of [
      ['items', 'list', '--type', ''],
      ['items', 'list', '--priority', ''],
      ['items', 'list', '--status-category', ''],
      ['items', 'list', '--due-in-days', '100000000'],
      ['items', 'list', '--due-in-days', '36501'],
      ['items', 'list', '--due-in-days', '-1'],
    ]) {
      const badRes = await execRemoteTb(argv, wsReadOnlySecret);
      expect(badRes.code, `expected exit 1 for ${argv.join(' ')}`).toBe(1);
      expect(badRes.payload.ok).toBe(false);
      if (!badRes.payload.ok) {
        expect(badRes.payload.error.code).toBe('INVALID_INPUT');
      }
    }

    const maxDueDaysRes = await execRemoteTb(['items', 'list', '--due-in-days', '36500'], wsReadOnlySecret);
    expect(maxDueDaysRes.code).toBe(0);
  });

  it('supports_readonly_item_comments_list_respecting_allow_comments', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const aliceActor = { kind: 'user' as const, userId: aliceId };
    const item = await createItem(adminActor, alpha.id, {
      scope: { kind: 'backlog' },
      title: '评论分页工作项',
      externalKey: 'CMT-1',
    });
    await createComment(aliceActor, alpha.id, item.id, { body: '第一条评论' });
    await createComment(adminActor, alpha.id, item.id, { body: '第二条评论' });

    const page1 = await execRemoteTb(
      ['items', 'comments', 'list', '--project', 'ALPHA', '--item', `ALPHA-${item.number}`, '--limit', '1'],
      wsCommentsSecret,
    );
    expect(page1.code).toBe(0);
    expect(page1.payload.ok).toBe(true);
    if (!page1.payload.ok) return;
    expect(page1.payload.command).toBe('items comments list');
    const items1 = page1.payload.data.items as Array<{ body: string; author: { login: string } }>;
    expect(items1).toHaveLength(1);
    expect(items1[0]?.body).toBe('第一条评论');
    expect(items1[0]?.author.login).toBe('alice_tm');
    const cursor = page1.payload.data.nextCursor as string | null;
    expect(typeof cursor).toBe('string');

    const page2 = await execRemoteTb(
      ['items', 'comments', 'list', '--project', 'ALPHA', '--item', 'ext:CMT-1', '--cursor', cursor!, '--limit', '1'],
      wsCommentsSecret,
    );
    expect(page2.code).toBe(0);
    if (page2.payload.ok) {
      const items2 = page2.payload.data.items as Array<{ body: string; author: { login: string } }>;
      expect(items2).toHaveLength(1);
      expect(items2[0]?.body).toBe('第二条评论');
      expect(items2[0]?.author.login).toBe('admin');
      expect(page2.payload.data.nextCursor).toBeNull();
    }

    // Disallowed when allowComments is false
    const denied = await execRemoteTb(
      ['items', 'comments', 'list', '--project', 'ALPHA', '--item', `ALPHA-${item.number}`],
      wsReadOnlySecret,
    );
    expect(denied.code).toBe(1);
    if (!denied.payload.ok) {
      expect(denied.payload.error.code).toBe('FORBIDDEN');
    }
  });

  it('supports_reports_changes_analytics_and_workload_with_member_logins', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const fromIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const toIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const currentMonth = today.slice(0, 7);
    const { monthStart, monthEnd } = monthBounds(currentMonth);

    // Move item into Alpha active iteration (generates moved_in in single-scope and moved in cross-project)
    const alphaBacklogItem = await createItem(adminActor, alpha.id, {
      scope: { kind: 'backlog' },
      title: 'Alpha迁入任务',
      assigneeId: aliceId,
      startDate: monthStart,
      dueDate: monthEnd,
      estimateDays: 20,
    });
    await moveItems(adminActor, alpha.id, {
      ids: [alphaBacklogItem.id],
      source: { kind: 'backlog' },
      target: { kind: 'iteration', iterationId: alphaActiveIter.id },
    });

    // Small item for Bob in Alpha
    await createItem(adminActor, alpha.id, {
      scope: { kind: 'iteration', iterationId: alphaActiveIter.id },
      title: 'Alpha正常负荷任务',
      assigneeId: bobId,
      startDate: monthStart,
      dueDate: monthEnd,
      estimateDays: 2,
    });

    // Move & complete an item in Beta so Alice is overloaded (> 21d default monthly capacity)
    const betaStatuses = await listStatuses(adminActor, beta.id);
    const betaDone = betaStatuses.find((s) => s.category === 'completed')!;
    const betaBacklogItem = await createItem(adminActor, beta.id, {
      scope: { kind: 'backlog' },
      title: 'Beta跨项目任务',
      assigneeId: aliceId,
      startDate: monthStart,
      dueDate: monthEnd,
      estimateDays: 10,
    });
    await moveItems(adminActor, beta.id, {
      ids: [betaBacklogItem.id],
      source: { kind: 'backlog' },
      target: { kind: 'iteration', iterationId: betaActiveIter.id },
    });
    await editItem(adminActor, beta.id, betaBacklogItem.id, betaBacklogItem.version + 1, {
      statusId: betaDone.id,
    });

    // 1) Single-project concrete-scope reports changes with moved_in
    const singleChanges = await execRemoteTb(
      [
        'reports',
        'changes',
        '--project',
        'ALPHA',
        '--scope',
        'Alpha-S1',
        '--from',
        fromIso,
        '--to',
        toIso,
        '--category',
        'moved_in',
      ],
      wsReadOnlySecret,
    );
    expect(singleChanges.code).toBe(0);
    if (singleChanges.payload.ok) {
      const items = singleChanges.payload.data.items as Array<Record<string, unknown>>;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        category: 'moved_in',
        projectCode: 'ALPHA',
        shortNumber: `ALPHA-${alphaBacklogItem.number}`,
        actorLogin: 'admin',
        afterAssigneeLogin: 'alice_tm',
        url: `https://tb.lan/projects/${alpha.id}/items/${alphaBacklogItem.id}`,
      });
    }

    // 2) Cross-project reports changes (default --scope all)
    const crossChanges = await execRemoteTb(['reports', 'changes', '--from', fromIso, '--to', toIso], wsReadOnlySecret);
    expect(crossChanges.code).toBe(0);
    if (crossChanges.payload.ok) {
      const items = crossChanges.payload.data.items as Array<Record<string, unknown>>;
      const projectCodes = new Set(items.map((i) => i.projectCode));
      expect(projectCodes.has('ALPHA')).toBe(true);
      expect(projectCodes.has('BETA')).toBe(true);
      const movedEvents = items.filter((i) => i.kind === 'moved');
      expect(movedEvents.length).toBeGreaterThanOrEqual(2);
      for (const ev of movedEvents) {
        expect(ev.category).toBe('moved');
        expect(typeof ev.projectCode).toBe('string');
        expect(typeof ev.shortNumber).toBe('string');
        expect(ev.actorLogin).toBe('admin');
        expect(ev.afterAssigneeLogin).toBe('alice_tm');
        expect(typeof ev.url).toBe('string');
      }
    }

    // Cross-project reports changes rejects --category moved_in
    const badCat = await execRemoteTb(
      ['reports', 'changes', '--from', fromIso, '--to', toIso, '--category', 'moved_in'],
      wsReadOnlySecret,
    );
    expect(badCat.code).toBe(1);
    if (!badCat.payload.ok) {
      expect(badCat.payload.error.code).toBe('INVALID_INPUT');
    }

    // Single-project --scope all supports --category moved and rejects --category moved_in
    const singleScopeAllMoved = await execRemoteTb(
      [
        'reports',
        'changes',
        '--project',
        'ALPHA',
        '--scope',
        'all',
        '--from',
        fromIso,
        '--to',
        toIso,
        '--category',
        'moved',
      ],
      singleProjectSecret,
    );
    expect(singleScopeAllMoved.code).toBe(0);
    if (singleScopeAllMoved.payload.ok) {
      const items = singleScopeAllMoved.payload.data.items as Array<{ category: string; shortNumber: string }>;
      expect(items).toHaveLength(1);
      expect(items[0]?.category).toBe('moved');
      expect(items[0]?.shortNumber).toBe(`ALPHA-${alphaBacklogItem.number}`);
    }

    const singleScopeAllBadCat = await execRemoteTb(
      ['reports', 'changes', '--project', 'ALPHA', '--from', fromIso, '--to', toIso, '--category', 'moved_in'],
      singleProjectSecret,
    );
    expect(singleScopeAllBadCat.code).toBe(1);
    if (!singleScopeAllBadCat.payload.ok) {
      expect(singleScopeAllBadCat.payload.error.code).toBe('INVALID_INPUT');
    }

    // 3) reports analytics
    const analyticsRes = await execRemoteTb(
      ['reports', 'analytics', '--project', 'ALPHA', '--iteration', 'Alpha-S1'],
      wsReadOnlySecret,
    );
    expect(analyticsRes.code).toBe(0);
    if (analyticsRes.payload.ok) {
      expect((analyticsRes.payload.data.kpis as { totalCount: number }).totalCount).toBe(2);
      const members = analyticsRes.payload.data.members as Array<{ assigneeLogin: string | null }>;
      expect(members.map((m) => m.assigneeLogin)).toEqual(expect.arrayContaining(['alice_tm', 'bob_tm']));
    }

    // 4) reports workload (cross-project, local & remote, --only-overloaded, --projects)
    const workloadRes = await execRemoteTb(['reports', 'workload', '--month', currentMonth], wsReadOnlySecret);
    expect(workloadRes.code).toBe(0);
    if (workloadRes.payload.ok) {
      const members = workloadRes.payload.data.members as Array<{
        assigneeLogin: string | null;
        status: string | null;
      }>;
      expect(members.map((m) => m.assigneeLogin)).toEqual(expect.arrayContaining(['alice_tm', 'bob_tm']));
    }

    const betaWorkloadRes = await execRemoteTb(
      ['reports', 'workload', '--projects', 'BETA', '--month', currentMonth],
      wsReadOnlySecret,
    );
    expect(betaWorkloadRes.code).toBe(0);
    if (betaWorkloadRes.payload.ok) {
      const selected = betaWorkloadRes.payload.data.selectedProjectIds as string[];
      expect(selected).toEqual([beta.id]);
    }

    const overloadedRes = await execLocalTb(['reports', 'workload', '--month', currentMonth, '--only-overloaded']);
    expect(overloadedRes.code).toBe(0);
    if (overloadedRes.payload.ok) {
      const members = overloadedRes.payload.data.members as Array<{
        assigneeLogin: string | null;
        status: string | null;
      }>;
      expect(members).toHaveLength(1);
      expect(members[0]?.assigneeLogin).toBe('alice_tm');
      expect(members[0]?.status).toBe('overloaded');
    }

    // Archived or unjoined project in --projects must fail explicitly rather than silently dropping to empty report
    const archivedWorkloadRes = await execLocalTb([
      'reports',
      'workload',
      '--projects',
      'OMEGA',
      '--month',
      currentMonth,
    ]);
    expect(archivedWorkloadRes.code).toBe(1);
    expect(archivedWorkloadRes.payload.ok).toBe(false);
    if (!archivedWorkloadRes.payload.ok) {
      expect(archivedWorkloadRes.payload.error.code).toBe('INVALID_INPUT');
    }

    const gamma = await createProject(adminActor, { code: 'GAMMA', name: '未加入项目Gamma', adminUserId: aliceId });
    const unjoinedLocalWorkload = await execLocalTb([
      'reports',
      'workload',
      '--projects',
      'GAMMA',
      '--month',
      currentMonth,
    ]);
    expect(unjoinedLocalWorkload.code).toBe(1);
    expect(unjoinedLocalWorkload.payload.ok).toBe(false);
    if (!unjoinedLocalWorkload.payload.ok) {
      expect(unjoinedLocalWorkload.payload.error.code).toBe('FORBIDDEN');
    }
    const unjoinedRemoteWorkload = await execRemoteTb(
      ['reports', 'workload', '--projects', 'GAMMA', '--month', currentMonth],
      wsReadOnlySecret,
    );
    expect(unjoinedRemoteWorkload.code).toBe(0);
    if (unjoinedRemoteWorkload.payload.ok) {
      expect(unjoinedRemoteWorkload.payload.data.selectedProjectIds).toEqual([gamma.id]);
    }

    for (const argv of [
      ['reports', 'changes', '--from', fromIso, '--to', toIso, '--type', ''],
      ['reports', 'analytics', '--project', 'ALPHA', '--iteration', 'Alpha-S1', '--type', ''],
      ['reports', 'workload', '--month', currentMonth, '--type', ''],
    ]) {
      const badTypeRes = await execRemoteTb(argv, wsReadOnlySecret);
      expect(badTypeRes.code, `expected exit 1 for ${argv.join(' ')}`).toBe(1);
      expect(badTypeRes.payload.ok).toBe(false);
      if (!badTypeRes.payload.ok) {
        expect(badTypeRes.payload.error.code).toBe('INVALID_INPUT');
      }
    }

    // Local workspace admin who did NOT join GAMMA cannot bypass requireProject on items list or reports changes
    const unjoinedLocalItems = await execLocalTb(['items', 'list', '--project', 'GAMMA']);
    expect(unjoinedLocalItems.code).toBe(1);
    expect(unjoinedLocalItems.payload.ok).toBe(false);

    const unjoinedLocalMultiItems = await execLocalTb(['items', 'list', '--projects', 'ALPHA,GAMMA']);
    expect(unjoinedLocalMultiItems.code).toBe(1);
    expect(unjoinedLocalMultiItems.payload.ok).toBe(false);
    if (!unjoinedLocalMultiItems.payload.ok) {
      expect(unjoinedLocalMultiItems.payload.error.code).toBe('FORBIDDEN');
    }

    const unjoinedLocalChanges = await execLocalTb([
      'reports',
      'changes',
      '--project',
      'GAMMA',
      '--from',
      fromIso,
      '--to',
      toIso,
    ]);
    expect(unjoinedLocalChanges.code).toBe(1);
    expect(unjoinedLocalChanges.payload.ok).toBe(false);

    // Contradictory --overdue + --due-in-days and out-of-range --limit fail with INVALID_INPUT
    for (const argv of [
      ['items', 'list', '--overdue', '--due-in-days', '3'],
      ['items', 'list', '--limit', '100000000000000000000'],
      ['items', 'list', '--limit', '10001'],
    ]) {
      const badQuery = await execRemoteTb(argv, wsReadOnlySecret);
      expect(badQuery.code, `expected exit 1 for ${argv.join(' ')}`).toBe(1);
      expect(badQuery.payload.ok).toBe(false);
      if (!badQuery.payload.ok) {
        expect(badQuery.payload.error.code).toBe('INVALID_INPUT');
      }
    }
  });
});
