'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import type { ItemDetailPayload } from '@/actions/project';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { CustomFieldPatch, CustomFieldValue, WorkItem, WorkItemEditPatch } from '@/shared/work-item-types';
import { priorityLabels, typeLabels } from '@/ui/table/config';
import { DatePicker } from '@/ui/date/date-picker';
import { ItemTypeSelect } from '@/ui/workspace/item-type-select';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';
import { allowedStatusOptions, pickRemappedStatus } from '@/shared/workflow-helpers';
import { resolveStatusColor } from '@/ui/workspace/status-colors';
import { notifySuccess } from '@/ui/workspace/toast';
import { ActivitySection } from './activity-section';
import { ChecklistSection } from './checklist-section';
import { formatCustomFieldReadonly, sameCustomFieldValue } from './custom-field-helpers';
import { HierarchySection } from './hierarchy-section';
import { SafeMarkdown } from './safe-markdown';

export type SaveItemAction = (
  itemId: Id,
  version: number,
  raw: WorkItemEditPatch,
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
  const [overrideCustomValues, setOverrideCustomValues] = useState<{
    version: number;
    values: Record<Id, CustomFieldValue>;
  } | null>(null);
  const [customDrafts, setCustomDrafts] = useState<Record<Id, string | Id[]>>({});
  const [error, setError] = useState<string | null>(initialError);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);

  const [selection, setSelection] = useState<{ version: number; type: ItemType; statusId: Id }>();
  const [assigneeDraft, setAssigneeDraft] = useState<{ version: number; value: Id | null }>();
  const [priorityDraft, setPriorityDraft] = useState<{ version: number; value: Priority }>();
  const [restoreStatusDraft, setRestoreStatusDraft] = useState<{ version: number; value: Id | '' }>();
  const { project, statuses, members, iterations, workflow, customFields, customFieldValues } = initialDetail;
  const projectArchived = Boolean(project.archivedAt);
  const item = overrideItem && overrideItem.version >= initialDetail.item.version ? overrideItem : initialDetail.item;
  const effectiveReadOnly = Boolean(item.archivedAt) || projectArchived;
  const savedCustomValues =
    overrideCustomValues && overrideCustomValues.version >= initialDetail.item.version
      ? overrideCustomValues.values
      : customFieldValues;
  const visibleCustomFields = customFields.filter(
    (field) => field.enabled || savedCustomValues[field.id] !== undefined,
  );

  const description = draft ?? item.description;
  const stage = statuses.find((s) => s.id === item.statusId);
  const selected = selection?.version === item.version ? selection : { type: item.type, statusId: item.statusId };
  const selectedAssigneeId = assigneeDraft?.version === item.version ? assigneeDraft.value : (item.assigneeId ?? null);
  const selectedPriority = priorityDraft?.version === item.version ? priorityDraft.value : item.priority;
  const selectedRestoreStatus = restoreStatusDraft?.version === item.version ? restoreStatusDraft.value : '';
  const allowedStatuses = allowedStatusOptions(
    statuses,
    workflow,
    selected.type,
    selected.type === item.type ? item.statusId : undefined,
  );
  const statusOptions =
    stage && !allowedStatuses.some((s) => s.id === stage.id) && selected.statusId === stage.id
      ? [stage, ...allowedStatuses]
      : allowedStatuses;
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
  const startDateId = `${baseId}-start-date`;
  const dueDateId = `${baseId}-due-date`;
  const estimateDaysId = `${baseId}-estimate-days`;
  const restoreStatusId = `${baseId}-restore-status`;
  const editFormId = `${baseId}-edit-form`;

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

    const customPatch: CustomFieldPatch = {};
    for (const field of customFields) {
      if (!field.enabled || !Object.hasOwn(customDrafts, field.id)) continue;
      const draftValue = customDrafts[field.id];
      const beforeValue: CustomFieldValue | null = savedCustomValues[field.id] ?? null;
      let parsedValue: CustomFieldValue | null;

      if (field.fieldType === 'single_select') {
        const str = typeof draftValue === 'string' ? draftValue : '';
        parsedValue = str || null;
      } else if (field.fieldType === 'multi_select') {
        const arr = Array.isArray(draftValue) ? [...new Set(draftValue)] : [];
        parsedValue = arr.length > 0 ? arr : null;
      } else {
        const str = typeof draftValue === 'string' ? draftValue.trim() : '';
        if (str === '') {
          parsedValue = null;
        } else {
          const num = Number(str);
          if (!Number.isFinite(num)) {
            setError(`字段「${field.name}」请输入有效数字。`);
            setSavedNotice(null);
            return;
          }
          parsedValue = num;
        }
      }

      if (!sameCustomFieldValue(beforeValue, parsedValue)) {
        customPatch[field.id] = parsedValue;
      }
    }

    const rawEstimate = String(form.get('estimateDays') ?? '').trim();
    let estimateDays: number | null = null;
    if (rawEstimate !== '') {
      const parsed = Number(rawEstimate);
      if (!Number.isFinite(parsed)) {
        setError('预估人天请输入有效数字。');
        setSavedNotice(null);
        return;
      }
      estimateDays = parsed;
    }

    const patch: WorkItemEditPatch = {
      title,
      description,
      statusId: selected.statusId,
      assigneeId: selectedAssigneeId,
      type: selected.type,
      priority: selectedPriority,
      startDate: String(form.get('startDate') ?? '') || null,
      dueDate: String(form.get('dueDate') ?? '') || null,
      estimateDays,
      ...(Object.keys(customPatch).length > 0 ? { customFields: customPatch } : {}),
    };

    startTransition(async () => {
      try {
        const res = await saveAction(item.id, item.version, patch);
        if (!res.ok) {
          setError(res.error);
          setSavedNotice(null);
          return;
        }
        const nextValues: Record<Id, CustomFieldValue> = { ...savedCustomValues };
        for (const [fieldId, val] of Object.entries(customPatch)) {
          if (val === null) delete nextValues[fieldId];
          else nextValues[fieldId] = val;
        }
        setOverrideItem(res.item);
        setOverrideCustomValues({ version: res.item.version, values: nextValues });
        setCustomDrafts({});
        setDraft(null);
        setError(null);
        setSavedNotice(`已保存工作项（v${res.item.version}）`);
        notifySuccess(`已保存 ${project.code}-${res.item.number}（v${res.item.version}）`);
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
    const needsRestoreStatus = !stage?.enabled || !stage.applicableTypes.includes(item.type);
    if (needsRestoreStatus && !nextStatusId) {
      setError('请选择启用的状态。');
      setSavedNotice(null);
      return;
    }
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
        notifySuccess(`已恢复 ${project.code}-${res.item.number}（v${res.item.version}）`);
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

  const collaborationSections = (
    <>
      <HierarchySection
        mode={mode}
        projectId={project.id}
        projectCode={project.code}
        item={item}
        iterations={iterations}
        parent={initialDetail.parent}
        childrenItems={initialDetail.children}
        childProgress={initialDetail.childProgress}
        saveAction={saveAction}
        readOnly={effectiveReadOnly}
        onItemUpdated={(next) => {
          setOverrideItem(next);
          onItemChange?.(next);
        }}
      />
      <ChecklistSection
        projectId={project.id}
        itemId={item.id}
        checklists={initialDetail.checklists}
        readOnly={effectiveReadOnly}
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
        readOnly={effectiveReadOnly}
      />
    </>
  );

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

      {effectiveReadOnly ? (
        <>
          <div className="app-status-banner app-status-banner-warn item-archived-banner" role="status">
            <div className="item-archived-banner-text">
              <strong>{projectArchived ? '项目已归档' : '工作项已归档'}</strong>
              <span>
                · {stage?.name ?? '未知状态'} · {assigneeLabel}
              </span>
            </div>
            <span className="ws-badge ws-badge-archived">只读模式</span>
          </div>

          <div className={gridClass} data-readonly="true">
            <div className="flex min-w-0 flex-col gap-4 max-[900px]:contents">
              <section className="app-card item-detail-main max-[900px]:-order-3">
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
              {collaborationSections}
            </div>

            <div className="flex min-w-0 flex-col gap-4 max-[900px]:contents">
              {projectArchived ? (
                <section className="app-card item-detail-props max-[900px]:-order-2">
                  <div className="app-card-header">
                    <h2 className="app-card-title">只读说明</h2>
                  </div>
                  <div className="app-card-body item-archive-body">
                    <p className="item-archive-note">
                      所属项目已归档，当前处于只读模式，无法修改字段、状态或恢复工作项。如需编辑，请先由项目管理员在项目设置中恢复该项目。
                    </p>
                  </div>
                </section>
              ) : (
                <form
                  key={`restore-${item.id}:${item.version}`}
                  onSubmit={handleRestore}
                  className="app-card item-detail-props max-[900px]:-order-2"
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
                          <StatusSelect
                            id={restoreStatusId}
                            name="statusId"
                            statuses={allowedStatusOptions(statuses, undefined, item.type)}
                            value={selectedRestoreStatus}
                            ariaLabel="恢复后状态"
                            placeholder="请选择启用的状态"
                            required
                            disabled={pending}
                            onValueChange={(value) => setRestoreStatusDraft({ version: item.version, value })}
                          />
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
              )}

              <aside className="app-card item-detail-archive max-[900px]:-order-1">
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
                    <span className="app-label">计划开始日期</span>
                    <div className="item-readonly-value">{item.startDate ?? '未设置'}</div>
                  </div>
                  <div className="app-field">
                    <span className="app-label">截止日期</span>
                    <div className="item-readonly-value">{item.dueDate ?? '未设置'}</div>
                  </div>
                  <div className="app-field">
                    <span className="app-label">预估人天</span>
                    <div className="item-readonly-value">
                      {item.estimateDays !== null ? `${item.estimateDays} 人天` : '未设置'}
                    </div>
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
                  {visibleCustomFields.length > 0 && (
                    <div className="item-cf-section">
                      <h3 className="item-cf-heading">自定义字段</h3>
                      {visibleCustomFields.map((field) => (
                        <div key={field.id} className="app-field">
                          <span className="app-label">
                            {field.name}
                            {field.enabled ? '' : '（已停用）'}
                          </span>
                          <div className="item-readonly-value">
                            {formatCustomFieldReadonly(field, savedCustomValues[field.id])}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </div>
        </>
      ) : (
        <div className={gridClass}>
          <div className="flex min-w-0 flex-col gap-4 max-[900px]:contents">
            <form
              id={editFormId}
              key={`edit-${item.id}:${item.version}`}
              onSubmit={handleSave}
              className="app-card item-detail-main max-[900px]:-order-3"
            >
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
                {savedNotice && !error ? (
                  <span role="status" className="item-detail-hint">
                    {savedNotice}
                  </span>
                ) : (
                  <span className="item-detail-hint">修改后点击保存立即同步团队视图</span>
                )}
                <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                  保存工作项
                </button>
              </div>
            </form>
            {collaborationSections}
          </div>

          <div className="flex min-w-0 flex-col gap-4 max-[900px]:contents">
            <aside className="app-card item-detail-props max-[900px]:-order-2">
              <div className="app-card-header">
                <h2 className="app-card-title">工作项属性</h2>
              </div>
              <div className="app-card-body item-props-body">
                <div className="app-field">
                  <label className="app-label" htmlFor={statusId}>
                    状态
                  </label>
                  <StatusSelect
                    id={statusId}
                    statuses={statusOptions}
                    value={selected.statusId}
                    ariaLabel="状态"
                    disabled={pending}
                    onValueChange={(nextStatusId) =>
                      setSelection({ version: item.version, type: selected.type, statusId: nextStatusId })
                    }
                  />
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={assigneeId}>
                    负责人
                  </label>
                  <MemberCombobox
                    id={assigneeId}
                    members={members}
                    value={selectedAssigneeId}
                    currentFormer={
                      currentAssignee && !currentAssignee.active
                        ? { id: currentAssignee.id, displayName: currentAssignee.displayName }
                        : null
                    }
                    ariaLabel="负责人"
                    disabled={pending}
                    onValueChange={(value) => setAssigneeDraft({ version: item.version, value })}
                  />
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={typeId}>
                    类型
                  </label>
                  <ItemTypeSelect
                    id={typeId}
                    value={selected.type}
                    ariaLabel="类型"
                    disabled={pending}
                    onValueChange={selectType}
                  />
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={priorityId}>
                    优先级
                  </label>
                  <PrioritySelect
                    id={priorityId}
                    value={selectedPriority}
                    ariaLabel="优先级"
                    disabled={pending}
                    onValueChange={(value) => setPriorityDraft({ version: item.version, value })}
                  />
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={startDateId}>
                    计划开始日期
                  </label>
                  <DatePicker
                    key={`start-${item.id}:${item.startDate ?? ''}`}
                    id={startDateId}
                    name="startDate"
                    form={editFormId}
                    defaultValue={item.startDate ?? ''}
                    ariaLabel="计划开始日期"
                    disabled={pending}
                  />
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={dueDateId}>
                    截止日期
                  </label>
                  <DatePicker
                    key={`due-${item.id}:${item.dueDate ?? ''}`}
                    id={dueDateId}
                    name="dueDate"
                    form={editFormId}
                    defaultValue={item.dueDate ?? ''}
                    ariaLabel="截止日期"
                    disabled={pending}
                  />
                </div>
                <div className="app-field">
                  <label className="app-label" htmlFor={estimateDaysId}>
                    预估人天
                  </label>
                  <input
                    key={`est-${item.id}:${item.estimateDays ?? ''}`}
                    id={estimateDaysId}
                    form={editFormId}
                    className="app-input"
                    type="number"
                    name="estimateDays"
                    min="0"
                    max="999"
                    step="0.01"
                    placeholder="如 1.5"
                    defaultValue={item.estimateDays === null ? '' : String(item.estimateDays)}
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
                {visibleCustomFields.length > 0 && (
                  <div className="item-cf-section">
                    <h3 className="item-cf-heading">自定义字段</h3>
                    {visibleCustomFields.map((field) => {
                      const controlId = `${baseId}-cf-${field.id}`;
                      if (!field.enabled) {
                        return (
                          <div key={field.id} className="app-field">
                            <span className="app-label">{field.name}（已停用）</span>
                            <div className="item-readonly-value">
                              {formatCustomFieldReadonly(field, savedCustomValues[field.id])}
                            </div>
                          </div>
                        );
                      }
                      if (field.fieldType === 'single_select') {
                        const savedVal =
                          typeof savedCustomValues[field.id] === 'string'
                            ? (savedCustomValues[field.id] as string)
                            : '';
                        const currentVal = Object.hasOwn(customDrafts, field.id)
                          ? String(customDrafts[field.id] ?? '')
                          : savedVal;
                        const visibleOptions = field.options.filter((opt) => opt.enabled || opt.id === savedVal);
                        const selectedOpt = visibleOptions.find((opt) => opt.id === currentVal);
                        return (
                          <div key={field.id} className="app-field">
                            <label className="app-label" htmlFor={controlId}>
                              {field.name}
                            </label>
                            <Select
                              value={currentVal || '__empty__'}
                              disabled={pending}
                              onValueChange={(next) => {
                                if (next === null) return;
                                const value = next === '__empty__' ? '' : next;
                                setCustomDrafts((prev) => ({ ...prev, [field.id]: value }));
                              }}
                            >
                              <SelectTrigger id={controlId} aria-label={field.name} className="h-9 w-full text-[13px]">
                                {selectedOpt
                                  ? `${selectedOpt.label}${selectedOpt.enabled ? '' : '（已停用）'}`
                                  : '未设置'}
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__empty__">未设置</SelectItem>
                                {visibleOptions.map((opt) => (
                                  <SelectItem key={opt.id} value={opt.id} disabled={!opt.enabled}>
                                    {opt.label}
                                    {opt.enabled ? '' : '（已停用）'}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        );
                      }
                      if (field.fieldType === 'multi_select') {
                        const savedArr = Array.isArray(savedCustomValues[field.id])
                          ? (savedCustomValues[field.id] as Id[])
                          : [];
                        const currentArr = Object.hasOwn(customDrafts, field.id)
                          ? ((customDrafts[field.id] as Id[]) ?? [])
                          : savedArr;
                        const selectableOptions = field.options.filter(
                          (opt) => opt.enabled || savedArr.includes(opt.id),
                        );
                        return (
                          <div key={field.id} className="app-field">
                            <span className="app-label" id={`${controlId}-label`}>
                              {field.name}
                            </span>
                            <div className="item-cf-multi" role="group" aria-labelledby={`${controlId}-label`}>
                              {selectableOptions.length === 0 ? (
                                <span className="item-readonly-meta">暂无可用选项</span>
                              ) : (
                                selectableOptions.map((opt) => {
                                  const checked = currentArr.includes(opt.id);
                                  return (
                                    <label key={opt.id} className="item-cf-check">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={pending}
                                        onChange={(event) => {
                                          const isChecked = event.currentTarget.checked;
                                          setCustomDrafts((prev) => {
                                            const base = Object.hasOwn(prev, field.id)
                                              ? ((prev[field.id] as Id[]) ?? [])
                                              : savedArr;
                                            const next = isChecked
                                              ? [...new Set([...base, opt.id])]
                                              : base.filter((id) => id !== opt.id);
                                            return { ...prev, [field.id]: next };
                                          });
                                        }}
                                      />
                                      <span>
                                        {opt.label}
                                        {opt.enabled ? '' : '（已停用）'}
                                      </span>
                                    </label>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        );
                      }
                      const savedNum =
                        typeof savedCustomValues[field.id] === 'number' ? String(savedCustomValues[field.id]) : '';
                      const currentStr = Object.hasOwn(customDrafts, field.id)
                        ? String(customDrafts[field.id] ?? '')
                        : savedNum;
                      return (
                        <div key={field.id} className="app-field">
                          <label className="app-label" htmlFor={controlId}>
                            {field.name}
                          </label>
                          <input
                            id={controlId}
                            type="number"
                            step="any"
                            className="app-input"
                            value={currentStr}
                            disabled={pending}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCustomDrafts((prev) => ({ ...prev, [field.id]: value }));
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>

            <form
              key={`archive-${item.id}:${item.version}`}
              onSubmit={handleArchive}
              className="app-card item-detail-archive max-[900px]:-order-1"
            >
              <div className="app-card-header">
                <h2 className="app-card-title">归档操作</h2>
              </div>
              <div className="app-card-body item-archive-body">
                <p className="item-archive-note">
                  归档后该工作项将移出当前默认列表与看板，历史记录仍会保留并可随时恢复。
                </p>
                {initialDetail.childProgress && initialDetail.childProgress.total > 0 && (
                  <p className="item-archive-warning" role="note">
                    该工作项下仍有 {initialDetail.childProgress.total} 个活跃子工作项，归档父项不会自动归档子项。
                  </p>
                )}
                <button type="submit" className="ws-btn app-btn-danger item-archive-btn" disabled={pending}>
                  归档工作项
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
