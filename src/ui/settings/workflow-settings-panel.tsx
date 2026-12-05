'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import {
  applyTemplateAction,
  deleteTemplateAction,
  previewTemplateAction,
  saveTemplateAction,
  saveWorkflowRulesAction,
  setTypeDefaultAction,
  updateTemplateAction,
  type WorkflowActionResult,
} from '@/app/projects/[projectId]/settings/workflow-actions';
import { itemTypeSchema, type Id, type ItemType } from '@/server/contracts';
import type { ProjectAuditEvent, TemplateApplyPreview, WorkflowTemplate } from '@/server/work-items/templates';
import type { Status } from '@/server/work-items/types';
import { LocalTime } from '@/ui/reporting/local-time';
import { typeLabels } from '@/ui/table/config';
import { allowedStatusOptions, type ProjectWorkflowConfig } from '@/ui/workspace/workflow-helpers';

type Props = {
  projectId: Id;
  statuses: Status[];
  workflow: ProjectWorkflowConfig;
  templates: WorkflowTemplate[];
  audits: ProjectAuditEvent[];
  workspaceAdmin: boolean;
};
const categoryLabels = { unstarted: '未开始', started: '进行中', completed: '已完成' };

export function WorkflowSettingsPanel({ projectId, statuses, workflow, templates, audits, workspaceAdmin }: Props) {
  const [type, setType] = useState<ItemType>('task');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [preview, setPreview] = useState<TemplateApplyPreview>();
  const [previewError, setPreviewError] = useState('');
  const [pending, start] = useTransition();
  const previewDialog = useRef<HTMLDialogElement>(null);
  const previewTitle = useId();
  const options = allowedStatusOptions(statuses, undefined, type);
  const edges = workflow.transitions.filter((edge) => edge.itemType === type);
  const edgeKeys = new Set(edges.map((edge) => `${edge.fromStatusId}:${edge.toStatusId}`));

  useEffect(() => {
    if (preview && !previewDialog.current?.open) previewDialog.current?.showModal();
  }, [preview]);

  function run<T>(
    action: () => Promise<WorkflowActionResult<T>>,
    onSuccess: (data: T) => void,
    onError: (error: string) => void = (text) => setNotice({ text, error: true }),
  ) {
    setNotice(undefined);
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
  const announce = (text: string) => setNotice({ text });
  const rulesKey = JSON.stringify([type, workflow.rules[type], edges, options.map((status) => status.id)]);

  return (
    <>
      {notice && (
        <p className={notice.error ? 'ws-alert' : 'app-status-banner'} role={notice.error ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}
      <section className="app-card" id="workflow-rules">
        <div className="app-card-header">
          <h2 className="app-card-title">流转规则</h2>
        </div>
        <div className="app-card-body mgmt-workflow">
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
            className="app-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              const statusId = String(new FormData(event.currentTarget).get('defaultStatus') ?? '');
              run(
                () => setTypeDefaultAction(projectId, type, statusId),
                () => announce('已保存默认状态。'),
              );
            }}
          >
            <label className="app-field">
              <span className="app-label">{typeLabels[type]}默认状态</span>
              <select
                name="defaultStatus"
                className="app-select"
                defaultValue={workflow.typeDefaults[type]}
                disabled={pending}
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
            <button type="submit" className="ws-btn" disabled={pending}>
              保存默认状态
            </button>
          </form>
          <form
            key={rulesKey}
            className="mgmt-workflow"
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
            <label className="mgmt-workflow-check">
              <input name="restrict" type="checkbox" defaultChecked={workflow.rules[type]} disabled={pending} />
              限制状态流转
            </label>
            <div className="mgmt-transition-list">
              {options.map((from) => (
                <fieldset key={from.id} disabled={pending}>
                  <legend>
                    {from.name} <span aria-hidden="true">→</span>
                  </legend>
                  <div className="mgmt-workflow-targets">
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
            <div>
              <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                保存流转规则
              </button>
            </div>
          </form>
        </div>
      </section>
      <section className="app-card">
        <div className="app-card-header">
          <h2 className="app-card-title">流程模板与配置变更</h2>
        </div>
        <div className="app-card-body mgmt-workflow">
          <ul className="mgmt-list">
            {templates.map((template) => (
              <li className="mgmt-row mgmt-template-row" key={template.id}>
                <div className="mgmt-workflow">
                  <span className="mgmt-row-title">{template.name}</span>
                  <span className="app-card-meta">
                    {template.isBuiltin ? '内置模板' : template.projectId ? '项目模板' : '工作区共享模板'}
                  </span>
                  {template.description && <p className="mgmt-template-description">{template.description}</p>}
                </div>
                <div className="mgmt-actions">
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={pending}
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
                      className="ws-btn"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () => deleteTemplateAction(projectId, template.id),
                          () => announce('已删除流程模板。'),
                        )
                      }
                    >
                      删除模板
                    </button>
                  )}
                </div>
                {!template.isBuiltin && (template.projectId !== null || workspaceAdmin) && (
                  <details className="mgmt-template-edit">
                    <summary>编辑模板</summary>
                    <form
                      className="app-inline-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        run(
                          () => updateTemplateAction(projectId, template.id, form),
                          () => announce('已更新流程模板。'),
                        );
                      }}
                    >
                      <TemplateFields name={template.name} description={template.description} />
                      <button type="submit" className="ws-btn" disabled={pending}>
                        保存模板修改
                      </button>
                    </form>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <form
            className="app-inline-form mgmt-create-strip"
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
            <TemplateFields />
            {workspaceAdmin && (
              <label className="mgmt-workflow-check">
                <input type="checkbox" name="shared" />
                存为工作区共享模板
              </label>
            )}
            <button type="submit" className="ws-btn" disabled={pending}>
              保存当前流程为模板
            </button>
          </form>
          <h3 className="app-card-title">最近配置变更</h3>
          {audits.length ? (
            <ul className="mgmt-list">
              {audits.map((entry) => (
                <li className="mgmt-row" key={entry.id}>
                  <span>
                    {entry.actorName} 应用了「{String(entry.payload.templateName ?? '流程模板')}」
                  </span>
                  <LocalTime value={entry.occurredAt} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="app-card-meta">暂无配置变更</p>
          )}
        </div>
      </section>
      <dialog
        ref={previewDialog}
        className="ws-dialog mgmt-template-preview"
        aria-labelledby={previewTitle}
        onClose={() => {
          setPreview(undefined);
          setPreviewError('');
        }}
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        {preview && (
          <>
            <header className="ws-dialog-header">
              <h2 id={previewTitle} className="ws-dialog-title">
                应用模板「{preview.templateName}」
              </h2>
            </header>
            <div className="ws-dialog-body mgmt-workflow">
              {previewError && (
                <p role="alert" className="ws-alert">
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
            <div className="ws-dialog-actions">
              <button
                type="button"
                className="ws-btn"
                disabled={pending}
                onClick={() => previewDialog.current?.close()}
              >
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
                      previewDialog.current?.close();
                      announce('已应用流程模板。');
                    },
                    setPreviewError,
                  );
                }}
              >
                确认应用
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

function TemplateFields({ name, description }: { name?: string; description?: string }) {
  return (
    <>
      <label className="app-field">
        <span className="app-label">模板名称</span>
        <input name="name" className="app-input" required maxLength={120} defaultValue={name} />
      </label>
      <label className="app-field mgmt-field-grow">
        <span className="app-label">模板说明</span>
        <input name="description" className="app-input" maxLength={2000} defaultValue={description} />
      </label>
    </>
  );
}

function PreviewList({ title, values }: { title: string; values: string[] }) {
  return (
    <div>
      <h3 className="app-card-title">{title}</h3>
      {values.length ? (
        <ul>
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
