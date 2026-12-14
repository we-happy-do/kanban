'use client';

import { type ReactNode, useActionState, useRef, useState, useTransition } from 'react';
import { administerWorkspace, type AdminState } from '@/actions/admin';
import { ConfirmDialog } from '@/ui/settings/confirm-action-button';
import { useLocale } from '@/ui/i18n/locale-context';

export type AdminFormConfirm = {
  title: string;
  description: string;
  confirmLabel?: string;
  confirmVariant?: 'primary' | 'danger';
};

export type AdminFormProps = {
  operation: string;
  label: string;
  pendingLabel?: string;
  children: ReactNode;
  className?: string;
  variant?: 'primary' | 'default' | 'danger';
  confirm?: AdminFormConfirm;
};

function AdminFeedback({ state }: { state: AdminState }) {
  const { t } = useLocale();
  return (
    <>
      {state.error && (
        <p role="alert" className="ws-alert mgmt-admin-form-feedback">
          {state.error}
        </p>
      )}
      {state.credential ? (
        <div role="status" className="app-secret-box mgmt-admin-form-feedback">
          <div className="app-secret-box-head">
            <span>{t('adm.form.credentialNotice')}</span>
          </div>
          <code className="app-secret-value" data-testid="temporary-credential">
            {state.credential}
          </code>
        </div>
      ) : (
        state.success && (
          <p role="status" className="app-status-banner mgmt-admin-form-feedback">
            {t('adm.form.done')}
          </p>
        )
      )}
    </>
  );
}

export function AdminForm({
  operation,
  label,
  pendingLabel,
  children,
  className,
  variant = 'default',
  confirm,
}: AdminFormProps) {
  const { t } = useLocale();
  const pendingText = pendingLabel ?? t('adm.form.processing');
  const formRef = useRef<HTMLFormElement | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [state, action, pending] = useActionState(administerWorkspace, {});
  const btnClass =
    variant === 'primary' ? 'ws-btn ws-btn-primary' : variant === 'danger' ? 'ws-btn app-btn-danger' : 'ws-btn';

  return (
    <form ref={formRef} action={action} className={className ? `mgmt-admin-form ${className}` : 'mgmt-admin-form'}>
      <input type="hidden" name="operation" value={operation} />
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {confirm ? (
        <>
          <button type="button" className={btnClass} disabled={pending} onClick={() => setConfirmOpen(true)}>
            {pending ? pendingText : label}
          </button>
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            title={confirm.title}
            description={confirm.description}
            confirmLabel={confirm.confirmLabel ?? t('adm.form.confirm')}
            pendingLabel={pendingText}
            confirmVariant={confirm.confirmVariant ?? (variant === 'danger' ? 'danger' : 'primary')}
            pending={pending}
            onConfirm={() => {
              setConfirmOpen(false);
              formRef.current?.requestSubmit();
            }}
          />
        </>
      ) : (
        <button type="submit" className={btnClass} disabled={pending}>
          {pending ? pendingText : label}
        </button>
      )}
      <AdminFeedback state={state} />
    </form>
  );
}

type AccountConfirmOp = 'reset-account' | 'disable-account' | 'revoke-workspace';

export function AdminAccountActions({
  accountId,
  displayName,
  login,
  workspaceAdmin,
}: {
  accountId: string;
  displayName: string;
  login: string;
  workspaceAdmin: boolean;
}) {
  const { t } = useLocale();
  const [state, setState] = useState<AdminState>({});
  const [confirmOp, setConfirmOp] = useState<AccountConfirmOp | null>(null);
  const [activeOp, setActiveOp] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function runOperation(operation: string) {
    if (pending) return;
    setActiveOp(operation);
    startTransition(async () => {
      const form = new FormData();
      form.set('operation', operation);
      form.set('userId', accountId);
      try {
        const next = await administerWorkspace({}, form);
        setState(next);
      } catch {
        setState({ error: t('adm.form.opFailed') });
      } finally {
        setConfirmOp(null);
        setActiveOp(null);
      }
    });
  }

  const accountLabel = t('app.qualifiedName', { name: displayName, detail: login });
  const confirmMeta: Record<
    AccountConfirmOp,
    { title: string; description: string; confirmLabel: string; pendingLabel: string; variant: 'primary' | 'danger' }
  > = {
    'reset-account': {
      title: t('adm.form.resetTitle'),
      description: t('adm.form.resetDesc', { account: accountLabel }),
      confirmLabel: t('adm.form.resetConfirm'),
      pendingLabel: t('adm.form.resetting'),
      variant: 'primary',
    },
    'disable-account': {
      title: t('adm.form.disableTitle'),
      description: t('adm.form.disableDesc', { account: accountLabel }),
      confirmLabel: t('adm.form.disableConfirm'),
      pendingLabel: t('adm.form.disabling'),
      variant: 'danger',
    },
    'revoke-workspace': {
      title: t('adm.form.revokeTitle'),
      description: t('adm.form.revokeDesc', { account: accountLabel }),
      confirmLabel: t('adm.form.revokeConfirm'),
      pendingLabel: t('adm.form.revoking'),
      variant: 'danger',
    },
  };

  const currentConfirm = confirmOp ? confirmMeta[confirmOp] : null;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-border bg-card p-4">
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-sm font-semibold text-foreground">{t('adm.form.credsTitle')}</h3>
          <p className="m-0 text-xs text-[var(--ws-text-secondary)]">{t('adm.form.credsHint')}</p>
        </div>
        <div className="mgmt-actions">
          <button type="button" className="ws-btn" disabled={pending} onClick={() => setConfirmOp('reset-account')}>
            {pending && activeOp === 'reset-account' ? t('adm.form.resetting') : t('adm.form.resetBtn')}
          </button>
          {workspaceAdmin ? (
            <button
              type="button"
              className="ws-btn"
              disabled={pending}
              onClick={() => setConfirmOp('revoke-workspace')}
            >
              {pending && activeOp === 'revoke-workspace' ? t('adm.form.revoking') : t('adm.form.revokeBtn')}
            </button>
          ) : (
            <button type="button" className="ws-btn" disabled={pending} onClick={() => runOperation('grant-workspace')}>
              {pending && activeOp === 'grant-workspace' ? t('adm.form.granting') : t('adm.form.grantBtn')}
            </button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-danger-border bg-danger-surface p-4">
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-sm font-semibold text-destructive">{t('adm.form.dangerTitle')}</h3>
          <p className="m-0 text-xs leading-relaxed text-destructive">{t('adm.form.dangerHint')}</p>
        </div>
        <div className="mgmt-actions">
          <button
            type="button"
            className="ws-btn app-btn-danger"
            disabled={pending}
            onClick={() => setConfirmOp('disable-account')}
          >
            {pending && activeOp === 'disable-account' ? t('adm.form.disabling') : t('adm.form.disableBtn')}
          </button>
        </div>
      </section>

      <AdminFeedback state={state} />
      <ConfirmDialog
        open={Boolean(confirmOp)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfirmOp(null);
        }}
        title={currentConfirm?.title ?? ''}
        description={currentConfirm?.description ?? ''}
        confirmLabel={currentConfirm?.confirmLabel}
        pendingLabel={currentConfirm?.pendingLabel}
        confirmVariant={currentConfirm?.variant}
        pending={pending}
        onConfirm={() => {
          if (confirmOp) runOperation(confirmOp);
        }}
      />
    </div>
  );
}
