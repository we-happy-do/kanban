import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockPoolQuery = vi.fn(async (sql: string) => ({ rows: [], rowCount: 0, sql }));
const mockClients: Array<{
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
  rawQuery: ReturnType<typeof vi.fn>;
}> = [];
const mockPoolConnect = vi.fn(async () => {
  const rawQuery = vi.fn(async (sql: string) => ({ rows: [], rowCount: 0, sql }));
  const client = {
    query: rawQuery,
    release: vi.fn(),
    rawQuery,
  };
  mockClients.push(client);
  return client;
});

vi.mock('pg', () => {
  class MockPool {
    on = vi.fn();
    query = mockPoolQuery;
    connect = mockPoolConnect;
  }
  return { Pool: MockPool };
});

import { db, transaction, withQueryCounter } from '@/server/db';

describe('withQueryCounter SQL 计数钩子', () => {
  const originalKanbanQueryMetrics = process.env.KANBAN_QUERY_METRICS;

  beforeEach(() => {
    mockPoolQuery.mockClear();
    mockPoolConnect.mockClear();
    mockClients.length = 0;
    vi.unstubAllEnvs();
    vi.stubEnv('DATABASE_URL', 'postgres://unit:unit@127.0.0.1:5432/unit');
    delete process.env.KANBAN_QUERY_METRICS;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (originalKanbanQueryMetrics === undefined) {
      delete process.env.KANBAN_QUERY_METRICS;
    } else {
      process.env.KANBAN_QUERY_METRICS = originalKanbanQueryMetrics;
    }
  });

  it('returns_empty_queries_when_metrics_disabled_in_production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    delete process.env.KANBAN_QUERY_METRICS;
    const alsRunSpy = vi.spyOn(AsyncLocalStorage.prototype, 'run');

    let txClientQueryRef: unknown;
    const callback = vi.fn(async () => {
      await db.query('SELECT 1');
      await transaction(async (client) => {
        txClientQueryRef = client.query;
        await client.query('SELECT 2');
      });
      return 'prod-ok';
    });

    const { result, queries } = await withQueryCounter(callback);

    expect(result).toBe('prod-ok');
    expect(queries).toEqual([]);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(alsRunSpy.mock.calls.some(([, fn]) => fn === callback)).toBe(false);
    expect(mockClients).toHaveLength(1);
    expect(txClientQueryRef).toBe(mockClients[0].rawQuery);
    expect(mockClients[0].query).toBe(mockClients[0].rawQuery);
  });

  it('records_both_direct_and_transaction_queries_ignoring_tx_control', async () => {
    const { result, queries } = await withQueryCounter(async () => {
      await db.query('SELECT id FROM projects WHERE id = $1', ['p1']);
      const committed = await transaction(async (client) => {
        await client.query('UPDATE projects SET name = $1 WHERE id = $2', ['新名称', 'p1']);
        await client.query('INSERT INTO audit_logs(action) VALUES ($1)', ['rename']);
        return 42;
      });
      await expect(
        transaction(async (client) => {
          await client.query('DELETE FROM work_items WHERE id = $1', ['w1']);
          throw new Error('simulated tx failure');
        }),
      ).rejects.toThrow('simulated tx failure');
      return committed;
    });

    expect(result).toBe(42);
    expect(queries).toHaveLength(4);
    expect(queries.map((q) => ({ sql: q.sql, inTransaction: q.inTransaction }))).toEqual([
      { sql: 'SELECT id FROM projects WHERE id = $1', inTransaction: false },
      { sql: 'UPDATE projects SET name = $1 WHERE id = $2', inTransaction: true },
      { sql: 'INSERT INTO audit_logs(action) VALUES ($1)', inTransaction: true },
      { sql: 'DELETE FROM work_items WHERE id = $1', inTransaction: true },
    ]);
    for (const metric of queries) {
      expect(metric.durationMs).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(metric.durationMs)).toBe(true);
    }

    expect(mockClients).toHaveLength(2);
    expect(mockClients[0].rawQuery.mock.calls.map((call) => call[0])).toEqual([
      'BEGIN',
      'UPDATE projects SET name = $1 WHERE id = $2',
      'INSERT INTO audit_logs(action) VALUES ($1)',
      'COMMIT',
    ]);
    expect(mockClients[1].rawQuery.mock.calls.map((call) => call[0])).toEqual([
      'BEGIN',
      'DELETE FROM work_items WHERE id = $1',
      'ROLLBACK',
    ]);
    expect(mockClients[0].query).toBe(mockClients[0].rawQuery);
    expect(mockClients[1].query).toBe(mockClients[1].rawQuery);
    expect(mockClients[0].release).toHaveBeenCalledWith(false);
    expect(mockClients[1].release).toHaveBeenCalledWith(false);
  });

  it('isolates_concurrent_async_counters', async () => {
    const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    const [first, second] = await Promise.all([
      withQueryCounter(async () => {
        await db.query('SELECT first_1');
        await delay(15);
        await transaction(async (client) => {
          await client.query('SELECT first_tx_2');
        });
        return 'first';
      }),
      withQueryCounter(async () => {
        await delay(5);
        await db.query('SELECT second_1');
        await db.query('SELECT second_2');
        await transaction(async (client) => {
          await delay(5);
          await client.query('SELECT second_tx_3');
          await client.query('SELECT second_tx_4');
        });
        return 'second';
      }),
    ]);

    expect(first.result).toBe('first');
    expect(second.result).toBe('second');
    expect(first.queries.map((q) => q.sql)).toEqual(['SELECT first_1', 'SELECT first_tx_2']);
    expect(second.queries.map((q) => q.sql)).toEqual([
      'SELECT second_1',
      'SELECT second_2',
      'SELECT second_tx_3',
      'SELECT second_tx_4',
    ]);
  });
});
