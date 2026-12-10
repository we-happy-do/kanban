import { afterAll, beforeAll, expect, test } from 'vitest';
import { DomainError, type Actor, type Id, type Scope } from '@/shared/contracts';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';

const backlog: Scope = { kind: 'backlog' };
let cleanup: () => Promise<void>;
let actor: Actor;
let commands: typeof import('../../src/server/work-items/commands');
let events: typeof import('../../src/server/work-items/events');
let hierarchy: typeof import('../../src/server/work-items/hierarchy');
let sequence = 0;

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({
    login: 'root',
    displayName: '管理员',
    password: 'Schedule estimates tests 2026!',
  });
  actor = { kind: 'user', userId };
  commands = await import('../../src/server/work-items/commands');
  events = await import('../../src/server/work-items/events');
  hierarchy = await import('../../src/server/work-items/hierarchy');
});

afterAll(async () => {
  await cleanup?.();
});

const project = async (): Promise<Id> =>
  (
    await createProject(actor, {
      name: '排期项目',
      code: `SCH${++sequence}`,
      adminUserId: actor.kind === 'user' ? actor.userId : '',
    })
  ).id;

async function expectInvalidDomainError(run: () => Promise<unknown>, messageIncludes?: string) {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(DomainError);
  expect((caught as DomainError).code).toBe('invalid');
  if (messageIncludes) {
    expect((caught as DomainError).message).toContain(messageIncludes);
  }
}

test('creates_and_edits_schedule_dates_and_estimate_days', async () => {
  const p = await project();
  const created = await commands.createItem(actor, p, {
    title: '排期与人天任务',
    scope: backlog,
    startDate: '2026-04-01',
    dueDate: '2026-04-05',
    estimateDays: 2.5,
  });

  expect(typeof created.estimateDays).toBe('number');
  expect(created.estimateDays).toBe(2.5);
  expect(created.startDate).toBe('2026-04-01');
  expect(created.dueDate).toBe('2026-04-05');
  expect(created.version).toBe(1);

  const zeroed = await commands.editItem(actor, p, created.id, created.version, {
    estimateDays: 0,
  });
  expect(zeroed.version).toBe(2);
  expect(typeof zeroed.estimateDays).toBe('number');
  expect(zeroed.estimateDays).toBe(0);

  const tenth = await commands.editItem(actor, p, created.id, zeroed.version, {
    estimateDays: 0.1,
  });
  expect(tenth.version).toBe(3);
  expect(typeof tenth.estimateDays).toBe('number');
  expect(tenth.estimateDays).toBe(0.1);

  const itemEvents = await events.listItemEvents(actor, p, created.id);
  expect(itemEvents.map((e) => e.kind)).toEqual(['created']);

  const cleared = await commands.editItem(actor, p, created.id, tenth.version, {
    estimateDays: null,
    startDate: null,
  });
  expect(cleared.version).toBe(4);
  expect(cleared.estimateDays).toBeNull();
  expect(cleared.startDate).toBeNull();
  expect(cleared.dueDate).toBe('2026-04-05');

  const child = await commands.createItem(actor, p, {
    title: '子任务',
    scope: backlog,
    parentId: created.id,
    estimateDays: 1.25,
  });
  const children = await hierarchy.listItemChildren(actor, p, created.id);
  expect(children).toHaveLength(1);
  expect(children[0].id).toBe(child.id);
  expect(typeof children[0].estimateDays).toBe('number');
  expect(children[0].estimateDays).toBe(1.25);
});

test('rejects_invalid_date_order_and_estimate_bounds', async () => {
  const p = await project();

  await expectInvalidDomainError(
    () =>
      commands.createItem(actor, p, {
        title: '倒挂排期',
        scope: backlog,
        startDate: '2026-04-10',
        dueDate: '2026-04-05',
      }),
    '计划开始日期不能晚于截止日期',
  );

  const item = await commands.createItem(actor, p, {
    title: '仅设截止日期',
    scope: backlog,
    dueDate: '2026-04-10',
  });
  expect(item.startDate).toBeNull();
  expect(item.dueDate).toBe('2026-04-10');

  await expectInvalidDomainError(
    () => commands.editItem(actor, p, item.id, item.version, { startDate: '2026-04-12' }),
    '计划开始日期不能晚于截止日期',
  );

  const unchanged = await commands.getItem(actor, p, item.id);
  expect(unchanged.version).toBe(item.version);
  expect(unchanged.startDate).toBeNull();
  expect(unchanged.dueDate).toBe('2026-04-10');

  for (const invalidEstimate of [-0.5, 999.01, 1.234, Number.NaN]) {
    await expectInvalidDomainError(() =>
      commands.createItem(actor, p, {
        title: '非法预估',
        scope: backlog,
        estimateDays: invalidEstimate,
      }),
    );
    await expectInvalidDomainError(() =>
      commands.editItem(actor, p, item.id, item.version, { estimateDays: invalidEstimate }),
    );
  }
});

test('sorts_and_paginates_by_estimate_days_and_start_date_with_nulls_last', async () => {
  const { defaultView, queryTable } = await import('../../src/server/views/queries');
  const p = await project();

  const sampleEstimates: Array<number | null> = [0, 0.5, 12.5, null];
  const sampleStarts: Array<string | null> = ['2026-04-01', '2026-04-15', '2026-05-01', null];
  for (let i = 0; i < 52; i++) {
    await commands.createItem(actor, p, {
      title: `排序项-${String(i + 1).padStart(2, '0')}`,
      scope: backlog,
      estimateDays: sampleEstimates[i % sampleEstimates.length],
      startDate: sampleStarts[i % sampleStarts.length],
    });
  }

  async function fetchAllPages(key: 'estimateDays' | 'startDate', direction: 'asc' | 'desc') {
    const config = {
      ...defaultView,
      sort: [{ key, direction }] as unknown as typeof defaultView.sort,
    };
    const page1 = await queryTable(actor, p, backlog, { config, layout: 'flat' });
    expect(page1.kind).toBe('flat');
    if (page1.kind !== 'flat') throw new Error('Expected flat page 1');
    expect(page1.items).toHaveLength(50);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await queryTable(actor, p, backlog, { config, layout: 'flat', cursor: page1.nextCursor! });
    expect(page2.kind).toBe('flat');
    if (page2.kind !== 'flat') throw new Error('Expected flat page 2');
    expect(page2.items).toHaveLength(2);
    expect(page2.nextCursor).toBeNull();

    const all = [...page1.items, ...page2.items];
    expect(new Set(all.map((w) => w.id)).size).toBe(52);
    return all;
  }

  // estimateDays ASC: 0 first, 12.5 before null, nulls last
  const estAsc = await fetchAllPages('estimateDays', 'asc');
  expect(estAsc[0].estimateDays).toBe(0);
  const firstNullEstAsc = estAsc.findIndex((w) => w.estimateDays === null);
  expect(firstNullEstAsc).toBe(39);
  expect(estAsc[firstNullEstAsc - 1].estimateDays).toBe(12.5);
  expect(estAsc.slice(firstNullEstAsc).every((w) => w.estimateDays === null)).toBe(true);
  for (let i = 1; i < firstNullEstAsc; i++) {
    expect(estAsc[i].estimateDays!).toBeGreaterThanOrEqual(estAsc[i - 1].estimateDays!);
  }

  // estimateDays DESC: 12.5 first, 0 before null, nulls STILL last
  const estDesc = await fetchAllPages('estimateDays', 'desc');
  expect(estDesc[0].estimateDays).toBe(12.5);
  const firstNullEstDesc = estDesc.findIndex((w) => w.estimateDays === null);
  expect(firstNullEstDesc).toBe(39);
  expect(estDesc[firstNullEstDesc - 1].estimateDays).toBe(0);
  expect(estDesc.slice(firstNullEstDesc).every((w) => w.estimateDays === null)).toBe(true);
  for (let i = 1; i < firstNullEstDesc; i++) {
    expect(estDesc[i].estimateDays!).toBeLessThanOrEqual(estDesc[i - 1].estimateDays!);
  }

  // startDate ASC: 2026-04-01 first, 2026-05-01 before null, nulls last
  const startAsc = await fetchAllPages('startDate', 'asc');
  expect(startAsc[0].startDate).toBe('2026-04-01');
  const firstNullStartAsc = startAsc.findIndex((w) => w.startDate === null);
  expect(firstNullStartAsc).toBe(39);
  expect(startAsc[firstNullStartAsc - 1].startDate).toBe('2026-05-01');
  expect(startAsc.slice(firstNullStartAsc).every((w) => w.startDate === null)).toBe(true);

  // startDate DESC: 2026-05-01 first, 2026-04-01 before null, nulls STILL last
  const startDesc = await fetchAllPages('startDate', 'desc');
  expect(startDesc[0].startDate).toBe('2026-05-01');
  const firstNullStartDesc = startDesc.findIndex((w) => w.startDate === null);
  expect(firstNullStartDesc).toBe(39);
  expect(startDesc[firstNullStartDesc - 1].startDate).toBe('2026-04-01');
  expect(startDesc.slice(firstNullStartDesc).every((w) => w.startDate === null)).toBe(true);
});

test('exports_start_date_and_estimate_days_to_csv', async () => {
  const { defaultView } = await import('../../src/server/views/queries');
  const { exportTableCsv } = await import('../../src/server/views/csv');
  const p = await project();

  await commands.createItem(actor, p, {
    title: '有排期与人天',
    scope: backlog,
    startDate: '2026-04-01',
    dueDate: '2026-04-05',
    estimateDays: 2.5,
  });
  await commands.createItem(actor, p, {
    title: '无排期与人天',
    scope: backlog,
  });

  const res = await exportTableCsv(actor, p, backlog, { config: defaultView });
  const text = await res.text();
  const lines = text.trimEnd().split('\r\n');
  expect(lines).toHaveLength(3);
  const headers = lines[0].split(',').map((c) => c.slice(1, -1));
  expect(headers).toContain('计划开始');
  expect(headers).toContain('预估人天');
  const startIdx = headers.indexOf('计划开始');
  const estIdx = headers.indexOf('预估人天');

  const row1 = lines[1].split(',').map((c) => c.slice(1, -1));
  expect(row1[startIdx]).toBe('2026-04-01');
  expect(row1[estIdx]).toBe('2.5');

  const row2 = lines[2].split(',').map((c) => c.slice(1, -1));
  expect(row2[startIdx]).toBe('');
  expect(row2[estIdx]).toBe('');
});

test('exposes_schedule_and_estimate_fields_in_api_and_mcp_without_pii', async () => {
  const { createAccount, setProjectMembership } = await import('../../src/server/accounts/admin');
  const { listStatuses, saveIteration } = await import('../../src/server/work-items/settings');
  const { issueToken, authenticateToken } = await import('../../src/server/integrations/tokens');
  const { read } = await import('../../src/server/integrations/read-model');
  const { listMemberItems } = await import('../../src/server/reporting/members');

  const p = await project();
  const dev = await createAccount(actor, {
    login: 'dev-secret-login',
    displayName: '研发甲',
    email: 'dev-secret@example.test',
  });
  await setProjectMembership(actor, p, dev.userId, 'member');

  const iter = await saveIteration(actor, p, { name: 'Sprint 1', startsOn: '2026-04-01', endsOn: '2026-04-14' });
  const scope: Scope = { kind: 'iteration', iterationId: iter.id };
  const [openStatus, , doneStatus] = await listStatuses(actor, p);

  // Parent task (estimateDays 10) with 2 child tasks (2.5 done, 1.5 open) in same iteration
  const parentTask = await commands.createItem(actor, p, {
    title: '父任务',
    description: 'PRIVATE_TASK_DESCRIPTION_DO_NOT_LEAK',
    type: 'task',
    statusId: openStatus.id,
    assigneeId: dev.userId,
    scope,
    startDate: '2026-04-01',
    dueDate: '2026-04-10',
    estimateDays: 10,
  });
  const childDone = await commands.createItem(actor, p, {
    title: '已完成子任务',
    type: 'task',
    statusId: doneStatus.id,
    assigneeId: dev.userId,
    scope,
    parentId: parentTask.id,
    estimateDays: 2.5,
  });
  const childOpen = await commands.createItem(actor, p, {
    title: '未完成子任务',
    type: 'task',
    statusId: openStatus.id,
    assigneeId: dev.userId,
    scope,
    parentId: parentTask.id,
    estimateDays: 1.5,
  });

  // Requirement parent (estimateDays 5) with a task child (estimateDays 2)
  const parentReq = await commands.createItem(actor, p, {
    title: '父需求',
    type: 'requirement',
    statusId: openStatus.id,
    assigneeId: dev.userId,
    scope,
    estimateDays: 5,
  });
  await commands.createItem(actor, p, {
    title: '需求下的任务',
    type: 'task',
    statusId: openStatus.id,
    assigneeId: dev.userId,
    scope,
    parentId: parentReq.id,
    estimateDays: 2,
  });

  const token = await issueToken(actor, p, {
    name: '只读测试令牌',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const tokenActor = await authenticateToken(token.secret);
  expect(tokenActor).not.toBeNull();

  // list_items (list & single-item)
  const listed = (await read('list_items', tokenActor!, { projectId: p, scope })) as {
    items: Array<Record<string, unknown>>;
  };
  const listedParent = listed.items.find((x) => x.id === parentTask.id);
  expect(listedParent).toMatchObject({
    startDate: '2026-04-01',
    dueDate: '2026-04-10',
    estimateDays: 4,
    estimateRolledUp: true,
  });
  const single = (await read('list_items', tokenActor!, { projectId: p, scope, itemId: childDone.id })) as {
    items: Array<Record<string, unknown>>;
  };
  expect(single.items[0]).toMatchObject({
    startDate: null,
    estimateDays: 2.5,
  });

  // get_iteration_member_stats: type='task'
  // Tasks: parentTask (suppressed, has active task children), childDone (2.5), childOpen (1.5), reqTask (2)
  // Counts: total=4, completed=1, open=3; estimateDays: total=6, completed=2.5, open=3.5
  const taskStats = (await read('get_iteration_member_stats', tokenActor!, {
    projectId: p,
    iterationId: iter.id,
    type: 'task',
  })) as { members: Array<Record<string, unknown>> };
  const devTaskRow = taskStats.members.find((m) => m.assigneeId === dev.userId);
  expect(devTaskRow).toMatchObject({
    total: 4,
    completed: 1,
    open: 3,
    estimateDays: { total: 6, completed: 2.5, open: 3.5 },
  });

  // type='requirement': parentReq has NO active requirement children -> NOT suppressed (5)
  const reqStats = (await read('get_iteration_member_stats', tokenActor!, {
    projectId: p,
    iterationId: iter.id,
    type: 'requirement',
  })) as { members: Array<Record<string, unknown>> };
  const devReqRow = reqStats.members.find((m) => m.assigneeId === dev.userId);
  expect(devReqRow).toMatchObject({
    total: 1,
    completed: 0,
    open: 1,
    estimateDays: { total: 5, completed: 0, open: 5 },
  });

  // type='all': both parentTask and parentReq have active children in scope -> both suppressed
  // Remaining counted: childDone (2.5), childOpen (1.5), reqTask (2) -> total=6, completed=2.5, open=3.5
  const allStats = (await read('get_iteration_member_stats', tokenActor!, {
    projectId: p,
    iterationId: iter.id,
    type: 'all',
  })) as { members: Array<Record<string, unknown>> };
  const devAllRow = allStats.members.find((m) => m.assigneeId === dev.userId);
  expect(devAllRow).toMatchObject({
    total: 5,
    completed: 1,
    open: 4,
    estimateDays: { total: 6, completed: 2.5, open: 3.5 },
  });

  // PII / sensitive field check
  const serialized = JSON.stringify([listed, single, taskStats, reqStats, allStats]);
  expect(serialized).not.toMatch(/email|login|description|passwordHash|PRIVATE_TASK_DESCRIPTION_DO_NOT_LEAK/);

  // listMemberItems filter='open' / 'completed' / 'all'
  const openItems = await listMemberItems(actor, p, iter.id, {
    type: 'task',
    assigneeId: dev.userId,
    filter: 'open',
  });
  expect(openItems.items.map((w) => w.id)).toContain(childOpen.id);
  expect(openItems.items.map((w) => w.id)).not.toContain(childDone.id);
  expect(openItems.items).toHaveLength(3);
});
