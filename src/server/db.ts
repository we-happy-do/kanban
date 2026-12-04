import { Pool, type PoolClient, type QueryResultRow } from 'pg';

let pool: Pool | undefined;
function connectionPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required');
    pool = new Pool({ connectionString, connectionTimeoutMillis: 3_000, max: 10 });
    pool.on('error', () => {
      console.error('Idle database connection failed');
    });
  }
  return pool;
}

export const db = {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) {
    return connectionPool().query<T>(sql, params);
  },
};

export async function transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connectionPool().connect();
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
    client.release(discard);
  }
}
