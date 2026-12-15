'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useId, useRef, useState, type FormEvent } from 'react';
import type { ItemDetailPayload } from '@/actions/project';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import { buildAttachmentUrl, type WorkItemAttachment } from '@/shared/attachments';
import { isBlockedStatusTransition, type WorkItemLinkItem } from '@/shared/work-item-links';
import type { BuiltinRequiredFieldKey, CustomFieldValue, WorkItem, WorkItemEditPatch } from '@/shared/work-item-types';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { SchedulePicker } from '@/ui/date/schedule-picker';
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
import { detailFieldsSource, isItemDetailFieldsDirty, useDetailEditState } from './detail-navigation';
import { invalidateItemDetailCache } from './detail-prefetch';
import { HierarchySection } from './hierarchy-section';
import { ReadonlyRailFields } from './readonly-rail-fields';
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
  itemTemplates?: ProjectItemTemplatesMap;
  saveAction: SaveItemAction;
  archiveAction: ArchiveItemAction;
  onItemChange?: (item: WorkItem) => void;
  onDetailMutated?: () => void;
};

/** Shared active/archived work item detail editor for standalone page and slide-over drawer. */
export function ItemDetailEditor({
  mode,
  initialDetail,
  initialError = null,
  itemTemplates,
  saveAction,
  archiveAction,
  onItemChange,
  onDetailMutated,
}: Props) {
  const router = useRouter();
  const { t } = useLocale();
  const baseId = useId();
  const editFormRef = useRef<HTMLFormElement>(null);
  const [overrideItem, setOverrideItem] = useState<WorkItem | null>(null);
  const [overrideCustomValues, setOverrideCustomValues] = useState<{
    version: number;
    values: Record<Id, CustomFieldValue>;
  } | null>(null);
  const [customDrafts, setCustomDrafts] = useState<Record<Id, string | Id[]>>({});
  const [error, setError] = useState<string | null>(initialError);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [attachmentsOverride, setAttachmentsOverride] = useState<{
    source: WorkItemAttachment[];
    items: WorkItemAttachment[];
  }>();
  const [linksOverride, setLinksOverride] = useState<{ source: WorkItemLinkItem[]; items: WorkItemLinkItem[] }>();
  const [commentCountOverride, setCommentCountOverride] = useState<{
    source: ItemDetailPayload['comments'];
    count: number;
  }>();
  const [deletedAttachmentUrls, setDeletedAttachmentUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [previewImage, setPreviewImage] = useState<LightboxImage | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTabKey>('description');

  const [selection, setSelection] = useState<{ version: number; type: ItemType; statusId: Id }>();
  const [assigneeDraft, setAssigneeDraft] = useState<{ version: number; value: Id | null }>();
  const [priorityDraft, setPriorityDraft] = useState<{ version: number; value: Priority }>();
  const [fieldDrafts, setFieldDrafts] = useState<{
    version: number;
    title?: string;
    schedule?: { startDate: string; dueDate: string };
    estimate?: { value: string; badInput: boolean };
  }>();
  const [savingState, setSavingState] = useState({ saving: false, failed: false });
  const pending = savingState.saving || archiving;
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
  const matchedPreview = previewImage ? attachments.find((att) => att.url === previewImage.src) : undefined;
  const resolvedPreviewImage =
    previewImage && matchedPreview
      ? {
          ...previewImage,
          filename: previewImage.filename ?? matchedPreview.filename,
          sizeBytes: previewImage.sizeBytes ?? matchedPreview.sizeBytes,
        }
      : previewImage;
  function adjustCommentCount(delta: 1 | -1) {
    setCommentCountOverride((cur) => ({
      source: initialDetail.comments,
      count: Math.max(0, (cur?.source === initialDetail.comments ? cur.count : initialDetail.comments.length) + delta),
    }));
    onDetailMutated?.();
  }
  function appendAttachment(attachment: WorkItemAttachment) {
    setAttachmentsOverride((current) => {
      const base = current?.source === initialDetail.attachments ? current.items : initialDetail.attachments;
      return { source: initialDetail.attachments, items: mergeUploadedAttachment(base, attachment) };
    });
    invalidateItemDetailCache(project.id, item.id);
  }
  function removeAttachment(attachmentId: Id) {
    setAttachmentsOverride((current) => {
      const base = current?.source === initialDetail.attachments ? current.items : initialDetail.attachments;
      return { source: initialDetail.attachments, items: removeAttachmentById(base, attachmentId) };
    });
    const url = buildAttachmentUrl(project.id, attachmentId).toLowerCase();
    setDeletedAttachmentUrls((current) => (current.has(url) ? current : new Set(current).add(url)));
    invalidateItemDetailCache(project.id, item.id);
  }
  const stage = statuses.find((s) => s.id === item.statusId);
  const selected = selection?.version === item.version ? selection : { type: item.type, statusId: item.statusId };
  const selectedAssigneeId = assigneeDraft?.version === item.version ? assigneeDraft.value : (item.assigneeId ?? null);
  const selectedPriority = priorityDraft?.version === item.version ? priorityDraft.value : item.priority;
  const activeFieldDrafts = fieldDrafts?.version === item.version ? fieldDrafts : undefined;
  const currentTitle = activeFieldDrafts?.title ?? item.title;
  const currentSchedule = activeFieldDrafts?.schedule ?? {
    startDate: item.startDate ?? '',
    dueDate: item.dueDate ?? '',
  };
  const baseEstimateText = item.estimateDays === null ? '' : String(item.estimateDays);
  const estimateState = activeFieldDrafts?.estimate;
  const updateFieldDraft = (patch: Partial<NonNullable<typeof fieldDrafts>>) =>
    setFieldDrafts((prev) => ({ ...(prev?.version === item.version ? prev : { version: item.version }), ...patch }));
  const selectedRestoreStatus = restoreStatusDraft?.version === item.version ? restoreStatusDraft.value : '';
  const fieldsDirty = isItemDetailFieldsDirty({
    item,
    effectiveReadOnly,
    estimateRolledUp: Boolean(initialDetail.estimateRolledUp),
    title: currentTitle,
    description,
    type: selected.type,
    statusId: selected.statusId,
    assigneeId: selectedAssigneeId,
    priority: selectedPriority,
    startDate: currentSchedule.startDate,
    dueDate: currentSchedule.dueDate,
    estimateText: estimateState?.value ?? baseEstimateText,
    estimateBadInput: estimateState?.badInput ?? false,
    customFields,
    savedCustomValues,
    customDrafts,
  });
  useDetailEditState(
    detailFieldsSource(project.id, item.id),
    savingState.saving ? 'saving' : fieldsDirty ? 'dirty' : 'clean',
    savingState.failed,
    () => (editFormRef.current ? submitEditForm(editFormRef.current) : false),
  );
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
  const scopeLabel =
    scopeValue === 'backlog' ? t('dtl.scope.backlog') : (currentIteration?.name ?? t('dtl.scope.iteration'));
  const currentAssignee = members.find((m) => m.id === item.assigneeId);
  const assigneeLabel = currentAssignee
    ? `${currentAssignee.displayName}${currentAssignee.active ? '' : t('dtl.ed.formerSuffix')}`
    : t('dtl.act.unassigned');

  const fieldId = (suffix: string) => `${baseId}-${suffix}`;
  const editFormId = fieldId('edit-form');

  const drawerLayout = mode === 'drawer' ? ' item-detail-grid-drawer' : '';
  const gridClass = `item-detail-grid${drawerLayout}`;

  async function executeSave(
    targetItemId: Id,
    targetVersion: number,
    patch: WorkItemEditPatch,
    customPatch: Record<Id, CustomFieldValue | null>,
    blockedWarningCount: number,
  ): Promise<boolean> {
    setSavingState({ saving: true, failed: false });
    try {
      const res = await saveAction(targetItemId, targetVersion, patch);
      if (!res.ok) {
        setError(res.error);
        setSavedNotice(null);
        setSavingState({ saving: false, failed: true });
        return false;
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
      setFieldDrafts(undefined);
      setError(null);
      setSavedNotice(t('dtl.ed.saved'));
      if (blockedWarningCount > 0) {
        notifyWarning(t('dtl.ed.blockedWarn', { count: blockedWarningCount }));
      } else {
        notifySuccess(t('dtl.ed.savedToast', { key: `${project.code}-${res.item.number}` }));
      }
      onItemChange?.(res.item);
      setSavingState({ saving: false, failed: false });
      startTransition(() => router.refresh());
      return true;
    } catch {
      setError(t('dtl.ed.saveFailed'));
      setSavedNotice(null);
      setSavingState({ saving: false, failed: true });
      return false;
    }
  }

  function submitEditForm(formEl: HTMLFormElement): Promise<boolean> | boolean {
    if (pending) return false;
    const form = new FormData(formEl);
    const title = String(form.get('title') ?? '');
    if (!title.trim()) {
      setError(t('dtl.ed.titleRequired'));
      setSavedNotice(null);
      return false;
    }
    const customResult = buildCustomFieldPatch(customFields, customDrafts, savedCustomValues, t);
    if (!customResult.ok) {
      setError(customResult.error);
      setSavedNotice(null);
      return false;
    }
    const customPatch = customResult.patch;
    let estimateValue: number | null = item.estimateDays;
    if (!initialDetail.estimateRolledUp) {
      const el = formEl.elements.namedItem('estimateDays') as HTMLInputElement | null;
      const res = parseEstimateDaysValue(String(form.get('estimateDays') ?? ''), el?.validity.badInput, t);
      if (!res.ok) {
        setError(res.error);
        setSavedNotice(null);
        return false;
      }
      estimateValue = res.value;
    }
    const startDate = String(form.get('startDate') ?? '') || null;
    const dueDate = String(form.get('dueDate') ?? '') || null;
    const missing = findMissingRequiredFieldLabels({
      t,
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
      setError(t('dtl.ed.missingRequired', { fields: missing.join(t('dtl.cf.listSeparator')) }));
      setSavedNotice(null);
      return false;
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
    return executeSave(item.id, item.version, patch, customPatch, blockedWarningCount);
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitEditForm(event.currentTarget);
  }

  async function runArchiveTransition(restore: boolean, nextStatusId?: Id) {
    if (pending) return;
    setArchiving(true);
    try {
      const res = await archiveAction(item.id, item.version, restore, nextStatusId);
      if (!res.ok) {
        setError(res.error);
        setSavedNotice(null);
        return;
      }
      setOverrideItem(res.item);
      setError(null);
      setSavedNotice(restore ? t('dtl.ed.restored') : null);
      if (restore) notifySuccess(t('dtl.ed.restoredToast', { key: `${project.code}-${res.item.number}` }));
      onItemChange?.(res.item);
      startTransition(() => router.refresh());
    } catch {
      setError(restore ? t('dtl.ed.restoreFailed') : t('dtl.ed.archiveFailed'));
      setSavedNotice(null);
    } finally {
      setArchiving(false);
    }
  }

  function handleArchive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runArchiveTransition(false);
  }

  function handleRestore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const nextStatusId = String(form.get('statusId') ?? '').trim() || undefined;
    const needsRestoreStatus = !stage?.enabled || !stage.applicableTypes.includes(item.type);
    if (needsRestoreStatus && !nextStatusId) {
      setError(t('dtl.ed.pickEnabledStatus'));
      setSavedNotice(null);
      return;
    }
    void runArchiveTransition(true, nextStatusId);
  }

  const statusPill = stage ? (
    <span className="ws-status-pill" data-category={stage.category} data-status-color={statusColor}>
      <span className="ws-status-dot" data-status-color={statusColor} aria-hidden="true" />
      {statusLabel(stage.name, t)}
    </span>
  ) : null;

  const tabCounts = {
    hierarchyLabel: initialDetail.childProgress
      ? `${initialDetail.childProgress.completed}/${initialDetail.childProgress.total}`
      : initialDetail.parent || links.length > 0
        ? String((initialDetail.parent ? 1 : 0) + links.length)
        : null,
    activityCount:
      (commentCountOverride?.source === initialDetail.comments
        ? commentCountOverride.count
        : initialDetail.comments.length) + initialDetail.activities.length,
  };

  const descriptionExtras = (
    <div className="mt-4 flex flex-col gap-4 border-t border-border pt-4">
      <ChecklistSection
        projectId={project.id}
        itemId={item.id}
        checklists={initialDetail.checklists}
        readOnly={effectiveReadOnly}
      />
      <AttachmentsSection
        projectId={project.id}
        itemId={item.id}
        attachments={attachments}
        currentUserId={initialDetail.currentUserId}
        isProjectAdmin={initialDetail.isProjectAdmin}
        readOnly={effectiveReadOnly}
        onAttachmentsChange={(next) => {
          setAttachmentsOverride({ source: initialDetail.attachments, items: next });
          invalidateItemDetailCache(project.id, item.id);
        }}
        onAttachmentAdded={appendAttachment}
        onAttachmentRemoved={removeAttachment}
        onPreviewImage={setPreviewImage}
      />
    </div>
  );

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
          itemTemplates={itemTemplates}
          iterations={iterations}
          parent={initialDetail.parent}
          childrenItems={initialDetail.children}
          childProgress={initialDetail.childProgress}
          saveAction={saveAction}
          readOnly={effectiveReadOnly}
          onItemUpdated={(next) => {
            setOverrideItem(next);
            setFieldDrafts((prev) => (prev?.version === item.version ? { ...prev, version: next.version } : prev));
            setSelection((prev) => (prev?.version === item.version ? { ...prev, version: next.version } : prev));
            setAssigneeDraft((prev) => (prev?.version === item.version ? { ...prev, version: next.version } : prev));
            setPriorityDraft((prev) => (prev?.version === item.version ? { ...prev, version: next.version } : prev));
            setRestoreStatusDraft((prev) =>
              prev?.version === item.version ? { ...prev, version: next.version } : prev,
            );
            onItemChange?.(next);
          }}
          onHierarchyChange={onDetailMutated}
        />
        <LinksSection
          mode={mode}
          projectId={project.id}
          item={item}
          links={links}
          readOnly={effectiveReadOnly}
          onLinksChange={(next) => {
            setLinksOverride({ source: initialDetail.links, items: next });
            onDetailMutated?.();
          }}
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
          onCommentCountDelta={adjustCommentCount}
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
                <strong>{projectArchived ? t('dtl.ed.projectArchivedBanner') : t('dtl.ed.itemArchivedBanner')}</strong>
                <span>
                  · {stage ? statusLabel(stage.name, t) : t('dtl.ed.unknownStatus')} · {assigneeLabel}
                </span>
              </div>
              <span className="ws-badge ws-badge-archived">{t('dtl.ed.readOnly')}</span>
            </div>

            <div className={gridClass} data-readonly="true">
              <section className="item-detail-main max-[900px]:-order-3">
                <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2">
                  <h1 className="m-0 min-w-0 flex-1 truncate text-[16px] font-semibold text-foreground">
                    {mode === 'page' ? `${project.code}-${item.number} · ${item.title}` : item.title}
                  </h1>
                  <div className="item-detail-badges">
                    {statusPill}
                    {item.archivedAt && <span className="ws-badge ws-badge-archived">{t('dtl.archived')}</span>}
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
                      <p className="item-readonly-desc item-readonly-desc-empty">{t('dtl.desc.empty')}</p>
                    )}
                    {descriptionExtras}
                  </div>
                  {secondaryTabPanels}
                </div>
              </section>

              <div className="item-detail-rail max-[900px]:contents">
                <aside className="item-detail-props max-[900px]:-order-2">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-4">
                    <ReadonlyRailFields
                      item={item}
                      stageName={stage ? statusLabel(stage.name, t) : undefined}
                      assigneeLabel={assigneeLabel}
                      estimateRolledUp={initialDetail.estimateRolledUp}
                      scopeLabel={scopeLabel}
                      scopeRange={
                        currentIteration ? `${currentIteration.startsOn} ~ ${currentIteration.endsOn}` : undefined
                      }
                    />
                  </div>
                  {visibleCustomFields.length > 0 && (
                    <div className="item-cf-section">
                      <h3 className="item-cf-heading">{t('dtl.cf.heading')}</h3>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
                        {visibleCustomFields.map((field) => (
                          <div key={field.id} className="app-field">
                            <span className="item-rail-label">
                              {field.name}
                              {field.enabled ? '' : t('dtl.cf.disabledSuffix')}
                            </span>
                            <div className="item-readonly-value">
                              {formatCustomFieldReadonly(field, savedCustomValues[field.id], t)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </aside>

                {projectArchived ? (
                  <section className="item-detail-archive max-[900px]:-order-1">
                    <p className="item-archive-note">{t('dtl.ed.projectArchivedNote')}</p>
                  </section>
                ) : (
                  <form
                    key={`restore-${item.id}:${item.version}`}
                    onSubmit={handleRestore}
                    className="item-detail-archive max-[900px]:-order-1"
                  >
                    {(!stage?.enabled || !stage.applicableTypes.includes(item.type)) && (
                      <div className="app-field mb-2">
                        <label className="item-rail-label" htmlFor={fieldId('restore-status')}>
                          {t('dtl.ed.restoreStatusLabel')}
                        </label>
                        <StatusSelect
                          id={fieldId('restore-status')}
                          name="statusId"
                          statuses={allowedStatusOptions(statuses, undefined, item.type)}
                          value={selectedRestoreStatus}
                          ariaLabel={t('dtl.ed.restoreStatusAria')}
                          placeholder={t('dtl.ed.restoreStatusPlaceholder')}
                          required
                          disabled={pending}
                          onValueChange={(value) => setRestoreStatusDraft({ version: item.version, value })}
                        />
                      </div>
                    )}
                    <button type="submit" className="ws-btn ws-btn-primary h-8 w-full text-[12px]" disabled={pending}>
                      {t('dtl.ed.restore')}
                    </button>
                  </form>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className={gridClass}>
            <form
              ref={editFormRef}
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
                <label className="sr-only" htmlFor={fieldId('title')}>
                  {t('dtl.ed.titleLabel')}
                </label>
                <input
                  id={fieldId('title')}
                  form={editFormId}
                  className="-ml-1 h-9 min-w-0 flex-1 rounded-sm border border-transparent bg-transparent px-1 text-[18px] font-semibold text-foreground transition-colors hover:border-border focus:border-primary focus:bg-card focus:outline-none"
                  name="title"
                  value={currentTitle}
                  onChange={(event) => updateFieldDraft({ title: event.currentTarget.value })}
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
                    descId={fieldId('description')}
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
                  {descriptionExtras}
                </div>
                {secondaryTabPanels}
              </div>

              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-4 py-2.5">
                {savedNotice && !error ? (
                  <span role="status" className="item-detail-hint">
                    {savedNotice}
                  </span>
                ) : (
                  <span className="item-detail-hint">{t('dtl.ed.saveHint')}</span>
                )}
                <button
                  type="submit"
                  form={editFormId}
                  className="ws-btn ws-btn-primary h-8 px-3.5 text-[13px]"
                  disabled={pending}
                >
                  {t('dtl.ed.save')}
                </button>
              </div>
            </div>

            <div className="item-detail-rail max-[900px]:contents">
              <aside className="item-detail-props max-[900px]:-order-2">
                <div className="grid grid-cols-2 gap-x-3 gap-y-4">
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={fieldId('status')}>
                      {t('dtl.ed.status')}
                    </label>
                    <StatusSelect
                      id={fieldId('status')}
                      statuses={statusOptions}
                      value={selected.statusId}
                      ariaLabel={t('dtl.ed.status')}
                      disabled={pending}
                      onValueChange={(nextStatusId) =>
                        setSelection({ version: item.version, type: selected.type, statusId: nextStatusId })
                      }
                    />
                  </div>
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={fieldId('priority')}>
                      {t('dtl.ed.priority')}
                    </label>
                    <PrioritySelect
                      id={fieldId('priority')}
                      value={selectedPriority}
                      ariaLabel={t('dtl.ed.priority')}
                      disabled={pending}
                      onValueChange={(value) => setPriorityDraft({ version: item.version, value })}
                    />
                  </div>
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={fieldId('assignee')}>
                      {t('dtl.ed.assignee')}
                      {isRequiredBuiltin('assignee') && <RequiredMark />}
                    </label>
                    <MemberCombobox
                      id={fieldId('assignee')}
                      members={members}
                      value={selectedAssigneeId}
                      currentFormer={
                        currentAssignee && !currentAssignee.active
                          ? { id: currentAssignee.id, displayName: currentAssignee.displayName }
                          : null
                      }
                      ariaLabel={t('dtl.ed.assignee')}
                      includeUnassigned={!isRequiredBuiltin('assignee')}
                      disabled={pending}
                      onValueChange={(value) => setAssigneeDraft({ version: item.version, value })}
                    />
                  </div>
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={fieldId('type')}>
                      {t('dtl.ed.type')}
                    </label>
                    <ItemTypeSelect
                      id={fieldId('type')}
                      value={selected.type}
                      ariaLabel={t('dtl.ed.type')}
                      disabled={pending}
                      onValueChange={selectType}
                    />
                  </div>
                  <SchedulePicker
                    key={`schedule-${item.id}:${item.version}:${item.startDate}:${item.dueDate}`}
                    baseId={baseId}
                    form={editFormId}
                    value={currentSchedule}
                    onChange={(schedule) => updateFieldDraft({ schedule })}
                    requireStartDate={isRequiredBuiltin('startDate')}
                    requireDueDate={isRequiredBuiltin('dueDate')}
                    disabled={pending}
                  />
                  <div className="app-field">
                    <label className="item-rail-label" htmlFor={fieldId('estimate-days')}>
                      {t('dtl.ed.estimate')}
                      {initialDetail.estimateRolledUp ? t('dtl.ed.rolledUpSuffix') : ''}
                      {!initialDetail.estimateRolledUp && isRequiredBuiltin('estimateDays') && <RequiredMark />}
                    </label>
                    <input
                      key={`est-${item.id}:${item.version}:${item.estimateDays ?? ''}:${initialDetail.estimateRolledUp}`}
                      id={fieldId('estimate-days')}
                      form={editFormId}
                      className="app-input h-8 text-[13px]"
                      type="number"
                      name="estimateDays"
                      min="0"
                      max="999"
                      step="0.01"
                      placeholder={
                        initialDetail.estimateRolledUp
                          ? t('dtl.ed.estimateRolledPlaceholder')
                          : t('dtl.ed.estimatePlaceholder')
                      }
                      aria-required={
                        (!initialDetail.estimateRolledUp && isRequiredBuiltin('estimateDays')) || undefined
                      }
                      defaultValue={estimateState?.value ?? baseEstimateText}
                      disabled={pending || initialDetail.estimateRolledUp}
                      onChange={(event) =>
                        updateFieldDraft({
                          estimate: {
                            value: event.currentTarget.value,
                            badInput: event.currentTarget.validity.badInput,
                          },
                        })
                      }
                    />
                  </div>
                  <div className="app-field">
                    <span className="item-rail-label">{t('dtl.ed.scope')}</span>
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
                    {t('dtl.ed.archiveChildNote', { count: initialDetail.childProgress.total })}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">{t('dtl.ed.archiveHint')}</span>
                  <button
                    type="submit"
                    className="ws-btn app-btn-danger h-7 shrink-0 px-2.5 text-[12px]"
                    disabled={pending}
                  >
                    {t('dtl.ed.archive')}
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
