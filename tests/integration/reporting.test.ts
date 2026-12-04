import { beforeAll, afterAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';
import { archiveItem, createItem, editItem, moveItems } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { db } from '../../src/server/db';

let clean: () => Promise<void>;
let actor: { kind: 'user'; userId: string };
let stats: typeof import('../../src/server/reporting/members');
let changes: typeof import('../../src/server/reporting/changes');
const backlog = { kind: 'backlog' } as const;
const range = { from: '2026-01-01T00:00:00Z', to: '2090-01-01T00:00:00Z' };
beforeAll(async () => {
  clean = await withTestDatabase();
  actor = {
    kind: 'user',
    ...(await bootstrapAdmin({ login: 'root', displayName: '管理者', password: 'Reporting test password 2026!' })),
  };
  stats = await import('../../src/server/reporting/members');
  changes = await import('../../src/server/reporting/changes');
});
afterAll(async () => {
  await clean?.();
});
async function scenario(code: string) {
  const { id: p } = await createProject(actor, { code, name: '项目', adminUserId: actor.userId });
  const { id: i } = await saveIteration(actor, p, { name: '迭代', startsOn: '2026-01-01', endsOn: '2026-01-07' });
  const [open, , done] = await listStatuses(actor, p);
  return { p, i, scope: { kind: 'iteration', iterationId: i } as const, open, done };
}

test('stats_default_to_tasks_and_match_drilldown', async () => {
  const { p, i, scope, done } = await scenario('STATS');
  const old = await createAccount(actor, { login: 'departed', displayName: '已离开' });
  const idle = await createAccount(actor, { login: 'idle', displayName: '没有任务' });
  for (const id of [old.userId, idle.userId]) await setProjectMembership(actor, p, id, 'member');
  const complete = await createItem(actor, p, {
    title: '完成的任务',
    scope,
    statusId: done.id,
    assigneeId: old.userId,
  });
  const archived = await createItem(actor, p, { title: '归档任务', scope, assigneeId: old.userId });
  await archiveItem(actor, p, archived.id, archived.version);
  await createItem(actor, p, { title: '当前待分配', scope });
  await createItem(actor, p, { title: '新需求', scope, type: 'requirement', assigneeId: idle.userId });
  await setProjectMembership(actor, p, old.userId, null);
  const report = await stats.getIterationMemberStats(actor, p, i);
  expect(report.type).toBe('task');
  expect(report.members).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ assigneeId: old.userId, active: false, total: 1, completed: 1, rate: 1 }),
      expect.objectContaining({ assigneeId: idle.userId, active: true, total: 0, completed: 0, rate: null }),
      expect.objectContaining({ assigneeId: null, total: 1, completed: 0, rate: 0 }),
    ]),
  );
  expect(
    (await stats.listMemberItems(actor, p, i, { type: 'task', assigneeId: old.userId, completedOnly: true })).items.map(
      (w) => w.id,
    ),
  ).toEqual([complete.id]);
  expect(
    (await stats.getIterationMemberStats(actor, p, i, 'requirement')).members.find((m) => m.assigneeId === idle.userId)
      ?.total,
  ).toBe(1);
});

test('historical_summary_counts_repeat_completions_and_creation_separately', async () => {
  const { p, i, scope, open, done } = await scenario('COUNTS');
  let work = await createItem(actor, p, { title: '反复完成', scope });
  for (const statusId of [done.id, open.id, done.id])
    work = await editItem(actor, p, work.id, work.version, { statusId });
  await createItem(actor, p, { title: '立即完成', scope, statusId: done.id });
  const summary = await changes.getIterationChangeSummary(actor, p, i, range);
  expect(summary).toMatchObject({
    scope,
    type: 'task',
    counts: {
      completed: { eventCount: 2, distinctItemCount: 1 },
      reopened: { eventCount: 1, distinctItemCount: 1 },
      created: { eventCount: 2, distinctItemCount: 2 },
      created_completed: { eventCount: 1, distinctItemCount: 1 },
      moved_out: { eventCount: 0, distinctItemCount: 0 },
    },
  });
  expect(summary).not.toHaveProperty('nextCursor');
});

test('same_timestamp_cursor_and_half_open_range', async () => {
  const { p, i, scope } = await scenario('CLOCK');
  const work = await createItem(actor, p, { title: '同毫秒', scope });
  await db.query("update work_item_events set occurred_at='2026-01-02T00:00:00Z' where project_id=$1", [p]);
  await db.query(
    `insert into work_item_events(id,project_id,item_id,actor_id,change_id,kind,occurred_at,after_snapshot)
    select gen_random_uuid(),project_id,item_id,actor_id,gen_random_uuid(),kind,
      case when n=51 then '2026-01-03T00:00:00Z'::timestamptz else occurred_at end,after_snapshot
    from work_item_events cross join generate_series(1,51) n where project_id=$1`,
    [p],
  );
  const query = { from: '2026-01-02T00:00:00Z', to: '2026-01-03T00:00:00Z', category: 'created' as const };
  const first = await changes.listChanges(actor, p, scope, query);
  expect(first.items).toHaveLength(50);
  expect(first.nextCursor).not.toBeNull();
  const second = await changes.listChanges(actor, p, scope, { ...query, cursor: first.nextCursor! });
  expect(second.items).toHaveLength(1);
  expect(new Set([...first.items, ...second.items].map((e) => e.id)).size).toBe(51);
  expect(second.items[0].itemId).toBe(work.id);
  expect((await changes.getIterationChangeSummary(actor, p, i, query)).counts.created).toEqual({
    eventCount: 51,
    distinctItemCount: 1,
  });
  await expect(changes.listChanges(actor, p, scope, { ...query, from: '2026-01-02T00:00:00' })).rejects.toMatchObject({
    code: 'invalid',
  });
});

test('uses_snapshot_type_and_scope_even_after_edit_and_move', async () => {
  const { p, i, scope, done } = await scenario('HISTORY');
  const assignee = await createAccount(actor, { login: 'historical', displayName: '当时负责人' });
  await setProjectMembership(actor, p, assignee.userId, 'member');
  let w = await createItem(actor, p, { title: '先改类型再迁出', scope });
  w = await editItem(actor, p, w.id, w.version, { type: 'defect', statusId: done.id, assigneeId: assignee.userId });
  await moveItems(actor, p, { ids: [w.id], source: scope, target: backlog });
  await editItem(actor, p, w.id, w.version + 1, { type: 'task', assigneeId: null });
  const summary = await changes.getIterationChangeSummary(actor, p, i, { ...range, type: 'defect' });
  expect(summary.counts.completed.eventCount).toBe(1);
  expect(summary.counts.moved_out.eventCount).toBe(1);
  expect(
    (await changes.listChanges(actor, p, scope, { ...range, type: 'defect', category: 'moved_out' })).items[0],
  ).toMatchObject({ before: { scope, type: 'defect', assigneeId: assignee.userId }, after: { scope: backlog } });
  expect(
    (await changes.listChanges(actor, p, backlog, { ...range, type: 'defect', category: 'moved_in' })).items,
  ).toHaveLength(1);
  expect((await changes.getIterationChangeSummary(actor, p, i, range)).counts.completed.eventCount).toBe(0);
});
