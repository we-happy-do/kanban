'use client';

import { useActionState, useId, useState } from 'react';
import { changePasswordAction, signIn } from '../auth-actions';

function PasswordInput({
  id,
  name,
  autoComplete,
  placeholder,
  minLength,
  maxLength,
}: {
  id: string;
  name: string;
  autoComplete: string;
  placeholder: string;
  minLength?: number;
  maxLength: number;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="app-input-wrap">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        name={name}
        required
        autoComplete={autoComplete}
        minLength={minLength}
        maxLength={maxLength}
        placeholder={placeholder}
        className="app-input app-input-with-action"
      />
      <button
        type="button"
        className="app-password-toggle"
        aria-label="切换密码可见性"
        aria-pressed={visible}
        onClick={() => setVisible((prev) => !prev)}
      >
        {visible ? (
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
            <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
            <line x1="1" y1="1" x2="23" y2="23" />
          </svg>
        ) : (
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
}

export function SignInForm() {
  const [state, action, pending] = useActionState(signIn, {});
  const loginId = useId();
  const passwordId = useId();

  return (
    <form action={action} className="app-auth-form">
      <div className="app-field">
        <label htmlFor={loginId} className="app-label">
          登录名
        </label>
        <input
          id={loginId}
          name="login"
          required
          autoComplete="username"
          maxLength={120}
          placeholder="请输入登录名"
          className="app-input"
        />
      </div>
      <div className="app-field">
        <label htmlFor={passwordId} className="app-label">
          密码或临时凭据
        </label>
        <PasswordInput
          id={passwordId}
          name="password"
          autoComplete="current-password"
          placeholder="请输入密码或临时凭据"
          maxLength={256}
        />
      </div>
      {state.error && (
        <p role="alert" className="ws-alert app-auth-alert">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="ws-btn ws-btn-primary app-btn-full">
        登录
      </button>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, {});
  const passwordId = useId();

  return (
    <form action={action} className="app-auth-form">
      <div className="app-field">
        <label htmlFor={passwordId} className="app-label">
          新密码
        </label>
        <PasswordInput
          id={passwordId}
          name="password"
          autoComplete="new-password"
          placeholder="请输入至少 12 位新密码"
          minLength={6}
          maxLength={256}
        />
      </div>
      {state.error && (
        <p role="alert" className="ws-alert app-auth-alert">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="ws-btn ws-btn-primary app-btn-full">
        保存密码
      </button>
    </form>
  );
}
