'use client';

import { type ReactNode, useActionState } from 'react';
import { administerWorkspace } from './actions';

export type AdminFormProps = {
  operation: string;
  label: string;
  children: ReactNode;
  className?: string;
  variant?: 'primary' | 'default' | 'danger';
};

export function AdminForm({ operation, label, children, className, variant = 'default' }: AdminFormProps) {
  const [state, action, pending] = useActionState(administerWorkspace, {});
  const btnClass =
    variant === 'primary'
      ? 'ws-btn ws-btn-primary'
      : variant === 'danger'
        ? 'ws-btn app-btn-danger'
        : 'ws-btn';

  return (
    <form action={action} className={className ? `mgmt-admin-form ${className}` : 'mgmt-admin-form'}>
      <input type="hidden" name="operation" value={operation} />
      {children}
      <button type="submit" className={btnClass} disabled={pending}>
        {label}
      </button>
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
    </form>
  );
}
