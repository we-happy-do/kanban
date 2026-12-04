import { afterAll, beforeAll, expect, test } from 'vitest';
import { Pool } from 'pg';

let probe: Pool;

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || new URL(url).pathname !== '/kanban_test') throw new Error('An isolated kanban_test database is required');
  probe = new Pool({ connectionString: url });
  await probe.query('select 1');
});
afterAll(async () => {
  await probe?.end();
});

test('migrates_empty_database_and_rolls_back_failed_transaction', async () => {
  const { withTestDatabase } = await import('../support/setup-db');
  const cleanup = await withTestDatabase();
  const { db, transaction } = await import('../../src/server/db');
  try {
    const count = async () => Number((await probe.query('select count(*) from bootstrap_probe')).rows[0].count);
    const before = await count();
    await expect(
      transaction(async (client) => {
        await client.query('insert into bootstrap_probe (value) values ($1)', ['rolled back']);
        throw new Error('abort probe');
      }),
    ).rejects.toThrow('abort probe');
    expect(await count()).toBe(before);
    expect((await db.query<{ value: number }>('select 1 as value')).rows).toEqual([{ value: 1 }]);
  } finally {
    await cleanup();
  }
});

test('health_reports_unavailable_without_disclosing_connection_details', async () => {
  const { withTestDatabase } = await import('../support/setup-db');
  const { startTestWeb } = await import('../support/fixtures');
  const cleanup = await withTestDatabase();
  try {
    const web = await startTestWeb();
    try {
      const response = await fetch(`${web.url}/api/health`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
    } finally {
      await web.close();
    }
    const broken = await startTestWeb({ unavailable: true });
    try {
      const response = await fetch(`${broken.url}/api/health`);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ status: 'unavailable' });
    } finally {
      await broken.close();
    }
  } finally {
    await cleanup();
  }
}, 90_000);
