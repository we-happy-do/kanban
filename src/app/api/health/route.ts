import { checkDatabaseHealth } from '@/server/health';

export async function GET() {
  try {
    await checkDatabaseHealth();
    return Response.json({ status: 'ok' });
  } catch {
    return Response.json({ status: 'unavailable' }, { status: 503 });
  }
}
