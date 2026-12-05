import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { authenticateToken, issueToken } from '../../src/server/integrations/tokens';
import { listItemComments } from '../../src/server/work-items/comments';
import { archiveItem, getItem } from '../../src/server/work-items/commands';
import { seedPagedComments, seedReadProjects, startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

let clean: () => Promise<void>;
let web: Awaited<ReturnType<typeof startTestWeb>>;
let fixture: Awaited<ReturnType<typeof seedReadProjects>>;
beforeAll(async () => {
  clean = await withTestDatabase();
  fixture = await seedReadProjects();
  web = await startTestWeb();
});
afterAll(async () => {
  try {
    await web?.close();
  } finally {
    await clean?.();
  }
});
const get = (path: string) =>
  fetch(`${web.url}/api/v1${path}`, { headers: { Authorization: `Bearer ${fixture.one.token.secret}` } });

test('rejects_cross_project_ids_without_existence_leak', async () => {
  const { one, two } = fixture;
  for (const [known, absent] of [
    [`/projects/${two.project.id}/iterations`, `/projects/${randomUUID()}/iterations`],
    [
      `/projects/${one.project.id}/items?scope=${two.iteration.id}`,
      `/projects/${one.project.id}/items?scope=${randomUUID()}`,
    ],
    [
      `/projects/${one.project.id}/items?scope=${one.iteration.id}&itemId=${two.task.id}`,
      `/projects/${one.project.id}/items?scope=${one.iteration.id}&itemId=${randomUUID()}`,
    ],
    [
      `/projects/${one.project.id}/iterations/${two.iteration.id}/member-stats`,
      `/projects/${one.project.id}/iterations/${randomUUID()}/member-stats`,
    ],
  ]) {
    const [a, b] = await Promise.all([get(known), get(absent)]);
    expect([a.status, b.status]).toEqual([404, 404]);
    expect(await a.json()).toEqual(await b.json());
  }
  expect((await get(`/projects/${one.project.id}/items?scope=${one.iteration.id}`)).status).toBe(200);
  const write = await fetch(`${web.url}/api/v1/projects`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${one.token.secret}` },
  });
  expect(write.status).toBe(405);
});

test('enforces_allow_comments_on_item_comments_endpoint', async () => {
  const { actor, one, two } = fixture;
  const projectId = one.project.id;
  const itemId = one.task.id;
  const path = `/projects/${projectId}/items/${itemId}/comments`;
  const defaultResponse = await get(path);
  expect(defaultResponse.status).toBe(403);
  expect(await defaultResponse.json()).toEqual({ error: 'forbidden' });
  const defaultActor = await authenticateToken(one.token.secret);
  await expect(listItemComments(defaultActor!, projectId, itemId)).rejects.toMatchObject({ code: 'forbidden' });

  const optIn = await issueToken(actor, projectId, {
    name: '含评论',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    allowComments: true,
  });
  await seedPagedComments(projectId, itemId, actor.userId);
  const item = await getItem(actor, projectId, itemId);
  await archiveItem(actor, projectId, itemId, item.version);

  const read = (path: string) =>
    fetch(`${web.url}/api/v1${path}`, { headers: { Authorization: `Bearer ${optIn.secret}` } });
  const first = await read(path);
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('no-store');
  const page = await first.json();
  expect(page).toEqual({
    projectId,
    itemId,
    items: expect.any(Array),
    nextCursor: expect.any(String),
  });
  expect(page.items).toHaveLength(50);

  const next = await read(`${path}?${new URLSearchParams({ cursor: page.nextCursor })}`);
  expect(next.status).toBe(200);
  const lastPage = await next.json();
  expect(lastPage).toEqual({ projectId, itemId, items: [expect.any(Object)], nextCursor: null });

  const comments = [...page.items, ...lastPage.items];
  const numbers = Array.from({ length: 52 }, (_, index) => index + 1).filter((n) => n !== 2);
  expect(comments).toEqual(
    numbers.map((n) => {
      const time = `2026-12-05T00:00:${String(n).padStart(2, '0')}.000Z`;
      return {
        id: expect.any(String),
        author: { id: actor.userId, displayName: '可见操作者' },
        body: `评论 ${n}`,
        mentionedUserIds: [actor.userId],
        createdAt: time,
        updatedAt: time,
      };
    }),
  );
  expect(JSON.stringify(comments)).not.toMatch(/email|login|description|PRIVATE DESCRIPTION/);
  expect(JSON.stringify(comments)).not.toContain(optIn.secret);
  expect(JSON.stringify(comments)).not.toContain(one.token.secret);

  for (const foreignId of [two.task.id, randomUUID()]) {
    const missing = await read(`/projects/${projectId}/items/${foreignId}/comments`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not_found' });
  }
});
