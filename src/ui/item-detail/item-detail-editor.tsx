'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import type { ItemDetailPayload } from '@/app/projects/[projectId]/actions';
import { itemTypeSchema, prioritySchema, type Id, type ItemType, type Priority } from '@/server/contracts';
import type { WorkItem, WorkItemFields } from '@/server/work-items/types';
import { priorityLabels, typeLabels } from '@/ui/table/config';
import { allowedStatusOptions, pickRemappedStatus } from '@/ui/workspace/workflow-helpers';
import { resolveStatusColor } from '@/ui/workspace/status-colors';
import { ActivitySection } from './activity-section';
import { ChecklistSection } from './checklist-section';
import { SafeMarkdown } from './safe-markdown';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import './item-detail.css';

export type SaveItemAction = (
  itemId: Id,
  version: number,
  raw: Partial<WorkItemFields>,
) => Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>;

export type ArchiveItemAction = (
  itemId: Id,
  version: number,
  restore: boolean,
  statusId?: Id,
) => Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>;

type Props = {
  mode: 'page' | 'drawer';
  initialDetail: ItemDetailPayload;
  initialError?: string | null;
  saveAction: SaveItemAction;
  archiveAction: ArchiveItemAction;
  onItemChange?: (item: WorkItem) => void;
};

/**
 * Shared active/archived work item detail editor used by both the standalone item page
 * and the slide-over workspace drawer.
 */
export function ItemDetailEditor({
  mode,
  initialDetail,
  initialError = null,
  saveAction,
  archiveAction,
  onItemChange,
}: Props) {
  const router = useRouter();
  const baseId = useId();
  const [overrideItem, setOverrideItem] = useState<WorkItem | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);

  const [selection, setSelection] = useState<{ version: number; type: ItemType; statusId: Id }>();
  const { project, statuses, members, iterations, workflow } = initialDetail;
  const item = overrideItem && overrideItem.version >= initialDetail.item.version ? overrideItem : initialDetail.item;

  const description = draft ?? item.description;
  const stage = statuses.find((s) => s.id === item.statusId);
  const selected = selection?.version === item.version ? selection : { type: item.type, statusId: item.statusId };
  const statusOptions = allowedStatusOptions(
    statuses,
    workflow,
    selected.type,
    selected.type === item.type ? item.statusId : undefined,
  );
  function selectType(type: ItemType) {
    const current = statuses.find((s) => s.id === selected.statusId);
    const options = allowedStatusOptions(statuses, workflow, type, type === item.type ? item.statusId : undefined);
    const remapped = pickRemappedStatus(
      statuses,
      type,
      current?.category ?? item.statusCategory,
      workflow.typeDefaults[type],
    );
    const statusId = options.some((s) => s.id === selected.statusId)
      ? selected.statusId
      : (options.find((s) => s.id === remapped)?.id ?? options[0]?.id ?? '');
    setSelection({ version: item.version, type, statusId });
  }
  const statusColor = stage ? resolveStatusColor(stage.color, stage.category) : undefined;
  const scopeValue = item.scope.kind === 'iteration' ? item.scope.iterationId : 'backlog';
  const currentIteration = scopeValue === 'backlog' ? undefined : iterations.find((i) => i.id === scopeValue);
  const scopeLabel = scopeValue === 'backlog' ? '待办池' : (currentIteration?.name ?? '迭代');
  const currentAssignee = members.find((m) => m.id === item.assigneeId);
  const assigneeLabel = currentAssignee
    ? `${currentAssignee.displayName}${currentAssignee.active ? '' : '（已退出）'}`
    : '未分配';

  const titleId = `${baseId}-title`;
  const descId = `${baseId}-description`;
  const statusId = `${baseId}-status`;
  const assigneeId = `${baseId}-assignee`;
  const typeId = `${baseId}-type`;
  const priorityId = `${baseId}-priority`;
  const dueDateId = `${baseId}-due-date`;
  const restoreStatusId = `${baseId}-restore-status`;

  const drawerLayout = mode === 'drawer' ? ' item-detail-grid-drawer' : '';
  const gridClass = `item-detail-grid${drawerLayout}`;

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') ?? '');
    if (!title.trim()) {
      setError('标题不能为空。');
      setSavedNotice(null);
      return;
    }

    const patch: Partial<WorkItemFields> = {
      title,
      description,
      statusId: String(form.get('statusId') ?? ''),
      assigneeId: String(form.get('assigneeId') ?? '') || null,
      type: String(form.get('type') ?? item.type) as ItemType,
      priority: String(form.get('priority') ?? item.priority) as Priority,
      dueDate: String(form.get('dueDate') ?? '') || null,
    };

    startTransition(async () => {
      try {
        const res = await saveAction(item.id, item.version, patch);
        if (!res.ok) {
          setError(res.error);
          setSavedNotice(null);
          return;
        }
        setOverrideItem(res.item);
        setDraft(null);
        setError(null);
        setSavedNotice(`已保存工作项（v${res.item.version}）`);
        onItemChange?.(res.item);
        router.refresh();
      } catch {
        setError('保存失败，请刷新后重试。');
        setSavedNotice(null);
      }
    });
  }

  function handleArchive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      try {
        const res = await archiveAction(item.id, item.version, false);
        if (!res.ok) {
          setError(res.error);
          setSavedNotice(null);
          return;
        }
        setOverrideItem(res.item);
        setError(null);
        setSavedNotice(null);
        onItemChange?.(res.item);
        router.refresh();
      } catch {
        setError('归档失败，请刷新后重试。');
        setSavedNotice(null);
      }
    });
  }

  function handleRestore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const nextStatusId = String(form.get('statusId') ?? '').trim() || undefined;
    startTransition(async () => {
      try {
        const res = await archiveAction(item.id, item.version, true, nextStatusId);
        if (!res.ok) {
          setError(res.error);
          setSavedNotice(null);
          return;
        }
        setOverrideItem(res.item);
        setError(null);
        setSavedNotice(`已恢复工作项（v${res.item.version}）`);
        onItemChange?.(res.item);
        router.refresh();
      } catch {
        setError('恢复失败，请刷新后重试。');
        setSavedNotice(null);
      }
    });
  }

  const statusPill = stage ? (
    <span className="ws-status-pill" data-category={stage.category} data-status-color={statusColor}>
      <span className="ws-status-dot" data-status-color={statusColor} aria-hidden="true" />
      {stage.name}
    </span>
  ) : null;

  return (
    <>
      {mode === 'page' ? (
        <div className="item-detail-header">
          <h1 className="item-detail-heading">
            {project.code}-{item.number} · {item.title}
          </h1>
          <div className="item-detail-badges">
            {statusPill}
            {item.archivedAt && <span className="ws-badge ws-badge-archived">已归档</span>}
          </div>
        </div>
      ) : (
        <div className="item-drawer-meta-bar">
          <div className="item-detail-badges">
            {statusPill}
            {item.archivedAt && <span className="ws-badge ws-badge-archived">已归档</span>}
          </div>
          <span className="item-drawer-scope-meta">所属范围：{scopeLabel}</span>
        </div>
      )}

      {error && (
        <p role="alert" className="ws-alert">
          {error}
        </p>
      )}

      {savedNotice && !error && (
        <p role="status" className="app-status-banner app-status-banner-info item-detail-notice">
          {savedNotice}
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

          <div className={gridClass}>
            <section className="app-card item-detail-main">
              <div className="app-card-header">
                <h2 className="app-card-title">详情描述</h2>
                <span className="app-card-meta">
                  {project.code}-{item.number}
                </span>
              </div>
              <div className="app-card-body">
                {mode === 'drawer' && <h3 className="item-readonly-title">{item.title}</h3>}
                {item.description ? (
                  <SafeMarkdown source={item.description} className="item-markdown item-readonly-desc" />
                ) : (
                  <p className="item-readonly-desc item-readonly-desc-empty">暂无详情描述</p>
                )}
              </div>
            </section>

            <form
              key={`restore-${item.id}:${item.version}`}
              onSubmit={handleRestore}
              className="app-card item-detail-props"
            >
              <div className="app-card-header">
                <h2 className="app-card-title">恢复操作</h2>
              </div>
              <div className="app-card-body item-archive-body">
                {!stage?.enabled || !stage.applicableTypes.includes(item.type) ? (
                  <>
                    <p className="item-archive-note">
                      原状态「{stage?.name ?? '当前状态'}」已停用或不再适用，恢复前请选择适用于该类型的启用状态。
                    </p>
                    <div className="app-field">
                      <label className="app-label" htmlFor={restoreStatusId}>
                        恢复后状态
                      </label>
                      <select
                        id={restoreStatusId}
                        className="app-select"
                        name="statusId"
                        required
                        defaultValue=""
                        disabled={pending}
                      >
                        <option value="" disabled>
                          请选择启用的状态
                        </option>
                        {allowedStatusOptions(statuses, undefined, item.type).map((s) => (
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
                <button type="submit" className="ws-btn ws-btn-primary item-archive-btn" disabled={pending}>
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
                  <div className="item-readonly-value">{typeLabels[item.type]}</div>
                </div>
                <div className="app-field">
                  <span className="app-label">优先级</span>
                  <div className="item-readonly-value">{priorityLabels[item.priority]}</div>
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
        <div className={gridClass}>
          <form key={`edit-${item.id}:${item.version}`} onSubmit={handleSave} className="item-detail-form">
            <section className="app-card item-detail-main">
              <div className="app-card-header">
                <h2 className="app-card-title">内容详情</h2>
                <span className="app-card-meta">
                  {project.code}-{item.number}
                </span>
              </div>
              <div className="app-card-body item-detail-main-body">
                <div className="app-field">
                  <label className="app-label" htmlFor={titleId}>
                    标题
                  </label>
                  <input
                    id={titleId}
                    className="app-input item-detail-title-input"
                    name="title"
                    defaultValue={item.title}
                    required
                    maxLength={240}
                    disabled={pending}
                  />
                </div>
                <div className="app-field">
                  <div className="item-description-header">
                    <label id={`${descId}-label`} className="app-label" htmlFor={preview ? undefined : descId}>
                      详情描述
                    </label>
                    <div className="item-description-toggle" role="group" aria-label="描述显示模式">
                      <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
                        编辑
                      </button>
                      <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
                        预览
                      </button>
                    </div>
                  </div>
                  {preview ? (
                    <div className="item-description-preview" role="region" aria-labelledby={`${descId}-label`}>
                      {description.trim() ? (
                        <SafeMarkdown source={description} className="item-markdown" />
                      ) : (
                        <p className="item-collaboration-empty">暂无详情描述</p>
                      )}
                    </div>
                  ) : (
                    <textarea
                      id={descId}
                      className="app-textarea item-detail-desc-textarea"
                      name="description"
                      value={description}
                      onChange={(event) => setDraft(event.currentTarget.value)}
                      rows={mode === 'drawer' ? 8 : 10}
                      maxLength={50_000}
                      placeholder="输入工作项详情描述、背景说明或验收标准..."
                      disabled={pending}
                    />
                  )}
                </div>
              </div>
              <div className="app-card-footer">
                <span className="item-detail-hint">修改后点击保存立即同步团队视图</span>
                <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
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
                  <label className="app-label" htmlFor={statusId}>
                    状态
                  </label>
                  <select
                    id={statusId}
                    className="app-select"
                    name="statusId"
                    value={selected.statusId}
                    onChange={(event) =>
                      setSelection({ version: item.version, type: selected.type, statusId: event.currentTarget.value })
                    }
                    disabled={pending}
                  >
                    {statusOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={assigneeId}>
                    负责人
                  </label>
                  <select
                    id={assigneeId}
                    className="app-select"
                    name="assigneeId"
                    defaultValue={item.assigneeId ?? ''}
                    disabled={pending}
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
                  <label className="app-label" htmlFor={typeId}>
                    类型
                  </label>
                  <select
                    id={typeId}
                    className="app-select"
                    name="type"
                    value={selected.type}
                    disabled={pending}
                    onChange={(event) => selectType(event.currentTarget.value as ItemType)}
                  >
                    {itemTypeSchema.options.map((t) => (
                      <option key={t} value={t}>
                        {typeLabels[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={priorityId}>
                    优先级
                  </label>
                  <select
                    id={priorityId}
                    className="app-select"
                    name="priority"
                    defaultValue={item.priority}
                    disabled={pending}
                  >
                    {prioritySchema.options.map((p) => (
                      <option key={p} value={p}>
                        {priorityLabels[p]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={dueDateId}>
                    截止日期
                  </label>
                  <input
                    id={dueDateId}
                    className="app-input"
                    type="date"
                    name="dueDate"
                    defaultValue={item.dueDate ?? ''}
                    disabled={pending}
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
            key={`archive-${item.id}:${item.version}`}
            onSubmit={handleArchive}
            className="app-card item-detail-archive"
          >
            <div className="app-card-header">
              <h2 className="app-card-title">归档操作</h2>
            </div>
            <div className="app-card-body item-archive-body">
              <p className="item-archive-note">
                归档后该工作项将移出当前默认列表与看板，历史记录仍会保留并可随时恢复。
              </p>
              <button type="submit" className="ws-btn app-btn-danger item-archive-btn" disabled={pending}>
                归档工作项
              </button>
            </div>
          </form>
        </div>
      )}

      <div className={`item-detail-collaboration${drawerLayout}`}>
        <ChecklistSection
          projectId={project.id}
          itemId={item.id}
          checklists={initialDetail.checklists}
          readOnly={Boolean(item.archivedAt)}
        />
        <ActivitySection
          projectId={project.id}
          itemId={item.id}
          members={members}
          comments={initialDetail.comments}
          commentsNextCursor={initialDetail.commentsNextCursor}
          activities={initialDetail.activities}
          currentUserId={initialDetail.currentUserId}
          isProjectAdmin={initialDetail.isProjectAdmin}
          readOnly={Boolean(item.archivedAt)}
        />
      </div>
    </>
  );
}
