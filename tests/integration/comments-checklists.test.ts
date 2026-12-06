import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { bootstrapAdmin, createAccount, disableAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import type { Actor, Id } from '../../src/server/contracts';
import { digestScope, makeCursor } from '../../src/server/cursor';
import { db, transaction } from '../../src/server/db';
import { createProject } from '../../src/server/projects/access';
import * as collaboration from '../../src/server/work-items/comments';
import { archiveItem, createItem, editItem, getItem, moveItems } from '../../src/server/work-items/commands';
import { listItemEvents } from '../../src/server/work-items/events';
import {
  listStatuses,
  saveIteration,
  saveStatus,
  setIterationArchived,
  setStatusEnabled,
} from '../../src/server/work-items/settings';
import { withTestDatabase } from '../support/setup-db';

const password = 'Collaboration tests 2026!';
const backlog = { kind: 'backlog' } as const;
let clean: () => Promise<void>;
let admin: Extract<Actor, { kind: 'user' }>;
let sequence = 0;

beforeAll(async () => {
  clean = await withTestDatabase();
  admin = { kind: 'user', ...(await bootstrapAdmin({ login: 'root', displayName: '管理员', password })) };
});

afterAll(async () => {
  await clean?.();
});

async function project() {
  return (await createProject(admin, { name: '协作项目', code: `P${++sequence}`, adminUserId: admin.userId })).id;
}

function task(projectId: Id) {
  return createItem(admin, projectId, { title: '工作项', scope: backlog });
}

async function member(projectId: Id, displayName: string, ready = false) {
  const username = `member${++sequence}`;
  const { userId, credential } = await createAccount(admin, { login: username, displayName });
  await setProjectMembership(admin, projectId, userId, 'member');
  if (ready) await changePassword((await login(username, credential)).secret, password);
  return { kind: 'user' as const, userId };
}

test('comments_crud_mentions_and_author_or_admin_authorization', async () => {
  const projectId = await project();
  const otherProject = await project();
  const { id } = await task(projectId);
  const author = await member(projectId, '作者', true);
  const another = await member(projectId, '其他成员', true);
  const active = await member(projectId, '有效候选');
  const exited = await member(projectId, '已退出');
  const disabled = await member(projectId, '已停用');
  const outsider = await member(otherProject, '其他项目成员', true);
  await setProjectMembership(admin, projectId, exited.userId, null);
  await disableAccount(admin, disabled.userId);
  const comment = await collaboration.createComment(author, projectId, id, {
    body: '请 @有效候选 查看',
    mentionedUserIds: [active.userId, exited.userId, outsider.userId, disabled.userId, active.userId],
  });
  expect(comment).toMatchObject({
    projectId,
    itemId: id,
    author: { id: author.userId, displayName: '作者' },
    body: '请 @有效候选 查看',
    mentionedUserIds: [active.userId],
  });
  await expect(collaboration.listItemComments(outsider, projectId, id)).rejects.toMatchObject({ code: 'not_found' });
  await expect(collaboration.updateComment(another, projectId, id, comment.id, { body: '改写' })).rejects.toMatchObject(
    {
      code: 'forbidden',
    },
  );
  await expect(collaboration.deleteComment(another, projectId, id, comment.id)).rejects.toMatchObject({
    code: 'forbidden',
  });
  const updated = await collaboration.updateComment(author, projectId, id, comment.id, {
    body: '已更新',
    mentionedUserIds: [exited.userId, another.userId, disabled.userId],
  });
  expect(updated).toMatchObject({
    id: comment.id,
    body: '已更新',
    createdAt: comment.createdAt,
    mentionedUserIds: [another.userId],
  });
  expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(comment.updatedAt));

  await expect(
    collaboration.updateComment(admin, projectId, id, comment.id, { body: '管理员编辑' }),
  ).resolves.toMatchObject({
    body: '管理员编辑',
    author: comment.author,
    mentionedUserIds: [],
  });
  await collaboration.deleteComment(admin, projectId, id, comment.id);
  expect(await collaboration.listItemComments(author, projectId, id)).toEqual({ items: [], nextCursor: null });
  const { rows } = await db.query('select deleted_at from work_item_comments where id=$1', [comment.id]);
  expect(rows).toEqual([{ deleted_at: expect.any(Date) }]);
});

test('comments_cursor_pagination_orders_asc_and_rejects_mismatched_cursor', async () => {
  const projectId = await project();
  const { id } = await task(projectId);
  const other = await task(projectId);
  const commentIds = Array.from(
    { length: 55 },
    (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  );
  await db.query(
    `insert into work_item_comments(id,project_id,item_id,author_id,body,created_at)
    select entry.id,$1,$2,$3,'评论',
      case when entry.id=$5 then '2026-12-04T01:00:00.000Z'::timestamptz else '2026-12-04T02:00:00.000Z'::timestamptz end
    from unnest($4::uuid[]) as entry(id)`,
    [projectId, id, admin.userId, commentIds.toReversed(), commentIds[54]],
  );
  const expected = [commentIds[54], ...commentIds.slice(0, 54)];
  const first = await collaboration.listItemComments(admin, projectId, id);
  expect(first.items.map((comment) => comment.id)).toEqual(expected.slice(0, 50));
  expect(first.nextCursor).toEqual(expect.any(String));
  const second = await collaboration.listItemComments(admin, projectId, id, { cursor: first.nextCursor! });
  expect(second.items.map((comment) => comment.id)).toEqual(expected.slice(50));
  expect(second.nextCursor).toBeNull();
  const invalidYear = makeCursor(digestScope('comments', projectId, id), {
    createdAt: '0000-01-01T00:00:00.000Z',
    id: commentIds[0],
  });
  await expect(collaboration.listItemComments(admin, projectId, id, { cursor: invalidYear })).rejects.toMatchObject({
    code: 'invalid',
  });
  const small = await collaboration.listItemComments(admin, projectId, id, { limit: 2 });
  expect(small.items.map((comment) => comment.id)).toEqual(expected.slice(0, 2));
  await expect(
    collaboration.listItemComments(admin, projectId, other.id, { cursor: first.nextCursor! }),
  ).rejects.toMatchObject({ code: 'invalid' });
  await expect(collaboration.listItemComments(admin, projectId, randomUUID())).rejects.toMatchObject({
    code: 'not_found',
  });
});

test('checklists_crud_toggle_rename_reorder_and_delete', async () => {
  const projectId = await project();
  const { id } = await task(projectId);
  const other = await task(projectId);
  const one = await collaboration.addChecklistItem(admin, projectId, id, { title: '编写' });
  const two = await collaboration.addChecklistItem(admin, projectId, id, { title: '检查' });
  const three = await collaboration.addChecklistItem(admin, projectId, id, { title: '发布' });
  const ordered = async () => (await collaboration.listItemChecklists(admin, projectId, id)).map((row) => row.id);
  expect(await ordered()).toEqual([one.id, two.id, three.id]);
  await collaboration.reorderChecklistItem(admin, projectId, id, three.id, 'up');
  expect(await ordered()).toEqual([one.id, three.id, two.id]);
  await collaboration.reorderChecklistItem(admin, projectId, id, one.id, 'down');
  await collaboration.reorderChecklistItem(admin, projectId, id, three.id, 'up');
  expect(await ordered()).toEqual([three.id, one.id, two.id]);
  await expect(
    collaboration.updateChecklistItem(admin, projectId, id, one.id, { title: '实现' }),
  ).resolves.toMatchObject({
    title: '实现',
    completed: false,
  });
  await expect(
    collaboration.updateChecklistItem(admin, projectId, id, one.id, { completed: true }),
  ).resolves.toMatchObject({
    title: '实现',
    completed: true,
  });
  await expect(collaboration.deleteChecklistItem(admin, projectId, other.id, one.id)).rejects.toMatchObject({
    code: 'not_found',
  });
  await collaboration.deleteChecklistItem(admin, projectId, id, two.id);
  expect(await ordered()).toEqual([three.id, one.id]);
});

test('mutations_do_not_bump_item_version_or_events_and_archived_item_is_readonly', async () => {
  const projectId = await project();
  const item = await task(projectId);
  const { id } = item;
  const events = await listItemEvents(admin, projectId, id);
  const [comment, check] = await Promise.all([
    collaboration.createComment(admin, projectId, id, { body: '初始评论' }),
    collaboration.addChecklistItem(admin, projectId, id, { title: '待检查' }),
  ]);
  await collaboration.updateComment(admin, projectId, id, comment.id, { body: '更新评论' });
  await collaboration.updateChecklistItem(admin, projectId, id, check.id, { completed: true });
  await collaboration.deleteChecklistItem(admin, projectId, id, check.id);
  const remaining = await collaboration.addChecklistItem(admin, projectId, id, { title: '待验收' });
  expect((await getItem(admin, projectId, id)).version).toBe(item.version);
  expect(await listItemEvents(admin, projectId, id)).toEqual(events);

  await archiveItem(admin, projectId, id, item.version);
  expect((await collaboration.listItemComments(admin, projectId, id)).items).toMatchObject([{ body: '更新评论' }]);
  expect(await collaboration.listItemChecklists(admin, projectId, id)).toEqual([remaining]);
  expect(await collaboration.listRichItemEvents(admin, projectId, id)).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'archived', actorName: '管理员' })]),
  );
  for (const mutate of [
    () => collaboration.createComment(admin, projectId, id, { body: '尝试评论' }),
    () => collaboration.updateComment(admin, projectId, id, comment.id, { body: '尝试编辑' }),
    () => collaboration.deleteComment(admin, projectId, id, comment.id),
    () => collaboration.addChecklistItem(admin, projectId, id, { title: '尝试新增' }),
    () => collaboration.updateChecklistItem(admin, projectId, id, remaining.id, { completed: true }),
    () => collaboration.reorderChecklistItem(admin, projectId, id, remaining.id, 'up'),
    () => collaboration.deleteChecklistItem(admin, projectId, id, remaining.id),
  ]) {
    await expect(mutate()).rejects.toMatchObject({ code: 'conflict' });
  }
});

test('rich_events_resolve_historical_labels_for_inactive_members_statuses_and_iterations', async () => {
  const projectId = await project();
  const assignee = await member(projectId, '原负责人');
  const iteration = await saveIteration(admin, projectId, {
    name: '第一迭代',
    startsOn: '2026-12-01',
    endsOn: '2026-12-04',
  });
  const scope = { kind: 'iteration', iterationId: iteration.id } as const;
  const prior = await saveStatus(admin, projectId, { name: '待安排', category: 'unstarted' });
  const item = await createItem(admin, projectId, {
    title: '历史工作项',
    scope,
    assigneeId: assignee.userId,
    statusId: prior.id,
  });
  const started = (await listStatuses(admin, projectId)).find(({ category }) => category === 'started')!;
  await editItem(admin, projectId, item.id, item.version, { statusId: started.id, assigneeId: null });
  await moveItems(admin, projectId, { ids: [item.id], source: scope, target: backlog });
  await setIterationArchived(admin, projectId, iteration.id, true);
  await setStatusEnabled(admin, projectId, item.statusId, false);
  await setProjectMembership(admin, projectId, assignee.userId, null);
  const events = await collaboration.listRichItemEvents(admin, projectId, item.id);
  expect(events.find((event) => event.kind === 'created')).toMatchObject({
    actorName: '管理员',
    beforeStatusName: null,
    afterStatusName: '待安排',
    beforeAssigneeName: null,
    afterAssigneeName: '原负责人',
    beforeIterationName: null,
    afterIterationName: '第一迭代',
  });
  expect(events.find((event) => event.kind === 'status')).toMatchObject({
    beforeStatusName: '待安排',
    afterStatusName: '进行中',
    beforeAssigneeName: '原负责人',
    afterAssigneeName: null,
  });
  expect(events.find((event) => event.kind === 'moved')).toMatchObject({
    beforeIterationName: '第一迭代',
    afterIterationName: null,
  });
});

test.each([
  { kind: 'tab and newline only', text: '\t\n ' },
  { kind: 'embedded NUL', text: '有效\0文字' },
])('comments_and_checklists_reject_invalid_text ($kind)', async ({ text }) => {
  const projectId = await project();
  const { id } = await task(projectId);
  const comment = await collaboration.createComment(admin, projectId, id, { body: '有效评论' });
  const check = await collaboration.addChecklistItem(admin, projectId, id, { title: '有效清单' });
  for (const mutate of [
    () => collaboration.createComment(admin, projectId, id, { body: text }),
    () => collaboration.updateComment(admin, projectId, id, comment.id, { body: text }),
    () => collaboration.addChecklistItem(admin, projectId, id, { title: text }),
    () => collaboration.updateChecklistItem(admin, projectId, id, check.id, { title: text }),
  ]) {
    await expect(mutate()).rejects.toMatchObject({ code: 'invalid' });
  }
});

test('comment_waiting_on_project_lock_rechecks_archival_before_insert', async () => {
  const projectId = await project();
  const { id } = await task(projectId);
  const { pending } = await transaction(async (client) => {
    const {
      rows: [locker],
    } = await client.query<{ pid: number }>('select pg_backend_pid() as pid from projects where id=$1 for update', [
      projectId,
    ]);
    const pending = collaboration.createComment(admin, projectId, id, { body: '排队写入' }).then(
      () => null,
      (error: unknown) => error,
    );
    await expect
      .poll(async () => {
        const {
          rows: [row],
        } = await db.query<{ blocked: boolean }>(
          `select exists (
          select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid)) and query like '%from projects%'
        ) as blocked`,
          [locker.pid],
        );
        return row.blocked;
      })
      .toBe(true);
    await client.query('update work_items set archived_at=clock_timestamp() where project_id=$1 and id=$2', [
      projectId,
      id,
    ]);
    return { pending };
  });
  await expect(pending).resolves.toMatchObject({ code: 'conflict' });
  expect((await collaboration.listItemComments(admin, projectId, id)).items).toEqual([]);
});

test('reorders_checklists_atomically_and_rejects_invalid_permutation', async () => {
  const projectId = await project();
  const item = await task(projectId);
  const otherItem = await task(projectId);
  const c1 = await collaboration.addChecklistItem(admin, projectId, item.id, { title: '检查项一' });
  const c2 = await collaboration.addChecklistItem(admin, projectId, item.id, { title: '检查项二' });
  const c3 = await collaboration.addChecklistItem(admin, projectId, item.id, { title: '检查项三' });
  const foreignCheck = await collaboration.addChecklistItem(admin, projectId, otherItem.id, {
    title: '其他工作项检查项',
  });

  const reordered = await collaboration.reorderChecklists(admin, projectId, item.id, [c3.id, c1.id, c2.id]);
  expect(reordered.map((row) => ({ id: row.id, position: row.position }))).toEqual([
    { id: c3.id, position: 1 },
    { id: c1.id, position: 2 },
    { id: c2.id, position: 3 },
  ]);
  expect((await collaboration.listItemChecklists(admin, projectId, item.id)).map((row) => row.id)).toEqual([
    c3.id,
    c1.id,
    c2.id,
  ]);

  // Rejects duplicates, missing IDs, and foreign item checklist IDs
  await expect(collaboration.reorderChecklists(admin, projectId, item.id, [c3.id, c3.id, c1.id])).rejects.toMatchObject(
    { code: 'invalid' },
  );
  await expect(collaboration.reorderChecklists(admin, projectId, item.id, [c3.id, c1.id])).rejects.toMatchObject({
    code: 'invalid',
  });
  await expect(
    collaboration.reorderChecklists(admin, projectId, item.id, [c3.id, c1.id, foreignCheck.id]),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Order remains intact after rejected attempts
  expect((await collaboration.listItemChecklists(admin, projectId, item.id)).map((row) => row.id)).toEqual([
    c3.id,
    c1.id,
    c2.id,
  ]);

  // Rejects archived item
  await archiveItem(admin, projectId, item.id, item.version);
  await expect(collaboration.reorderChecklists(admin, projectId, item.id, [c1.id, c2.id, c3.id])).rejects.toMatchObject(
    { code: 'conflict' },
  );
});
