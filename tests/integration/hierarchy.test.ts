import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Actor, Id, Scope } from '../../src/server/contracts';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';
import { withTestDatabase } from '../support/setup-db';

const backlog: Scope = { kind: 'backlog' };
const iteration = (iterationId: Id): Scope => ({ kind: 'iteration', iterationId });

let cleanup: () => Promise<void>;
let actor: Actor;
let commands: typeof import('../../src/server/work-items/commands');
let settings: typeof import('../../src/server/work-items/settings');
let hierarchy: typeof import('../../src/server/work-items/hierarchy');
let sequence = 0;

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({
    login: 'hier-root',
    displayName: '管理员',
    password: 'Hierarchy test 2026!',
  });
  actor = { kind: 'user', userId };
  commands = await import('../../src/server/work-items/commands');
  settings = await import('../../src/server/work-items/settings');
  hierarchy = await import('../../src/server/work-items/hierarchy');
});

afterAll(async () => {
  await cleanup?.();
});

const project = async () =>
  (
    await createProject(actor, {
      name: '层级测试项目',
      code: `H${++sequence}`,
      adminUserId: actor.kind === 'user' ? actor.userId : '',
    })
  ).id;

const sprint = async (p: Id, name: string) =>
  iteration((await settings.saveIteration(actor, p, { name, startsOn: '2026-10-01', endsOn: '2026-10-14' })).id);

test('archived_child_still_blocks_third_level', async () => {
  const p = await project();
  const otherProject = await project();

  const root = await commands.createItem(actor, p, { title: '根工作项 R', scope: backlog });
  const parent = await commands.createItem(actor, p, { title: '父工作项 P', scope: backlog });
  const child = await commands.createItem(actor, p, { title: '子工作项 C', scope: backlog, parentId: parent.id });
  const otherChild = await commands.createItem(actor, p, { title: '待关联 D', scope: backlog });
  const foreignParent = await commands.createItem(actor, otherProject, { title: '跨项目父项', scope: backlog });

  // Archive child C — it must still block P from becoming a child of R (preventing 3-level tree).
  const archivedChild = await commands.archiveItem(actor, p, child.id, child.version);
  expect(archivedChild.archivedAt).not.toBeNull();

  await expect(commands.editItem(actor, p, parent.id, parent.version, { parentId: root.id })).rejects.toMatchObject({
    code: 'conflict',
  });

  // Self-reference rejects with conflict.
  await expect(commands.editItem(actor, p, parent.id, parent.version, { parentId: parent.id })).rejects.toMatchObject({
    code: 'conflict',
  });

  // Cross-project parent ID rejects with not_found.
  await expect(
    commands.editItem(actor, p, otherChild.id, otherChild.version, { parentId: foreignParent.id }),
  ).rejects.toMatchObject({ code: 'not_found' });

  // Non-root parent (child C, even if active) rejects with conflict.
  const activeChild = await commands.createItem(actor, p, {
    title: '活跃子工作项 C2',
    scope: backlog,
    parentId: root.id,
  });
  await expect(
    commands.editItem(actor, p, otherChild.id, otherChild.version, { parentId: activeChild.id }),
  ).rejects.toMatchObject({ code: 'conflict' });

  // Archived parent target rejects with conflict.
  const archivedRoot = await commands.createItem(actor, p, { title: '将归档的根项', scope: backlog });
  await commands.archiveItem(actor, p, archivedRoot.id, archivedRoot.version);
  await expect(
    commands.editItem(actor, p, otherChild.id, otherChild.version, { parentId: archivedRoot.id }),
  ).rejects.toMatchObject({ code: 'conflict' });
});

test('concurrent_parent_linking_prevents_three_level_tree', async () => {
  const p = await project();
  const a = await commands.createItem(actor, p, { title: '节点 A', scope: backlog });
  const b = await commands.createItem(actor, p, { title: '节点 B', scope: backlog });
  const c = await commands.createItem(actor, p, { title: '节点 C', scope: backlog });

  // Concurrently link A -> B (A.parentId = B.id) and B -> C (B.parentId = C.id).
  const results = await Promise.allSettled([
    commands.editItem(actor, p, a.id, a.version, { parentId: b.id }),
    commands.editItem(actor, p, b.id, b.version, { parentId: c.id }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  expect(fulfilled.length).toBeLessThanOrEqual(1);
  expect(rejected.length).toBeGreaterThanOrEqual(1);
  for (const r of rejected) {
    expect(r.reason).toMatchObject({ code: 'conflict' });
  }

  // Verify DB never ends up with a 2-hop chain (A -> B -> C).
  const [finalA, finalB] = await Promise.all([commands.getItem(actor, p, a.id), commands.getItem(actor, p, b.id)]);
  expect(finalA.parentId === b.id && finalB.parentId === c.id).toBe(false);
});

test('cross_scope_parent_keeps_archived_history_and_excludes_archived_children_from_progress', async () => {
  const p = await project();
  const statuses = await settings.listStatuses(actor, p);
  const completedStatus = statuses.find((s) => s.category === 'completed')!;
  const iter1 = await sprint(p, '迭代 1');
  const iter2 = await sprint(p, '迭代 2');

  const root = await commands.createItem(actor, p, { title: '跨范围父项 R', scope: iter2 });
  const c1 = await commands.createItem(actor, p, {
    title: '已完成子项 C1',
    scope: iter1,
    parentId: root.id,
    statusId: completedStatus.id,
  });
  const c2 = await commands.createItem(actor, p, {
    title: '活跃子项 C2',
    scope: backlog,
    parentId: root.id,
  });
  const c3 = await commands.createItem(actor, p, {
    title: '已归档子项 C3',
    scope: iter2,
    parentId: root.id,
  });
  const archivedC3 = await commands.archiveItem(actor, p, c3.id, c3.version);

  // loadHierarchySummaries reports childProgress across scopes, excluding archived children.
  const summaries = await hierarchy.loadHierarchySummaries(actor, p, [root.id, c1.id, c2.id]);
  expect(summaries.get(root.id)).toEqual({
    parentId: null,
    parentNumber: null,
    parentTitle: null,
    parentArchived: false,
    childProgress: { completed: 1, total: 2 },
  });
  expect(summaries.get(c2.id)).toEqual({
    parentId: root.id,
    parentNumber: root.number,
    parentTitle: root.title,
    parentArchived: false,
    childProgress: null,
  });

  // listItemChildren returns active children first, then archived children.
  const children = await hierarchy.listItemChildren(actor, p, root.id);
  expect(children.map((c) => c.id)).toEqual([c1.id, c2.id, c3.id]);
  expect(children[2].archivedAt).not.toBeNull();

  // Archive root R: C2 stays active with parentArchived: true.
  await commands.archiveItem(actor, p, root.id, root.version);
  const afterArchiveSummaries = await hierarchy.loadHierarchySummaries(actor, p, [c2.id]);
  expect(afterArchiveSummaries.get(c2.id)).toMatchObject({
    parentId: root.id,
    parentNumber: root.number,
    parentTitle: root.title,
    parentArchived: true,
    childProgress: null,
  });

  // Ordinary edit on C2 preserves C2.parentId = R.id even though R is archived.
  const editedC2 = await commands.editItem(actor, p, c2.id, c2.version, { title: '活跃子项 C2（已编辑）' });
  expect(editedC2.parentId).toBe(root.id);
  expect(editedC2.title).toBe('活跃子项 C2（已编辑）');

  // Restoring C3 preserves C3.parentId = R.id even though R is archived.
  const restoredC3 = await commands.restoreItem(actor, p, archivedC3.id, archivedC3.version);
  expect(restoredC3.archivedAt).toBeNull();
  expect(restoredC3.parentId).toBe(root.id);

  // Unlinking parentId via null clears the link cleanly.
  const unlinkedC2 = await commands.editItem(actor, p, editedC2.id, editedC2.version, { parentId: null });
  expect(unlinkedC2.parentId).toBeNull();
});

test('list_parent_candidates_excludes_archived_and_children_and_supports_search', async () => {
  const createdProject = await createProject(actor, {
    name: '候选父项测试',
    code: `HP${++sequence}`,
    adminUserId: actor.kind === 'user' ? actor.userId : '',
  });
  const p = createdProject.id;
  const r1 = await commands.createItem(actor, p, { title: '登录模块改造', scope: backlog });
  const r2 = await commands.createItem(actor, p, { title: '支付对账任务', scope: backlog });
  const archived = await commands.createItem(actor, p, { title: '已归档登录项', scope: backlog });
  await commands.archiveItem(actor, p, archived.id, archived.version);
  const child = await commands.createItem(actor, p, { title: '登录子任务', scope: backlog, parentId: r1.id });

  // All unarchived roots excluding r2 -> only r1.
  const all = await hierarchy.listParentCandidates(actor, p, { excludeItemId: r2.id });
  expect(all.items.map((x) => x.id)).toEqual([r1.id]);
  expect(all.nextCursor).toBeNull();
  expect(all.items.some((x) => x.id === archived.id || x.id === child.id)).toBe(false);

  // Search by CODE-N matches r2.
  const byCode = await hierarchy.listParentCandidates(actor, p, {
    search: `${createdProject.code}-${r2.number}`,
  });
  expect(byCode.items.map((x) => x.id)).toEqual([r2.id]);

  // Search by title matches only active root r1 (not archived or child).
  const byTitle = await hierarchy.listParentCandidates(actor, p, { search: '登录' });
  expect(byTitle.items.map((x) => x.id)).toEqual([r1.id]);
});
