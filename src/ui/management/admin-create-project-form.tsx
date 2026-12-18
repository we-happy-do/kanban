'use client';

import { createContext, useActionState, useContext, useState } from 'react';
import { administerWorkspace, type AdminState } from '@/actions/admin';
import type { Id } from '@/shared/contracts';
import { notifySuccess } from '@/ui/workspace/toast';
import { domainLabel } from '@/shared/i18n/domain';
import { useLocale } from '@/ui/i18n/locale-context';

export const AdminCreateCloseContext = createContext<(() => void) | null>(null);
export const AdminCreatePendingContext = createContext<((pending: boolean) => void) | null>(null);
export const AdminCreateProtectBackdropContext = createContext<((protect: boolean) => void) | null>(null);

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
  const { t, locale } = useLocale();
  const closeModal = useContext(AdminCreateCloseContext);
  const [initMode, setInitMode] = useState<'template' | 'clone'>('template');
  const defaultTemplateId =
    templates.find((t) => t.isBuiltin && t.id === '00000000-0000-4000-8000-000000000001')?.id ?? templates[0]?.id;

  const [state, action, pending] = useActionState(async (prevState: AdminState, formData: FormData) => {
    const next = await administerWorkspace(prevState, formData);
    if (next.success && !next.error) {
      if (onCreated || closeModal) {
        notifySuccess(t('adm.create.done'));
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

      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t('adm.create.modeAria')}>
        <span className="app-label mr-1">{t('adm.create.modeLabel')}</span>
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
            {t('adm.create.modeTemplate')}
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
            {t('adm.create.modeClone')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="app-field">
          <span className="app-label">{t('adm.create.code')}</span>
          <input className="app-input" name="code" pattern="[A-Z0-9]{1,12}" required disabled={pending} />
        </label>
        <label className="app-field">
          <span className="app-label">{t('adm.create.name')}</span>
          <input className="app-input" name="name" maxLength={120} required disabled={pending} />
        </label>
        <label className="app-field">
          <span className="app-label">{t('adm.create.firstAdmin')}</span>
          <select className="app-select" name="userId" required defaultValue="" disabled={pending}>
            <option value="" disabled>
              {t('adm.create.choose')}
            </option>
            {readyAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {t('app.qualifiedName', { name: a.displayName, detail: a.login })}
              </option>
            ))}
          </select>
        </label>

        {initMode === 'template' ? (
          <label className="app-field">
            <span className="app-label">{t('adm.create.template')}</span>
            <select className="app-select" name="templateId" defaultValue={defaultTemplateId} disabled={pending}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.isBuiltin ? domainLabel(t.name, locale) : t.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="app-field">
            <span className="app-label">{t('adm.create.source')}</span>
            <select
              className="app-select"
              name="cloneFromProjectId"
              required
              defaultValue={sourceProjects[0]?.id ?? ''}
              disabled={pending}
            >
              {sourceProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {t('app.qualifiedName', { name: p.name, detail: p.code })}
                  {p.archivedAt ? t('adm.create.archivedSuffix') : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {initMode === 'clone' && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-3 py-2">
          <span className="text-xs font-medium text-[var(--ws-text-secondary)]">{t('adm.create.cloneHint')}</span>
          <label className={checkClass}>
            <input type="checkbox" name="cloneWorkflow" value="1" defaultChecked disabled={pending} />
            {t('adm.create.cloneWorkflow')}
          </label>
          <label className={checkClass}>
            <input type="checkbox" name="cloneCustomFields" value="1" defaultChecked disabled={pending} />
            {t('adm.create.cloneFields')}
          </label>
          <label className={checkClass}>
            <input type="checkbox" name="cloneItemTemplates" value="1" defaultChecked disabled={pending} />
            {t('adm.create.cloneTemplates')}
          </label>
          <label className={checkClass}>
            <input type="checkbox" name="cloneTeamViews" value="1" defaultChecked disabled={pending} />
            {t('adm.create.cloneViews')}
          </label>
        </div>
      )}

      <div className="flex justify-end pt-1">
        <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
          {pending ? t('adm.create.creating') : t('adm.create.submit')}
        </button>
      </div>

      {state.error && (
        <p role="alert" className="ws-alert mgmt-admin-form-feedback">
          {state.error}
        </p>
      )}
      {state.success && !state.error && !onCreated && !closeModal && (
        <p role="status" className="app-status-banner mgmt-admin-form-feedback">
          {t('adm.create.done')}
        </p>
      )}
    </form>
  );
}
