'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useActionState, useId, useState } from 'react';
import { changePasswordAction, signIn } from '@/actions/auth';

function PasswordInput({
  id,
  name,
  autoComplete,
  placeholder,
  minLength,
  maxLength,
  disabled,
}: {
  id: string;
  name: string;
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
  maxLength: number;
  disabled?: boolean;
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
        disabled={disabled}
        className="app-input app-input-with-action"
      />
      <button
        type="button"
        className="app-password-toggle"
        aria-label="切换密码可见性"
        aria-pressed={visible}
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
      >
        {visible ? (
          <EyeOff size={16} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Eye size={16} strokeWidth={1.75} aria-hidden="true" />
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
          disabled={pending}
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
          maxLength={256}
          disabled={pending}
        />
      </div>
      {state.error && (
        <p role="alert" className="ws-alert app-auth-alert">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="ws-btn ws-btn-primary app-btn-full">
        {pending ? '登录中...' : '登录'}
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
          placeholder="至少 6 个字符"
          minLength={6}
          maxLength={256}
          disabled={pending}
        />
      </div>
      {state.error && (
        <p role="alert" className="ws-alert app-auth-alert">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="ws-btn ws-btn-primary app-btn-full">
        {pending ? '保存中...' : '保存密码'}
      </button>
    </form>
  );
}
