import { WorkspaceFrame } from '@/app/workspace-frame';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError, typeFilterSchema, type TypeFilter } from '@/shared/contracts';
import type { ChangeCategory } from '@/shared/reporting-types';
import type { EventKind } from '@/server/work-items/events';
import { withProjectAccessScope } from '@/server/projects/access';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import { getIterationChangeSummary, listChanges } from '@/server/reporting/changes';
import { recentRange } from '@/server/reporting/queries';
import { categories, changeCategorySchema } from '@/server/reporting/types';
import { resolveScope, urlScope } from '@/server/views/preferences';
import { ChangesFilterBar } from '@/ui/reporting/changes-filter-bar';
import { LocalTime } from '@/ui/reporting/local-time';
import { changeCategoryTone } from '@/ui/reporting/summary';
import { ArchivedProjectBanner } from '@/ui/workspace/archived-project-banner';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '@/actions/session';
import { statusLabel } from '@/shared/i18n/status';
import { getRequestLocale } from '@/app/locale';
import { translate, type MessageKey } from '@/shared/i18n';
import { setScopeAction } from '@/actions/project-views';

const typeKeys = {
  task: 'chg.type.task',
  requirement: 'chg.type.requirement',
  defect: 'chg.type.defect',
  all: 'chg.type.all',
} as const satisfies Record<TypeFilter, MessageKey>;
const categoryKeys = {
  completed: 'chg.cat.completed',
  reopened: 'chg.cat.reopened',
  moved_in: 'chg.cat.moved_in',
  moved_out: 'chg.cat.moved_out',
  created: 'chg.cat.created',
  created_completed: 'chg.cat.created_completed',
} as const satisfies Record<ChangeCategory, MessageKey>;
const eventKeys = {
  created: 'chg.event.created',
  status: 'chg.event.status',
  assignee: 'chg.event.assignee',
  type: 'chg.event.type',
  moved: 'chg.event.moved',
  archived: 'chg.event.archived',
  restored: 'chg.event.restored',
} as const satisfies Record<EventKind, MessageKey>;

type Search = { scope?: string; type?: string; from?: string; to?: string; category?: string; cursor?: string };

export default async function ChangesPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Search>;
}) {
  const actor = await requirePageActor();
  const locale = await getRequestLocale();
  const t = (key: MessageKey, params?: Record<string, string | number>) => translate(locale, key, params);
  const typeLabels = (v: keyof typeof typeKeys) => t(typeKeys[v]);
  const categoryLabels = (v: keyof typeof categoryKeys) => t(categoryKeys[v]);
  const eventLabels = (v: keyof typeof eventKeys) => t(eventKeys[v]);
  const { projectId } = await params;
  const query = await searchParams;
  const missing = (error: unknown): never => {
    if (error instanceof DomainError && error.code === 'not_found') notFound();
    throw error;
  };
  const recent = recentRange();
  const from = typeof query.from === 'string' ? query.from : recent.from;
  const to = typeof query.to === 'string' ? query.to : recent.to;
  const path = `/projects/${projectId}`;

  const { scope, meta, reports, type, category } = await withProjectAccessScope(async () => {
    const explicitScope = urlScope(query.scope);
    const metaPromise = loadProjectWorkspaceMeta(actor, projectId);
    metaPromise.catch(() => {});
    const runReports = (resolvedScope: Awaited<ReturnType<typeof resolveScope>>) => {
      const resolvedType =
        typeFilterSchema.safeParse(query.type).data ?? (resolvedScope.kind === 'backlog' ? 'all' : 'task');
      const resolvedCategory = changeCategorySchema.safeParse(query.category).data;
      const input = { type: resolvedType, from, to, category: resolvedCategory, cursor: query.cursor };
      const reportsPromise = Promise.all([
        listChanges(actor, projectId, resolvedScope, input),
        resolvedScope.kind === 'iteration'
          ? getIterationChangeSummary(actor, projectId, resolvedScope.iterationId, { type: resolvedType, from, to })
          : null,
      ]).catch((error) => {
        if (error instanceof DomainError && error.code === 'invalid') return null;
        throw error;
      });
      return { resolvedType, resolvedCategory, reportsPromise };
    };

    if (explicitScope) {
      const { resolvedType, resolvedCategory, reportsPromise } = runReports(explicitScope);
      const [loadedMeta, loadedReports] = await Promise.all([metaPromise, reportsPromise]);
      if (
        explicitScope.kind === 'iteration' &&
        !loadedMeta.iterations.some((i) => i.id === explicitScope.iterationId)
      ) {
        throw new DomainError('not_found');
      }
      return {
        scope: explicitScope,
        meta: loadedMeta,
        reports: loadedReports,
        type: resolvedType,
        category: resolvedCategory,
      };
    }

    const resolvedScope = await resolveScope(actor, projectId);
    const { resolvedType, resolvedCategory, reportsPromise } = runReports(resolvedScope);
    const [loadedMeta, loadedReports] = await Promise.all([metaPromise, reportsPromise]);
    return {
      scope: resolvedScope,
      meta: loadedMeta,
      reports: loadedReports,
      type: resolvedType,
      category: resolvedCategory,
    };
  }).catch(missing);

  const scopeValue = scope.kind === 'backlog' ? 'backlog' : scope.iterationId;
  const { project, iterations, statuses, isProjectAdmin: admin, isWorkspaceAdmin: workspaceAdmin } = meta;

  const url = (changes: Record<string, string | undefined>) => {
    const search = new URLSearchParams({ scope: scopeValue, type, from, to });
    for (const [k, v] of Object.entries(changes)) if (v !== undefined) search.set(k, v);
    return `${path}/changes?${search}`;
  };
  const iterationName = (id: string) => iterations.find((i) => i.id === id)?.name ?? t('chg.iteration');
  const statusName = (id: string) => statusLabel(statuses.find((s) => s.id === id)?.name ?? '—', t);
  const activeIteration = scope.kind === 'iteration' ? iterations.find((i) => i.id === scope.iterationId) : undefined;
  const [events, summary] = reports ?? [null, null];
  const tabHrefs = {
    table: `${path}?scope=${scopeValue}`,
    board: `${path}?scope=${scopeValue}&tab=board`,
    timeline: `${path}?scope=${scopeValue}&tab=timeline`,
    stats: scope.kind === 'iteration' ? `${path}/stats?scope=${scopeValue}` : undefined,
    changes: `${path}/changes?scope=${scopeValue}`,
  };

  return (
    <WorkspaceFrame actor={actor} projectId={projectId} canAdmin={workspaceAdmin}>
      <ProjectHeader
        project={project}
        scope={scope}
        iterations={iterations}
        activeTab="changes"
        admin={admin}
        tabHrefs={tabHrefs}
        switchScope={setScopeAction.bind(null, projectId, { scope: scopeValue, tab: 'changes', type, from, to })}
      />
      <main className="ws-main report-main">
        {project.archivedAt !== null && <ArchivedProjectBanner projectId={project.id} admin={admin} />}
        <ChangesFilterBar
          projectId={projectId}
          scopeValue={scopeValue}
          from={from}
          to={to}
          type={type}
          category={category}
          iteration={
            activeIteration ? { startsOn: activeIteration.startsOn, endsOn: activeIteration.endsOn } : undefined
          }
        />

        {!reports && (
          <p role="alert" className="ws-alert">
            {t('chg.invalidRange')}
          </p>
        )}

        {summary && (
          <section className="app-card">
            <div className="app-card-header">
              <h2 className="app-card-title">{t('chg.summaryTitle', { type: typeLabels(type) })}</h2>
              <span className="app-card-meta">{t('chg.summaryNote')}</span>
            </div>
            <div className="ws-scroll-x">
              <table className="app-table report-summary-table">
                <thead>
                  <tr>
                    <th>{t('chg.colCategory')}</th>
                    <th className="report-num-col">{t('chg.colEvents')}</th>
                    <th className="report-num-col">{t('chg.colDistinct')}</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((c) => (
                    <tr key={c} data-subset={c === 'created_completed' ? 'true' : undefined}>
                      <th scope="row">
                        <Link href={url({ category: c })} className="report-summary-link">
                          {c === 'created_completed' && (
                            <span className="report-subset-branch" aria-hidden="true">
                              └
                            </span>
                          )}
                          <span>{categoryLabels(c)}</span>
                        </Link>
                      </th>
                      <td className="report-num-col">{summary.counts[c].eventCount}</td>
                      <td className="report-num-col">{summary.counts[c].distinctItemCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {events && (
          <section className="app-card">
            <div className="app-card-header">
              <h2 className="app-card-title">
                {t('chg.sourceTitle', { category: category ? categoryLabels(category) : t('chg.allRaw') })}
              </h2>
              <span className="app-card-meta">{t('chg.pageCount', { count: events.items.length })}</span>
            </div>
            {events.items.length ? (
              <div className="ws-scroll-x">
                <table className="app-table report-events-table">
                  <thead>
                    <tr>
                      <th>{t('chg.colTime')}</th>
                      <th>{t('chg.colChange')}</th>
                      <th>{t('chg.colItem')}</th>
                      <th>{t('chg.colActor')}</th>
                      <th>{t('chg.colBeforeAfter')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.items.map((e) => {
                      const snapshot = (s: typeof e.before, name: string | null) =>
                        s
                          ? `${s.scope.kind === 'backlog' ? t('chg.backlog') : iterationName(s.scope.iterationId)} · ${typeLabels(s.type)} · ${statusName(s.statusId)} · ${name ?? t('chg.unassigned')}${s.archivedAt ? t('chg.archivedSuffix') : ''}`
                          : '—';
                      const eventKey = e.createdCompleted ? 'created_completed' : (e.category ?? e.kind);
                      const eventLabel = e.createdCompleted
                        ? categoryLabels('created_completed')
                        : e.category
                          ? categoryLabels(e.category)
                          : eventLabels(e.kind);
                      const tone = changeCategoryTone(eventKey);
                      return (
                        <tr key={e.id}>
                          <td className="report-time-cell">
                            <LocalTime value={e.occurredAt} />
                          </td>
                          <td>
                            <span className={`app-chip app-chip-${tone}`}>{eventLabel}</span>
                          </td>
                          <td>
                            <Link href={`${path}/items/${e.itemId}`} className="report-item-link">
                              {project.code}-{e.item.number} · {e.item.title}
                            </Link>
                          </td>
                          <td className="report-actor-cell">{e.actorName}</td>
                          <td className="report-snapshot-cell">
                            <span>{snapshot(e.before, e.beforeAssigneeName)}</span>
                            <span className="report-snapshot-arrow" aria-hidden="true">
                              {' → '}
                            </span>
                            <span className="report-snapshot-after">{snapshot(e.after, e.afterAssigneeName)}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="app-card-body">
                <p className="report-empty-text">{t('chg.empty')}</p>
              </div>
            )}
            {(query.cursor || events.nextCursor) && (
              <div className="app-card-footer report-card-footer-end gap-4">
                {query.cursor && (
                  <Link href={url({ category })} className="report-next-link">
                    {t('chg.backFirst')}
                  </Link>
                )}
                {events.nextCursor && (
                  <Link href={url({ category, cursor: events.nextCursor })} className="report-next-link">
                    {t('chg.nextPage')}
                  </Link>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </WorkspaceFrame>
  );
}
