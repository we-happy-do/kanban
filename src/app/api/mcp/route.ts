import { configuredAppUrl } from '@/server/accounts/auth';
import { DomainError } from '@/server/contracts';
import { executeMcp } from '@/server/integrations/mcp';
import { requireBearer } from '@/server/integrations/tokens';

export const runtime = 'nodejs';
function error(status: number, message: string, headers: Record<string, string> = {}) {
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32000, message }, id: null },
    { status, headers: { 'cache-control': 'no-store', ...headers } },
  );
}
export function GET() {
  return error(405, 'Method not allowed', { allow: 'POST' });
}
export function DELETE() {
  return GET();
}
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== configuredAppUrl().origin) return error(403, 'Origin not allowed');
  try {
    const actor = await requireBearer(request);
    const response = await executeMcp(request, actor);
    const headers = new Headers(response.headers);
    headers.set('cache-control', 'no-store');
    return new Response(response.body, { status: response.status, headers });
  } catch (problem) {
    if (problem instanceof DomainError && problem.code === 'unauthenticated')
      return error(401, 'Unauthorized', { 'www-authenticate': 'Bearer' });
    return error(500, 'Internal server error');
  }
}
