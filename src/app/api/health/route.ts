import { db } from '@/server/db';

export async function GET() {
  try {
    await db.query('select 1');
    return Response.json({ status: 'ok' });
  } catch {
    return Response.json({ status: 'unavailable' }, { status: 503 });
  }
}
