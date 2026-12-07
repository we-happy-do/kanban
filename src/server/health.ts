import { db } from '@/server/db';

export async function checkDatabaseHealth(): Promise<void> {
  await db.query('select 1');
}
