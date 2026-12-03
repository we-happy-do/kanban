import Link from 'next/link';
import { notFound } from 'next/navigation';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import '@/ui/reporting/reporting.css';
import { DomainError, typeFilterSchema } from '@/server/contracts';
import { getProject, requireProject } from '@/server/projects/access';
import { getIterationChangeSummary, listChanges } from '@/server/reporting/changes';
import { recentRange } from '@/server/reporting/queries';
import { categories, changeCategorySchema } from '@/server/reporting/types';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { resolveScope, urlScope } from '@/server/views/preferences';
import { categoryLabels, eventLabels, typeLabels } from '@/ui/reporting/labels';
import { LocalTime } from '@/ui/reporting/local-time';
import { changeCategoryTone } from '@/ui/reporting/summary';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '../../../login/session';
import { setScopeAction } from '../view-actions';

type Search = { scope?: string; type?: string; from?: string; to?: string; category?: string; cursor?: string };

export default async function ChangesPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Search>;
}) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  const query = await searchParams;
  const missing = (error: unknown): never => {
    if (error instanceof DomainError && error.code === 'not_found') notFound();
    throw error;
  };
  const scope = await Promise.resolve()
    .then(() => resolveScope(actor, projectId, urlScope(query.scope)))
    .catch(missing);
  const type = typeFilterSchema.safeParse(query.type).data ?? (scope.kind === 'backlog' ? 'all' : 'task');
  const category = changeCategorySchema.safeParse(query.category).data;
  const recent = recentRange();
  const from = typeof query.from === 'string' ? query.from : recent.from;
  const to = typeof query.to === 'string' ? query.to : recent.to;
  const input = { type, from, to, category, cursor: query.cursor };
  const path = `/projects/${projectId}`;
  const scopeValue = scope.kind === 'backlog' ? 'backlog' : scope.iterationId;

  const [project, iterations, statuses, admin] = await Promise.all([
    getProject(actor, projectId),
    listIterations(actor, projectId),
    listStatuses(actor, projectId),
    requireProject(actor, projectId, 'admin').then(
      () => true,
      (problem) => {
        if (problem instanceof DomainError && problem.code === 'forbidden') return false;
        throw problem;
      },
    ),
  ]).catch(missing);

  const reports = await Promise.all([
    listChanges(actor, projectId, scope, input),
    scope.kind === 'iteration' ? getIterationChangeSummary(actor, projectId, scope.iterationId, { type, from, to }) : null,
  ]).catch((error) => {
    if (error instanceof DomainError && error.code === 'invalid') return null;
    return missing(error);
  });

  const url = (changes: Record<string, string | undefined>) => {
    const search = new URLSearchParams({ scope: scopeValue, type, from, to });
    for (const [k, v] of Object.entries(changes)) if (v !== undefined) search.set(k, v);
    return `${path}/changes?${search}`;
  };
  const iterationName = (id: string) => iterations.find((i) => i.id === id)?.name ?? '迭代';
  const statusName = (id: string) => statuses.find((s) => s.id === id)?.name ?? '—';
  const [events, summary] = reports ?? [null, null];
  const tabHrefs = {
    table: `${path}?scope=${scopeValue}`,
    board: `${path}?scope=${scopeValue}&tab=board`,
    stats: scope.kind === 'iteration' ? `${path}/stats?scope=${scopeValue}` : undefined,
    changes: `${path}/changes?scope=${scopeValue}`,
  };

  return (
    <div className="ws-page">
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
        <section className="app-card report-filter-bar">
          <form action={`${path}/changes`} className="report-changes-form">
            <input type="hidden" name="scope" value={scopeValue} />
            <div className="app-field">
              <label htmlFor="changes-from" className="app-label">
                开始时间（含时区）
              </label>
              <input
                id="changes-from"
                name="from"
                defaultValue={from}
                required
                maxLength={40}
                className="app-input"
              />
            </div>
            <div className="app-field">
              <label htmlFor="changes-to" className="app-label">
                结束时间（不含该时刻）
              </label>
              <input
                id="changes-to"
                name="to"
                defaultValue={to}
                required
                maxLength={40}
                className="app-input"
              />
            </div>
            <div className="app-field">
              <label htmlFor="changes-type" className="app-label">
                工作项类型
              </label>
              <select id="changes-type" name="type" defaultValue={type} className="app-select">
                {Object.entries(typeLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="app-field">
              <label htmlFor="changes-category" className="app-label">
                变更类别
              </label>
              <select id="changes-category" name="category" defaultValue={category ?? ''} className="app-select">
                <option value="">全部原始事件</option>
                {categories.map((key) => (
                  <option key={key} value={key}>
                    {categoryLabels[key]}
                  </option>
                ))}
              </select>
            </div>
            <div className="report-filter-submit">
              <button className="ws-btn ws-btn-primary">查询变更</button>
            </div>
          </form>
        </section>

        {!reports && (
          <p role="alert" className="ws-alert">
            区间或游标无效。请使用带时区的 ISO 时间，例如 2026-01-01T09:00:00+08:00，且结束时间晚于开始时间。
          </p>
        )}

        {summary && (
          <section className="app-card">
            <div className="app-card-header">
              <h2 className="app-card-title">完整摘要 · {typeLabels[type]}</h2>
              <span className="app-card-meta">新建即完成是新建的子集，不计作流转完成。</span>
            </div>
            <div className="ws-scroll-x">
              <table className="app-table report-summary-table">
                <thead>
                  <tr>
                    <th>类别</th>
                    <th className="report-num-col">事件数</th>
                    <th className="report-num-col">去重工作项数</th>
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
                          <span>{categoryLabels[c]}</span>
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
              <h2 className="app-card-title">事件来源 · {category ? categoryLabels[category] : '全部原始事件'}</h2>
              <span className="app-card-meta">本页 {events.items.length} 条记录</span>
            </div>
            {events.items.length ? (
              <div className="ws-scroll-x">
                <table className="app-table report-events-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>变更</th>
                      <th>工作项</th>
                      <th>操作者</th>
                      <th>变更前 → 后</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.items.map((e) => {
                      const snapshot = (s: typeof e.before, name: string | null) =>
                        s
                          ? `${s.scope.kind === 'backlog' ? '待办池' : iterationName(s.scope.iterationId)} · ${typeLabels[s.type]} · ${statusName(s.statusId)} · ${name ?? '未分配'}${s.archivedAt ? ' · 已归档' : ''}`
                          : '—';
                      const eventKey = e.createdCompleted ? 'created_completed' : (e.category ?? e.kind);
                      const eventLabel = e.createdCompleted
                        ? '新建即完成'
                        : e.category
                          ? categoryLabels[e.category]
                          : eventLabels[e.kind];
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
                <p className="report-empty-text">没有匹配的变更。</p>
              </div>
            )}
            {events.nextCursor && (
              <div className="app-card-footer report-card-footer-end">
                <Link href={url({ category, cursor: events.nextCursor })} className="report-next-link">
                  下一页事件
                </Link>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
