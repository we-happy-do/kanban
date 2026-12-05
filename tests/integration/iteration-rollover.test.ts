import { afterAll, beforeAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { archiveItem, createItem, editItem, getItem, moveItems } from '../../src/server/work-items/commands';
import { listItemEvents } from '../../src/server/work-items/events';
import {
  listIterations,
  listStatuses,
  saveIteration,
  setIterationArchived,
} from '../../src/server/work-items/settings';
import { getIterationChangeSummary } from '../../src/server/reporting/changes';
import { getRolloverPreview, rolloverIteration } from '../../src/server/work-items/rollover';
import { db } from '../../src/server/db';

let clean: () => Promise<void>;
let admin: { kind: 'user'; userId: string };
let member: { kind: 'user'; userId: string };
const range = { from: '2026-01-01T00:00:00Z', to: '2090-01-01T00:00:00Z' };

beforeAll(async () => {
  clean = await withTestDatabase();
  admin = {
    kind: 'user',
    ...(await bootstrapAdmin({ login: 'rollover-admin', displayName: '项目管理员', password: 'Rollover test 2026!' })),
  };
  const m = await createAccount(admin, { login: 'rollover-member', displayName: '普通成员' });
  const initialSession = await login('rollover-member', m.credential);
  await changePassword(initialSession.secret, 'Rollover member pass 2026!');
  member = { kind: 'user', userId: m.userId };
});

afterAll(async () => {
  await clean?.();
});

async function setupProject(code: string) {
  const { id: projectId } = await createProject(admin, { code, name: `结转项目 ${code}`, adminUserId: admin.userId });
  await setProjectMembership(admin, projectId, member.userId, 'member');
  const [open, doing, done] = await listStatuses(admin, projectId);
  return { projectId, open, doing, done };
}

test('rolls_over_selected_incomplete_items_creates_target_iteration_archives_source_and_writes_audit', async () => {
  const { projectId, doing, done } = await setupProject('ROLL1');
  const source = await saveIteration(admin, projectId, {
    name: '迭代 07',
    startsOn: '2026-06-01',
    endsOn: '2026-06-14',
  });
  const archivedIter = await saveIteration(admin, projectId, {
    name: '迭代 06',
    startsOn: '2026-05-01',
    endsOn: '2026-05-14',
  });
  await setIterationArchived(admin, projectId, archivedIter.id, true);

  const sourceScope = { kind: 'iteration', iterationId: source.id } as const;

  // Regular member rejected with forbidden
  await expect(getRolloverPreview(member, projectId, source.id)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    rolloverIteration(member, projectId, {
      sourceIterationId: source.id,
      selected: [],
      target: { kind: 'backlog' },
      archiveSource: true,
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });

  // Archived source iteration rejected with conflict
  await expect(getRolloverPreview(admin, projectId, archivedIter.id)).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    rolloverIteration(admin, projectId, {
      sourceIterationId: archivedIter.id,
      selected: [],
      target: { kind: 'backlog' },
      archiveSource: true,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  // Empty selected with archiveSource: false rejected with invalid
  await expect(
    rolloverIteration(admin, projectId, {
      sourceIterationId: source.id,
      selected: [],
      target: { kind: 'backlog' },
      archiveSource: false,
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Create 1 incomplete parent requirement, 1 completed child subtask, and 2 incomplete tasks
  const parentReq = await createItem(admin, projectId, {
    title: '未完成父需求',
    scope: sourceScope,
    type: 'requirement',
    statusId: doing.id,
    assigneeId: member.userId,
    dueDate: '2026-06-12',
  });
  const completedChild = await createItem(admin, projectId, {
    title: '已完成子任务',
    scope: sourceScope,
    type: 'task',
    statusId: done.id,
    parentId: parentReq.id,
  });
  const taskA = await createItem(admin, projectId, {
    title: '待结转任务 A',
    scope: sourceScope,
    type: 'task',
  });
  const taskB = await createItem(admin, projectId, {
    title: '留在本迭代任务 B',
    scope: sourceScope,
    type: 'task',
  });

  // Preview without later unarchived iteration suggests backlog
  const previewNoNext = await getRolloverPreview(admin, projectId, source.id);
  expect(previewNoNext.completedCount).toBe(1);
  expect(previewNoNext.incompleteCount).toBe(3);
  expect(previewNoNext.completionRate).toBe(0.25);
  expect(previewNoNext.suggestedTarget).toEqual({ kind: 'backlog' });
  expect(previewNoNext.candidates.map((c) => c.id)).toEqual([parentReq.id, taskA.id, taskB.id]);
  expect(previewNoNext.candidates[0]).toMatchObject({
    id: parentReq.id,
    number: parentReq.number,
    title: '未完成父需求',
    type: 'requirement',
    statusName: doing.name,
    assigneeName: '普通成员',
    dueDate: '2026-06-12',
    version: parentReq.version,
  });

  // Add a later unarchived iteration -> suggestedTarget picks first unarchived with startsOn > source.startsOn
  const later2 = await saveIteration(admin, projectId, {
    name: '迭代 09',
    startsOn: '2026-07-01',
    endsOn: '2026-07-14',
  });
  const later1 = await saveIteration(admin, projectId, {
    name: '迭代 07B',
    startsOn: '2026-06-15',
    endsOn: '2026-06-28',
  });
  const previewWithNext = await getRolloverPreview(admin, projectId, source.id);
  expect(previewWithNext.suggestedTarget).toEqual({ kind: 'iteration', iterationId: later1.id });
  expect(previewWithNext.targetIterations.map((i) => i.id)).toEqual([later1.id, later2.id]);

  // Roll over 2 selected items (parentReq + taskA) into new_iteration with archiveSource: true
  const result = await rolloverIteration(admin, projectId, {
    sourceIterationId: source.id,
    selected: [
      { id: parentReq.id, version: parentReq.version },
      { id: taskA.id, version: taskA.version },
    ],
    target: {
      kind: 'new_iteration',
      name: '迭代 08',
      startsOn: '2026-06-15',
      endsOn: '2026-06-28',
    },
    archiveSource: true,
  });

  expect(result.moved).toBe(2);
  expect(result.sourceArchived).toBe(true);
  expect(result.createdIteration).not.toBeNull();
  expect(result.createdIteration?.name).toBe('迭代 08');
  expect(result.targetScope).toEqual({ kind: 'iteration', iterationId: result.createdIteration!.id });

  const targetId = result.createdIteration!.id;
  const targetScope = { kind: 'iteration', iterationId: targetId } as const;

  // Verify parent/child moved independently; unchecked taskB & completedChild stayed in source
  const [afterParent, afterChild, afterTaskA, afterTaskB] = await Promise.all([
    getItem(admin, projectId, parentReq.id),
    getItem(admin, projectId, completedChild.id),
    getItem(admin, projectId, taskA.id),
    getItem(admin, projectId, taskB.id),
  ]);
  expect(afterParent.scope).toEqual(targetScope);
  expect(afterTaskA.scope).toEqual(targetScope);
  expect(afterChild.scope).toEqual(sourceScope);
  expect(afterChild.parentId).toBe(parentReq.id);
  expect(afterTaskB.scope).toEqual(sourceScope);

  // Verify source is archived
  const iterations = await listIterations(admin, projectId);
  const reloadedSource = iterations.find((i) => i.id === source.id);
  expect(reloadedSource?.archivedAt).not.toBeNull();

  // Verify both moved items share one changeId and occurredAt
  const [parentEvents, taskAEvents] = await Promise.all([
    listItemEvents(admin, projectId, parentReq.id),
    listItemEvents(admin, projectId, taskA.id),
  ]);
  const parentMoved = parentEvents.find((e) => e.kind === 'moved');
  const taskAMoved = taskAEvents.find((e) => e.kind === 'moved');
  expect(parentMoved).toBeDefined();
  expect(taskAMoved).toBeDefined();
  expect(parentMoved!.changeId).toBe(taskAMoved!.changeId);
  expect(parentMoved!.occurredAt).toBe(taskAMoved!.occurredAt);

  // Verify reporting summaries: source moved_out: 2 across task+requirement, target moved_in: 2
  const [sourceTaskSum, sourceReqSum, targetTaskSum, targetReqSum] = await Promise.all([
    getIterationChangeSummary(admin, projectId, source.id, { ...range, type: 'task' }),
    getIterationChangeSummary(admin, projectId, source.id, { ...range, type: 'requirement' }),
    getIterationChangeSummary(admin, projectId, targetId, { ...range, type: 'task' }),
    getIterationChangeSummary(admin, projectId, targetId, { ...range, type: 'requirement' }),
  ]);
  expect(sourceTaskSum.counts.moved_out.eventCount + sourceReqSum.counts.moved_out.eventCount).toBe(2);
  expect(targetTaskSum.counts.moved_in.eventCount + targetReqSum.counts.moved_in.eventCount).toBe(2);
});

test('archives_iteration_with_zero_incomplete_items_without_move_events', async () => {
  const { projectId, done } = await setupProject('ROLL2');
  const source = await saveIteration(admin, projectId, {
    name: '已清空迭代',
    startsOn: '2026-07-01',
    endsOn: '2026-07-14',
  });
  const sourceScope = { kind: 'iteration', iterationId: source.id } as const;
  const doneItem = await createItem(admin, projectId, {
    title: '已完成任务',
    scope: sourceScope,
    statusId: done.id,
  });

  const preview = await getRolloverPreview(admin, projectId, source.id);
  expect(preview.completedCount).toBe(1);
  expect(preview.incompleteCount).toBe(0);
  expect(preview.completionRate).toBe(1);
  expect(preview.candidates).toHaveLength(0);

  const result = await rolloverIteration(admin, projectId, {
    sourceIterationId: source.id,
    selected: [],
    target: { kind: 'backlog' },
    archiveSource: true,
  });
  expect(result.moved).toBe(0);
  expect(result.createdIteration).toBeNull();
  expect(result.sourceArchived).toBe(true);

  const iterations = await listIterations(admin, projectId);
  expect(iterations.find((i) => i.id === source.id)?.archivedAt).not.toBeNull();

  const events = await listItemEvents(admin, projectId, doneItem.id);
  expect(events.filter((e) => e.kind === 'moved')).toHaveLength(0);
});

test('rolls_back_entire_transaction_when_selected_item_becomes_completed_moved_archived_or_stale', async () => {
  const { projectId, done } = await setupProject('ROLL3');
  const source = await saveIteration(admin, projectId, {
    name: '回滚源迭代',
    startsOn: '2026-08-01',
    endsOn: '2026-08-14',
  });
  const archivedTarget = await saveIteration(admin, projectId, {
    name: '已归档目标',
    startsOn: '2026-08-15',
    endsOn: '2026-08-28',
  });
  await setIterationArchived(admin, projectId, archivedTarget.id, true);

  const sourceScope = { kind: 'iteration', iterationId: source.id } as const;
  const item1 = await createItem(admin, projectId, { title: '正常项 1', scope: sourceScope });
  const item2 = await createItem(admin, projectId, { title: '将并发变化项 2', scope: sourceScope });

  async function countProjectIterations() {
    return (await listIterations(admin, projectId)).length;
  }
  async function countMovedEvents() {
    const {
      rows: [{ count }],
    } = await db.query<{ count: string }>(
      `select count(*)::text as count from work_item_events where project_id=$1 and kind='moved'`,
      [projectId],
    );
    return Number(count);
  }

  const initialIterCount = await countProjectIterations();

  // 1. Stale version
  await expect(
    rolloverIteration(admin, projectId, {
      sourceIterationId: source.id,
      selected: [
        { id: item1.id, version: item1.version },
        { id: item2.id, version: item2.version + 99 },
      ],
      target: { kind: 'new_iteration', name: '不应创建-1', startsOn: '2026-09-01', endsOn: '2026-09-14' },
      archiveSource: true,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await countProjectIterations()).toBe(initialIterCount);
  expect((await listIterations(admin, projectId)).find((i) => i.id === source.id)?.archivedAt).toBeNull();
  expect((await getItem(admin, projectId, item1.id)).version).toBe(item1.version);
  expect(await countMovedEvents()).toBe(0);

  // 2. Archived target iteration
  await expect(
    rolloverIteration(admin, projectId, {
      sourceIterationId: source.id,
      selected: [{ id: item1.id, version: item1.version }],
      target: { kind: 'iteration', iterationId: archivedTarget.id },
      archiveSource: true,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await listIterations(admin, projectId)).find((i) => i.id === source.id)?.archivedAt).toBeNull();
  expect(await countMovedEvents()).toBe(0);

  // 3. Concurrently completed item (even with fresh version)
  const completedItem2 = await editItem(admin, projectId, item2.id, item2.version, { statusId: done.id });
  await expect(
    rolloverIteration(admin, projectId, {
      sourceIterationId: source.id,
      selected: [
        { id: item1.id, version: item1.version },
        { id: completedItem2.id, version: completedItem2.version },
      ],
      target: { kind: 'new_iteration', name: '不应创建-2', startsOn: '2026-09-01', endsOn: '2026-09-14' },
      archiveSource: true,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await countProjectIterations()).toBe(initialIterCount);
  expect((await listIterations(admin, projectId)).find((i) => i.id === source.id)?.archivedAt).toBeNull();
  expect((await getItem(admin, projectId, item1.id)).version).toBe(item1.version);
  expect(await countMovedEvents()).toBe(0);

  // 4. Concurrently archived item (even with fresh version)
  const item3 = await createItem(admin, projectId, { title: '将归档项 3', scope: sourceScope });
  const archivedItem3 = await archiveItem(admin, projectId, item3.id, item3.version);
  await expect(
    rolloverIteration(admin, projectId, {
      sourceIterationId: source.id,
      selected: [
        { id: item1.id, version: item1.version },
        { id: archivedItem3.id, version: archivedItem3.version },
      ],
      target: { kind: 'new_iteration', name: '不应创建-3', startsOn: '2026-09-01', endsOn: '2026-09-14' },
      archiveSource: true,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await countProjectIterations()).toBe(initialIterCount);
  expect((await listIterations(admin, projectId)).find((i) => i.id === source.id)?.archivedAt).toBeNull();
  expect((await getItem(admin, projectId, item1.id)).version).toBe(item1.version);
  expect(await countMovedEvents()).toBe(0);

  // 5. Concurrently moved item (even with fresh version)
  const item4 = await createItem(admin, projectId, { title: '将移出项 4', scope: sourceScope });
  await moveItems(admin, projectId, { ids: [item4.id], source: sourceScope, target: { kind: 'backlog' } });
  const movedItem4 = await getItem(admin, projectId, item4.id);
  const movedEventsBefore = await countMovedEvents();
  await expect(
    rolloverIteration(admin, projectId, {
      sourceIterationId: source.id,
      selected: [
        { id: item1.id, version: item1.version },
        { id: movedItem4.id, version: movedItem4.version },
      ],
      target: { kind: 'new_iteration', name: '不应创建-4', startsOn: '2026-09-01', endsOn: '2026-09-14' },
      archiveSource: true,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await countProjectIterations()).toBe(initialIterCount);
  expect((await listIterations(admin, projectId)).find((i) => i.id === source.id)?.archivedAt).toBeNull();
  expect((await getItem(admin, projectId, item1.id)).version).toBe(item1.version);
  expect(await countMovedEvents()).toBe(movedEventsBefore);
});
