import Link from 'next/link';
import { notFound } from 'next/navigation';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import '@/ui/item-detail/item-detail.css';
import { DomainError, itemTypeSchema, prioritySchema } from '@/server/contracts';
import { getProject, listProjectMembers } from '@/server/projects/access';
import { getItem } from '@/server/work-items/commands';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { requirePageActor } from '../../../../login/session';
import { changeArchive, saveItem } from '../../actions';

const types = { task: '任务', requirement: '需求', defect: '缺陷' };
const priorities = { low: '低', normal: '普通', high: '高', urgent: '紧急' };

export default async function ItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string; itemId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const actor = await requirePageActor();
  const { projectId, itemId } = await params;
  const { error } = await searchParams;
  const [item, project, statuses, members, iterations] = await Promise.all([
    getItem(actor, projectId, itemId),
    getProject(actor, projectId),
    listStatuses(actor, projectId),
    listProjectMembers(actor, projectId),
    listIterations(actor, projectId),
  ]).catch((problem) => {
    if (problem instanceof DomainError && problem.code === 'not_found') notFound();
    throw problem;
  });

  const stage = statuses.find((s) => s.id === item.statusId);
  const scopeValue = item.scope.kind === 'iteration' ? item.scope.iterationId : 'backlog';
  const currentIteration = scopeValue === 'backlog' ? undefined : iterations.find((i) => i.id === scopeValue);
  const scopeLabel = scopeValue === 'backlog' ? '待办池' : (currentIteration?.name ?? '迭代');
  const currentAssignee = members.find((m) => m.id === item.assigneeId);
  const assigneeLabel = currentAssignee
    ? `${currentAssignee.displayName}${currentAssignee.active ? '' : '（已退出）'}`
    : '未分配';

  return (
    <div className="ws-page">
      <header className="app-subbar">
        <div className="app-subbar-inner">
          <div className="app-subbar-left">
            <Link href={`/projects/${projectId}?scope=${scopeValue}`} className="app-subbar-back">
              ← 返回{scopeLabel}
            </Link>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <span className="ws-project-code">{project.code}</span>
            <span className="item-subbar-project">{project.name}</span>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <span className="item-subbar-key">
              {project.code}-{item.number}
            </span>
          </div>
          <div className="app-subbar-right">
            <span className="app-chip">版本 v{item.version}</span>
          </div>
        </div>
      </header>

      <main className="app-container-wide">
        <div className="item-detail-header">
          <h1 className="item-detail-heading">
            {project.code}-{item.number} · {item.title}
          </h1>
          <div className="item-detail-badges">
            {stage && (
              <span className="ws-status-pill" data-category={stage.category}>
                {stage.name}
              </span>
            )}
            {item.archivedAt && <span className="ws-badge ws-badge-archived">已归档</span>}
          </div>
        </div>

        {error && (
          <p role="alert" className="ws-alert">
            {error === 'conflict'
              ? '工作项已更改，请检查当前版本后重试。'
              : '无法保存，请检查字段或选择有效状态与负责人。'}
          </p>
        )}

        {item.archivedAt ? (
          <>
            <div className="app-status-banner app-status-banner-warn item-archived-banner" role="status">
              <div className="item-archived-banner-text">
                <strong>工作项已归档</strong>
                <span>
                  · {stage?.name ?? '未知状态'} · {assigneeLabel}
                </span>
              </div>
              <span className="ws-badge ws-badge-archived">只读模式</span>
            </div>

            <div className="item-detail-grid">
              <section className="app-card item-detail-main">
                <div className="app-card-header">
                  <h2 className="app-card-title">详情描述</h2>
                  <span className="app-card-meta">
                    {project.code}-{item.number}
                  </span>
                </div>
                <div className="app-card-body">
                  {item.description ? (
                    <p className="item-readonly-desc">{item.description}</p>
                  ) : (
                    <p className="item-readonly-desc item-readonly-desc-empty">暂无详情描述</p>
                  )}
                </div>
              </section>

              <form
                action={changeArchive.bind(null, projectId, itemId, item.version, true)}
                className="app-card item-detail-props"
              >
                <div className="app-card-header">
                  <h2 className="app-card-title">恢复操作</h2>
                </div>
                <div className="app-card-body item-archive-body">
                  {!stage?.enabled ? (
                    <>
                      <p className="item-archive-note">
                        原状态「{stage?.name ?? '当前状态'}」已停用，恢复前请选择一个启用状态。
                      </p>
                      <div className="app-field">
                        <label className="app-label" htmlFor="restore-status">
                          恢复后状态
                        </label>
                        <select id="restore-status" className="app-select" name="statusId" required defaultValue="">
                          <option value="" disabled>
                            请选择启用的状态
                          </option>
                          {statuses
                            .filter((s) => s.enabled)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </>
                  ) : (
                    <p className="item-archive-note">恢复后工作项将重新回到所属范围并恢复为可编辑状态。</p>
                  )}
                  <button type="submit" className="ws-btn ws-btn-primary item-archive-btn">
                    恢复工作项
                  </button>
                </div>
              </form>

              <aside className="app-card item-detail-archive">
                <div className="app-card-header">
                  <h2 className="app-card-title">工作项属性</h2>
                </div>
                <div className="app-card-body item-props-body">
                  <div className="app-field">
                    <span className="app-label">状态</span>
                    <div className="item-readonly-value">{stage?.name ?? '未知状态'}</div>
                  </div>
                  <div className="app-field">
                    <span className="app-label">负责人</span>
                    <div className="item-readonly-value">{assigneeLabel}</div>
                  </div>
                  <div className="app-field">
                    <span className="app-label">类型</span>
                    <div className="item-readonly-value">{types[item.type]}</div>
                  </div>
                  <div className="app-field">
                    <span className="app-label">优先级</span>
                    <div className="item-readonly-value">{priorities[item.priority]}</div>
                  </div>
                  <div className="app-field">
                    <span className="app-label">截止日期</span>
                    <div className="item-readonly-value">{item.dueDate ?? '未设置'}</div>
                  </div>
                  <div className="app-field">
                    <span className="app-label">所属范围</span>
                    <div className="item-readonly-value">
                      <span>{scopeLabel}</span>
                      {currentIteration && (
                        <span className="item-readonly-meta">
                          {currentIteration.startsOn} ~ {currentIteration.endsOn}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </aside>
            </div>
          </>
        ) : (
          <div className="item-detail-grid">
            <form action={saveItem.bind(null, projectId, itemId, item.version)} className="item-detail-form">
              <section className="app-card item-detail-main">
                <div className="app-card-header">
                  <h2 className="app-card-title">内容详情</h2>
                  <span className="app-card-meta">
                    {project.code}-{item.number}
                  </span>
                </div>
                <div className="app-card-body item-detail-main-body">
                  <div className="app-field">
                    <label className="app-label" htmlFor="item-title">
                      标题
                    </label>
                    <input
                      id="item-title"
                      className="app-input item-detail-title-input"
                      name="title"
                      defaultValue={item.title}
                      required
                      maxLength={240}
                    />
                  </div>
                  <div className="app-field">
                    <label className="app-label" htmlFor="item-description">
                      详情描述
                    </label>
                    <textarea
                      id="item-description"
                      className="app-textarea item-detail-desc-textarea"
                      name="description"
                      defaultValue={item.description}
                      rows={10}
                      maxLength={50_000}
                      placeholder="输入工作项详情描述、背景说明或验收标准..."
                    />
                  </div>
                </div>
                <div className="app-card-footer">
                  <span className="item-detail-hint">修改后点击保存立即同步团队视图</span>
                  <button type="submit" className="ws-btn ws-btn-primary">
                    保存工作项
                  </button>
                </div>
              </section>

              <aside className="app-card item-detail-props">
                <div className="app-card-header">
                  <h2 className="app-card-title">工作项属性</h2>
                </div>
                <div className="app-card-body item-props-body">
                  <div className="app-field">
                    <label className="app-label" htmlFor="item-status">
                      状态
                    </label>
                    <select id="item-status" className="app-select" name="statusId" defaultValue={item.statusId}>
                      {statuses
                        .filter((s) => s.enabled)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="app-field">
                    <label className="app-label" htmlFor="item-assignee">
                      负责人
                    </label>
                    <select
                      id="item-assignee"
                      className="app-select"
                      name="assigneeId"
                      defaultValue={item.assigneeId ?? ''}
                    >
                      <option value="">未分配</option>
                      {members
                        .filter((m) => m.active || m.id === item.assigneeId)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName}
                            {m.active ? '' : '（已退出）'}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="app-field">
                    <label className="app-label" htmlFor="item-type">
                      类型
                    </label>
                    <select id="item-type" className="app-select" name="type" defaultValue={item.type}>
                      {itemTypeSchema.options.map((t) => (
                        <option key={t} value={t}>
                          {types[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="app-field">
                    <label className="app-label" htmlFor="item-priority">
                      优先级
                    </label>
                    <select id="item-priority" className="app-select" name="priority" defaultValue={item.priority}>
                      {prioritySchema.options.map((p) => (
                        <option key={p} value={p}>
                          {priorities[p]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="app-field">
                    <label className="app-label" htmlFor="item-due-date">
                      截止日期
                    </label>
                    <input
                      id="item-due-date"
                      className="app-input"
                      type="date"
                      name="dueDate"
                      defaultValue={item.dueDate ?? ''}
                    />
                  </div>
                  <div className="app-field">
                    <span className="app-label">所属范围</span>
                    <div className="item-readonly-value">
                      <span>{scopeLabel}</span>
                      {currentIteration && (
                        <span className="item-readonly-meta">
                          {currentIteration.startsOn} ~ {currentIteration.endsOn}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </aside>
            </form>

            <form
              action={changeArchive.bind(null, projectId, itemId, item.version, false)}
              className="app-card item-detail-archive"
            >
              <div className="app-card-header">
                <h2 className="app-card-title">归档操作</h2>
              </div>
              <div className="app-card-body item-archive-body">
                <p className="item-archive-note">
                  归档后该工作项将移出当前默认列表与看板，历史记录仍会保留并可随时恢复。
                </p>
                <button type="submit" className="ws-btn app-btn-danger item-archive-btn">
                  归档工作项
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
