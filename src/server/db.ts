import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

export type QueryMetric = {
  sql: string;
  durationMs: number;
  inTransaction: boolean;
};

const queryMetricsStorage = new AsyncLocalStorage<QueryMetric[]>();
const TX_CONTROL_SQL = /^\s*(BEGIN|COMMIT|ROLLBACK)\b/i;

function isQueryMetricsEnabled(): boolean {
  return process.env.NODE_ENV === 'test' || process.env.KANBAN_QUERY_METRICS === '1';
}

function extractSql(firstArg: unknown): string {
  if (typeof firstArg === 'string') return firstArg;
  if (firstArg && typeof firstArg === 'object' && 'text' in firstArg && typeof firstArg.text === 'string') {
    return firstArg.text;
  }
  return '';
}

function recordQueryMetric(store: QueryMetric[], sql: string, inTransaction: boolean, start: number): void {
  if (!TX_CONTROL_SQL.test(sql)) {
    store.push({ sql, durationMs: performance.now() - start, inTransaction });
  }
}

export async function withQueryCounter<T>(run: () => Promise<T>): Promise<{ result: T; queries: QueryMetric[] }> {
  if (!isQueryMetricsEnabled()) {
    return { result: await run(), queries: [] };
  }
  const queries: QueryMetric[] = [];
  const result = await queryMetricsStorage.run(queries, run);
  return { result, queries };
}

let pool: Pool | undefined;
function connectionPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required');
    pool = new Pool({ connectionString, connectionTimeoutMillis: 3_000, max: 20 });
    pool.on('error', () => {
      console.error('Idle database connection failed');
    });
  }
  return pool;
}

export async function closeDb(): Promise<void> {
  if (!pool) return;
  const active = pool;
  pool = undefined;
  await active.end();
}

export const db = {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) {
    const store = isQueryMetricsEnabled() ? queryMetricsStorage.getStore() : undefined;
    const poolRef = connectionPool();
    if (!store) {
      return poolRef.query<T>(sql, params);
    }
    const start = performance.now();
    return poolRef.query<T>(sql, params).finally(() => {
      recordQueryMetric(store, sql, false, start);
    });
  },
};

export async function transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connectionPool().connect();
  const store = isQueryMetricsEnabled() ? queryMetricsStorage.getStore() : undefined;
  const hasOwnQuery = Object.hasOwn(client, 'query');
  const originalQuery = client.query;
  if (store) {
    const wrapped = function (this: PoolClient, ...args: unknown[]) {
      const sql = extractSql(args[0]);
      const start = performance.now();
      const result = Reflect.apply(originalQuery, this ?? client, args) as unknown;
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        return Promise.resolve(result).finally(() => {
          recordQueryMetric(store, sql, true, start);
        });
      }
      recordQueryMetric(store, sql, true, start);
      return result;
    };
    client.query = wrapped as unknown as PoolClient['query'];
  }
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    if (store) {
      if (hasOwnQuery) client.query = originalQuery;
      else delete (client as { query?: unknown }).query;
    }
    client.release(discard);
  }
}
