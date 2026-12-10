'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import type { ItemDetailPayload } from '@/actions/project';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import { buildAttachmentUrl, type WorkItemAttachment } from '@/shared/attachments';
import { isBlockedStatusTransition, type WorkItemLinkItem } from '@/shared/work-item-links';
import type { BuiltinRequiredFieldKey, CustomFieldValue, WorkItem, WorkItemEditPatch } from '@/shared/work-item-types';
import { priorityLabels, typeLabels } from '@/ui/table/config';
import { DatePicker } from '@/ui/date/date-picker';
import { ItemTypeSelect } from '@/ui/workspace/item-type-select';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import {
  RequiredMark,
  findMissingRequiredFieldLabels,
  parseEstimateDaysValue,
} from '@/ui/workspace/required-field-helpers';
import { StatusSelect } from '@/ui/workspace/status-select';
import { allowedStatusOptions, pickRemappedStatus } from '@/shared/workflow-helpers';
import { resolveStatusColor } from '@/ui/workspace/status-colors';
import { notifySuccess, notifyWarning } from '@/ui/workspace/toast';
import { ActivitySection } from './activity-section';
import { AttachmentLightbox, type LightboxImage } from './attachment-lightbox';
import { mergeUploadedAttachment, removeAttachmentById } from './attachment-upload';
import { AttachmentsSection } from './attachments-section';
import { BlockedBanner } from './blocked-banner';
import { ChecklistSection } from './checklist-section';
import { buildCustomFieldPatch, formatCustomFieldReadonly } from './custom-field-helpers';
import { CustomFieldsSection } from './custom-fields-section';
import { DescriptionField } from './description-field';
import { HierarchySection } from './hierarchy-section';
import { ItemDetailTabBar, type DetailTabKey } from './item-detail-tabs';
import { LinksSection } from './links-section';
import { DeletedAttachmentUrlsProvider, SafeMarkdown } from './safe-markdown';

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
  const [attachmentsOverride, setAttachmentsOverride] = useState<{
    source: WorkItemAttachment[];
    items: WorkItemAttachment[];
  }>();
  const [linksOverride, setLinksOverride] = useState<{
    source: WorkItemLinkItem[];
    items: WorkItemLinkItem[];
  }>();
  const [deletedAttachmentUrls, setDeletedAttachmentUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [previewImage, setPreviewImage] = useState<LightboxImage | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTabKey>('description');

  const [selection, setSelection] = useState<{ version: number; type: ItemType; statusId: Id }>();
  const [assigneeDraft, setAssigneeDraft] = useState<{ version: number; value: Id | null }>();
  const [priorityDraft, setPriorityDraft] = useState<{ version: number; value: Priority }>();
  const [restoreStatusDraft, setRestoreStatusDraft] = useState<{ version: number; value: Id | '' }>();
  const { project, statuses, members, iterations, workflow, customFields, customFieldValues } = initialDetail;
  const projectArchived = Boolean(project.archivedAt);
  const rawItem = overrideItem && overrideItem.version > initialDetail.item.version ? overrideItem : initialDetail.item;
  const item = initialDetail.estimateRolledUp ? { ...rawItem, estimateDays: initialDetail.item.estimateDays } : rawItem;
  const effectiveReadOnly = Boolean(item.archivedAt) || projectArchived;
  const savedCustomValues =
    overrideCustomValues && overrideCustomValues.version >= initialDetail.item.version
      ? overrideCustomValues.values
      : customFieldValues;
  const visibleCustomFields = customFields.filter(
    (field) => field.enabled || savedCustomValues[field.id] !== undefined,
  );
  const isRequiredBuiltin = (key: BuiltinRequiredFieldKey) => project.requiredBuiltinFields.includes(key);

  const description = draft ?? item.description;
  const attachments =
    attachmentsOverride?.source === initialDetail.attachments ? attachmentsOverride.items : initialDetail.attachments;
  const links = linksOverride?.source === initialDetail.links ? linksOverride.items : initialDetail.links;
  const activeBlockers = links.filter(
    (link) =>
      link.direction === 'blocked_by' && link.target.archivedAt === null && link.target.statusCategory !== 'completed',
  );
  const resolvedPreviewImage = previewImage
    ? (() => {
        const matched = attachments.find((att) => att.url === previewImage.src);
        return matched
          ? {
              ...previewImage,
              filename: previewImage.filename ?? matched.filename,
              sizeBytes: previewImage.sizeBytes ?? matched.sizeBytes,
            }
          : previewImage;
      })()
    : null;
  function replaceAttachments(next: WorkItemAttachment[]) {
    setAttachmentsOverride({ source: initialDetail.attachments, items: next });
  }
  function replaceLinks(next: WorkItemLinkItem[]) {
    setLinksOverride({ source: initialDetail.links, items: next });
  }
  function appendAttachment(attachment: WorkItemAttachment) {
    setAttachmentsOverride((current) => {
      const base = current?.source === initialDetail.attachments ? current.items : initialDetail.attachments;
      return {
        source: initialDetail.attachments,
        items: mergeUploadedAttachment(base, attachment),
      };
    });
  }
  function removeAttachment(attachmentId: Id) {
    setAttachmentsOverride((current) => {
      const base = current?.source === initialDetail.attachments ? current.items : initialDetail.attachments;
      return {
        source: initialDetail.attachments,
        items: removeAttachmentById(base, attachmentId),
      };
    });
    const url = buildAttachmentUrl(project.id, attachmentId).toLowerCase();
    setDeletedAttachmentUrls((current) => {
      if (current.has(url)) return current;
      const next = new Set(current);
      next.add(url);
      return next;
    });
  }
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

  function executeSave(
    targetItemId: Id,
    targetVersion: number,
    patch: WorkItemEditPatch,
    customPatch: Record<Id, CustomFieldValue | null>,
    blockedWarningCount: number,
  ) {
    startTransition(async () => {
      try {
        const res = await saveAction(targetItemId, targetVersion, patch);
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
        setSavedNotice('已保存工作项');
        if (blockedWarningCount > 0) {
          notifyWarning(`状态已更新，但仍有 ${blockedWarningCount} 个前置依赖未完成`);
        } else {
          notifySuccess(`已保存 ${project.code}-${res.item.number}`);
        }
        onItemChange?.(res.item);
        router.refresh();
      } catch {
        setError('保存失败，请刷新后重试。');
        setSavedNotice(null);
      }
    });
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') ?? '');
    if (!title.trim()) {
      setError('标题不能为空。');
      setSavedNotice(null);
      return;
    }

    const customResult = buildCustomFieldPatch(customFields, customDrafts, savedCustomValues);
    if (!customResult.ok) {
      setError(customResult.error);
      setSavedNotice(null);
      return;
    }
    const customPatch = customResult.patch;

    let estimateValue: number | null = item.estimateDays;
    if (!initialDetail.estimateRolledUp) {
      const el = event.currentTarget.elements.namedItem('estimateDays') as HTMLInputElement | null;
      const res = parseEstimateDaysValue(String(form.get('estimateDays') ?? ''), el?.validity.badInput);
      if (!res.ok) {
        setError(res.error);
        setSavedNotice(null);
        return;
      }
      estimateValue = res.value;
    }

    const startDate = String(form.get('startDate') ?? '') || null;
    const dueDate = String(form.get('dueDate') ?? '') || null;
    const missing = findMissingRequiredFieldLabels({
      requiredBuiltinFields: project.requiredBuiltinFields,
      builtinValues: {
        assigneeId: selectedAssigneeId,
        startDate,
        dueDate,
        estimateDays: estimateValue,
        description,
      },
      customFields,
      resolveCustomFieldValue: (field) =>
        Object.hasOwn(customPatch, field.id) ? customPatch[field.id] : savedCustomValues[field.id],
    });
    if (missing.length > 0) {
      setError(`请填写必填字段：${missing.join('、')}`);
      setSavedNotice(null);
      return;
    }

    const patch: WorkItemEditPatch = {
      title,
      description,
      statusId: selected.statusId,
      assigneeId: selectedAssigneeId,
      type: selected.type,
      priority: selectedPriority,
      startDate,
      dueDate,
      ...(initialDetail.estimateRolledUp ? {} : { estimateDays: estimateValue }),
      ...(Object.keys(customPatch).length > 0 ? { customFields: customPatch } : {}),
    };

    let blockedWarningCount = 0;
    if (selected.statusId !== item.statusId) {
      const targetStatus = statuses.find((s) => s.id === selected.statusId);
      if (
        targetStatus &&
        isBlockedStatusTransition(item.statusCategory, targetStatus.category, activeBlockers.length)
      ) {
        blockedWarningCount = activeBlockers.length;
      }
    }

    executeSave(item.id, item.version, patch, customPatch, blockedWarningCount);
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
        setSavedNotice('已恢复工作项');
        notifySuccess(`已恢复 ${project.code}-${res.item.number}`);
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

  const checklistDone = initialDetail.checklists.filter((c) => c.completed).length;
  const tabCounts = {
    hierarchyLabel: initialDetail.childProgress
      ? `${initialDetail.childProgress.completed}/${initialDetail.childProgress.total}`
      : initialDetail.parent || links.length > 0
        ? String((initialDetail.parent ? 1 : 0) + links.length)
        : null,
    checklistLabel: initialDetail.checklists.length > 0 ? `${checklistDone}/${initialDetail.checklists.length}` : null,
    attachmentsCount: attachments.length,
    activityCount: initialDetail.comments.length + initialDetail.activities.length,
  };

  const secondaryTabPanels = (
    <>
      <div className={activeTab === 'hierarchy' ? 'flex flex-col gap-4' : 'hidden'} hidden={activeTab !== 'hierarchy'}>
        <HierarchySection
          mode={mode}
          project={project}
          projectId={project.id}
          projectCode={project.code}
          item={item}
          statuses={statuses}
          workflow={workflow}
          members={members}
          customFields={customFields}
          customFieldValues={savedCustomValues}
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
        <LinksSection
          mode={mode}
          projectId={project.id}
          item={item}
          links={links}
          readOnly={effectiveReadOnly}
          onLinksChange={replaceLinks}
        />
      </div>
      <div className={activeTab === 'checklist' ? undefined : 'hidden'} hidden={activeTab !== 'checklist'}>
        <ChecklistSection
          projectId={project.id}
          itemId={item.id}
          checklists={initialDetail.checklists}
          readOnly={effectiveReadOnly}
        />
      </div>
      <div className={activeTab === 'attachments' ? undefined : 'hidden'} hidden={activeTab !== 'attachments'}>
        <AttachmentsSection
          projectId={project.id}
          itemId={item.id}
          attachments={attachments}
          currentUserId={initialDetail.currentUserId}
          isProjectAdmin={initialDetail.isProjectAdmin}
          readOnly={effectiveReadOnly}
          onAttachmentsChange={replaceAttachments}
          onAttachmentAdded={appendAttachment}
          onAttachmentRemoved={removeAttachment}
          onPreviewImage={setPreviewImage}
        />
      </div>
      <div className={activeTab === 'activity' ? undefined : 'hidden'} hidden={activeTab !== 'activity'}>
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
          onAttachmentUploaded={appendAttachment}
          onPreviewImage={setPreviewImage}
        />
      </div>
    </>
  );

  return (
    <DeletedAttachmentUrlsProvider urls={deletedAttachmentUrls}>
      <div className="item-detail-shell">
        {error && (
          <p role="alert" className="ws-alert item-detail-notice">
            {error}
          </p>
        )}

        {!effectiveReadOnly && item.statusCategory !== 'completed' && activeBlockers.length > 0 && (
          <BlockedBanner mode={mode} projectId={project.id} blockers={activeBlockers} />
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
              <section className="item-detail-main max-[900px]:-order-3">
                <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2">
                  <h1 className="m-0 min-w-0 flex-1 truncate text-[16px] font-semibold text-foreground">
                    {mode === 'page' ? `${project.code}-${item.number} · ${item.title}` : item.title}
                  </h1>
                  <div className="item-detail-badges">
                    {statusPill}
                    {item.archivedAt && <span className="ws-badge ws-badge-archived">已归档</span>}
                  </div>
                </div>
                <ItemDetailTabBar activeTab={activeTab} onSelect={setActiveTab} counts={tabCounts} />
                <div className="item-detail-tabpanel" role="tabpanel">
                  <div
                    className={activeTab === 'description' ? undefined : 'hidden'}
                    hidden={activeTab !== 'description'}
                  >
                    {item.description ? (
                      <SafeMarkdown
                        source={item.description}
                        className="item-markdown item-readonly-desc"
                        attachmentProjectId={project.id}
                        onPreviewImage={setPreviewImage}
                      />
                    ) : (
                      <p className="item-readonly-desc item-readonly-desc-empty">暂无详情描述</p>
                    )}
                  </div>
                  {secondaryTabPanels}
                </div>
              </section>

              <div className="item-detail-rail max-[900px]:contents">
                <aside className="item-detail-props max-[900px]:-order-2">
                  <div className="grid grid-cols-2 gap-x-2.5 gap-y-2.5">
                    <div className="app-field">
                      <span className="item-rail-label">状态</span>
                      <div className="item-readonly-value">{stage?.name ?? '未知状态'}</div>
                    </div>
                    <div className="app-field">
                      <span className="item-rail-label">优先级</span>
                      <div className="item-readonly-value">{priorityLabels[item.priority]}</div>
                    </div>
                    <div className="app-field">
                      <span className="item-rail-label">负责人</span>
                      <div className="item-readonly-value">{assigneeLabel}</div>
                    </div>
                    <div className="app-field">
                      <span className="item-rail-label">类型</span>
                      <div className="item-readonly-value">{typeLabels[item.type]}</div>
                    </div>
                    <div className="app-field">
                      <span className="item-rail-label">计划开始日期</span>
                      <div className="item-readonly-value">{item.startDate ?? '未设置'}</div>
                    </div>
                    <div className="app-field">
                      <span className="item-rail-label">截止日期</span>
                      <div className="item-readonly-value">{item.dueDate ?? '未设置'}</div>
                    </div>
                    <div className="app-field">
                      <span className="item-rail-label">
                        预估人天{initialDetail.estimateRolledUp ? '（由子任务汇总）' : ''}
                      </span>
                      <div className="item-readonly-value">
                        {item.estimateDays !== null ? `${item.estimateDays} 天` : '未设置'}
                      </div>
                    </div>
                    <div className="app-field">
                      <span className="item-rail-label">所属范围</span>
                      <div
                        className="item-readonly-value"
                        title={
                          currentIteration ? `${currentIteration.startsOn} ~ ${currentIteration.endsOn}` : undefined
                        }
                      >
                        <span className="truncate">{scopeLabel}</span>
                      </div>
                    </div>
                  </div>
                  {visibleCustomFields.length > 0 && (
                    <div className="item-cf-section">
                      <h3 className="item-cf-heading">自定义字段</h3>
                      <div className="grid grid-cols-2 gap-x-2.5 gap-y-2.5">
                        {visibleCustomFields.map((field) => (
                          <div key={field.id} className="app-field">
                            <span className="item-rail-label">
                              {field.name}
                              {field.enabled ? '' : '（已停用）'}
                            </span>
                            <div className="item-readonly-value">
                              {formatCustomFieldReadonly(field, savedCustomValues[field.id])}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </aside>

                {projectArchived ? (
                  <section className="item-detail-archive max-[900px]:-order-1">
                    <p className="item-archive-note">所属项目已归档，当前仅支持只读查看。</p>
                  </section>
                ) : (
                  <form
                    key={`restore-${item.id}:${item.version}`}
                    onSubmit={handleRestore}
                    className="item-detail-archive max-[900px]:-order-1"
                  >
                    {(!stage?.enabled || !stage.applicableTypes.includes(item.type)) && (
                      <div className="app-field mb-2">
                        <label className="item-rail-label" htmlFor={restoreStatusId}>
                          恢复后状态（原状态不可用）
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
                    )}
                    <button type="submit" className="ws-btn ws-btn-primary h-8 w-full text-[12px]" disabled={pending}>
                      恢复工作项
                    </button>
                  </form>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className={gridClass}>
            <form
              id={editFormId}
              key={`edit-${item.id}:${item.version}`}
              noValidate
              onSubmit={handleSave}
              className="hidden"
            />
            <div className="item-detail-main max-[900px]:-order-3">
              {mode === 'page' && (
                <h1 className="sr-only">
                  {project.code}-{item.number} · {item.title}
                </h1>
              )}
              <div className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2">
                <label className="sr-only" htmlFor={titleId}>
                  标题
                </label>
                <input
                  id={titleId}
                  form={editFormId}
                  className="h-9 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-[16px] font-semibold text-foreground transition-colors hover:border-border focus:border-primary focus:bg-card focus:outline-none"
                  name="title"
                  defaultValue={item.title}
                  required
                  maxLength={240}
                  disabled={pending}
                />
                {statusPill}
              </div>

              <ItemDetailTabBar activeTab={activeTab} onSelect={setActiveTab} counts={tabCounts} />

              <div className="item-detail-tabpanel" role="tabpanel">
                <div
                  className={activeTab === 'description' ? undefined : 'hidden'}
                  hidden={activeTab !== 'description'}
                >
                  <DescriptionField
                    projectId={project.id}
                    itemId={item.id}
                    descId={descId}
                    mode={mode}
                    description={description}
                    preview={preview}
                    disabled={pending}
                    required={isRequiredBuiltin('description')}
                    onPreviewChange={setPreview}
                    onChange={setDraft}
                    onApplyDescription={(transform) => setDraft((prev) => transform(prev ?? item.description))}
                    onAttachmentUploaded={appendAttachment}
                    onPreviewImage={setPreviewImage}
                  />
                </div>
                {secondaryTabPanels}
              </div>

              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-4 py-2.5">
                {savedNotice && !error ? (
                  <span role="status" className="item-detail-hint">
                    {savedNotice}
                  </span>
                ) : (
                  <span className="item-detail-hint">修改属性或描述后点击保存</span>
                )}
                <button
                  type="submit"
                  form={editFormId}
                  className="ws-btn ws-btn-primary h-8 px-3.5 text-[13px]"
                  disabled={pending}
                >
                  保存工作项
                </button>
              </div>
            </div>

            <div className="item-detail-rail max-[900px]:contents">
              <aside className="item-detail-props max-[900px]:-order-2">
                <div className="grid grid-cols-2 gap-x-2.5 gap-y-2.5">
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={statusId}>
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
                    <label className="item-rail-label" htmlFor={priorityId}>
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
                    <label className="item-rail-label" htmlFor={assigneeId}>
                      负责人
                      {isRequiredBuiltin('assignee') && <RequiredMark />}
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
                      includeUnassigned={!isRequiredBuiltin('assignee')}
                      disabled={pending}
                      onValueChange={(value) => setAssigneeDraft({ version: item.version, value })}
                    />
                  </div>
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={typeId}>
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
                    <label className="item-rail-label" htmlFor={startDateId}>
                      计划开始日期
                      {isRequiredBuiltin('startDate') && <RequiredMark />}
                    </label>
                    <DatePicker
                      key={`start-${item.id}:${item.startDate ?? ''}`}
                      id={startDateId}
                      name="startDate"
                      form={editFormId}
                      defaultValue={item.startDate ?? ''}
                      ariaLabel="计划开始日期"
                      required={isRequiredBuiltin('startDate')}
                      disabled={pending}
                    />
                  </div>
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={dueDateId}>
                      截止日期
                      {isRequiredBuiltin('dueDate') && <RequiredMark />}
                    </label>
                    <DatePicker
                      key={`due-${item.id}:${item.dueDate ?? ''}`}
                      id={dueDateId}
                      name="dueDate"
                      form={editFormId}
                      defaultValue={item.dueDate ?? ''}
                      ariaLabel="截止日期"
                      required={isRequiredBuiltin('dueDate')}
                      disabled={pending}
                    />
                  </div>
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={estimateDaysId}>
                      预估人天{initialDetail.estimateRolledUp ? '（由子任务汇总）' : ''}
                      {!initialDetail.estimateRolledUp && isRequiredBuiltin('estimateDays') && <RequiredMark />}
                    </label>
                    <input
                      key={`est-${item.id}:${item.estimateDays ?? ''}:${initialDetail.estimateRolledUp}`}
                      id={estimateDaysId}
                      form={editFormId}
                      className="app-input h-8 text-[13px]"
                      type="number"
                      name="estimateDays"
                      min="0"
                      max="999"
                      step="0.01"
                      placeholder={initialDetail.estimateRolledUp ? '由子任务自动汇总' : '如 1.5'}
                      aria-required={
                        (!initialDetail.estimateRolledUp && isRequiredBuiltin('estimateDays')) || undefined
                      }
                      defaultValue={item.estimateDays === null ? '' : String(item.estimateDays)}
                      disabled={pending || initialDetail.estimateRolledUp}
                    />
                  </div>
                  <div className="app-field">
                    <span className="item-rail-label">所属范围</span>
                    <div
                      className="item-readonly-value"
                      title={currentIteration ? `${currentIteration.startsOn} ~ ${currentIteration.endsOn}` : undefined}
                    >
                      <span className="truncate">{scopeLabel}</span>
                    </div>
                  </div>
                </div>
                <CustomFieldsSection
                  baseId={baseId}
                  fields={visibleCustomFields}
                  savedValues={savedCustomValues}
                  drafts={customDrafts}
                  disabled={pending}
                  onDraftsChange={setCustomDrafts}
                />
              </aside>

              <form
                key={`archive-${item.id}:${item.version}`}
                onSubmit={handleArchive}
                className="item-detail-archive max-[900px]:-order-1"
              >
                {initialDetail.childProgress && initialDetail.childProgress.total > 0 && (
                  <p className="item-archive-warning mb-2" role="note">
                    含 {initialDetail.childProgress.total} 个活跃子工作项，归档父项不会自动归档子项。
                  </p>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">移出默认列表，可随时恢复</span>
                  <button
                    type="submit"
                    className="ws-btn app-btn-danger h-7 shrink-0 px-2.5 text-[12px]"
                    disabled={pending}
                  >
                    归档工作项
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
      <AttachmentLightbox image={resolvedPreviewImage} onClose={() => setPreviewImage(null)} />
    </DeletedAttachmentUrlsProvider>
  );
}
