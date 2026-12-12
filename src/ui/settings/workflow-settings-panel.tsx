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
import { typeLabels } from '@/ui/table/config';
import { notifySuccess } from '@/ui/workspace/toast';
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
const categoryLabels = { unstarted: '未开始', started: '进行中', completed: '已完成' };

export function WorkflowSettingsPanel({
  projectId,
  statuses,
  workflow,
  templates,
  audits,
  workspaceAdmin,
  readOnly = false,
}: Props) {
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
        onError('操作未完成，请刷新后重试。');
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
          <h2 className="app-card-title">流转规则</h2>
          <span className="app-card-meta">按工作项类型配置默认初始状态与允许的状态迁移路径</span>
        </div>
        <div className="app-card-body flex flex-col gap-4">
          <div className="mgmt-workflow-types" role="group" aria-label="配置工作项类型">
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
                () => announce('已保存默认状态。'),
              );
            }}
          >
            <label className="app-field w-full sm:w-[220px] sm:flex-none">
              <span className="app-label">{typeLabels[type]}默认状态</span>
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
                      {status.name}
                    </option>
                  ))}
              </select>
            </label>
            <button type="submit" className="ws-btn h-9" disabled={isDisabled}>
              {pending ? '保存中...' : '保存默认状态'}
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
                () => announce('已保存流转规则。'),
              );
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-3.5 py-2.5">
              <label className="mgmt-workflow-check font-medium text-[var(--ws-text)]">
                <input name="restrict" type="checkbox" defaultChecked={workflow.rules[type]} disabled={isDisabled} />
                限制状态流转
              </label>
              <span className="text-xs text-[var(--ws-text-secondary)]">开启后仅允许按下方勾选路径流转状态</span>
            </div>
            <div className="mgmt-transition-list">
              {options.map((from) => (
                <fieldset
                  key={from.id}
                  disabled={isDisabled}
                  className="m-0 min-w-0 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface)] px-3.5 py-2.5"
                >
                  <legend className="px-1.5 text-xs font-semibold text-[var(--ws-text)]">
                    {from.name} <span aria-hidden="true">→</span>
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
                              aria-label={`${from.name}到${to.name}`}
                              defaultChecked={edgeKeys.has(edge)}
                            />
                            {to.name}
                          </label>
                        );
                      })}
                  </div>
                </fieldset>
              ))}
            </div>
            <div className="flex justify-end">
              <button type="submit" className="ws-btn ws-btn-primary h-9" disabled={isDisabled}>
                {pending ? '保存中...' : '保存流转规则'}
              </button>
            </div>
          </form>
        </div>
      </section>
      <section className="app-card">
        <div className="app-card-header">
          <h2 className="app-card-title">流程模板与配置变更</h2>
          <span className="app-card-meta">复用或沉淀团队标准工作流</span>
        </div>
        <div className="app-card-body flex flex-col gap-4">
          <ul className="mgmt-list">
            {templates.map((template) => (
              <li className="mgmt-row mgmt-template-row" key={template.id}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mgmt-row-title min-w-0 wrap-anywhere">{template.name}</span>
                    <span className="app-chip">
                      {template.isBuiltin ? '内置模板' : template.projectId ? '项目模板' : '工作区共享模板'}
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
                    应用模板
                  </button>
                  {!template.isBuiltin && (template.projectId !== null || workspaceAdmin) && (
                    <button
                      type="button"
                      className="ws-btn app-btn-danger"
                      disabled={isDisabled}
                      onClick={() => setDeleteTarget(template)}
                    >
                      删除模板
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
                      编辑模板
                    </summary>
                    <form
                      className="app-inline-form mt-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] p-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        run(
                          () => updateTemplateAction(projectId, template.id, form),
                          () => announce('已更新流程模板。'),
                        );
                      }}
                    >
                      <TemplateFields name={template.name} description={template.description} disabled={isDisabled} />
                      <button type="submit" className="ws-btn h-9" disabled={isDisabled}>
                        {pending ? '保存中...' : '保存模板修改'}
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
                  announce('已保存流程模板。');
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
                    存为工作区共享模板
                  </label>
                )}
              </div>
              <button type="submit" className="ws-btn h-9" disabled={isDisabled}>
                {pending ? '保存中...' : '保存当前流程为模板'}
              </button>
            </div>
          </form>
          <div className="flex flex-col gap-2.5 border-t border-[var(--ws-border)] pt-4">
            <h3 className="app-card-title text-sm">最近配置变更</h3>
            {audits.length ? (
              <ul className="mgmt-list">
                {audits.map((entry) => (
                  <li className="mgmt-row" key={entry.id}>
                    <span className="min-w-0 wrap-anywhere text-[13px]">
                      {entry.actorName} 应用了「{String(entry.payload.templateName ?? '流程模板')}」
                    </span>
                    <span className="shrink-0 text-xs text-[var(--ws-text-muted)] tabular-nums">
                      <LocalTime value={entry.occurredAt} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="app-card-meta m-0">暂无配置变更</p>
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
                <DialogTitle>应用模板「{preview.templateName}」</DialogTitle>
              </DialogHeader>
              <div className="ws-dialog-body mgmt-workflow" tabIndex={0}>
                {previewError && (
                  <p role="alert" className="ws-alert m-0">
                    {previewError}
                  </p>
                )}
                <PreviewList
                  title="同名状态冲突"
                  values={preview.conflicts.map(
                    (s) => `${s.name}（${categoryLabels[s.existingCategory]} → ${categoryLabels[s.templateCategory]}）`,
                  )}
                />
                <PreviewList
                  title="新增状态"
                  values={preview.toAdd.map(
                    (s) => `${s.name}（${s.applicableTypes.map((t) => typeLabels[t]).join('、')}）`,
                  )}
                />
                <PreviewList
                  title="保留活跃占用的状态与类型"
                  values={preview.retainedActive.map(
                    (s) => `${s.name}（${s.retainedTypes.map((t) => typeLabels[t]).join('、')}）`,
                  )}
                />
                <PreviewList title="停用未使用的状态" values={preview.toDisable.map((s) => s.name)} />
                <p>限制流转类型 {preview.enforceTypes.map((t) => typeLabels[t]).join('、') || '无'}</p>
                <p>自动补充 {preview.escapeEdgeCount} 条迁出规则</p>
              </div>
              <DialogFooter>
                <button type="button" className="ws-btn" disabled={pending} onClick={closePreview}>
                  取消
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
                        announce('已应用流程模板。');
                      },
                      setPreviewError,
                    );
                  }}
                >
                  {pending ? '应用中...' : '确认应用'}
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
        title="确认删除流程模板"
        description={
          deleteTarget ? `删除流程模板「${deleteTarget.name}」后无法恢复，已应用该模板的项目流转规则不受影响。` : ''
        }
        confirmLabel="确认删除"
        pendingLabel="删除中..."
        confirmVariant="danger"
        pending={pending}
        onConfirm={() => {
          if (!deleteTarget) return;
          const targetId = deleteTarget.id;
          run(
            () => deleteTemplateAction(projectId, targetId),
            () => {
              setDeleteTarget(null);
              announce('已删除流程模板。');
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

function TemplateFields({ name, description, disabled }: { name?: string; description?: string; disabled?: boolean }) {
  return (
    <>
      <label className="app-field">
        <span className="app-label">模板名称</span>
        <input name="name" className="app-input" required maxLength={120} defaultValue={name} disabled={disabled} />
      </label>
      <label className="app-field mgmt-field-grow">
        <span className="app-label">模板说明</span>
        <input
          name="description"
          className="app-input"
          maxLength={2000}
          defaultValue={description}
          disabled={disabled}
        />
      </label>
    </>
  );
}

function PreviewList({ title, values }: { title: string; values: string[] }) {
  return (
    <div>
      <h3 className="app-card-title">{title}</h3>
      {values.length ? (
        <ul className="my-1 list-disc space-y-1 pl-5 text-[13px]">
          {values.map((value, index) => (
            <li key={`${index}:${value}`}>{value}</li>
          ))}
        </ul>
      ) : (
        <p className="app-card-meta">无</p>
      )}
    </div>
  );
}
