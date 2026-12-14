import { getRequestLocale } from '@/app/locale';
import { requireBusinessActor } from '@/server/accounts/auth';
import { DomainError } from '@/shared/contracts';
import { exportTableCsv } from '@/server/views/csv';
import { listViews, resolveScope, urlScope, viewSelection } from '@/server/views/preferences';
import { parseQuickFilters } from '@/server/views/quick-filters';
import { sessionCookie } from '@/actions/session';

export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const actor = await requireBusinessActor(await sessionCookie());
    const { projectId } = await params;
    const q = new URL(request.url).searchParams;
    const scope = await resolveScope(actor, projectId, urlScope(q.get('scope') ?? undefined));
    const view = q.get('view') ?? undefined;
    const override = q.get('config') ?? undefined;
    const { config, custom, unavailable } = viewSelection(
      view ? await listViews(actor, projectId) : [],
      view,
      override,
    );
    if (unavailable) throw new DomainError('not_found');
    if (override && !custom) throw new DomainError('invalid');
    const quickFilters = parseQuickFilters(q.get('qf') ?? undefined);
    return await exportTableCsv(actor, projectId, scope, {
      locale: await getRequestLocale(),
      config,
      search: q.get('q') ?? undefined,
      archived: q.get('archived') === '1',
      quickFilters,
      isDefaultView: !view && !override,
    });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return Response.json(
      { error: error.code },
      {
        status: { unauthenticated: 401, forbidden: 403, not_found: 404, invalid: 400, conflict: 409 }[error.code],
        headers: { 'cache-control': 'private, no-store' },
      },
    );
  }
}
