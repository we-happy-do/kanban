'use client';

import { type ReactNode, useActionState, useRef, useState, useTransition } from 'react';
import { administerWorkspace, type AdminState } from '@/actions/admin';
import { ConfirmDialog } from '@/ui/settings/confirm-action-button';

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
            <span>复制并安全交付，下次无法查看（24 小时内有效）：</span>
          </div>
          <code className="app-secret-value" data-testid="temporary-credential">
            {state.credential}
          </code>
        </div>
      ) : (
        state.success && (
          <p role="status" className="app-status-banner mgmt-admin-form-feedback">
            操作已完成。
          </p>
        )
      )}
    </>
  );
}

export function AdminForm({
  operation,
  label,
  pendingLabel = '处理中...',
  children,
  className,
  variant = 'default',
  confirm,
}: AdminFormProps) {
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
            {pending ? pendingLabel : label}
          </button>
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            title={confirm.title}
            description={confirm.description}
            confirmLabel={confirm.confirmLabel ?? '确认'}
            pendingLabel={pendingLabel}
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
          {pending ? pendingLabel : label}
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
        setState({ error: '操作未完成，请刷新后重试。' });
      } finally {
        setConfirmOp(null);
        setActiveOp(null);
      }
    });
  }

  const accountLabel = `${displayName}（${login}）`;
  const confirmMeta: Record<
    AccountConfirmOp,
    { title: string; description: string; confirmLabel: string; pendingLabel: string; variant: 'primary' | 'danger' }
  > = {
    'reset-account': {
      title: '确认重置临时凭据',
      description: `将为账户 ${accountLabel} 生成新的 24 小时有效临时凭据，原密码与旧凭据将立即失效。`,
      confirmLabel: '确认重置',
      pendingLabel: '重置中...',
      variant: 'primary',
    },
    'disable-account': {
      title: '确认停用账户',
      description: `停用账户 ${accountLabel} 后，该成员将立即无法登录系统；历史工作项与评论记录会保留。`,
      confirmLabel: '确认停用',
      pendingLabel: '停用中...',
      variant: 'danger',
    },
    'revoke-workspace': {
      title: '确认撤销工作区管理员',
      description: `撤销 ${accountLabel} 的工作区管理员权限后，该成员将无法访问工作区管理页。`,
      confirmLabel: '确认撤销',
      pendingLabel: '撤销中...',
      variant: 'danger',
    },
  };

  const currentConfirm = confirmOp ? confirmMeta[confirmOp] : null;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-border bg-card p-4">
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-sm font-semibold text-foreground">凭据与工作区权限</h3>
          <p className="m-0 text-xs text-[var(--ws-text-secondary)]">
            可重置成员密码为 24 小时临时凭据，或授予、撤销工作区管理员权限。
          </p>
        </div>
        <div className="mgmt-actions">
          <button type="button" className="ws-btn" disabled={pending} onClick={() => setConfirmOp('reset-account')}>
            {pending && activeOp === 'reset-account' ? '重置中...' : '重置临时凭据'}
          </button>
          {workspaceAdmin ? (
            <button
              type="button"
              className="ws-btn"
              disabled={pending}
              onClick={() => setConfirmOp('revoke-workspace')}
            >
              {pending && activeOp === 'revoke-workspace' ? '撤销中...' : '撤销工作区管理员'}
            </button>
          ) : (
            <button type="button" className="ws-btn" disabled={pending} onClick={() => runOperation('grant-workspace')}>
              {pending && activeOp === 'grant-workspace' ? '设置中...' : '设为工作区管理员'}
            </button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-danger-border bg-danger-surface p-4">
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-sm font-semibold text-destructive">危险操作</h3>
          <p className="m-0 text-xs leading-relaxed text-destructive">
            停用后该成员将立即无法登录系统；历史工作项与评论记录会保留。
          </p>
        </div>
        <div className="mgmt-actions">
          <button
            type="button"
            className="ws-btn app-btn-danger"
            disabled={pending}
            onClick={() => setConfirmOp('disable-account')}
          >
            {pending && activeOp === 'disable-account' ? '停用中...' : '停用账户'}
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
