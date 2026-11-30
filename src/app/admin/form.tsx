'use client';

import { type ReactNode, useActionState } from 'react';
import { administerWorkspace } from './actions';

export function AdminForm({ operation, label, children }: { operation: string; label: string; children: ReactNode }) {
  const [state, action, pending] = useActionState(administerWorkspace, {});
  return <form action={action}>
    <input type="hidden" name="operation" value={operation}/>
    {children}{' '}<button disabled={pending}>{label}</button>
    {state.error && <p role="alert">{state.error}</p>}
    {state.credential ? <p role="status">复制并安全交付，下次无法查看（24 小时内有效）： <code data-testid="temporary-credential">{state.credential}</code></p> : state.success && <p role="status">操作已完成。</p>}
  </form>;
}
