import { resolve } from 'node:path';
import { runner } from 'node-pg-migrate';
import { Client } from 'pg';
import { createMigrationLogger } from '../../scripts/db-migrate';

export function testDatabaseUrl(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error('TEST_DATABASE_URL is required');
  const test = new URL(value);
  if (
    !['postgres:', 'postgresql:'].includes(test.protocol) ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(test.hostname) ||
    test.pathname !== '/kanban_test' ||
    test.username !== 'kanban_test' ||
    test.search ||
    test.hash
  ) {
    throw new Error('TEST_DATABASE_URL must target the dedicated local kanban_test database and role');
  }
  if (process.env.DATABASE_URL) {
    const live = new URL(process.env.DATABASE_URL);
    if (decodeURIComponent(live.pathname) === test.pathname) {
      throw new Error('DATABASE_URL and TEST_DATABASE_URL must use distinct database names');
    }
  }
  return value;
}

export async function withTestDatabase(): Promise<() => Promise<void>> {
  const url = testDatabaseUrl();
  const previous = process.env.DATABASE_URL;
  const lock = new Client({ connectionString: url, connectionTimeoutMillis: 3_000 });
  try {
    await lock.connect();
    const identity = (await lock.query('select current_database() as db, current_user as role')).rows[0];
    if (identity.db !== 'kanban_test' || identity.role !== 'kanban_test')
      throw new Error('Not an isolated test connection');
    await lock.query('select pg_advisory_lock(821445);');
    await lock.query('drop schema public cascade; create schema public;');
    await runner({
      databaseUrl: url,
      direction: 'up',
      dir: resolve('db/migrations'),
      migrationsTable: 'pgmigrations',
      logger: createMigrationLogger({ info() {}, warn: console.warn, error: console.error }),
    });
    process.env.DATABASE_URL = url;
    return async () => {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
      await lock.end();
    };
  } catch (error) {
    await lock.end();
    throw error;
  }
}
