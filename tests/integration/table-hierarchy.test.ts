import { afterAll, beforeAll, expect, test } from 'vitest';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { db } from '../../src/server/db';
import { createProject } from '../../src/server/projects/access';
import { defaultView, queryTable } from '../../src/server/views/queries';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses } from '../../src/server/work-items/settings';
import { withTestDatabase } from '../support/setup-db';

const backlog = { kind: 'backlog' } as const;
let cleanup: () => Promise<void>;
let actor: { kind: 'user'; userId: string };

beforeAll(async () => {
  cleanup = await withTestDatabase();
  actor = {
    kind: 'user',
    ...(await bootstrapAdmin({
      login: 'hier-root',
      displayName: '层级管理员',
      password: 'Hierarchy table test password 2026!',
    })),
  };
});

afterAll(async () => {
  await cleanup?.();
});

test('paginates_by_top_level_rows_without_duplicates_and_promotes_filtered_orphans', async () => {
  const project = await createProject(actor, { code: 'HPAGE', name: '层级分页', adminUserId: actor.userId });
  const [openStatus, , doneStatus] = await listStatuses(actor, project.id);

  // Create 51 root items (#1..#51), where root #50 is a requirement and the rest are tasks
  await db.query(
    `insert into work_items(id, project_id, number, title, type, status_id, priority)
     select gen_random_uuid(), $1, n, 'Root ' || n,
            case when n = 50 then 'requirement' else 'task' end,
            $2, 'normal'
     from generate_series(1, 51) n`,
    [project.id, openStatus.id],
  );
  await db.query('update project_counters set last_number = 51 where project_id = $1', [project.id]);

  const {
    rows: [root50],
  } = await db.query<{ id: string }>('select id from work_items where project_id=$1 and number=50', [project.id]);

  // Create 3 matching child tasks under root #50 (1 completed, 2 open)
  const child1 = await createItem(actor, project.id, {
    title: 'Child 1',
    type: 'task',
    statusId: doneStatus.id,
    scope: backlog,
    parentId: root50.id,
  });
  const child2 = await createItem(actor, project.id, {
    title: 'Child 2',
    type: 'task',
    statusId: openStatus.id,
    scope: backlog,
    parentId: root50.id,
  });
  const child3 = await createItem(actor, project.id, {
    title: 'Child 3',
    type: 'task',
    statusId: openStatus.id,
    scope: backlog,
    parentId: root50.id,
  });

  const page1 = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'hierarchy',
  });
  expect(page1.kind).toBe('flat');
  if (page1.kind !== 'flat') throw new Error('expected flat');

  // Page 1 has 50 roots + 3 children nested under root #50 = 53 rows
  expect(page1.items).toHaveLength(53);
  expect(page1.nextCursor).toBeTruthy();

  const root50Idx = page1.items.findIndex((row) => row.id === root50.id);
  expect(root50Idx).toBe(49);
  expect(page1.items[root50Idx]).toMatchObject({
    id: root50.id,
    depth: 0,
    childProgress: { completed: 1, total: 3 },
  });
  expect(page1.items.slice(root50Idx + 1, root50Idx + 4)).toMatchObject([
    { id: child1.id, depth: 1, parentId: root50.id, parentNumber: 50 },
    { id: child2.id, depth: 1, parentId: root50.id, parentNumber: 50 },
    { id: child3.id, depth: 1, parentId: root50.id, parentNumber: 50 },
  ]);

  const page2 = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    cursor: page1.nextCursor!,
    layout: 'hierarchy',
  });
  expect(page2.kind).toBe('flat');
  if (page2.kind !== 'flat') throw new Error('expected flat');

  expect(page2.items).toHaveLength(1);
  expect(page2.items[0]).toMatchObject({ number: 51, depth: 0 });
  expect(page2.nextCursor).toBeNull();

  // Zero duplicate IDs across pages
  const allIds = [...page1.items, ...page2.items].map((row) => row.id);
  expect(new Set(allIds).size).toBe(allIds.length);

  // Filter out root #50 (it is 'requirement'; filter to 'task' only) -> its 3 children become top-level rows with depth 0 & parentNumber 50
  const filteredPage1 = await queryTable(actor, project.id, backlog, {
    config: { ...defaultView, filters: { types: ['task'] } },
    layout: 'hierarchy',
  });
  if (filteredPage1.kind !== 'flat' || !filteredPage1.nextCursor) throw new Error('expected paged filtered result');
  const filteredPage2 = await queryTable(actor, project.id, backlog, {
    config: { ...defaultView, filters: { types: ['task'] } },
    cursor: filteredPage1.nextCursor,
    layout: 'hierarchy',
  });
  if (filteredPage2.kind !== 'flat') throw new Error('expected flat page 2');

  const allFiltered = [...filteredPage1.items, ...filteredPage2.items];
  const promotedChildren = allFiltered.filter((row) => [child1.id, child2.id, child3.id].includes(row.id));
  expect(promotedChildren).toHaveLength(3);
  for (const child of promotedChildren) {
    expect(child.depth).toBe(0);
    expect(child.parentId).toBe(root50.id);
    expect(child.parentNumber).toBe(50);
  }
});

test('groups_accurately_when_parent_and_child_span_different_leaf_groups', async () => {
  const project = await createProject(actor, { code: 'HGRP', name: '层级分组', adminUserId: actor.userId });
  const [, startedStatus, completedStatus] = await listStatuses(actor, project.id);

  const parent = await createItem(actor, project.id, {
    title: 'Parent Started',
    type: 'requirement',
    statusId: startedStatus.id,
    scope: backlog,
  });
  const childCompleted = await createItem(actor, project.id, {
    title: 'Child Completed',
    type: 'task',
    statusId: completedStatus.id,
    scope: backlog,
    parentId: parent.id,
  });

  const splitGrouped = await queryTable(actor, project.id, backlog, {
    config: { ...defaultView, groupBy: ['status'] },
    layout: 'hierarchy',
  });
  expect(splitGrouped.kind).toBe('grouped');
  if (splitGrouped.kind !== 'grouped') throw new Error('expected grouped');

  const startedGroup = splitGrouped.groups.find((g) => g.key === startedStatus.id);
  const completedGroup = splitGrouped.groups.find((g) => g.key === completedStatus.id);
  expect(startedGroup?.count).toBe(1);
  expect(completedGroup?.count).toBe(1);
  expect(completedGroup?.rows).toMatchObject([
    {
      id: childCompleted.id,
      depth: 0,
      parentId: parent.id,
      parentNumber: parent.number,
    },
  ]);

  // Add another child in the same 'started' status -> should nest at depth 1 under parent inside 'started' group
  const childStarted = await createItem(actor, project.id, {
    title: 'Child Started',
    type: 'task',
    statusId: startedStatus.id,
    scope: backlog,
    parentId: parent.id,
  });

  const sameGroupResult = await queryTable(actor, project.id, backlog, {
    config: { ...defaultView, groupBy: ['status'] },
    layout: 'hierarchy',
  });
  expect(sameGroupResult.kind).toBe('grouped');
  if (sameGroupResult.kind !== 'grouped') throw new Error('expected grouped');

  const updatedStartedGroup = sameGroupResult.groups.find((g) => g.key === startedStatus.id);
  expect(updatedStartedGroup?.count).toBe(2);
  expect(updatedStartedGroup?.rows).toMatchObject([
    { id: parent.id, depth: 0, childProgress: { completed: 1, total: 2 } },
    { id: childStarted.id, depth: 1, parentId: parent.id, parentNumber: parent.number },
  ]);
});
