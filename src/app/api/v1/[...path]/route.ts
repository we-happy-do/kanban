import { DomainError } from '@/shared/contracts';
import { read } from '@/server/integrations/read-model';
import { requireProject } from '@/server/projects/access';
import { requireBearer } from '@/server/integrations/tokens';
import { urlScope } from '@/server/views/preferences';

const noStore = { 'cache-control': 'no-store' };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...noStore, ...headers } });
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const actor = await requireBearer(request);
    const { path } = await params;
    if (path[0] !== 'projects') throw new DomainError('not_found');
    if (path.length === 1) return json(await read('list_projects', actor, {}));
    const [, projectId, resource, resourceId, report] = path;
    await requireProject(actor, projectId, 'read');
    const q = new URL(request.url).searchParams;
    const field = (name: string) => q.get(name) ?? undefined;
    const type = field('type');
    const range = { from: field('from'), to: field('to') };
    if (path.length === 3) {
      if (resource === 'iterations') return json(await read('list_iterations', actor, { projectId }));
      if (resource === 'items')
        return json(
          await read('list_items', actor, {
            projectId,
            scope: urlScope(field('scope')),
            itemId: field('itemId'),
            search: field('q'),
            cursor: field('cursor'),
            type,
            archived: field('archived') === '1',
          }),
        );
      if (resource === 'changes')
        return json(
          await read('list_changes', actor, {
            projectId,
            scope: urlScope(field('scope')),
            ...range,
            type,
            category: field('category'),
            cursor: field('cursor'),
          }),
        );
    }
    if (path.length === 5 && resource === 'items' && report === 'comments')
      return json(await read('list_item_comments', actor, { projectId, itemId: resourceId, cursor: field('cursor') }));
    if (path.length === 5 && resource === 'items' && report === 'links')
      return json(await read('list_item_links', actor, { projectId, itemId: resourceId }));
    if (path.length === 5 && resource === 'iterations') {
      const iterationId = resourceId;
      if (report === 'member-stats')
        return json(await read('get_iteration_member_stats', actor, { projectId, iterationId, type }));
      if (report === 'change-summary')
        return json(await read('get_iteration_change_summary', actor, { projectId, iterationId, type, ...range }));
      if (report === 'analytics')
        return json(
          await read('get_iteration_analytics', actor, {
            projectId,
            iterationId,
            period: field('period'),
            month: field('month'),
            week: field('week'),
            type,
            tz: field('tz'),
          }),
        );
    }
    throw new DomainError('not_found');
  } catch (error) {
    if (!(error instanceof DomainError)) return json({ error: 'internal' }, 500);
    return json(
      { error: error.code },
      { unauthenticated: 401, forbidden: 403, not_found: 404, invalid: 400, conflict: 409 }[error.code],
      error.code === 'unauthenticated' ? { 'www-authenticate': 'Bearer' } : {},
    );
  }
}
