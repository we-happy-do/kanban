import { beforeAll, afterAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { db } from '../../src/server/db';

const backlog = { kind: 'backlog' } as const;
let cleanup: () => Promise<void>;
let actor: { kind: 'user'; userId: string };
let views: typeof import('../../src/server/views/queries');
beforeAll(async () => {
  cleanup = await withTestDatabase();
  actor = {
    kind: 'user',
    ...(await bootstrapAdmin({ login: 'root', displayName: '管理员', password: 'Table test password 2026!' })),
  };
  views = await import('../../src/server/views/queries');
});
afterAll(async () => {
  await cleanup?.();
});

test('groups_filtered_rows_and_rejects_over_limit_without_truncation', async () => {
  const p = await createProject(actor, { code: 'GROUP', name: '项目', adminUserId: actor.userId });
  const [open, running, done] = await listStatuses(actor, p.id);
  for (const [title, statusId, type] of [
    ['已完', done.id, 'task'],
    ['待办', open.id, 'task'],
    ['需求', open.id, 'requirement'],
    ['处理中', running.id, 'task'],
  ] as const) {
    await createItem(actor, p.id, { title, scope: backlog, statusId, type });
  }
  const config = {
    ...views.defaultView,
    groupBy: ['status', 'assignee', 'type'] as const,
    filters: { statusIds: [done.id, open.id], types: ['task'] as const },
  };
  const result = await views.queryTable(actor, p.id, backlog, {
    config: {
      ...config,
      groupBy: [...config.groupBy],
      filters: { ...config.filters, types: [...config.filters.types] },
    },
  });
  expect(result).toMatchObject({
    kind: 'grouped',
    groups: [
      { key: open.id, count: 1 },
      { key: done.id, count: 1 },
    ],
  });
  await db.query(
    `insert into work_items(id,project_id,number,title,type,status_id,priority)
    select gen_random_uuid(),$1,100+n,'自动任务','task',$2,'normal' from generate_series(1,999) n`,
    [p.id, open.id],
  );
  expect(
    await views.queryTable(actor, p.id, backlog, {
      config: {
        ...views.defaultView,
        groupBy: ['status'],
        filters: { types: ['task'], statusIds: [open.id, done.id] },
      },
    }),
  ).toEqual({ kind: 'group_limit' });
});

test('paging is stable and scoped and search treats percent and underscore literally', async () => {
  const p = await createProject(actor, { code: 'FIND', name: '项目', adminUserId: actor.userId });
  const [status] = await listStatuses(actor, p.id);
  await db.query(
    `insert into work_items(id,project_id,number,title,type,status_id,priority)
    select gen_random_uuid(),$1,n,'same','task',$2,'normal' from generate_series(1,51) n`,
    [p.id, status.id],
  );
  await db.query("update work_items set title='Literal %_ mark' where project_id=$1 and number=51", [p.id]);
  const config = { ...views.defaultView, sort: [{ key: 'title' as const, direction: 'asc' as const }] };
  const first = await views.queryTable(actor, p.id, backlog, { config });
  if (first.kind !== 'flat' || !first.nextCursor) throw new Error('expected one page and a continuation');
  const second = await views.queryTable(actor, p.id, backlog, { config, cursor: first.nextCursor });
  expect(second.kind === 'flat' && second.items.filter((x) => !first.items.some((r) => r.id === x.id))).toHaveLength(1);
  const i = await saveIteration(actor, p.id, { name: '另一范围', startsOn: '2026-01-01', endsOn: '2026-01-02' });
  await expect(
    views.queryTable(actor, p.id, { kind: 'iteration', iterationId: i.id }, { config, cursor: first.nextCursor }),
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(await views.queryTable(actor, p.id, backlog, { config, search: '%_' })).toMatchObject({
    kind: 'flat',
    items: [{ number: 51 }],
    nextCursor: null,
  });
  expect(await views.queryTable(actor, p.id, backlog, { config, search: 'FIND-51' })).toMatchObject({
    kind: 'flat',
    items: [{ number: 51 }],
  });
});

test('the board pages cards in rank order without loading descriptions', async () => {
  const { queryBoard } = await import('../../src/server/views/board');
  const p = await createProject(actor, { code: 'CARD', name: '项目', adminUserId: actor.userId });
  const [status] = await listStatuses(actor, p.id);
  await db.query(
    `insert into work_items(id,project_id,number,title,description,type,status_id,priority,due_date,created_at)
    select gen_random_uuid(),$1,n,'Board card','Details only','task',$2,
           case when n=103 then 'urgent' else 'normal' end,
           case when n=101 then date '2026-01-05' end,
           timestamptz '2026-01-01' + make_interval(secs => n)
    from generate_series(1,103) n`,
    [p.id, status.id],
  );
  const input = { filters: {}, search: 'Board card', swimlanes: true };
  const cards = (board: Awaited<ReturnType<typeof queryBoard>>) =>
    board.lanes.flatMap((lane) => lane.columns.flatMap((column) => column.items));

  const first = await queryBoard(actor, p.id, backlog, input);
  expect(cards(first)).toHaveLength(100);
  expect(
    cards(first)
      .slice(0, 3)
      .map((card) => card.number),
  ).toEqual([103, 101, 1]);
  expect(cards(first).every((card) => !('description' in card))).toBe(true);
  expect(first.nextCursor).toBeTruthy();

  const second = await queryBoard(actor, p.id, backlog, { ...input, cursor: first.nextCursor! });
  expect(cards(second).map((card) => card.number)).toEqual([99, 100, 102]);
  expect(second.nextCursor).toBeNull();
  await expect(
    queryBoard(actor, p.id, backlog, { ...input, search: 'other', cursor: first.nextCursor! }),
  ).rejects.toMatchObject({ code: 'invalid' });
});

test('applies_quick_filters_intersected_with_view_filters_and_board_ignores_open', async () => {
  const { queryBoard } = await import('../../src/server/views/board');
  const { exportTableCsv } = await import('../../src/server/views/csv');
  const p = await createProject(actor, { code: 'QFILT', name: '快捷筛选', adminUserId: actor.userId });
  const other = await createAccount(actor, { login: 'qf-other', displayName: '协作者' });
  await setProjectMembership(actor, p.id, other.userId, 'member');
  const [openStatus, runningStatus, doneStatus] = await listStatuses(actor, p.id);
  const {
    rows: [dates],
  } = await db.query<{ yesterday: string; today: string; future: string }>(
    `select (current_date - 1)::text as yesterday, current_date::text as today, (current_date + 2)::text as future`,
  );

  const i1 = await createItem(actor, p.id, {
    title: 'mine-open-overdue-high',
    scope: backlog,
    statusId: openStatus.id,
    assigneeId: actor.userId,
    priority: 'high',
    dueDate: dates.yesterday,
    type: 'task',
  });
  const i2 = await createItem(actor, p.id, {
    title: 'mine-open-today-urgent',
    scope: backlog,
    statusId: runningStatus.id,
    assigneeId: actor.userId,
    priority: 'urgent',
    dueDate: dates.today,
    type: 'task',
  });
  const i3 = await createItem(actor, p.id, {
    title: 'mine-done-overdue-high',
    scope: backlog,
    statusId: doneStatus.id,
    assigneeId: actor.userId,
    priority: 'high',
    dueDate: dates.yesterday,
    type: 'task',
  });
  const i4 = await createItem(actor, p.id, {
    title: 'mine-open-future-normal-defect',
    scope: backlog,
    statusId: openStatus.id,
    assigneeId: actor.userId,
    priority: 'normal',
    dueDate: dates.future,
    type: 'defect',
  });
  const i5 = await createItem(actor, p.id, {
    title: 'other-open-overdue-urgent',
    scope: backlog,
    statusId: openStatus.id,
    assigneeId: other.userId,
    priority: 'urgent',
    dueDate: dates.yesterday,
    type: 'task',
  });

  const ids = (res: Awaited<ReturnType<typeof views.queryTable>>) => {
    if (res.kind !== 'flat') throw new Error('expected flat');
    return res.items.map((row) => row.id);
  };

  expect(
    ids(await views.queryTable(actor, p.id, backlog, { config: views.defaultView, quickFilters: ['mine'] })),
  ).toEqual([i1.id, i2.id, i3.id, i4.id]);
  expect(
    ids(await views.queryTable(actor, p.id, backlog, { config: views.defaultView, quickFilters: ['open'] })),
  ).toEqual([i1.id, i2.id, i4.id, i5.id]);
  expect(
    ids(await views.queryTable(actor, p.id, backlog, { config: views.defaultView, quickFilters: ['overdue'] })),
  ).toEqual([i1.id, i5.id]);
  expect(
    ids(await views.queryTable(actor, p.id, backlog, { config: views.defaultView, quickFilters: ['high'] })),
  ).toEqual([i1.id, i2.id, i3.id, i5.id]);

  // Intersect quickFilters via AND with view config.filters without mutating config.filters
  const taskOnlyConfig = { ...views.defaultView, filters: { types: ['task' as const] } };
  expect(
    ids(await views.queryTable(actor, p.id, backlog, { config: taskOnlyConfig, quickFilters: ['mine', 'open'] })),
  ).toEqual([i1.id, i2.id]);
  expect(
    await views.allMatchingRows(actor, p.id, backlog, {
      config: taskOnlyConfig,
      quickFilters: ['mine', 'overdue', 'high'],
    }),
  ).toMatchObject([{ id: i1.id }]);
  const csvRes = await exportTableCsv(actor, p.id, backlog, {
    config: { ...taskOnlyConfig, columns: ['title'] },
    quickFilters: ['mine', 'overdue', 'high'],
  });
  expect(await csvRes.text()).toBe('"标题"\r\n"mine-open-overdue-high"\r\n');

  // Review Focus #1: Board ignores `open`, still renders all enabled status columns including completed, while enforcing mine/overdue/high
  const boardWithOpenAndMine = await queryBoard(actor, p.id, backlog, {
    filters: { types: ['task'] },
    quickFilters: ['mine', 'open'],
    swimlanes: false,
  });
  expect(boardWithOpenAndMine.lanes[0].columns.map((c) => c.status.id)).toEqual([
    openStatus.id,
    runningStatus.id,
    doneStatus.id,
  ]);
  expect(
    boardWithOpenAndMine.lanes[0].columns.find((c) => c.status.id === doneStatus.id)?.items.map((c) => c.id),
  ).toEqual([i3.id]);
  expect(boardWithOpenAndMine.lanes[0].columns.flatMap((c) => c.items.map((item) => item.id)).sort()).toEqual(
    [i1.id, i2.id, i3.id].sort(),
  );

  const boardWithAllQuick = await queryBoard(actor, p.id, backlog, {
    filters: {},
    quickFilters: ['mine', 'open', 'overdue', 'high'],
    swimlanes: false,
  });
  expect(boardWithAllQuick.lanes[0].columns.map((c) => c.status.id)).toEqual([
    openStatus.id,
    runningStatus.id,
    doneStatus.id,
  ]);
  expect(boardWithAllQuick.lanes[0].columns.flatMap((c) => c.items.map((item) => item.id))).toEqual([i1.id]);
});

test('hydrates_and_filters_custom_fields_on_board', async () => {
  const { queryBoard } = await import('../../src/server/views/board');
  const { saveCustomField } = await import('../../src/server/work-items/custom-fields');
  const { editItem } = await import('../../src/server/work-items/commands');

  const p = await createProject(actor, { code: 'BCF', name: '看板自定义字段', adminUserId: actor.userId });
  const field = await saveCustomField(actor, p.id, {
    name: '端',
    fieldType: 'single_select',
    options: [{ label: 'Web' }, { label: 'iOS' }],
    showInBoard: true,
  });
  const [optWeb, optIos] = field.options;
  const a = await createItem(actor, p.id, { title: 'Web 卡片', scope: backlog });
  await editItem(actor, p.id, a.id, a.version, { customFields: { [field.id]: optWeb.id } });
  const b = await createItem(actor, p.id, { title: 'iOS 卡片', scope: backlog });
  await editItem(actor, p.id, b.id, b.version, { customFields: { [field.id]: optIos.id } });

  const board = await queryBoard(actor, p.id, backlog, {
    filters: { customFields: { [field.id]: [optWeb.id] } },
    swimlanes: false,
  });
  const cards = board.lanes.flatMap((l) => l.columns.flatMap((c) => c.items));
  expect(cards).toHaveLength(1);
  expect(cards[0].id).toBe(a.id);
  expect(cards[0].customFields).toEqual({ [field.id]: optWeb.id });
});
