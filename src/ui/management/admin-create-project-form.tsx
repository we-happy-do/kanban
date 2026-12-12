'use client';

import { createContext, useActionState, useContext, useState } from 'react';
import { administerWorkspace, type AdminState } from '@/actions/admin';
import type { Id } from '@/shared/contracts';
import { notifySuccess } from '@/ui/workspace/toast';

export const AdminCreateCloseContext = createContext<(() => void) | null>(null);

export type AdminCreateAccountOption = {
  id: Id;
  login: string;
  displayName: string;
  ready: boolean;
};

export type AdminCreateTemplateOption = {
  id: Id;
  name: string;
  isBuiltin: boolean;
};

export type AdminCreateSourceProjectOption = {
  id: Id;
  code: string;
  name: string;
  archivedAt: string | null;
};

type Props = {
  readyAccounts: AdminCreateAccountOption[];
  templates: AdminCreateTemplateOption[];
  sourceProjects: AdminCreateSourceProjectOption[];
  onCreated?: () => void;
};

const checkClass = 'inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-foreground';

export function AdminCreateProjectForm({ readyAccounts, templates, sourceProjects, onCreated }: Props) {
  const closeModal = useContext(AdminCreateCloseContext);
  const [initMode, setInitMode] = useState<'template' | 'clone'>('template');
  const defaultTemplateId = templates.find((t) => t.isBuiltin && t.name === '精简三态（默认）')?.id ?? templates[0]?.id;

  const [state, action, pending] = useActionState(async (prevState: AdminState, formData: FormData) => {
    const next = await administerWorkspace(prevState, formData);
    if (next.success && !next.error) {
      if (onCreated || closeModal) {
        notifySuccess('操作已完成。');
        onCreated?.();
        closeModal?.();
      }
    }
    return next;
  }, {});

  return (
    <form action={action} className="mgmt-admin-form flex flex-col gap-3.5">
      <input type="hidden" name="operation" value="create-project" />
      <input type="hidden" name="initMode" value={initMode} />

      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="项目初始化方式">
        <span className="app-label mr-1">初始化方式</span>
        <div className="report-segment">
          <button
            type="button"
            role="radio"
            aria-checked={initMode === 'template'}
            className="report-segment-btn"
            data-active={initMode === 'template' ? 'true' : undefined}
            disabled={pending}
            onClick={() => setInitMode('template')}
          >
            使用流程模板
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={initMode === 'clone'}
            className="report-segment-btn"
            data-active={initMode === 'clone' ? 'true' : undefined}
            disabled={pending || sourceProjects.length === 0}
            onClick={() => setInitMode('clone')}
          >
            复制已有项目配置
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="app-field">
          <span className="app-label">代号</span>
          <input className="app-input" name="code" pattern="[A-Z0-9]{1,12}" required disabled={pending} />
        </label>
        <label className="app-field">
          <span className="app-label">项目名称</span>
          <input className="app-input" name="name" maxLength={120} required disabled={pending} />
        </label>
        <label className="app-field">
          <span className="app-label">首位管理员</span>
          <select className="app-select" name="userId" required defaultValue="" disabled={pending}>
            <option value="" disabled>
              请选择
            </option>
            {readyAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.displayName}（{a.login}）
              </option>
            ))}
          </select>
        </label>

        {initMode === 'template' ? (
          <label className="app-field">
            <span className="app-label">初始流程模板</span>
            <select className="app-select" name="templateId" defaultValue={defaultTemplateId} disabled={pending}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="app-field">
            <span className="app-label">源项目</span>
            <select
              className="app-select"
              name="cloneFromProjectId"
              required
              defaultValue={sourceProjects[0]?.id ?? ''}
              disabled={pending}
            >
              {sourceProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}（{p.code}）{p.archivedAt ? ' · 已归档' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {initMode === 'clone' && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-3 py-2">
          <span className="text-xs font-medium text-[var(--ws-text-secondary)]">
            复制配置项（仅复制结构，不含工作项与成员）：
          </span>
          <label className={checkClass}>
            <input type="checkbox" name="cloneWorkflow" value="1" defaultChecked disabled={pending} />
            工作流与状态流转规则
          </label>
          <label className={checkClass}>
            <input type="checkbox" name="cloneCustomFields" value="1" defaultChecked disabled={pending} />
            启用的自定义字段
          </label>
          <label className={checkClass}>
            <input type="checkbox" name="cloneItemTemplates" value="1" defaultChecked disabled={pending} />
            工作项描述模板
          </label>
          <label className={checkClass}>
            <input type="checkbox" name="cloneTeamViews" value="1" defaultChecked disabled={pending} />
            团队共享视图
          </label>
        </div>
      )}

      <div className="flex justify-end pt-1">
        <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
          {pending ? '创建中...' : '创建项目'}
        </button>
      </div>

      {state.error && (
        <p role="alert" className="ws-alert mgmt-admin-form-feedback">
          {state.error}
        </p>
      )}
      {state.success && !state.error && !onCreated && !closeModal && (
        <p role="status" className="app-status-banner mgmt-admin-form-feedback">
          操作已完成。
        </p>
      )}
    </form>
  );
}
