'use client';

import { useActionState, useId, useRef, useState } from 'react';
import { issueProjectToken, revokeProjectToken } from '@/actions/project-tokens';
import { DateTimePicker } from '@/ui/date/date-time-picker';
import { ConfirmDialog } from '@/ui/settings/confirm-action-button';

export function IssueToken({ projectId }: { projectId: string }) {
  const expiresAtId = useId();
  const [state, action, pending] = useActionState(issueProjectToken.bind(null, projectId), {});
  const [hidden, setHidden] = useState<string>();

  return (
    <form action={action} className="mgmt-token-form">
      <div className="app-inline-form">
        <label className="app-field mgmt-field-grow">
          <span className="app-label">令牌名称</span>
          <input className="app-input" name="name" maxLength={120} required disabled={pending} />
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
          <input type="checkbox" name="allowComments" disabled={pending} /> 允许读取评论
        </label>
        <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
          {pending ? '签发中...' : '签发只读令牌'}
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

export function RevokeToken({
  projectId,
  tokenId,
  tokenName,
}: {
  projectId: string;
  tokenId: string;
  tokenName?: string;
}) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [state, action, pending] = useActionState(revokeProjectToken.bind(null, projectId, tokenId), {});

  return (
    <form ref={formRef} action={action} className="mgmt-revoke-form">
      <button
        type="button"
        className="ws-btn app-btn-danger"
        disabled={pending || state.revoked}
        onClick={() => setConfirmOpen(true)}
      >
        {pending ? '撤销中...' : '撤销令牌'}
      </button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="确认撤销令牌"
        description={`撤销令牌${tokenName ? `「${tokenName}」` : ''}后，使用该令牌的只读 API 与 MCP 请求将立即失效，且无法恢复。`}
        confirmLabel="确认撤销"
        pendingLabel="撤销中..."
        confirmVariant="danger"
        pending={pending}
        onConfirm={() => {
          setConfirmOpen(false);
          formRef.current?.requestSubmit();
        }}
      />
      {state.error && (
        <p role="alert" className="ws-alert mgmt-form-feedback">
          {state.error}
        </p>
      )}
    </form>
  );
}
