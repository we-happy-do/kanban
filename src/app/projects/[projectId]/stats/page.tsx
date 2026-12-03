import Link from 'next/link';
import { notFound } from 'next/navigation';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import '@/ui/reporting/reporting.css';
import { DomainError, typeFilterSchema } from '@/server/contracts';
import { getProject, requireProject } from '@/server/projects/access';
import { getIterationMemberStats, listMemberItems } from '@/server/reporting/members';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { resolveScope, urlScope } from '@/server/views/preferences';
import { typeLabels } from '@/ui/reporting/labels';
import { formatCompletionRate, summarizeMemberStats } from '@/ui/reporting/summary';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '../../../login/session';
import { setScopeAction } from '../view-actions';

type Search = { scope?: string; type?: string; a?: string; completed?: string; cursor?: string };

export default async function StatsPage({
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
    if (error instanceof DomainError) notFound();
    throw error;
  };
  const scope = await Promise.resolve()
    .then(() => resolveScope(actor, projectId, urlScope(query.scope)))
    .catch(missing);
  const path = `/projects/${projectId}`;
  if (scope.kind === 'backlog') {
    return (
      <div className="ws-page app-auth-shell">
        <main className="app-card report-notice-card">
          <div className="app-card-body report-notice-body">
            <h1 className="report-notice-title">待办池不提供成员统计，请选择一个迭代。</h1>
            <Link href={`${path}?scope=backlog`} className="ws-btn ws-btn-primary">
              返回待办池
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const { iterationId } = scope;
  const type = typeFilterSchema.safeParse(query.type).data ?? 'task';
  const [project, report, iterations, statuses, admin] = await Promise.all([
    getProject(actor, projectId),
    getIterationMemberStats(actor, projectId, iterationId, type),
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

  const statusById = new Map(statuses.map((s) => [s.id, s]));
  const summary = summarizeMemberStats(report.members);
  const selected = query.a === 'unassigned' ? null : query.a;
  const member = selected === undefined ? undefined : report.members.find((m) => m.assigneeId === selected);
  const completedOnly = query.completed === '1';
  const details = member
    ? await listMemberItems(actor, projectId, iterationId, {
        type,
        assigneeId: member.assigneeId,
        completedOnly,
        cursor: query.cursor,
      }).catch(missing)
    : null;

  const reportPath = `${path}/stats?scope=${iterationId}&type=${type}`;
  const a = (id: string | null) => id ?? 'unassigned';
  const tabHrefs = {
    table: `${path}?scope=${iterationId}`,
    board: `${path}?scope=${iterationId}&tab=board`,
    stats: `${path}/stats?scope=${iterationId}`,
    changes: `${path}/changes?scope=${iterationId}`,
  };

  return (
    <div className="ws-page">
      <ProjectHeader
        project={project}
        scope={scope}
        iterations={iterations}
        activeTab="stats"
        admin={admin}
        tabHrefs={tabHrefs}
        switchScope={setScopeAction.bind(null, projectId, { scope: iterationId, tab: 'stats', type })}
      />
      <main className="ws-main report-main">
        <section className="app-card report-filter-bar">
          <div className="report-filter-row">
            <form action={`${path}/stats`} className="report-stats-form">
              <input type="hidden" name="scope" value={iterationId} />
              <div className="app-field report-stats-type-field">
                <label htmlFor="stats-type" className="app-label">
                  统计类型
                </label>
                <select id="stats-type" name="type" defaultValue={type} className="app-select">
                  {Object.entries(typeLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <button className="ws-btn ws-btn-primary">应用</button>
            </form>
            <p className="report-filter-note">
              计入类型：{typeLabels[type]}。完成率为当前完成事项 ÷ 总数，不代表绩效。
            </p>
          </div>
        </section>

        <section className="report-kpi-grid" aria-label="统计汇总">
          <div className="app-card report-kpi-card">
            <span className="report-kpi-label">统计事项总数</span>
            <div className="report-kpi-value-row">
              <span className="report-kpi-value">{summary.total}</span>
              <span className="app-chip">{typeLabels[type]}</span>
            </div>
          </div>
          <div className="app-card report-kpi-card">
            <span className="report-kpi-label">已完成事项</span>
            <div className="report-kpi-value-row">
              <span className="report-kpi-value">{summary.completed}</span>
              <span className="report-kpi-sub">已处于完成状态</span>
            </div>
          </div>
          <div className="app-card report-kpi-card">
            <span className="report-kpi-label">整体完成率</span>
            <div className="report-kpi-value-row">
              <span className="report-kpi-value report-kpi-value-primary">
                {formatCompletionRate(summary.rate)}
              </span>
              <span className="report-kpi-sub">
                {summary.completed} / {summary.total}
              </span>
            </div>
            <div className="report-progress" aria-hidden="true">
              <div className="report-progress-fill" style={{ width: `${summary.ratePercent}%` }} />
            </div>
          </div>
        </section>

        <div className="report-split">
          <section className="app-card">
            <div className="app-card-header">
              <h2 className="app-card-title">成员完成情况</h2>
              <span className="app-card-meta">共 {report.members.length} 项统计对象</span>
            </div>
            <div className="ws-scroll-x">
              <table className="app-table report-members-table">
                <thead>
                  <tr>
                    <th>负责人</th>
                    <th className="report-num-col">已完成</th>
                    <th className="report-num-col">总数</th>
                    <th>完成率</th>
                  </tr>
                </thead>
                <tbody>
                  {report.members.length ? (
                    report.members.map((m) => {
                      const key = a(m.assigneeId);
                      const isSelected = member !== undefined && member.assigneeId === m.assigneeId;
                      const ratePercent =
                        m.rate === null ? 0 : Math.min(100, Math.max(0, m.rate * 100));
                      const initial =
                        m.assigneeId === null ? '—' : (Array.from(m.displayName.trim())[0] ?? '—');
                      return (
                        <tr key={key} data-selected={isSelected ? 'true' : undefined}>
                          <th scope="row">
                            <div className="report-member-cell">
                              <span
                                className="report-avatar"
                                aria-hidden="true"
                                data-unassigned={m.assigneeId === null ? 'true' : undefined}
                                data-inactive={!m.active ? 'true' : undefined}
                              >
                                {initial}
                              </span>
                              <span className="report-member-name">
                                {m.displayName}
                                {!m.active && '（已退出）'}
                              </span>
                            </div>
                          </th>
                          <td className="report-num-col">
                            <Link href={`${reportPath}&a=${key}&completed=1`} className="report-count-link">
                              {m.completed}
                            </Link>
                          </td>
                          <td className="report-num-col">
                            <Link href={`${reportPath}&a=${key}`} className="report-count-link">
                              {m.total}
                            </Link>
                          </td>
                          <td>
                            <div className="report-rate-cell">
                              <div className="report-progress" aria-hidden="true">
                                <div className="report-progress-fill" style={{ width: `${ratePercent}%` }} />
                              </div>
                              <span className="report-rate-text">{formatCompletionRate(m.rate)}</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={4} className="report-empty-cell">
                        当前迭代暂无符合条件的成员统计。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="app-card report-detail-card">
            {member && details ? (
              <>
                <div className="app-card-header">
                  <h2 className="app-card-title">
                    {member.displayName} · {completedOnly ? '已完成' : '全部'}明细
                  </h2>
                  <div className="report-segment">
                    <Link
                      href={`${reportPath}&a=${a(member.assigneeId)}`}
                      className="report-segment-link"
                      aria-current={!completedOnly ? 'page' : undefined}
                    >
                      全部
                    </Link>
                    <Link
                      href={`${reportPath}&a=${a(member.assigneeId)}&completed=1`}
                      className="report-segment-link"
                      aria-current={completedOnly ? 'page' : undefined}
                    >
                      已完成
                    </Link>
                  </div>
                </div>
                <div className="app-card-body">
                  {details.items.length ? (
                    <ul className="report-detail-list">
                      {details.items.map((item) => {
                        const stage = statusById.get(item.statusId);
                        return (
                          <li key={item.id} className="report-detail-item">
                            <Link href={`${path}/items/${item.id}`} className="report-detail-link">
                              {project.code}-{item.number} · {item.title}
                            </Link>
                            {stage && (
                              <span className="ws-status-pill" data-category={stage.category}>
                                {stage.name}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="report-empty-text">没有匹配的工作项。</p>
                  )}
                </div>
                {details.nextCursor && (
                  <div className="app-card-footer report-card-footer-end">
                    <Link
                      href={`${reportPath}&a=${a(member.assigneeId)}&completed=${completedOnly ? '1' : '0'}&cursor=${details.nextCursor}`}
                      className="report-next-link"
                    >
                      下一页明细
                    </Link>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="app-card-header">
                  <h2 className="app-card-title">成员明细</h2>
                </div>
                <div className="app-card-body">
                  <p className="report-empty-text">
                    点击左侧表格中的「已完成」或「总数」数字，查看对应成员的工作项明细。
                  </p>
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
