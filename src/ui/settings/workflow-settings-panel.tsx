'use client';

import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, useTransition } from 'react';
import {
  applyTemplateAction,
  deleteTemplateAction,
  previewTemplateAction,
  saveTemplateAction,
  saveWorkflowRulesAction,
  setTypeDefaultAction,
  updateTemplateAction,
  type WorkflowActionResult,
} from '@/actions/project-workflows';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { itemTypeSchema, type Id, type ItemType } from '@/shared/contracts';
import type { ProjectAuditEvent, TemplateApplyPreview, WorkflowTemplate } from '@/server/work-items/templates';
import type { Status } from '@/shared/work-item-types';
import { LocalTime } from '@/ui/reporting/local-time';
import { ConfirmDialog } from '@/ui/settings/confirm-action-button';
import { domainLabel } from '@/shared/i18n/domain';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabels } from '@/ui/table/config';
import { notifySuccess } from '@/ui/workspace/toast';
import { PreviewList, TemplateFields } from './workflow-template-parts';
import { allowedStatusOptions, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';

type Props = {
  projectId: Id;
  statuses: Status[];
  workflow: ProjectWorkflowConfig;
  templates: WorkflowTemplate[];
  audits: ProjectAuditEvent[];
  workspaceAdmin: boolean;
  readOnly?: boolean;
};
const categoryLabelKeys = {
  unstarted: 'set.wf.catUnstarted',
  started: 'set.wf.catStarted',
  completed: 'set.wf.catCompleted',
} as const;

export function WorkflowSettingsPanel({
  projectId,
  statuses,
  workflow,
  templates,
  audits,
  workspaceAdmin,
  readOnly = false,
}: Props) {
  const { t, locale } = useLocale();
  const typeLabels = getTypeLabels(locale);
  const [type, setType] = useState<ItemType>('task');
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<TemplateApplyPreview>();
  const [previewError, setPreviewError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<WorkflowTemplate | null>(null);
  const [pending, start] = useTransition();
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  const isDisabled = readOnly || pending;
  const options = allowedStatusOptions(statuses, undefined, type);
  const edges = workflow.transitions.filter((edge) => edge.itemType === type);
  const edgeKeys = new Set(edges.map((edge) => `${edge.fromStatusId}:${edge.toStatusId}`));

  useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [error]);

  function closePreview() {
    if (pending) return;
    setPreview(undefined);
    setPreviewError('');
  }

  function run<T>(
    action: () => Promise<WorkflowActionResult<T>>,
    onSuccess: (data: T) => void,
    onError: (error: string) => void = (text) => setError(text),
  ) {
    if (readOnly) return;
    setError(null);
    start(async () => {
      try {
        const result = await action();
        if (result.ok) onSuccess(result.data);
        else onError(result.error);
      } catch {
        onError(t('set.wf.opFailed'));
      }
    });
  }
  const announce = (text: string) => notifySuccess(text);
  const rulesKey = JSON.stringify([type, workflow.rules[type], edges, options.map((status) => status.id)]);

  return (
    <>
      {error && (
        <p ref={errorRef} className="ws-alert scroll-mt-20" role="alert">
          {error}
        </p>
      )}
      <section className="app-card" id="workflow-rules">
        <div className="app-card-header">
          <h2 className="app-card-title">{t('set.wf.rulesTitle')}</h2>
          <span className="app-card-meta">{t('set.wf.rulesMeta')}</span>
        </div>
        <div className="app-card-body flex flex-col gap-4">
          <div className="mgmt-workflow-types" role="group" aria-label={t('set.wf.typeGroup')}>
            {itemTypeSchema.options.map((value) => (
              <button
                key={value}
                type="button"
                className="ws-btn"
                aria-pressed={type === value}
                disabled={pending}
                onClick={() => setType(value)}
              >
                {typeLabels[value]}
              </button>
            ))}
          </div>
          <form
            key={`${type}:${workflow.typeDefaults[type]}`}
            className="app-inline-form mgmt-create-strip mb-0"
            onSubmit={(event) => {
              event.preventDefault();
              const statusId = String(new FormData(event.currentTarget).get('defaultStatus') ?? '');
              run(
                () => setTypeDefaultAction(projectId, type, statusId),
                () => announce(t('set.wf.defaultSaved')),
              );
            }}
          >
            <label className="app-field w-full sm:w-[220px] sm:flex-none">
              <span className="app-label">{t('set.wf.defaultStatus', { type: typeLabels[type] })}</span>
              <select
                name="defaultStatus"
                className="app-select"
                defaultValue={workflow.typeDefaults[type]}
                disabled={isDisabled}
              >
                {options
                  .filter((status) => status.category === 'unstarted')
                  .map((status) => (
                    <option key={status.id} value={status.id}>
                      {statusLabel(status.name, t)}
                    </option>
                  ))}
              </select>
            </label>
            <button type="submit" className="ws-btn h-9" disabled={isDisabled}>
              {pending ? t('set.common.saving') : t('set.wf.saveDefault')}
            </button>
          </form>
          <form
            key={rulesKey}
            className="flex flex-col gap-3.5"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const transitions = data.getAll('edge').map((value) => {
                const [fromStatusId, toStatusId] = String(value).split(':');
                return { fromStatusId, toStatusId };
              });
              run(
                () =>
                  saveWorkflowRulesAction(projectId, type, { enforceTransitions: data.has('restrict'), transitions }),
                () => announce(t('set.wf.rulesSaved')),
              );
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-3.5 py-2.5">
              <label className="mgmt-workflow-check font-medium text-[var(--ws-text)]">
                <input name="restrict" type="checkbox" defaultChecked={workflow.rules[type]} disabled={isDisabled} />
                {t('set.wf.restrict')}
              </label>
              <span className="text-xs text-[var(--ws-text-secondary)]">{t('set.wf.restrictHint')}</span>
            </div>
            <div className="mgmt-transition-list">
              {options.map((from) => (
                <fieldset
                  key={from.id}
                  disabled={isDisabled}
                  className="m-0 min-w-0 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface)] px-3.5 py-2.5"
                >
                  <legend className="px-1.5 text-xs font-semibold text-[var(--ws-text)]">
                    {statusLabel(from.name, t)} <span aria-hidden="true">→</span>
                  </legend>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                    {options
                      .filter((to) => to.id !== from.id)
                      .map((to) => {
                        const edge = `${from.id}:${to.id}`;
                        return (
                          <label key={to.id} className="mgmt-workflow-check">
                            <input
                              type="checkbox"
                              name="edge"
                              value={edge}
                              aria-label={t('set.wf.edgeAria', {
                                from: statusLabel(from.name, t),
                                to: statusLabel(to.name, t),
                              })}
                              defaultChecked={edgeKeys.has(edge)}
                            />
                            {statusLabel(to.name, t)}
                          </label>
                        );
                      })}
                  </div>
                </fieldset>
              ))}
            </div>
            <div className="flex justify-end">
              <button type="submit" className="ws-btn ws-btn-primary h-9" disabled={isDisabled}>
                {pending ? t('set.common.saving') : t('set.wf.saveRules')}
              </button>
            </div>
          </form>
        </div>
      </section>
      <section className="app-card">
        <div className="app-card-header">
          <h2 className="app-card-title">{t('set.wf.tplTitle')}</h2>
          <span className="app-card-meta">{t('set.wf.tplMeta')}</span>
        </div>
        <div className="app-card-body flex flex-col gap-4">
          <ul className="mgmt-list">
            {templates.map((template) => (
              <li className="mgmt-row mgmt-template-row" key={template.id}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mgmt-row-title min-w-0 wrap-anywhere">
                      {template.isBuiltin ? domainLabel(template.name, locale) : template.name}
                    </span>
                    <span className="app-chip">
                      {template.isBuiltin
                        ? t('set.wf.tplBuiltin')
                        : template.projectId
                          ? t('set.wf.tplProject')
                          : t('set.wf.tplShared')}
                    </span>
                  </div>
                  {template.description && (
                    <p className="mgmt-template-description min-w-0 wrap-anywhere text-xs leading-relaxed">
                      {template.description}
                    </p>
                  )}
                </div>
                <div className="mgmt-actions">
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={isDisabled}
                    onClick={() => {
                      setPreviewError('');
                      run(() => previewTemplateAction(projectId, template.id), setPreview);
                    }}
                  >
                    {t('set.wf.tplApply')}
                  </button>
                  {!template.isBuiltin && (template.projectId !== null || workspaceAdmin) && (
                    <button
                      type="button"
                      className="ws-btn app-btn-danger"
                      disabled={isDisabled}
                      onClick={() => setDeleteTarget(template)}
                    >
                      {t('set.wf.tplDelete')}
                    </button>
                  )}
                </div>
                {!template.isBuiltin && (template.projectId !== null || workspaceAdmin) && (
                  <details className="mgmt-template-edit group mt-1">
                    <summary className="inline-flex cursor-pointer list-none select-none items-center gap-1 rounded-[var(--ws-radius-sm)] border border-transparent px-2 py-1 text-xs font-medium text-[var(--ws-text-secondary)] transition-colors hover:border-[var(--ws-border)] hover:bg-[var(--ws-surface-hover)] hover:text-[var(--ws-text)] [&::-webkit-details-marker]:hidden">
                      <ChevronRight
                        size={14}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="shrink-0 transition-transform group-open:rotate-90"
                      />
                      {t('set.wf.tplEdit')}
                    </summary>
                    <form
                      className="app-inline-form mt-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] p-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        run(
                          () => updateTemplateAction(projectId, template.id, form),
                          () => announce(t('set.wf.tplUpdated')),
                        );
                      }}
                    >
                      <TemplateFields
                        name={template.isBuiltin ? domainLabel(template.name, locale) : template.name}
                        description={template.description}
                        disabled={isDisabled}
                      />
                      <button type="submit" className="ws-btn h-9" disabled={isDisabled}>
                        {pending ? t('set.common.saving') : t('set.wf.tplSaveEdit')}
                      </button>
                    </form>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mgmt-create-strip mb-0 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const target = event.currentTarget;
              const form = new FormData(target);
              run(
                () => saveTemplateAction(projectId, form),
                () => {
                  target.reset();
                  announce(t('set.wf.tplSaved'));
                },
              );
            }}
          >
            <div className="app-inline-form">
              <TemplateFields disabled={isDisabled} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                {workspaceAdmin && (
                  <label className="mgmt-workflow-check">
                    <input type="checkbox" name="shared" disabled={isDisabled} />
                    {t('set.wf.tplShare')}
                  </label>
                )}
              </div>
              <button type="submit" className="ws-btn h-9" disabled={isDisabled}>
                {pending ? t('set.common.saving') : t('set.wf.tplSaveCurrent')}
              </button>
            </div>
          </form>
          <div className="flex flex-col gap-2.5 border-t border-[var(--ws-border)] pt-4">
            <h3 className="app-card-title text-sm">{t('set.wf.recentChanges')}</h3>
            {audits.length ? (
              <ul className="mgmt-list">
                {audits.map((entry) => (
                  <li className="mgmt-row" key={entry.id}>
                    <span className="min-w-0 wrap-anywhere text-[13px]">
                      {t('set.wf.appliedBy', {
                        actor: entry.actorName,
                        template: domainLabel(String(entry.payload.templateName ?? t('set.wf.defaultTplName')), locale),
                      })}
                    </span>
                    <span className="shrink-0 text-xs text-[var(--ws-text-muted)] tabular-nums">
                      <LocalTime value={entry.occurredAt} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="app-card-meta m-0">{t('set.wf.noChanges')}</p>
            )}
          </div>
        </div>
      </section>
      <Dialog
        open={Boolean(preview)}
        preventClose={pending}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closePreview();
        }}
      >
        <DialogContent className="mgmt-template-preview w-[min(38rem,calc(100vw-2rem))]">
          {preview && (
            <>
              <DialogHeader>
                <DialogTitle>{t('set.wf.applyTitle', { name: domainLabel(preview.templateName, locale) })}</DialogTitle>
              </DialogHeader>
              <div className="ws-dialog-body mgmt-workflow" tabIndex={0}>
                {previewError && (
                  <p role="alert" className="ws-alert m-0">
                    {previewError}
                  </p>
                )}
                <PreviewList
                  title={t('set.wf.pvConflicts')}
                  values={preview.conflicts.map((s) =>
                    t('set.wf.detail', {
                      name: statusLabel(s.name, t),
                      detail: t('set.wf.conflictDetail', {
                        from: t(categoryLabelKeys[s.existingCategory]),
                        to: t(categoryLabelKeys[s.templateCategory]),
                      }),
                    }),
                  )}
                />
                <PreviewList
                  title={t('set.wf.pvAdd')}
                  values={preview.toAdd.map((s) =>
                    t('set.wf.detail', {
                      name: statusLabel(s.name, t),
                      detail: s.applicableTypes.map((ty) => typeLabels[ty]).join(t('set.wf.listSep')),
                    }),
                  )}
                />
                <PreviewList
                  title={t('set.wf.pvRetain')}
                  values={preview.retainedActive.map((s) =>
                    t('set.wf.detail', {
                      name: statusLabel(s.name, t),
                      detail: s.retainedTypes.map((ty) => typeLabels[ty]).join(t('set.wf.listSep')),
                    }),
                  )}
                />
                <PreviewList
                  title={t('set.wf.pvDisable')}
                  values={preview.toDisable.map((s) => statusLabel(s.name, t))}
                />
                <p>
                  {t('set.wf.pvEnforce', {
                    types:
                      preview.enforceTypes.map((ty) => typeLabels[ty]).join(t('set.wf.listSep')) || t('set.wf.none'),
                  })}
                </p>
                <p>{t('set.wf.pvEdges', { n: preview.escapeEdgeCount })}</p>
              </div>
              <DialogFooter>
                <button type="button" className="ws-btn" disabled={pending} onClick={closePreview}>
                  {t('set.common.cancel')}
                </button>
                <button
                  type="button"
                  className="ws-btn ws-btn-primary"
                  disabled={pending || preview.conflicts.length > 0}
                  onClick={() => {
                    setPreviewError('');
                    run(
                      () => applyTemplateAction(projectId, preview.templateId),
                      () => {
                        setPreview(undefined);
                        setPreviewError('');
                        announce(t('set.wf.tplApplied'));
                      },
                      setPreviewError,
                    );
                  }}
                >
                  {pending ? t('set.wf.applying') : t('set.wf.confirmApply')}
                </button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDeleteTarget(null);
        }}
        title={t('set.wf.delTitle')}
        description={deleteTarget ? t('set.wf.delDesc', { name: deleteTarget.name }) : ''}
        confirmLabel={t('set.wf.confirmDelete')}
        pendingLabel={t('set.wf.deleting')}
        confirmVariant="danger"
        pending={pending}
        onConfirm={() => {
          if (!deleteTarget) return;
          const targetId = deleteTarget.id;
          run(
            () => deleteTemplateAction(projectId, targetId),
            () => {
              setDeleteTarget(null);
              announce(t('set.wf.tplDeleted'));
            },
            (text) => {
              setDeleteTarget(null);
              setError(text);
            },
          );
        }}
      />
    </>
  );
}
