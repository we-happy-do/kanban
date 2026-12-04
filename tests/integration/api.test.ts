import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { seedReadProjects, startTestWeb } from '../support/fixtures';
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
