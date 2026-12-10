import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Actor, Id, Scope } from '@/shared/contracts';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';
import { withTestDatabase } from '../support/setup-db';

const backlog: Scope = { kind: 'backlog' };
const iteration = (iterationId: Id): Scope => ({ kind: 'iteration', iterationId });

let cleanup: () => Promise<void>;
let actor: Actor;
let commands: typeof import('../../src/server/work-items/commands');
let bulkCommands: typeof import('../../src/server/work-items/bulk-commands');
let settings: typeof import('../../src/server/work-items/settings');
let customFields: typeof import('../../src/server/work-items/custom-fields');
let tableQueries: typeof import('../../src/server/views/queries');
let sequence = 0;

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({
    login: 'bulk-root',
    displayName: '批量测试管理员',
    password: 'Bulk operations 2026!',
  });
  actor = { kind: 'user', userId };
  commands = await import('../../src/server/work-items/commands');
  bulkCommands = await import('../../src/server/work-items/bulk-commands');
  settings = await import('../../src/server/work-items/settings');
  customFields = await import('../../src/server/work-items/custom-fields');
  tableQueries = await import('../../src/server/views/queries');
});

afterAll(async () => {
  await cleanup?.();
});

const project = async () =>
  (
    await createProject(actor, {
      name: '批量操作测试项目',
      code: `BK${++sequence}`,
      adminUserId: actor.kind === 'user' ? actor.userId : '',
    })
  ).id;

const sprint = async (p: Id, name: string) =>
  iteration((await settings.saveIteration(actor, p, { name, startsOn: '2026-10-01', endsOn: '2026-10-14' })).id);

test('bulk_type_change_remaps_only_incompatible_statuses_and_preserves_compatible_ones', async () => {
  const p = await project();
  const statuses = await settings.listStatuses(actor, p);
  const completed = statuses.find((s) => s.category === 'completed')!;
  const started = statuses.find((s) => s.category === 'started')!;
  const taskOnly = await settings.saveStatus(actor, p, {
    name: '仅任务态',
    category: 'started',
    applicableTypes: ['task'],
  });

  const compatTask = await commands.createItem(actor, p, {
    title: '兼容状态任务',
    scope: backlog,
    type: 'task',
    statusId: completed.id,
  });
  const incompatTask = await commands.createItem(actor, p, {
    title: '不兼容状态任务',
    scope: backlog,
    type: 'task',
    statusId: taskOnly.id,
  });
  const alreadyDefect = await commands.createItem(actor, p, {
    title: '已是缺陷',
    scope: backlog,
    type: 'defect',
    statusId: completed.id,
  });

  // Missing statusId when incompatible item exists -> rejected.
  await expect(
    bulkCommands.bulkUpdateItems(actor, p, {
      ids: [compatTask.id, incompatTask.id, alreadyDefect.id],
      operation: { kind: 'type', type: 'defect' },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // With statusId -> only incompatTask remaps to started; compatTask keeps completed; alreadyDefect untouched.
  const res = await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [compatTask.id, incompatTask.id, alreadyDefect.id],
    operation: { kind: 'type', type: 'defect', statusId: started.id },
  });
  expect(res.updated).toBe(2);

  const [afterCompat, afterIncompat, afterAlready] = await Promise.all([
    commands.getItem(actor, p, compatTask.id),
    commands.getItem(actor, p, incompatTask.id),
    commands.getItem(actor, p, alreadyDefect.id),
  ]);
  expect(afterCompat.type).toBe('defect');
  expect(afterCompat.statusId).toBe(completed.id);
  expect(afterIncompat.type).toBe('defect');
  expect(afterIncompat.statusId).toBe(started.id);
  expect(afterAlready.type).toBe('defect');
  expect(afterAlready.statusId).toBe(completed.id);
  expect(afterAlready.version).toBe(alreadyDefect.version);
});

test('bulk_dates_and_estimate_days_enforce_invariants_atomically', async () => {
  const p = await project();
  const a = await commands.createItem(actor, p, {
    title: '任务 A',
    scope: backlog,
    startDate: '2026-10-05',
    dueDate: '2026-10-10',
  });
  const b = await commands.createItem(actor, p, {
    title: '任务 B',
    scope: backlog,
    dueDate: '2026-10-08',
  });
  const parent = await commands.createItem(actor, p, { title: '父任务', scope: backlog });
  await commands.createItem(actor, p, { title: '子任务', scope: backlog, parentId: parent.id, estimateDays: 2 });

  // Setting startDate after b's dueDate fails atomically (a must stay unchanged).
  await expect(
    bulkCommands.bulkUpdateItems(actor, p, {
      ids: [a.id, b.id],
      operation: { kind: 'startDate', startDate: '2026-10-09' },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });
  expect((await commands.getItem(actor, p, a.id)).startDate).toBe('2026-10-05');

  // Valid dueDate update & clear.
  await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [a.id, b.id],
    operation: { kind: 'dueDate', dueDate: '2026-10-15' },
  });
  expect((await commands.getItem(actor, p, b.id)).dueDate).toBe('2026-10-15');
  await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [a.id, b.id],
    operation: { kind: 'dueDate', dueDate: null },
  });
  expect((await commands.getItem(actor, p, a.id)).dueDate).toBeNull();

  // estimateDays rejects atomically when selection includes a parent with active children.
  await expect(
    bulkCommands.bulkUpdateItems(actor, p, {
      ids: [a.id, parent.id],
      operation: { kind: 'estimateDays', estimateDays: 3 },
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await commands.getItem(actor, p, a.id)).estimateDays).toBeNull();

  // estimateDays succeeds on leaf items.
  await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [a.id, b.id],
    operation: { kind: 'estimateDays', estimateDays: 4.5 },
  });
  expect((await commands.getItem(actor, p, a.id)).estimateDays).toBe(4.5);
  expect((await commands.getItem(actor, p, b.id)).estimateDays).toBe(4.5);
});

test('bulk_custom_field_supports_single_multi_number_and_clear', async () => {
  const p = await project();
  const single = await customFields.saveCustomField(actor, p, {
    name: '模块',
    fieldType: 'single_select',
    options: [{ label: '前端' }, { label: '后端' }],
  });
  const multi = await customFields.saveCustomField(actor, p, {
    name: '标签',
    fieldType: 'multi_select',
    options: [{ label: '紧急' }, { label: '重构' }],
  });
  const num = await customFields.saveCustomField(actor, p, {
    name: '故事点',
    fieldType: 'number',
  });

  const a = await commands.createItem(actor, p, { title: '自定义 A', scope: backlog });
  const b = await commands.createItem(actor, p, { title: '自定义 B', scope: backlog });

  await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [a.id, b.id],
    operation: { kind: 'customField', fieldId: single.id, value: single.options[0].id },
  });
  await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [a.id, b.id],
    operation: { kind: 'customField', fieldId: multi.id, value: [multi.options[0].id, multi.options[1].id] },
  });
  await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [a.id, b.id],
    operation: { kind: 'customField', fieldId: num.id, value: 13 },
  });

  const vals = await customFields.loadItemFieldValues(actor, p, [a.id, b.id]);
  expect(vals.get(a.id)?.[single.id]).toBe(single.options[0].id);
  expect(vals.get(b.id)?.[multi.id]).toEqual([multi.options[0].id, multi.options[1].id]);
  expect(vals.get(a.id)?.[num.id]).toBe(13);

  // Clear custom field value.
  await bulkCommands.bulkUpdateItems(actor, p, {
    ids: [a.id, b.id],
    operation: { kind: 'customField', fieldId: num.id, value: null },
  });
  const valsAfter = await customFields.loadItemFieldValues(actor, p, [a.id, b.id]);
  expect(valsAfter.get(a.id)?.[num.id]).toBeUndefined();
});

test('bulk_reparent_moves_subtasks_across_iterations_and_enforces_constraints', async () => {
  const p = await project();
  const iterA = await sprint(p, '迭代 A');
  const iterB = await sprint(p, '迭代 B');
  const archivedIterObj = await settings.saveIteration(actor, p, {
    name: '已归档迭代',
    startsOn: '2026-09-01',
    endsOn: '2026-09-14',
  });
  const archivedIter = iteration(archivedIterObj.id);

  const parentA = await commands.createItem(actor, p, { title: '父任务 A', scope: iterA });
  const parentB = await commands.createItem(actor, p, { title: '父任务 B', scope: iterB });
  const parentInArchived = await commands.createItem(actor, p, { title: '已归档迭代父任务', scope: archivedIter });
  await settings.setIterationArchived(actor, p, archivedIterObj.id, true);

  const sub1 = await commands.createItem(actor, p, {
    title: '子任务 1',
    scope: iterA,
    parentId: parentA.id,
    estimateDays: 2,
  });
  const sub2 = await commands.createItem(actor, p, {
    title: '子任务 2',
    scope: iterA,
    parentId: parentA.id,
    estimateDays: 3,
  });

  // Reparent sub1 & sub2 from parentA (iterA) -> parentB (iterB) with syncScopeWithParent: true.
  const movedRes = await bulkCommands.bulkReparentItems(actor, p, {
    ids: [sub1.id, sub2.id],
    parentId: parentB.id,
    syncScopeWithParent: true,
  });
  expect(movedRes).toEqual({ updated: 2, moved: 2 });

  const [s1After, s2After] = await Promise.all([
    commands.getItem(actor, p, sub1.id),
    commands.getItem(actor, p, sub2.id),
  ]);
  expect(s1After.parentId).toBe(parentB.id);
  expect(s1After.scope).toEqual(iterB);
  expect(s2After.parentId).toBe(parentB.id);
  expect(s2After.scope).toEqual(iterB);

  // Rollup reflects new totals: parentA has no active children, parentB has 5 days.
  const tableB = await tableQueries.queryTable(actor, p, iterB, { config: tableQueries.defaultView });
  const rowB = tableB.kind === 'flat' ? tableB.items.find((r) => r.id === parentB.id) : undefined;
  expect(rowB?.estimateDays).toBe(5);
  expect(rowB?.estimateRolledUp).toBe(true);

  // Target parent in archived iteration rejects syncScopeWithParent: true, allows false.
  await expect(
    bulkCommands.bulkReparentItems(actor, p, {
      ids: [sub1.id],
      parentId: parentInArchived.id,
      syncScopeWithParent: true,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  const reparentOnly = await bulkCommands.bulkReparentItems(actor, p, {
    ids: [sub1.id],
    parentId: parentInArchived.id,
    syncScopeWithParent: false,
  });
  expect(reparentOnly).toEqual({ updated: 1, moved: 0 });
  const s1ArchivedParent = await commands.getItem(actor, p, sub1.id);
  expect(s1ArchivedParent.parentId).toBe(parentInArchived.id);
  expect(s1ArchivedParent.scope).toEqual(iterB);

  // Parent with existing children cannot be reparented under another parent.
  await expect(
    bulkCommands.bulkReparentItems(actor, p, {
      ids: [parentB.id],
      parentId: parentA.id,
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  // Unlink parent (parentId: null).
  const unlinked = await bulkCommands.bulkReparentItems(actor, p, {
    ids: [sub1.id, sub2.id],
    parentId: null,
  });
  expect(unlinked).toEqual({ updated: 2, moved: 0 });
  expect((await commands.getItem(actor, p, sub1.id)).parentId).toBeNull();
  expect((await commands.getItem(actor, p, sub2.id)).parentId).toBeNull();
});
