import { afterAll, beforeAll, expect, test } from 'vitest';
import { Client } from 'pg';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Actor, Id, Scope } from '@/shared/contracts';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, disableAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { db } from '../../src/server/db';

const backlog: Scope = { kind: 'backlog' };
const iteration = (iterationId: Id): Scope => ({ kind: 'iteration', iterationId });
let cleanup: () => Promise<void>;
let actor: Actor;
let commands: typeof import('../../src/server/work-items/commands');
let settings: typeof import('../../src/server/work-items/settings');
let events: typeof import('../../src/server/work-items/events');
let sequence = 0;
beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({ login: 'root', displayName: '管理员', password: 'Work items tests 2026!' });
  actor = { kind: 'user', userId };
  commands = await import('../../src/server/work-items/commands');
  settings = await import('../../src/server/work-items/settings');
  events = await import('../../src/server/work-items/events');
});
afterAll(async () => {
  await cleanup?.();
});
const project = async () =>
  (
    await createProject(actor, {
      name: '项目',
      code: `P${++sequence}`,
      adminUserId: actor.kind === 'user' ? actor.userId : '',
    })
  ).id;
const item = (p: Id, title = '待办', scope: Scope = backlog) => commands.createItem(actor, p, { title, scope });
const sprint = async (p: Id) =>
  iteration(
    (await settings.saveIteration(actor, p, { name: '迭代', startsOn: '2026-10-01', endsOn: '2026-10-08' })).id,
  );
async function member(p: Id) {
  const user = (await createAccount(actor, { login: `user${++sequence}`, displayName: '成员' })).userId;
  await setProjectMembership(actor, p, user, 'member');
  return user;
}

// Queue both real service calls at the project row, then release it in known order.
async function ordered<A, B>(p: Id, first: () => Promise<A>, second: () => Promise<B>) {
  const lock = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await lock.connect();
  await lock.query('begin');
  await lock.query('select id from projects where id=$1 for update', [p]);
  const pid = Number((await lock.query('select pg_backend_pid() as pid')).rows[0].pid);
  const wait = async (count: number) => {
    for (let n = 0; n < 100; n++) {
      // PostgreSQL reports both hard and queue-order blockers.
      const {
        rows: [{ waiting }],
      } = await db.query<{ waiting: number }>(`select count(*)::int as waiting from pg_stat_activity
        where wait_event_type='Lock' and query like '%from projects%' and pg_blocking_pids(pid) <> '{}'`);
      if (waiting >= count) return;
      await sleep(15);
    }
    throw new Error(`Expected ${count} service call(s) to wait on project lock ${pid}`);
  };
  const observe = <T>(run: () => Promise<T>) =>
    run().then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error }),
    );
  try {
    const a = observe(first);
    await wait(1);
    const b = observe(second);
    await wait(2);
    await lock.query('commit');
    return await Promise.all([a, b]);
  } finally {
    await lock.end();
  }
}

test('last_active_status_cannot_be_disabled_even_concurrently', async () => {
  const p = await project();
  const initial = (await settings.listStatuses(actor, p)).find((s) => s.category === 'started')!;
  const other = await settings.saveStatus(actor, p, { name: '评审中', category: 'started' });
  const results = await Promise.allSettled(
    [initial.id, other.id].map((id) => settings.setStatusEnabled(actor, p, id, false)),
  );
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  expect((await settings.listStatuses(actor, p)).filter((s) => s.category === 'started' && s.enabled)).toHaveLength(1);
});

test('moves_preserve_concurrent_title_edits', async () => {
  const p = await project(),
    target = await sprint(p),
    task = await item(p);
  const [edit, move] = await ordered(
    p,
    () => commands.editItem(actor, p, task.id, task.version, { title: '更新标题' }),
    () => commands.moveItems(actor, p, { ids: [task.id], source: backlog, target }),
  );
  expect(edit.ok && move.ok).toBe(true);
  expect(await commands.getItem(actor, p, task.id)).toMatchObject({ title: '更新标题', scope: target });
});

test('rejects_atomic_move_when_source_or_target_changes', async () => {
  const p = await project(),
    target = await sprint(p),
    one = await item(p),
    two = await item(p);
  if (target.kind !== 'iteration') throw new Error('fixture');
  const move = () => commands.moveItems(actor, p, { ids: [two.id, one.id], source: backlog, target });
  const [archived, rejected] = await ordered(
    p,
    () => settings.setIterationArchived(actor, p, target.iterationId, true),
    move,
  );
  expect(archived.ok).toBe(true);
  expect(rejected).toMatchObject({ ok: false, error: { code: 'conflict' } });
  expect(await Promise.all([one.id, two.id].map(async (id) => (await commands.getItem(actor, p, id)).scope))).toEqual([
    backlog,
    backlog,
  ]);
  await settings.setIterationArchived(actor, p, target.iterationId, false);
  await commands.moveItems(actor, p, { ids: [one.id], source: backlog, target });
  await expect(move()).rejects.toMatchObject({ code: 'conflict' });
  expect((await commands.getItem(actor, p, two.id)).scope).toEqual(backlog);
  const [movedFirst, archiveSecond] = await ordered(
    p,
    () => commands.moveItems(actor, p, { ids: [two.id], source: backlog, target }),
    () => settings.setIterationArchived(actor, p, target.iterationId, true),
  );
  expect(movedFirst.ok && archiveSecond.ok).toBe(true);
  expect((await commands.getItem(actor, p, two.id)).scope).toEqual(target);
});

test('optimistic_edit_rejects_stale_version', async () => {
  const p = await project(),
    task = await item(p);
  await commands.editItem(actor, p, task.id, task.version, { title: '先更新' });
  await expect(commands.editItem(actor, p, task.id, task.version, { title: '过时更新' })).rejects.toMatchObject({
    code: 'conflict',
  });
  expect((await commands.getItem(actor, p, task.id)).title).toBe('先更新');
});

test('creation_in_completed_status_emits_only_created', async () => {
  const p = await project();
  const done = (await settings.listStatuses(actor, p)).find((s) => s.category === 'completed')!;
  const task = await commands.createItem(actor, p, { title: '已完成', scope: backlog, statusId: done.id });
  expect(await events.listItemEvents(actor, p, task.id)).toMatchObject([
    { kind: 'created', before: null, after: { scope: backlog, statusCategory: 'completed' } },
  ]);
});

test('restore_from_disabled_status_emits_restore_and_status', async () => {
  const p = await project();
  const special = await settings.saveStatus(actor, p, { name: '外部验收', category: 'completed' });
  const task = await commands.createItem(actor, p, { title: '已验收', scope: backlog, statusId: special.id });
  const archived = await commands.archiveItem(actor, p, task.id, task.version);
  await settings.setStatusEnabled(actor, p, special.id, false);
  await expect(commands.restoreItem(actor, p, task.id, archived.version)).rejects.toMatchObject({ code: 'invalid' });
  const standard = (await settings.listStatuses(actor, p)).find((s) => s.category === 'unstarted')!;
  const restored = await commands.restoreItem(actor, p, task.id, archived.version, standard.id);
  expect(restored).toMatchObject({ archivedAt: null, statusId: standard.id });
  const recent = (await events.listItemEvents(actor, p, task.id)).filter((e) =>
    ['restored', 'status'].includes(e.kind),
  );
  expect(recent.map((e) => e.kind).sort()).toEqual(['restored', 'status']);
  expect(recent[0]).toMatchObject({
    changeId: recent[1].changeId,
    occurredAt: recent[1].occurredAt,
    before: { statusCategory: 'completed' },
    after: { statusCategory: 'unstarted' },
  });
});

test('keeps_inactive_assignee_on_unrelated_edit_but_rejects_new_assignment', async () => {
  const p = await project(),
    a = await member(p),
    b = await member(p),
    c = await member(p);
  let task = await commands.createItem(actor, p, { title: '初始', scope: backlog, assigneeId: a });
  await disableAccount(actor, a);
  await setProjectMembership(actor, p, b, null);
  task = await commands.editItem(actor, p, task.id, task.version, { title: '省略负责人' });
  task = await commands.editItem(actor, p, task.id, task.version, { title: '保留旧负责人', assigneeId: a });
  expect(task.assigneeId).toBe(a);
  await expect(commands.editItem(actor, p, task.id, task.version, { assigneeId: b })).rejects.toMatchObject({
    code: 'invalid',
  });
  task = await commands.editItem(actor, p, task.id, task.version, { assigneeId: null });
  expect(task.assigneeId).toBeNull();
  task = await commands.editItem(actor, p, task.id, task.version, { assigneeId: c });
  expect(task.assigneeId).toBe(c);
});

test('assignment_after_member_deactivation_fails_under_shared_project_lock', async () => {
  const p = await project(),
    a = await member(p),
    b = await member(p),
    task = await item(p);
  const [disabled, assignment] = await ordered(
    p,
    () => disableAccount(actor, a),
    () => commands.editItem(actor, p, task.id, task.version, { assigneeId: a }),
  );
  expect(disabled.ok).toBe(true);
  expect(assignment).toMatchObject({ ok: false, error: { code: 'invalid' } });
  const [assignmentFirst, disabledSecond] = await ordered(
    p,
    () => commands.editItem(actor, p, task.id, task.version, { assigneeId: b }),
    () => disableAccount(actor, b),
  );
  expect(assignmentFirst.ok && disabledSecond.ok).toBe(true);
  expect((await commands.getItem(actor, p, task.id)).assigneeId).toBe(b);
});

test('isolates_project_references_and_never_reuses_numbers', async () => {
  const p = await project(),
    foreign = await project(),
    foreignScope = await sprint(foreign),
    foreignUser = await member(foreign);
  const foreignStatus = (await settings.listStatuses(actor, foreign))[0].id;
  await expect(item(p, '错误迭代', foreignScope)).rejects.toMatchObject({ code: 'not_found' });
  await expect(
    commands.createItem(actor, p, { title: '错误状态', scope: backlog, statusId: foreignStatus }),
  ).rejects.toMatchObject({ code: 'invalid' });
  await expect(
    commands.createItem(actor, p, { title: '错误负责人', scope: backlog, assigneeId: foreignUser }),
  ).rejects.toMatchObject({ code: 'invalid' });
  const one = await item(p),
    other = await item(foreign);
  await commands.archiveItem(actor, p, one.id, one.version);
  const two = await item(p);
  expect([one.number, two.number, other.number]).toEqual([1, 2, 1]);
  await expect(commands.getItem(actor, p, other.id)).rejects.toMatchObject({ code: 'not_found' });
});

test('saves_and_updates_optional_status_color', async () => {
  const p = await project();
  const created = await settings.saveStatus(actor, p, { name: '提测中', category: 'started', color: 'violet' });
  expect(created).toMatchObject({ name: '提测中', category: 'started', color: 'violet' });
  expect((await settings.listStatuses(actor, p)).find((s) => s.id === created.id)).toMatchObject({ color: 'violet' });

  const updated = await settings.saveStatus(actor, p, { id: created.id, name: '待发布', color: 'amber' });
  expect(updated).toMatchObject({ id: created.id, name: '待发布', color: 'amber' });

  const renamed = await settings.saveStatus(actor, p, { id: created.id, name: '待上线' });
  expect(renamed).toMatchObject({ id: created.id, name: '待上线', color: 'amber' });

  const cleared = await settings.saveStatus(actor, p, { id: created.id, name: '待发布', color: null });
  expect(cleared).toMatchObject({ id: created.id, name: '待发布', color: null });
  expect((await settings.listStatuses(actor, p)).find((s) => s.id === created.id)).toMatchObject({ color: null });

  await expect(
    settings.saveStatus(actor, p, { name: '无效色', category: 'started', color: 'neon' as never }),
  ).rejects.toMatchObject({ code: 'invalid' });
  await expect(
    settings.saveStatus(actor, p, { id: created.id, name: '待发布', color: 'neon' as never }),
  ).rejects.toMatchObject({ code: 'invalid' });
});

test('bulk_updates_status_assignee_priority_and_archive_with_shared_change_id', async () => {
  const p = await project(),
    u = await member(p);
  const statuses = await settings.listStatuses(actor, p);
  const doing = statuses.find((s) => s.category === 'started')!;
  const done = statuses.find((s) => s.category === 'completed')!;
  const a = await commands.createItem(actor, p, { title: '任务A', scope: backlog, priority: 'normal' });
  const b = await commands.createItem(actor, p, {
    title: '任务B',
    scope: backlog,
    statusId: doing.id,
    assigneeId: u,
    priority: 'high',
  });

  // 1. Status update: only a changes to doing; b is unchanged (no version bump, no duplicate event)
  expect(
    await commands.bulkUpdateItems(actor, p, { ids: [a.id, b.id], operation: { kind: 'status', statusId: doing.id } }),
  ).toEqual({ updated: 1 });
  expect(await commands.getItem(actor, p, a.id)).toMatchObject({ statusId: doing.id, version: a.version + 1 });
  expect(await commands.getItem(actor, p, b.id)).toMatchObject({ statusId: doing.id, version: b.version });
  expect((await events.listItemEvents(actor, p, b.id)).filter((e) => e.kind === 'status')).toHaveLength(0);

  // Both change to done -> shared changeId and occurredAt
  expect(
    await commands.bulkUpdateItems(actor, p, { ids: [a.id, b.id], operation: { kind: 'status', statusId: done.id } }),
  ).toEqual({ updated: 2 });
  const aDoneEv = (await events.listItemEvents(actor, p, a.id)).find(
    (e) => e.kind === 'status' && e.after.statusId === done.id,
  )!;
  const bDoneEv = (await events.listItemEvents(actor, p, b.id)).find(
    (e) => e.kind === 'status' && e.after.statusId === done.id,
  )!;
  expect(aDoneEv).toBeDefined();
  expect(bDoneEv).toBeDefined();
  expect(aDoneEv.changeId).toBe(bDoneEv.changeId);
  expect(aDoneEv.occurredAt).toBe(bDoneEv.occurredAt);
  expect(aDoneEv.before).toMatchObject({ statusId: doing.id, statusCategory: 'started' });
  expect(aDoneEv.after).toMatchObject({ statusId: done.id, statusCategory: 'completed' });

  // Re-applying same status is a no-op
  expect(
    await commands.bulkUpdateItems(actor, p, { ids: [a.id, b.id], operation: { kind: 'status', statusId: done.id } }),
  ).toEqual({ updated: 0 });
  expect((await events.listItemEvents(actor, p, a.id)).filter((e) => e.kind === 'status')).toHaveLength(2);

  // 2. Assignee update: set u (only a changes), then set null (both change with shared changeId)
  expect(
    await commands.bulkUpdateItems(actor, p, { ids: [a.id, b.id], operation: { kind: 'assignee', assigneeId: u } }),
  ).toEqual({ updated: 1 });
  expect(await commands.getItem(actor, p, a.id)).toMatchObject({ assigneeId: u, version: a.version + 3 });
  expect(await commands.getItem(actor, p, b.id)).toMatchObject({ assigneeId: u, version: b.version + 1 });
  expect((await events.listItemEvents(actor, p, b.id)).filter((e) => e.kind === 'assignee')).toHaveLength(0);

  expect(
    await commands.bulkUpdateItems(actor, p, { ids: [a.id, b.id], operation: { kind: 'assignee', assigneeId: null } }),
  ).toEqual({ updated: 2 });
  expect(await commands.getItem(actor, p, a.id)).toMatchObject({ assigneeId: null, version: a.version + 4 });
  expect(await commands.getItem(actor, p, b.id)).toMatchObject({ assigneeId: null, version: b.version + 2 });
  const aUnassignEv = (await events.listItemEvents(actor, p, a.id)).find(
    (e) => e.kind === 'assignee' && e.after.assigneeId === null,
  )!;
  const bUnassignEv = (await events.listItemEvents(actor, p, b.id)).find(
    (e) => e.kind === 'assignee' && e.after.assigneeId === null,
  )!;
  expect(aUnassignEv.changeId).toBe(bUnassignEv.changeId);
  expect(aUnassignEv.occurredAt).toBe(bUnassignEv.occurredAt);

  // 3. Priority update: only a changes to high (no invalid event kinds written)
  const aEventsBeforePriority = await events.listItemEvents(actor, p, a.id);
  const bEventsBeforePriority = await events.listItemEvents(actor, p, b.id);
  expect(
    await commands.bulkUpdateItems(actor, p, { ids: [a.id, b.id], operation: { kind: 'priority', priority: 'high' } }),
  ).toEqual({ updated: 1 });
  expect(await commands.getItem(actor, p, a.id)).toMatchObject({ priority: 'high', version: a.version + 5 });
  expect(await commands.getItem(actor, p, b.id)).toMatchObject({ priority: 'high', version: b.version + 2 });
  expect(await events.listItemEvents(actor, p, a.id)).toEqual(aEventsBeforePriority);
  expect(await events.listItemEvents(actor, p, b.id)).toEqual(bEventsBeforePriority);

  // 4. Bulk archive: both archived with shared changeId and occurredAt
  expect(await commands.bulkUpdateItems(actor, p, { ids: [a.id, b.id], operation: { kind: 'archive' } })).toEqual({
    updated: 2,
  });
  const aArchived = await commands.getItem(actor, p, a.id);
  const bArchived = await commands.getItem(actor, p, b.id);
  expect(aArchived.archivedAt).not.toBeNull();
  expect(bArchived.archivedAt).not.toBeNull();
  expect(aArchived.version).toBe(a.version + 6);
  expect(bArchived.version).toBe(b.version + 3);
  const aArchEv = (await events.listItemEvents(actor, p, a.id)).find((e) => e.kind === 'archived')!;
  const bArchEv = (await events.listItemEvents(actor, p, b.id)).find((e) => e.kind === 'archived')!;
  expect(aArchEv.changeId).toBe(bArchEv.changeId);
  expect(aArchEv.occurredAt).toBe(bArchEv.occurredAt);
  expect(aArchEv.before?.archivedAt).toBeNull();
  expect(aArchEv.after.archivedAt).toBe(aArchived.archivedAt);
});

test('rejects_bulk_update_atomically_when_any_item_is_archived_or_cross_project', async () => {
  const p = await project(),
    foreign = await project();
  const done = (await settings.listStatuses(actor, p)).find((s) => s.category === 'completed')!;
  const foreignStatus = (await settings.listStatuses(actor, foreign)).find((s) => s.category === 'completed')!;
  const valid = await item(p, '有效项');
  const archived = await commands.archiveItem(actor, p, (await item(p, '已归档项')).id, 1);
  const other = await item(foreign, '他项目项');
  const u = await member(p);
  await disableAccount(actor, u);

  const beforeValid = await commands.getItem(actor, p, valid.id);
  const beforeEvents = await events.listItemEvents(actor, p, valid.id);

  await expect(
    commands.bulkUpdateItems(actor, p, {
      ids: [valid.id, archived.id],
      operation: { kind: 'status', statusId: done.id },
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    commands.bulkUpdateItems(actor, p, {
      ids: [valid.id, archived.id],
      operation: { kind: 'priority', priority: 'urgent' },
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    commands.bulkUpdateItems(actor, p, { ids: [valid.id, archived.id], operation: { kind: 'archive' } }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    commands.bulkUpdateItems(actor, p, { ids: [valid.id, other.id], operation: { kind: 'status', statusId: done.id } }),
  ).rejects.toMatchObject({ code: 'not_found' });
  await expect(
    commands.bulkUpdateItems(actor, p, { ids: [valid.id], operation: { kind: 'status', statusId: foreignStatus.id } }),
  ).rejects.toMatchObject({ code: 'invalid' });
  await expect(
    commands.bulkUpdateItems(actor, p, { ids: [valid.id], operation: { kind: 'assignee', assigneeId: u } }),
  ).rejects.toMatchObject({ code: 'invalid' });

  expect(await commands.getItem(actor, p, valid.id)).toEqual(beforeValid);
  expect(await events.listItemEvents(actor, p, valid.id)).toEqual(beforeEvents);
});

test('rejects_bulk_update_atomically_when_any_item_version_drifted', async () => {
  const p = await project();
  const doing = (await settings.listStatuses(actor, p)).find((s) => s.category === 'started')!;
  const a = await item(p, '项A');
  const b = await item(p, '项B');
  const versions = { [a.id]: a.version, [b.id]: b.version };

  // Concurrently edit item b (bumping its version), while caller still holds initial versions
  const editedB = await commands.editItem(actor, p, b.id, b.version, { title: '并发修改项B' });
  const aEventsBefore = await events.listItemEvents(actor, p, a.id);
  const bEventsBefore = await events.listItemEvents(actor, p, b.id);

  await expect(
    commands.bulkUpdateItems(actor, p, {
      ids: [a.id, b.id],
      versions,
      operation: { kind: 'status', statusId: doing.id },
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  expect(await commands.getItem(actor, p, a.id)).toEqual(a);
  expect(await commands.getItem(actor, p, b.id)).toEqual(editedB);
  expect(await events.listItemEvents(actor, p, a.id)).toEqual(aEventsBefore);
  expect(await events.listItemEvents(actor, p, b.id)).toEqual(bEventsBefore);

  // Also test ordered() true concurrency under project lock
  const c = await item(p, '项C');
  const d = await item(p, '项D');
  const staleVersions = { [c.id]: c.version, [d.id]: d.version };
  const cEventsBefore = await events.listItemEvents(actor, p, c.id);
  const dEventsBefore = await events.listItemEvents(actor, p, d.id);

  const [concurrentEdit, bulkRejected] = await ordered(
    p,
    () => commands.editItem(actor, p, d.id, d.version, { title: '锁队列并发修改D' }),
    () =>
      commands.bulkUpdateItems(actor, p, {
        ids: [c.id, d.id],
        versions: staleVersions,
        operation: { kind: 'status', statusId: doing.id },
      }),
  );
  expect(concurrentEdit.ok).toBe(true);
  expect(bulkRejected).toMatchObject({ ok: false, error: { code: 'conflict' } });
  expect(await commands.getItem(actor, p, c.id)).toEqual(c);
  expect((await commands.getItem(actor, p, d.id)).statusId).toBe(d.statusId);
  expect(await events.listItemEvents(actor, p, c.id)).toEqual(cEventsBefore);
  expect(await events.listItemEvents(actor, p, d.id)).toEqual(dEventsBefore);
});

test('creates_item_with_all_optional_fields_and_rejects_blank_or_archived_scope', async () => {
  const p = await project(),
    u = await member(p),
    target = await sprint(p);
  if (target.kind !== 'iteration') throw new Error('fixture');
  const started = (await settings.listStatuses(actor, p)).find((s) => s.category === 'started')!;
  const created = await commands.createItem(actor, p, {
    title: '完整字段工作项',
    scope: target,
    statusId: started.id,
    type: 'defect',
    assigneeId: u,
    priority: 'urgent',
    dueDate: '2026-12-20',
  });
  expect(created).toMatchObject({
    title: '完整字段工作项',
    scope: target,
    statusId: started.id,
    type: 'defect',
    assigneeId: u,
    priority: 'urgent',
    dueDate: '2026-12-20',
  });
  expect(await commands.getItem(actor, p, created.id)).toMatchObject({
    title: '完整字段工作项',
    scope: target,
    statusId: started.id,
    type: 'defect',
    assigneeId: u,
    priority: 'urgent',
    dueDate: '2026-12-20',
  });

  await expect(commands.createItem(actor, p, { title: '', scope: backlog })).rejects.toMatchObject({ code: 'invalid' });
  await expect(commands.createItem(actor, p, { title: '   \t\n  ', scope: backlog })).rejects.toMatchObject({
    code: 'invalid',
  });

  await settings.setIterationArchived(actor, p, target.iterationId, true);
  await expect(commands.createItem(actor, p, { title: '归档迭代新建', scope: target })).rejects.toMatchObject({
    code: 'conflict',
  });
});

test('cannot_disable_default_status_or_status_with_active_work_items', async () => {
  const p = await project();
  const initialStatuses = await settings.listStatuses(actor, p);
  const defaultUnstarted = initialStatuses.find((s) => s.isDefault)!;
  await settings.saveStatus(actor, p, { name: '待排期', category: 'unstarted' });

  // Default status cannot be disabled even when another unstarted status exists
  await expect(settings.setStatusEnabled(actor, p, defaultUnstarted.id, false)).rejects.toMatchObject({
    code: 'conflict',
  });

  // Status still referenced by an active work item cannot be disabled
  const review = await settings.saveStatus(actor, p, { name: '评审中', category: 'started' });
  const activeTask = await commands.createItem(actor, p, { title: '评审任务', scope: backlog, statusId: review.id });
  await expect(settings.setStatusEnabled(actor, p, review.id, false)).rejects.toMatchObject({ code: 'conflict' });
  expect((await settings.listStatuses(actor, p)).find((s) => s.id === review.id)?.enabled).toBe(true);

  // Archiving the active item allows disabling the non-default, non-last status
  await commands.archiveItem(actor, p, activeTask.id, activeTask.version);
  await settings.setStatusEnabled(actor, p, review.id, false);
  expect((await settings.listStatuses(actor, p)).find((s) => s.id === review.id)?.enabled).toBe(false);
});

test('getItem_rejects_cross_project_and_malformed_ids_with_not_found', async () => {
  const projectA = await project();
  const projectB = await project();
  const itemInProjectB = await item(projectB, '他项目工作项');

  await expect(commands.getItem(actor, projectA, itemInProjectB.id)).rejects.toMatchObject({ code: 'not_found' });
  await expect(commands.getItem(actor, projectA, 'not-a-uuid')).rejects.toMatchObject({ code: 'not_found' });
});

test('reorders_statuses_atomically_and_rejects_non_admin_or_partial_list', async () => {
  const p = await project();
  const foreignProject = await project();
  const memberLogin = `status-member-${++sequence}`;
  const createdMember = await createAccount(actor, { login: memberLogin, displayName: '普通成员' });
  await setProjectMembership(actor, p, createdMember.userId, 'member');
  await changePassword((await login(memberLogin, createdMember.credential)).secret, 'Work items tests 2026!');
  const memberActor: Actor = { kind: 'user', userId: createdMember.userId };

  const initial = await settings.listStatuses(actor, p);
  expect(initial).toHaveLength(3);
  const [s1, s2, s3] = initial;
  const foreignStatus = (await settings.listStatuses(actor, foreignProject))[0];

  const reordered = await settings.reorderStatuses(actor, p, [s3.id, s1.id, s2.id]);
  expect(reordered.map((row) => ({ id: row.id, position: row.position }))).toEqual([
    { id: s3.id, position: 1 },
    { id: s1.id, position: 2 },
    { id: s2.id, position: 3 },
  ]);
  expect((await settings.listStatuses(actor, p)).map((row) => row.id)).toEqual([s3.id, s1.id, s2.id]);

  // Rejects non-admin member
  await expect(settings.reorderStatuses(memberActor, p, [s1.id, s2.id, s3.id])).rejects.toMatchObject({
    code: 'forbidden',
  });

  // Rejects partial list, duplicates, and foreign project status ID
  await expect(settings.reorderStatuses(actor, p, [s3.id, s1.id])).rejects.toMatchObject({ code: 'invalid' });
  await expect(settings.reorderStatuses(actor, p, [s3.id, s3.id, s1.id])).rejects.toMatchObject({ code: 'invalid' });
  await expect(settings.reorderStatuses(actor, p, [s3.id, s1.id, foreignStatus.id])).rejects.toMatchObject({
    code: 'invalid',
  });

  // Order remains intact after rejected attempts
  expect((await settings.listStatuses(actor, p)).map((row) => row.id)).toEqual([s3.id, s1.id, s2.id]);
});

test('reorders individual statuses up and down with boundary and authorization checks', async () => {
  const p = await project();
  const memberLogin = `status-step-member-${++sequence}`;
  const createdMember = await createAccount(actor, { login: memberLogin, displayName: '普通成员' });
  await setProjectMembership(actor, p, createdMember.userId, 'member');
  await changePassword((await login(memberLogin, createdMember.credential)).secret, 'Work items tests 2026!');
  const memberActor: Actor = { kind: 'user', userId: createdMember.userId };

  const [s1, s2, s3] = await settings.listStatuses(actor, p);

  // Move middle status up -> [s2, s1, s3]
  await settings.reorderStatus(actor, p, s2.id, 'up');
  expect((await settings.listStatuses(actor, p)).map((row) => row.id)).toEqual([s2.id, s1.id, s3.id]);

  // Moving first status up is a no-op
  await settings.reorderStatus(actor, p, s2.id, 'up');
  expect((await settings.listStatuses(actor, p)).map((row) => row.id)).toEqual([s2.id, s1.id, s3.id]);

  // Move first status down (also verifying uppercase UUID normalization) -> [s1, s2, s3]
  await settings.reorderStatus(actor, p, s2.id.toUpperCase(), 'down');
  expect((await settings.listStatuses(actor, p)).map((row) => row.id)).toEqual([s1.id, s2.id, s3.id]);

  // Moving last status down is a no-op
  await settings.reorderStatus(actor, p, s3.id, 'down');
  expect((await settings.listStatuses(actor, p)).map((row) => row.id)).toEqual([s1.id, s2.id, s3.id]);

  // Rejects non-admin and unknown status ID
  await expect(settings.reorderStatus(memberActor, p, s2.id, 'up')).rejects.toMatchObject({ code: 'forbidden' });
  await expect(settings.reorderStatus(actor, p, '00000000-0000-4000-8000-000000000099', 'up')).rejects.toMatchObject({
    code: 'not_found',
  });
});
