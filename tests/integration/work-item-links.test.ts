import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DomainError, type Actor, type Id, type Scope } from '@/shared/contracts';
import { LINK_MAX_PER_ITEM } from '@/shared/work-item-links';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { db } from '@/server/db';
import { issueToken } from '@/server/integrations/tokens';
import { createProject } from '@/server/projects/access';
import { deleteProject, setProjectArchived } from '@/server/projects/lifecycle';
import { queryBoard } from '@/server/views/board';
import { allMatchingRows, defaultView, queryTable } from '@/server/views/queries';
import * as commands from '@/server/work-items/commands';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import { listItemEvents } from '@/server/work-items/events';
import * as links from '@/server/work-items/links';
import { listMyWorkItems } from '@/server/work-items/my-tasks';
import * as settings from '@/server/work-items/settings';
import { assertReadModelRedaction } from '../support/db-invariants';
import { startTestWeb } from '../support/fixtures';
import { assertMatchesOpenApi } from '../support/openapi-validator';
import { withTestDatabase } from '../support/setup-db';

const backlog: Scope = { kind: 'backlog' };
const iteration = (iterationId: Id): Scope => ({ kind: 'iteration', iterationId });

let cleanup: () => Promise<void>;
let actor: Extract<Actor, { kind: 'user' }>;
let sequence = 0;

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({
    login: 'links-root',
    displayName: '关联管理员',
    password: 'Links test password 2026!',
  });
  actor = { kind: 'user', userId };
});

afterAll(async () => {
  await cleanup?.();
});

async function makeProject(codePrefix = 'LNK') {
  const code = `${codePrefix}${++sequence}`;
  const created = await createProject(actor, {
    name: `关联测试项目 ${code}`,
    code,
    adminUserId: actor.userId,
  });
  return created;
}

async function makeSprint(projectId: Id, name: string) {
  const iter = await settings.saveIteration(actor, projectId, {
    name,
    startsOn: '2026-10-01',
    endsOn: '2026-10-14',
  });
  return { id: iter.id, name: iter.name, scope: iteration(iter.id) };
}

test('creates all 4 directions across scopes and lists symmetric deterministic order', async () => {
  const project = await makeProject('SYM');
  const sprint = await makeSprint(project.id, '迭代 Alpha');

  const item1 = await commands.createItem(actor, project.id, { title: '前置任务 1', scope: sprint.scope });
  const item2 = await commands.createItem(actor, project.id, { title: '关联任务 2', scope: sprint.scope });
  const center = await commands.createItem(actor, project.id, { title: '中心待办 3', scope: backlog });
  const item4 = await commands.createItem(actor, project.id, { title: '关联待办 4', scope: backlog });
  const item6 = await commands.createItem(actor, project.id, { title: '后置任务 6', scope: sprint.scope });

  // Insert out of sort order to verify ORDER BY (direction priority, target.number ASC, id ASC).
  const relLink4 = await links.createWorkItemLink(actor, project.id, {
    itemId: center.id,
    targetItemId: item4.id,
    direction: 'relates_to',
  });
  const relLink2 = await links.createWorkItemLink(actor, project.id, {
    itemId: center.id,
    targetItemId: item2.id,
    direction: 'relates_to',
  });
  const blocksLink = await links.createWorkItemLink(actor, project.id, {
    itemId: center.id,
    targetItemId: item6.id,
    direction: 'blocks',
  });
  const blockedByLink = await links.createWorkItemLink(actor, project.id, {
    itemId: center.id,
    targetItemId: item1.id,
    direction: 'blocked_by',
  });

  const centerLinks = await links.listItemLinks(actor, project.id, center.id);
  expect(
    centerLinks.map((l) => ({ id: l.id, direction: l.direction, linkType: l.linkType, targetId: l.target.id })),
  ).toEqual([
    { id: blockedByLink.id, direction: 'blocked_by', linkType: 'blocks', targetId: item1.id },
    { id: blocksLink.id, direction: 'blocks', linkType: 'blocks', targetId: item6.id },
    { id: relLink2.id, direction: 'relates_to', linkType: 'relates_to', targetId: item2.id },
    { id: relLink4.id, direction: 'relates_to', linkType: 'relates_to', targetId: item4.id },
  ]);

  expect(centerLinks[0].target).toMatchObject({
    id: item1.id,
    number: item1.number,
    shortNumber: `${project.code}-${item1.number}`,
    title: '前置任务 1',
    type: item1.type,
    statusId: item1.statusId,
    statusCategory: 'unstarted',
    scope: sprint.scope,
    iterationName: sprint.name,
    archivedAt: null,
  });

  // Symmetric views from opposite endpoints.
  const item1Links = await links.listItemLinks(actor, project.id, item1.id);
  expect(item1Links).toHaveLength(1);
  expect(item1Links[0]).toMatchObject({
    id: blockedByLink.id,
    direction: 'blocks',
    linkType: 'blocks',
    target: {
      id: center.id,
      shortNumber: `${project.code}-${center.number}`,
      scope: backlog,
      iterationName: null,
    },
  });

  const item6Links = await links.listItemLinks(actor, project.id, item6.id);
  expect(item6Links).toHaveLength(1);
  expect(item6Links[0]).toMatchObject({
    id: blocksLink.id,
    direction: 'blocked_by',
    linkType: 'blocks',
    target: { id: center.id },
  });

  const item2Links = await links.listItemLinks(actor, project.id, item2.id);
  expect(item2Links[0]).toMatchObject({
    id: relLink2.id,
    direction: 'relates_to',
    linkType: 'relates_to',
    target: { id: center.id },
  });

  // Batch helpers check.
  const edges = await links.listBlocksEdgesAmongItems(actor, project.id, [item1.id, center.id, item6.id, item2.id]);
  expect(edges).toHaveLength(2);
  expect(edges).toEqual(
    expect.arrayContaining([
      { id: blockedByLink.id, sourceId: item1.id, targetId: center.id },
      { id: blocksLink.id, sourceId: center.id, targetId: item6.id },
    ]),
  );

  const counts = await links.loadBlockedByCounts(actor, project.id, [item1.id, center.id, item6.id]);
  expect(counts.get(item1.id)).toBe(0);
  expect(counts.get(center.id)).toBe(1);
  expect(counts.get(item6.id)).toBe(1);

  expect(await links.loadBlockedByCounts(actor, project.id, [])).toEqual(new Map());
  expect(await links.listBlocksEdgesAmongItems(actor, project.id, [])).toEqual([]);
  expect(await links.listBlocksEdgesAmongItems(actor, project.id, [item1.id])).toEqual([]);

  // Verify blockedQuickFilterSql and blockedByCountSelectSql semantics on transitions.
  const blockedIdsBefore = (
    await db.query<{ id: Id }>(
      `select w.id from work_items w join statuses s on s.project_id=w.project_id and s.id=w.status_id
       where w.project_id=$1 and ${links.blockedQuickFilterSql} order by w.number`,
      [project.id],
    )
  ).rows.map((r) => r.id);
  expect(blockedIdsBefore).toEqual([center.id, item6.id]);

  // Moving blocker item1 to completed clears center's blockedByCount, while center still blocks item6.
  const statuses = await settings.listStatuses(actor, project.id);
  const completedStatus = statuses.find((s) => s.category === 'completed')!;
  await commands.editItem(actor, project.id, item1.id, item1.version, { statusId: completedStatus.id });
  const countsAfterBlockerCompleted = await links.loadBlockedByCounts(actor, project.id, [center.id, item6.id]);
  expect(countsAfterBlockerCompleted.get(center.id)).toBe(0);
  expect(countsAfterBlockerCompleted.get(item6.id)).toBe(1);

  // Moving blocked target item6 to completed clears its own blockedByCount even while center is unstarted.
  await commands.editItem(actor, project.id, item6.id, item6.version, { statusId: completedStatus.id });
  const countsAfterTargetCompleted = await links.loadBlockedByCounts(actor, project.id, [item6.id]);
  expect(countsAfterTargetCompleted.get(item6.id)).toBe(0);
});

test('rejects self-links, reversed undirected duplicates, reverse blocks, while allowing distinct types on same pair', async () => {
  const project = await makeProject('DUP');
  const a = await commands.createItem(actor, project.id, { title: '节点 A', scope: backlog });
  const b = await commands.createItem(actor, project.id, { title: '节点 B', scope: backlog });

  for (const direction of ['blocks', 'blocked_by', 'relates_to'] as const) {
    await expect(
      links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: a.id, direction }),
    ).rejects.toMatchObject({ code: 'invalid' });
  }

  await links.createWorkItemLink(actor, project.id, {
    itemId: a.id,
    targetItemId: b.id,
    direction: 'relates_to',
  });
  await expect(
    links.createWorkItemLink(actor, project.id, {
      itemId: b.id,
      targetItemId: a.id,
      direction: 'relates_to',
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  // Different type (blocks) on the same pair (A, B) is allowed.
  await links.createWorkItemLink(actor, project.id, {
    itemId: a.id,
    targetItemId: b.id,
    direction: 'blocks',
  });

  // Duplicate same direction and reverse blocks pair rejected.
  await expect(
    links.createWorkItemLink(actor, project.id, {
      itemId: a.id,
      targetItemId: b.id,
      direction: 'blocks',
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    links.createWorkItemLink(actor, project.id, {
      itemId: b.id,
      targetItemId: a.id,
      direction: 'blocks',
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    links.createWorkItemLink(actor, project.id, {
      itemId: a.id,
      targetItemId: b.id,
      direction: 'blocked_by',
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  expect(await links.listItemLinks(actor, project.id, a.id)).toHaveLength(2);
});

test('rejects multi-hop DAG cycles while allowing transitive non-cyclic DAG edges', async () => {
  const project = await makeProject('DAG');
  const a = await commands.createItem(actor, project.id, { title: 'DAG A', scope: backlog });
  const b = await commands.createItem(actor, project.id, { title: 'DAG B', scope: backlog });
  const c = await commands.createItem(actor, project.id, { title: 'DAG C', scope: backlog });

  await links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: b.id, direction: 'blocks' });
  await links.createWorkItemLink(actor, project.id, { itemId: b.id, targetItemId: c.id, direction: 'blocks' });

  await expect(
    links.createWorkItemLink(actor, project.id, { itemId: c.id, targetItemId: a.id, direction: 'blocks' }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: c.id, direction: 'blocked_by' }),
  ).rejects.toMatchObject({ code: 'conflict' });

  // Transitive shortcut A -> C is a DAG, not a cycle, so it is allowed.
  const shortcut = await links.createWorkItemLink(actor, project.id, {
    itemId: a.id,
    targetItemId: c.id,
    direction: 'blocks',
  });
  expect(shortcut.direction).toBe('blocks');
});

test('Review Focus #1: rejects cycle closing through an archived intermediate item', async () => {
  const project = await makeProject('CYA');
  const a = await commands.createItem(actor, project.id, { title: '节点 A', scope: backlog });
  const b = await commands.createItem(actor, project.id, { title: '归档节点 B', scope: backlog });
  const c = await commands.createItem(actor, project.id, { title: '节点 C', scope: backlog });

  await links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: b.id, direction: 'blocks' });
  await links.createWorkItemLink(actor, project.id, { itemId: b.id, targetItemId: c.id, direction: 'blocks' });

  await commands.archiveItem(actor, project.id, b.id, b.version);

  const countsAfterArchive = await links.loadBlockedByCounts(actor, project.id, [b.id, c.id]);
  expect(countsAfterArchive.get(b.id)).toBe(0);
  expect(countsAfterArchive.get(c.id)).toBe(0);

  // Even though B is archived, A -> B -> C remains in work_item_links, so C -> A must still be rejected.
  await expect(
    links.createWorkItemLink(actor, project.id, { itemId: c.id, targetItemId: a.id, direction: 'blocks' }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: c.id, direction: 'blocked_by' }),
  ).rejects.toMatchObject({ code: 'conflict' });
});

test('Review Focus #2: rejects linking archived targets, allows active item to remove stale link to archived target, rejects mutations on archived item or archived project', async () => {
  const project = await makeProject('ARC');
  const a = await commands.createItem(actor, project.id, { title: '活跃项 A', scope: backlog });
  const b = await commands.createItem(actor, project.id, { title: '将归档项 B', scope: backlog });
  const c = await commands.createItem(actor, project.id, { title: '活跃项 C', scope: backlog });

  const abLink = await links.createWorkItemLink(actor, project.id, {
    itemId: a.id,
    targetItemId: b.id,
    direction: 'blocks',
  });
  const bcLink = await links.createWorkItemLink(actor, project.id, {
    itemId: c.id,
    targetItemId: b.id,
    direction: 'blocked_by',
  });
  const acLink = await links.createWorkItemLink(actor, project.id, {
    itemId: a.id,
    targetItemId: c.id,
    direction: 'relates_to',
  });

  await commands.archiveItem(actor, project.id, b.id, b.version);

  const countsAfterArchive = await links.loadBlockedByCounts(actor, project.id, [b.id, c.id]);
  expect(countsAfterArchive.get(b.id)).toBe(0);
  expect(countsAfterArchive.get(c.id)).toBe(0);

  // Creating new link with an archived item (as target or acting item) is rejected.
  await expect(
    links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: b.id, direction: 'relates_to' }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    links.createWorkItemLink(actor, project.id, { itemId: b.id, targetItemId: c.id, direction: 'relates_to' }),
  ).rejects.toMatchObject({ code: 'conflict' });

  // Reading links on archived item B still works.
  const bLinks = await links.listItemLinks(actor, project.id, b.id);
  expect(bLinks).toHaveLength(2);
  expect(bLinks.map((l) => l.id)).toEqual([abLink.id, bcLink.id]);

  // Deleting from archived acting item B is rejected.
  await expect(links.deleteWorkItemLink(actor, project.id, { itemId: b.id, linkId: abLink.id })).rejects.toMatchObject({
    code: 'conflict',
  });

  // Deleting stale link from active acting item A (source) and active acting item C (target) whose counterpart B was archived succeeds!
  await links.deleteWorkItemLink(actor, project.id, { itemId: a.id, linkId: abLink.id });
  await links.deleteWorkItemLink(actor, project.id, { itemId: c.id, linkId: bcLink.id });
  const remainingA = await links.listItemLinks(actor, project.id, a.id);
  expect(remainingA.map((l) => l.id)).toEqual([acLink.id]);

  // Archived project rejects create and delete, while allowing reads.
  await setProjectArchived(actor, project.id, true);
  await expect(
    links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: c.id, direction: 'blocks' }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(links.deleteWorkItemLink(actor, project.id, { itemId: a.id, linkId: acLink.id })).rejects.toMatchObject({
    code: 'conflict',
  });
  expect(await links.listItemLinks(actor, project.id, a.id)).toHaveLength(1);
});

test('enforces LINK_MAX_PER_ITEM (50) on both source and target endpoints', async () => {
  const project = await makeProject('MAX');
  const hub = await commands.createItem(actor, project.id, { title: '枢纽任务', scope: backlog });
  const peers: Id[] = [];
  for (let i = 0; i < LINK_MAX_PER_ITEM + 1; i++) {
    const peer = await commands.createItem(actor, project.id, { title: `对端任务 ${i + 1}`, scope: backlog });
    peers.push(peer.id);
  }

  let firstLinkId = '';
  for (let i = 0; i < LINK_MAX_PER_ITEM; i++) {
    const created = await links.createWorkItemLink(actor, project.id, {
      itemId: hub.id,
      targetItemId: peers[i],
      direction: 'relates_to',
    });
    if (i === 0) firstLinkId = created.id;
  }

  // 51st link fails whether hub is acting item or target item.
  await expect(
    links.createWorkItemLink(actor, project.id, {
      itemId: hub.id,
      targetItemId: peers[LINK_MAX_PER_ITEM],
      direction: 'relates_to',
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  await expect(
    links.createWorkItemLink(actor, project.id, {
      itemId: peers[LINK_MAX_PER_ITEM],
      targetItemId: hub.id,
      direction: 'blocks',
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  // Deleting one link frees capacity for a new one.
  await links.deleteWorkItemLink(actor, project.id, { itemId: hub.id, linkId: firstLinkId });
  const replacement = await links.createWorkItemLink(actor, project.id, {
    itemId: peers[LINK_MAX_PER_ITEM],
    targetItemId: hub.id,
    direction: 'blocks',
  });
  expect(replacement.direction).toBe('blocks');
});

test('creating and deleting links does not bump work_items.version or insert work_item_events', async () => {
  const project = await makeProject('VER');
  const a = await commands.createItem(actor, project.id, { title: '版本测试 A', scope: backlog });
  const b = await commands.createItem(actor, project.id, { title: '版本测试 B', scope: backlog });

  const eventsABefore = await listItemEvents(actor, project.id, a.id);
  const eventsBBefore = await listItemEvents(actor, project.id, b.id);
  const projectEventCountBefore = (
    await db.query<{ count: number }>('select count(*)::int as count from work_item_events where project_id=$1', [
      project.id,
    ])
  ).rows[0].count;

  const created = await links.createWorkItemLink(actor, project.id, {
    itemId: a.id,
    targetItemId: b.id,
    direction: 'blocked_by',
  });

  expect((await commands.getItem(actor, project.id, a.id)).version).toBe(a.version);
  expect((await commands.getItem(actor, project.id, b.id)).version).toBe(b.version);
  expect(await listItemEvents(actor, project.id, a.id)).toEqual(eventsABefore);
  expect(await listItemEvents(actor, project.id, b.id)).toEqual(eventsBBefore);

  await links.deleteWorkItemLink(actor, project.id, { itemId: a.id, linkId: created.id });

  expect((await commands.getItem(actor, project.id, a.id)).version).toBe(a.version);
  expect((await commands.getItem(actor, project.id, b.id)).version).toBe(b.version);
  expect(
    (
      await db.query<{ count: number }>('select count(*)::int as count from work_item_events where project_id=$1', [
        project.id,
      ])
    ).rows[0].count,
  ).toBe(projectEventCountBefore);
});

test('isolates projects, enforces read/write permissions, and filters/paginates link candidates', async () => {
  const project1 = await makeProject('ISO');
  const project2 = await makeProject('EXT');

  const outsiderSeed = await createAccount(actor, { login: `outsider_${++sequence}`, displayName: '外部人员' });
  const temp = await login(`outsider_${sequence}`, outsiderSeed.credential);
  await changePassword(temp.secret, 'Outsider pass 2026!');
  const outsider: Actor = { kind: 'user', userId: outsiderSeed.userId };

  const memberSeed = await createAccount(actor, { login: `member_${++sequence}`, displayName: '普通成员' });
  const tempM = await login(`member_${sequence}`, memberSeed.credential);
  await changePassword(tempM.secret, 'Member pass 2026!');
  const member: Actor = { kind: 'user', userId: memberSeed.userId };
  await setProjectMembership(actor, project1.id, memberSeed.userId, 'member');

  const token = await issueToken(actor, project1.id, {
    name: '只读令牌',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const tokenActor: Actor = {
    kind: 'token',
    tokenId: token.id,
    projectId: project1.id,
    allowComments: false,
  };

  const a = await commands.createItem(actor, project1.id, { title: '登录认证重构', scope: backlog });
  const b = await commands.createItem(actor, project1.id, { title: '阻塞对象 B', scope: backlog });
  const c = await commands.createItem(actor, project1.id, { title: '前置对象 C', scope: backlog });
  const d = await commands.createItem(actor, project1.id, { title: '关联对象 D', scope: backlog });
  const e = await commands.createItem(actor, project1.id, { title: '自由候选 E_100%', scope: backlog });
  const archived = await commands.createItem(actor, project1.id, { title: '已归档登录项', scope: backlog });
  await commands.archiveItem(actor, project1.id, archived.id, archived.version);
  const foreign = await commands.createItem(actor, project2.id, { title: '跨项目项', scope: backlog });

  // Cross-project attempts return not_found.
  await expect(
    links.createWorkItemLink(actor, project1.id, { itemId: a.id, targetItemId: foreign.id, direction: 'blocks' }),
  ).rejects.toMatchObject({ code: 'not_found' });
  await expect(
    links.createWorkItemLink(actor, project1.id, { itemId: foreign.id, targetItemId: a.id, direction: 'blocks' }),
  ).rejects.toMatchObject({ code: 'not_found' });
  await expect(links.listItemLinks(actor, project1.id, foreign.id)).rejects.toMatchObject({ code: 'not_found' });

  const foreignLink = await links.createWorkItemLink(actor, project2.id, {
    itemId: foreign.id,
    targetItemId: (await commands.createItem(actor, project2.id, { title: '跨项目二号', scope: backlog })).id,
    direction: 'relates_to',
  });
  await expect(
    links.deleteWorkItemLink(actor, project1.id, { itemId: a.id, linkId: foreignLink.id }),
  ).rejects.toMatchObject({ code: 'not_found' });

  // Permissions: outsider gets not_found; token can read but cannot write; member can write.
  await expect(links.listItemLinks(outsider, project1.id, a.id)).rejects.toMatchObject({ code: 'not_found' });
  await expect(
    links.createWorkItemLink(outsider, project1.id, { itemId: a.id, targetItemId: b.id, direction: 'blocks' }),
  ).rejects.toMatchObject({ code: 'not_found' });
  await expect(
    links.createWorkItemLink(tokenActor, project1.id, { itemId: a.id, targetItemId: b.id, direction: 'blocks' }),
  ).rejects.toMatchObject({ code: 'forbidden' });

  const ab = await links.createWorkItemLink(member, project1.id, {
    itemId: a.id,
    targetItemId: b.id,
    direction: 'blocks',
  });
  await links.createWorkItemLink(member, project1.id, {
    itemId: a.id,
    targetItemId: c.id,
    direction: 'blocked_by',
  });
  await links.createWorkItemLink(member, project1.id, {
    itemId: a.id,
    targetItemId: d.id,
    direction: 'relates_to',
  });

  // Delete requires link to involve acting itemId (cannot delete C-D link via A, or B-C link via E).
  await expect(links.deleteWorkItemLink(member, project1.id, { itemId: e.id, linkId: ab.id })).rejects.toMatchObject({
    code: 'not_found',
  });
  await expect(
    links.deleteWorkItemLink(tokenActor, project1.id, { itemId: a.id, linkId: ab.id }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  expect((await links.listItemLinks(tokenActor, project1.id, a.id)).length).toBe(3);

  // Candidate exclusions by direction:
  // blocks / blocked_by exclude self (a), archived, b, and c (both blocks directions), keeping d and e.
  const blockCandidates = await links.listLinkCandidates(actor, project1.id, {
    itemId: a.id,
    direction: 'blocks',
  });
  expect(blockCandidates.items.map((x) => x.id)).toEqual([d.id, e.id]);

  const blockedByCandidates = await links.listLinkCandidates(actor, project1.id, {
    itemId: a.id,
    direction: 'blocked_by',
  });
  expect(blockedByCandidates.items.map((x) => x.id)).toEqual([d.id, e.id]);

  // relates_to excludes self, archived, and d, keeping b, c, e.
  const relatesCandidates = await links.listLinkCandidates(actor, project1.id, {
    itemId: a.id,
    direction: 'relates_to',
  });
  expect(relatesCandidates.items.map((x) => x.id)).toEqual([b.id, c.id, e.id]);

  // Search by CODE-N (case-insensitive) and title with LIKE metacharacters.
  const byCode = await links.listLinkCandidates(actor, project1.id, {
    itemId: a.id,
    direction: 'blocks',
    search: `${project1.code.toLowerCase()}-${d.number}`,
  });
  expect(byCode.items.map((x) => x.id)).toEqual([d.id]);

  const byEscapedTitle = await links.listLinkCandidates(actor, project1.id, {
    itemId: a.id,
    direction: 'blocks',
    search: 'E_100%',
  });
  expect(byEscapedTitle.items.map((x) => x.id)).toEqual([e.id]);

  // Cursor pagination: add 20 more items to exceed page size 20.
  for (let i = 0; i < 20; i++) {
    await commands.createItem(actor, project1.id, { title: `分页项 ${i + 1}`, scope: backlog });
  }
  const page1 = await links.listLinkCandidates(actor, project1.id, {
    itemId: a.id,
    direction: 'blocks',
  });
  expect(page1.items).toHaveLength(20);
  expect(page1.nextCursor).not.toBeNull();
  const page2 = await links.listLinkCandidates(actor, project1.id, {
    itemId: a.id,
    direction: 'blocks',
    cursor: page1.nextCursor!,
  });
  expect(page2.items).toHaveLength(2);
  expect(page2.nextCursor).toBeNull();
  const page1Ids = new Set(page1.items.map((x) => x.id));
  expect(page2.items.some((x) => page1Ids.has(x.id))).toBe(false);
});

test('listLinkCandidates rejects search containing NUL byte with DomainError(invalid)', async () => {
  const project = await makeProject('NUL');
  const item = await commands.createItem(actor, project.id, { title: 'NUL 校验主项', scope: backlog });

  await expect(
    links.listLinkCandidates(actor, project.id, {
      itemId: item.id,
      direction: 'blocked_by',
      search: 'abc\0def',
    }),
  ).rejects.toSatisfy((err: unknown) => err instanceof DomainError && err.code === 'invalid');
});

test('loadItemDetailPayload includes links and deleteProject cascades work_item_links cleanly', async () => {
  const project = await makeProject('DEL');
  const a = await commands.createItem(actor, project.id, { title: '详情主项 A', scope: backlog });
  const b = await commands.createItem(actor, project.id, { title: '详情前置 B', scope: backlog });
  const c = await commands.createItem(actor, project.id, { title: '详情关联 C', scope: backlog });

  await links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: b.id, direction: 'blocked_by' });
  await links.createWorkItemLink(actor, project.id, { itemId: a.id, targetItemId: c.id, direction: 'relates_to' });

  const detail = await loadItemDetailPayload(actor, project.id, a.id);
  const directLinks = await links.listItemLinks(actor, project.id, a.id);
  expect(detail.links).toEqual(directLinks);
  expect(detail.links).toHaveLength(2);

  // Uppercase UUIDs from URLs must preserve blocking direction (blocks vs blocked_by)
  const blockerDetailUpper = await loadItemDetailPayload(actor, project.id.toUpperCase(), b.id.toUpperCase());
  expect(blockerDetailUpper.links).toEqual(
    await links.listItemLinks(actor, project.id.toUpperCase(), b.id.toUpperCase()),
  );
  expect(blockerDetailUpper.links).toHaveLength(1);
  expect(blockerDetailUpper.links[0]?.direction).toBe('blocks');
  expect(blockerDetailUpper.links[0]?.target.id).toBe(a.id);

  const blockedDetailUpper = await loadItemDetailPayload(actor, project.id.toUpperCase(), a.id.toUpperCase());
  expect(blockedDetailUpper.links.find((l) => l.target.id === b.id)?.direction).toBe('blocked_by');
  expect(blockedDetailUpper.links.find((l) => l.target.id === c.id)?.direction).toBe('relates_to');

  const deleted = await deleteProject(actor, project.id, project.code);
  expect(deleted.id).toBe(project.id);

  const remaining = await db.query<{ count: number }>(
    'select count(*)::int as count from work_item_links where project_id=$1',
    [project.id],
  );
  expect(remaining.rows[0].count).toBe(0);
});

test('Review Focus #3: wires blockedByCount and qf=blocked across queryTable (flat & hierarchy), queryBoard, and listMyWorkItems', async () => {
  const project = await makeProject('VW3');
  const statuses = await settings.listStatuses(actor, project.id);
  const completedStatus = statuses.find((s) => s.category === 'completed')!;

  const blocker1 = await commands.createItem(actor, project.id, {
    title: '前置阻塞项 1',
    scope: backlog,
    assigneeId: actor.userId,
  });
  const blocker2 = await commands.createItem(actor, project.id, {
    title: '前置阻塞项 2',
    scope: backlog,
    assigneeId: actor.userId,
  });
  const parentItem = await commands.createItem(actor, project.id, {
    title: '父需求',
    type: 'requirement',
    scope: backlog,
    assigneeId: actor.userId,
  });
  const blockedChild = await commands.createItem(actor, project.id, {
    title: '被阻塞子任务',
    type: 'task',
    scope: backlog,
    parentId: parentItem.id,
    assigneeId: actor.userId,
  });
  const blockedSolo = await commands.createItem(actor, project.id, {
    title: '被多方阻塞任务',
    type: 'task',
    scope: backlog,
    assigneeId: actor.userId,
  });
  const freeItem = await commands.createItem(actor, project.id, {
    title: '自由任务',
    type: 'task',
    scope: backlog,
    assigneeId: actor.userId,
  });

  await links.createWorkItemLink(actor, project.id, {
    itemId: blocker1.id,
    targetItemId: blockedChild.id,
    direction: 'blocks',
  });
  await links.createWorkItemLink(actor, project.id, {
    itemId: blocker1.id,
    targetItemId: blockedSolo.id,
    direction: 'blocks',
  });
  await links.createWorkItemLink(actor, project.id, {
    itemId: blocker2.id,
    targetItemId: blockedSolo.id,
    direction: 'blocks',
  });
  await links.createWorkItemLink(actor, project.id, {
    itemId: blocker1.id,
    targetItemId: freeItem.id,
    direction: 'relates_to',
  });

  const flatAll = await queryTable(actor, project.id, backlog, { config: defaultView, layout: 'flat' });
  expect(flatAll.kind).toBe('flat');
  if (flatAll.kind !== 'flat') throw new Error('expected flat');
  expect(Object.fromEntries(flatAll.items.map((r) => [r.id, r.blockedByCount]))).toEqual({
    [blocker1.id]: 0,
    [blocker2.id]: 0,
    [parentItem.id]: 0,
    [blockedChild.id]: 1,
    [blockedSolo.id]: 2,
    [freeItem.id]: 0,
  });

  const flatBlocked = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'flat',
    quickFilters: ['blocked'],
  });
  expect(flatBlocked.kind).toBe('flat');
  if (flatBlocked.kind !== 'flat') throw new Error('expected flat');
  expect(flatBlocked.items.map((r) => ({ id: r.id, blockedByCount: r.blockedByCount }))).toEqual([
    { id: blockedChild.id, blockedByCount: 1 },
    { id: blockedSolo.id, blockedByCount: 2 },
  ]);

  const matchingBlocked = await allMatchingRows(actor, project.id, backlog, {
    config: defaultView,
    quickFilters: ['blocked'],
  });
  expect(matchingBlocked.map((r) => ({ id: r.id, blockedByCount: r.blockedByCount }))).toEqual([
    { id: blockedChild.id, blockedByCount: 1 },
    { id: blockedSolo.id, blockedByCount: 2 },
  ]);

  const hierarchyAll = await queryTable(actor, project.id, backlog, { config: defaultView, layout: 'hierarchy' });
  expect(hierarchyAll.kind).toBe('flat');
  if (hierarchyAll.kind !== 'flat') throw new Error('expected flat');
  const childInHierarchy = hierarchyAll.items.find((r) => r.id === blockedChild.id)!;
  expect(childInHierarchy.depth).toBe(1);
  expect(childInHierarchy.blockedByCount).toBe(1);

  const hierarchyBlocked = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'hierarchy',
    quickFilters: ['blocked'],
  });
  expect(hierarchyBlocked.kind).toBe('flat');
  if (hierarchyBlocked.kind !== 'flat') throw new Error('expected flat');
  expect(hierarchyBlocked.items.map((r) => ({ id: r.id, depth: r.depth, blockedByCount: r.blockedByCount }))).toEqual([
    { id: blockedChild.id, depth: 0, blockedByCount: 1 },
    { id: blockedSolo.id, depth: 0, blockedByCount: 2 },
  ]);

  const boardAll = await queryBoard(actor, project.id, backlog, { filters: {}, swimlanes: false });
  const boardAllCards = boardAll.lanes.flatMap((l) => l.columns.flatMap((c) => c.items));
  expect(Object.fromEntries(boardAllCards.map((c) => [c.id, c.blockedByCount]))).toEqual({
    [blocker1.id]: 0,
    [blocker2.id]: 0,
    [parentItem.id]: 0,
    [blockedChild.id]: 1,
    [blockedSolo.id]: 2,
    [freeItem.id]: 0,
  });

  const boardBlocked = await queryBoard(actor, project.id, backlog, {
    filters: {},
    quickFilters: ['blocked'],
    swimlanes: false,
  });
  const boardBlockedIds = boardBlocked.lanes.flatMap((l) => l.columns.flatMap((c) => c.items.map((i) => i.id)));
  expect(new Set(boardBlockedIds)).toEqual(new Set([blockedChild.id, blockedSolo.id]));

  const myTasksBefore = await listMyWorkItems(actor, { projectId: project.id });
  expect(Object.fromEntries(myTasksBefore.items.map((i) => [i.id, i.blockedByCount]))).toEqual({
    [blocker1.id]: 0,
    [blocker2.id]: 0,
    [parentItem.id]: 0,
    [blockedChild.id]: 1,
    [blockedSolo.id]: 2,
    [freeItem.id]: 0,
  });

  // Transition blocker1 to completed: blockedChild drops to 0 and exits qf=blocked; blockedSolo drops to 1.
  await commands.editItem(actor, project.id, blocker1.id, blocker1.version, { statusId: completedStatus.id });

  const flatAfterBlocker1Done = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'flat',
    quickFilters: ['blocked'],
  });
  expect(flatAfterBlocker1Done.kind).toBe('flat');
  if (flatAfterBlocker1Done.kind !== 'flat') throw new Error('expected flat');
  expect(flatAfterBlocker1Done.items.map((r) => ({ id: r.id, blockedByCount: r.blockedByCount }))).toEqual([
    { id: blockedSolo.id, blockedByCount: 1 },
  ]);

  const hierarchyAfterBlocker1Done = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'hierarchy',
    quickFilters: ['blocked'],
  });
  expect(hierarchyAfterBlocker1Done.kind).toBe('flat');
  if (hierarchyAfterBlocker1Done.kind !== 'flat') throw new Error('expected flat');
  expect(hierarchyAfterBlocker1Done.items.map((r) => r.id)).toEqual([blockedSolo.id]);

  const boardAfterBlocker1Done = await queryBoard(actor, project.id, backlog, {
    filters: {},
    quickFilters: ['blocked'],
    swimlanes: false,
  });
  expect(boardAfterBlocker1Done.lanes.flatMap((l) => l.columns.flatMap((c) => c.items.map((i) => i.id)))).toEqual([
    blockedSolo.id,
  ]);

  const myTasksAfterBlocker1Done = await listMyWorkItems(actor, { projectId: project.id });
  expect(myTasksAfterBlocker1Done.items.find((i) => i.id === blockedChild.id)?.blockedByCount).toBe(0);
  expect(myTasksAfterBlocker1Done.items.find((i) => i.id === blockedSolo.id)?.blockedByCount).toBe(1);

  // Archive blocker2: blockedSolo drops to 0 and exits qf=blocked.
  await commands.archiveItem(actor, project.id, blocker2.id, blocker2.version);
  const flatAfterBlocker2Archived = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'flat',
    quickFilters: ['blocked'],
  });
  expect(flatAfterBlocker2Archived.kind).toBe('flat');
  if (flatAfterBlocker2Archived.kind === 'flat') {
    expect(flatAfterBlocker2Archived.items).toEqual([]);
  }
  const boardAfterBlocker2Archived = await queryBoard(actor, project.id, backlog, {
    filters: {},
    quickFilters: ['blocked'],
    swimlanes: false,
  });
  expect(boardAfterBlocker2Archived.lanes.flatMap((l) => l.columns.flatMap((c) => c.items))).toEqual([]);
  expect(
    (await listMyWorkItems(actor, { projectId: project.id })).items.find((i) => i.id === blockedSolo.id)
      ?.blockedByCount,
  ).toBe(0);

  // Transitioning blocked target to completed clears blockedByCount and excludes from qf=blocked even while blocker is unfinished.
  const activeBlocker = await commands.createItem(actor, project.id, {
    title: '未完成前置',
    scope: backlog,
    assigneeId: actor.userId,
  });
  const targetCompleted = await commands.createItem(actor, project.id, {
    title: '待完成受阻项',
    scope: backlog,
    assigneeId: actor.userId,
  });
  await links.createWorkItemLink(actor, project.id, {
    itemId: activeBlocker.id,
    targetItemId: targetCompleted.id,
    direction: 'blocks',
  });
  await commands.editItem(actor, project.id, targetCompleted.id, targetCompleted.version, {
    statusId: completedStatus.id,
  });

  const flatWithCompleted = await queryTable(actor, project.id, backlog, { config: defaultView, layout: 'flat' });
  expect(flatWithCompleted.kind).toBe('flat');
  if (flatWithCompleted.kind === 'flat') {
    expect(flatWithCompleted.items.find((r) => r.id === targetCompleted.id)?.blockedByCount).toBe(0);
  }
  const flatCompletedBlocked = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'flat',
    quickFilters: ['blocked'],
  });
  expect(flatCompletedBlocked.kind).toBe('flat');
  if (flatCompletedBlocked.kind === 'flat') {
    expect(flatCompletedBlocked.items).toEqual([]);
  }
  const boardCompletedBlocked = await queryBoard(actor, project.id, backlog, {
    filters: {},
    quickFilters: ['blocked'],
    swimlanes: false,
  });
  expect(boardCompletedBlocked.lanes.flatMap((l) => l.columns.flatMap((c) => c.items))).toEqual([]);
  const myCompletedTasks = await listMyWorkItems(actor, { projectId: project.id, category: 'completed' });
  expect(myCompletedTasks.items.find((i) => i.id === targetCompleted.id)?.blockedByCount).toBe(0);

  // Archiving blocked target clears blockedByCount even in archived table view and excludes from qf=blocked.
  const targetArchived = await commands.createItem(actor, project.id, {
    title: '待归档受阻项',
    scope: backlog,
    assigneeId: actor.userId,
  });
  await links.createWorkItemLink(actor, project.id, {
    itemId: activeBlocker.id,
    targetItemId: targetArchived.id,
    direction: 'blocks',
  });
  await commands.archiveItem(actor, project.id, targetArchived.id, targetArchived.version);

  const archivedAll = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'flat',
    archived: true,
  });
  expect(archivedAll.kind).toBe('flat');
  if (archivedAll.kind === 'flat') {
    expect(archivedAll.items.find((r) => r.id === targetArchived.id)?.blockedByCount).toBe(0);
  }
  const archivedBlocked = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'flat',
    archived: true,
    quickFilters: ['blocked'],
  });
  expect(archivedBlocked.kind).toBe('flat');
  if (archivedBlocked.kind === 'flat') {
    expect(archivedBlocked.items).toEqual([]);
  }
});

describe('REST API & MCP blockedByCount and list_item_links', () => {
  let web: Awaited<ReturnType<typeof startTestWeb>>;

  beforeAll(async () => {
    web = await startTestWeb();
  });

  afterAll(async () => {
    await web?.close();
  });

  async function connectMcp(secret: string) {
    const client = new Client({ name: 'links-api-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/api/mcp', web.url), {
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      }),
    );
    return client;
  }

  test('exposes blockedByCount on list_items (list & single itemId) and list_item_links via REST & MCP with metadata-only token', async () => {
    const project = await makeProject('API');
    const otherProject = await makeProject('OTH');
    const sprint = await makeSprint(project.id, 'API 迭代 1');
    const statuses = await settings.listStatuses(actor, project.id);
    const openStatus = statuses.find((s) => s.category === 'unstarted')!;
    const completedStatus = statuses.find((s) => s.category === 'completed')!;

    const sensitiveLogin = `api_secret_login_${++sequence}`;
    const sensitiveEmail = `api-secret-${sequence}@example.test`;
    const sensitiveDescription = 'PRIVATE LINK ITEM DESCRIPTION';
    const assigneeSeed = await createAccount(actor, {
      login: sensitiveLogin,
      displayName: 'API 公开展示名',
      email: sensitiveEmail,
    });
    await setProjectMembership(actor, project.id, assigneeSeed.userId, 'member');

    const token = await issueToken(actor, project.id, {
      name: '默认仅元数据令牌',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      allowComments: false,
    });
    const otherToken = await issueToken(actor, otherProject.id, {
      name: '外项目令牌',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const blocker = await commands.createItem(actor, project.id, {
      title: '前置阻塞任务',
      type: 'requirement',
      statusId: openStatus.id,
      scope: sprint.scope,
      assigneeId: assigneeSeed.userId,
      description: sensitiveDescription,
    });
    const blockedItem = await commands.createItem(actor, project.id, {
      title: '被阻塞目标任务',
      type: 'task',
      statusId: openStatus.id,
      scope: sprint.scope,
      assigneeId: assigneeSeed.userId,
      description: sensitiveDescription,
    });
    const completedBlockedItem = await commands.createItem(actor, project.id, {
      title: '已完成但有未完成前置任务',
      type: 'task',
      statusId: completedStatus.id,
      scope: backlog,
      description: sensitiveDescription,
    });
    const downstreamItem = await commands.createItem(actor, project.id, {
      title: '后续关联任务',
      type: 'defect',
      statusId: openStatus.id,
      scope: backlog,
      description: sensitiveDescription,
    });
    const archivedPeer = await commands.createItem(actor, project.id, {
      title: '已归档关联对象',
      type: 'task',
      statusId: openStatus.id,
      scope: backlog,
      description: sensitiveDescription,
    });
    const foreignItem = await commands.createItem(actor, otherProject.id, {
      title: '跨项目工作项',
      scope: backlog,
    });

    const blockedByLink = await links.createWorkItemLink(actor, project.id, {
      itemId: blockedItem.id,
      targetItemId: blocker.id,
      direction: 'blocked_by',
    });
    const blocksDownstreamLink = await links.createWorkItemLink(actor, project.id, {
      itemId: blockedItem.id,
      targetItemId: downstreamItem.id,
      direction: 'blocks',
    });
    const relatesArchivedLink = await links.createWorkItemLink(actor, project.id, {
      itemId: blockedItem.id,
      targetItemId: archivedPeer.id,
      direction: 'relates_to',
    });
    await links.createWorkItemLink(actor, project.id, {
      itemId: completedBlockedItem.id,
      targetItemId: blocker.id,
      direction: 'blocked_by',
    });
    await commands.archiveItem(actor, project.id, archivedPeer.id, archivedPeer.version);

    const apiGet = (path: string, secret = token.secret) =>
      fetch(`${web.url}/api/v1${path}`, {
        headers: { Authorization: `Bearer ${secret}` },
      });

    // 1. REST list_items (list mode + single itemId mode) includes blockedByCount = 1 when blocked, 0 when completed.
    const sprintListRes = await apiGet(`/projects/${project.id}/items?scope=${sprint.id}`);
    expect(sprintListRes.status).toBe(200);
    const sprintListBody = await sprintListRes.json();
    assertMatchesOpenApi('list_items', sprintListBody);
    expect(sprintListBody.items.find((i: Record<string, unknown>) => i.id === blocker.id)?.blockedByCount).toBe(0);
    expect(sprintListBody.items.find((i: Record<string, unknown>) => i.id === blockedItem.id)?.blockedByCount).toBe(1);

    const singleBlockedRes = await apiGet(`/projects/${project.id}/items?scope=${sprint.id}&itemId=${blockedItem.id}`);
    expect(singleBlockedRes.status).toBe(200);
    const singleBlockedBody = await singleBlockedRes.json();
    assertMatchesOpenApi('list_items', singleBlockedBody);
    expect(singleBlockedBody.items[0].blockedByCount).toBe(1);

    const singleCompletedRes = await apiGet(
      `/projects/${project.id}/items?scope=backlog&itemId=${completedBlockedItem.id}`,
    );
    expect(singleCompletedRes.status).toBe(200);
    const singleCompletedBody = await singleCompletedRes.json();
    assertMatchesOpenApi('list_items', singleCompletedBody);
    expect(singleCompletedBody.items[0].blockedByCount).toBe(0);

    // 2. REST list_item_links works with metadata-only token (allowComments: false), returns exact OpenAPI schema, and includes archived items.
    const linksRes = await apiGet(`/projects/${project.id}/items/${blockedItem.id}/links`);
    expect(linksRes.status).toBe(200);
    expect(linksRes.headers.get('cache-control')).toBe('no-store');
    const linksBody = await linksRes.json();
    assertMatchesOpenApi('list_item_links', linksBody);
    expect(linksBody).toEqual({
      projectId: project.id,
      itemId: blockedItem.id,
      items: [
        {
          id: blockedByLink.id,
          linkType: 'blocks',
          direction: 'blocked_by',
          target: {
            id: blocker.id,
            number: blocker.number,
            shortNumber: `${project.code}-${blocker.number}`,
            title: '前置阻塞任务',
            type: 'requirement',
            statusId: openStatus.id,
            statusCategory: 'unstarted',
            scope: sprint.scope,
            archivedAt: null,
            url: `${web.url}/projects/${project.id}/items/${blocker.id}`,
          },
          createdAt: expect.any(String),
        },
        {
          id: blocksDownstreamLink.id,
          linkType: 'blocks',
          direction: 'blocks',
          target: {
            id: downstreamItem.id,
            number: downstreamItem.number,
            shortNumber: `${project.code}-${downstreamItem.number}`,
            title: '后续关联任务',
            type: 'defect',
            statusId: openStatus.id,
            statusCategory: 'unstarted',
            scope: backlog,
            archivedAt: null,
            url: `${web.url}/projects/${project.id}/items/${downstreamItem.id}`,
          },
          createdAt: expect.any(String),
        },
        {
          id: relatesArchivedLink.id,
          linkType: 'relates_to',
          direction: 'relates_to',
          target: {
            id: archivedPeer.id,
            number: archivedPeer.number,
            shortNumber: `${project.code}-${archivedPeer.number}`,
            title: '已归档关联对象',
            type: 'task',
            statusId: openStatus.id,
            statusCategory: 'unstarted',
            scope: backlog,
            archivedAt: expect.any(String),
            url: `${web.url}/projects/${project.id}/items/${archivedPeer.id}`,
          },
          createdAt: expect.any(String),
        },
      ],
    });

    // Querying links directly on an archived item succeeds as well.
    const archivedItemLinksRes = await apiGet(`/projects/${project.id}/items/${archivedPeer.id}/links`);
    expect(archivedItemLinksRes.status).toBe(200);
    const archivedItemLinksBody = await archivedItemLinksRes.json();
    assertMatchesOpenApi('list_item_links', archivedItemLinksBody);
    expect(archivedItemLinksBody.items).toHaveLength(1);
    expect(archivedItemLinksBody.items[0].target.id).toBe(blockedItem.id);

    // 3. Cross-project and nonexistent item IDs return 404.
    for (const badPath of [
      `/projects/${project.id}/items/${foreignItem.id}/links`,
      `/projects/${project.id}/items/${randomUUID()}/links`,
    ]) {
      const res = await apiGet(badPath);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
    const crossTokenRes = await apiGet(`/projects/${project.id}/items/${blockedItem.id}/links`, otherToken.secret);
    expect(crossTokenRes.status).toBe(404);
    expect(await crossTokenRes.json()).toEqual({ error: 'not_found' });

    // 4. MCP list_items & list_item_links match REST payloads and reject cross-project/nonexistent IDs.
    const mcp = await connectMcp(token.secret);
    try {
      const listedTools = await mcp.listTools();
      const linksTool = listedTools.tools.find((t) => t.name === 'list_item_links');
      expect(linksTool).toBeDefined();
      expect(linksTool?.annotations?.readOnlyHint).toBe(true);

      const mcpListRes = await mcp.callTool({
        name: 'list_items',
        arguments: { projectId: project.id, scope: sprint.scope },
      });
      expect(mcpListRes.isError).not.toBe(true);
      expect(mcpListRes.structuredContent).toEqual(sprintListBody);

      const mcpLinksRes = await mcp.callTool({
        name: 'list_item_links',
        arguments: { projectId: project.id, itemId: blockedItem.id },
      });
      expect(mcpLinksRes.isError).not.toBe(true);
      expect(mcpLinksRes.structuredContent).toEqual(linksBody);

      const mcpArchivedLinksRes = await mcp.callTool({
        name: 'list_item_links',
        arguments: { projectId: project.id, itemId: archivedPeer.id },
      });
      expect(mcpArchivedLinksRes.isError).not.toBe(true);
      expect(mcpArchivedLinksRes.structuredContent).toEqual(archivedItemLinksBody);

      for (const badItemId of [foreignItem.id, randomUUID()]) {
        const errRes = await mcp.callTool({
          name: 'list_item_links',
          arguments: { projectId: project.id, itemId: badItemId },
        });
        expect(errRes).toMatchObject({ isError: true, content: [{ type: 'text', text: 'not_found' }] });
      }

      // 5. Completing the blocker drops blockedByCount to 0 on both list and single itemId modes.
      const freshBlocker = await commands.getItem(actor, project.id, blocker.id);
      await commands.editItem(actor, project.id, blocker.id, freshBlocker.version, { statusId: completedStatus.id });

      const afterDoneList = await (await apiGet(`/projects/${project.id}/items?scope=${sprint.id}`)).json();
      assertMatchesOpenApi('list_items', afterDoneList);
      expect(afterDoneList.items.find((i: Record<string, unknown>) => i.id === blockedItem.id)?.blockedByCount).toBe(0);

      const afterDoneSingle = await (
        await apiGet(`/projects/${project.id}/items?scope=${sprint.id}&itemId=${blockedItem.id}`)
      ).json();
      assertMatchesOpenApi('list_items', afterDoneSingle);
      expect(afterDoneSingle.items[0].blockedByCount).toBe(0);

      // 6. Strict privacy / redaction checks across all REST & MCP payloads.
      const allPayloads = [
        sprintListBody,
        singleBlockedBody,
        singleCompletedBody,
        linksBody,
        archivedItemLinksBody,
        mcpListRes.structuredContent,
        mcpLinksRes.structuredContent,
      ];
      expect(JSON.stringify(allPayloads)).not.toMatch(/email|login|description|password|"secret"/i);
      assertReadModelRedaction(allPayloads, [
        sensitiveLogin,
        sensitiveEmail,
        sensitiveDescription,
        token.secret,
        otherToken.secret,
      ]);
    } finally {
      await mcp.close();
    }
  });
});
