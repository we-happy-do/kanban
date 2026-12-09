'use client';

import { useActionState, useId, useState } from 'react';
import { issueProjectToken, revokeProjectToken } from '@/actions/project-tokens';
import { DateTimePicker } from '@/ui/date/date-time-picker';

export function IssueToken({ projectId }: { projectId: string }) {
  const expiresAtId = useId();
  const [state, action, pending] = useActionState(issueProjectToken.bind(null, projectId), {});
  const [hidden, setHidden] = useState<string>();

  return (
    <form action={action} className="mgmt-token-form">
      <div className="app-inline-form">
        <label className="app-field mgmt-field-grow">
          <span className="app-label">令牌名称</span>
          <input className="app-input" name="name" maxLength={120} required />
        </label>
        <div className="app-field mgmt-field-grow sm:min-w-[16.5rem]">
          <label htmlFor={expiresAtId} className="app-label">
            到期时间（含时区）
          </label>
          <DateTimePicker
            id={expiresAtId}
            name="expiresAt"
            placeholder="2027-01-01T00:00:00+08:00"
            maxLength={40}
            required
            disabled={pending}
            ariaLabel="到期时间（含时区）"
          />
        </div>
        <label className="mgmt-workflow-check">
          <input type="checkbox" name="allowComments" /> 允许读取评论
        </label>
        <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
          签发只读令牌
        </button>
      </div>
      {state.error && (
        <p role="alert" className="ws-alert mgmt-form-feedback">
          {state.error}
        </p>
      )}
      {state.secret && state.secret !== hidden && (
        <div role="status" className="app-secret-box mgmt-form-feedback">
          <div className="app-secret-box-head">
            <span>请立即保存，仅在本次签发后展示：</span>
            <button type="button" className="ws-btn" onClick={() => setHidden(state.secret)}>
              隐藏
            </button>
          </div>
          <code className="app-secret-value">{state.secret}</code>
        </div>
      )}
    </form>
  );
}

export function RevokeToken({ projectId, tokenId }: { projectId: string; tokenId: string }) {
  const [state, action, pending] = useActionState(revokeProjectToken.bind(null, projectId, tokenId), {});
  return (
    <form action={action} className="mgmt-revoke-form">
      <button type="submit" className="ws-btn app-btn-danger" disabled={pending || state.revoked}>
        撤销令牌
      </button>
      {state.error && (
        <p role="alert" className="ws-alert mgmt-form-feedback">
          {state.error}
        </p>
      )}
    </form>
  );
}
