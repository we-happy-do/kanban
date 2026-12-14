'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useActionState, useId, useRef, useState } from 'react';
import { changePasswordAction, signIn } from '@/actions/auth';
import { useLocale } from '@/ui/i18n/locale-context';

function PasswordInput({
  id,
  name,
  autoComplete,
  placeholder,
  minLength,
  maxLength,
  disabled,
  inputRef,
}: {
  id: string;
  name: string;
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
  maxLength: number;
  disabled?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const { t } = useLocale();
  const [visible, setVisible] = useState(false);

  return (
    <div className="app-input-wrap">
      <input
        ref={inputRef}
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
        aria-label={t('auth.togglePassword')}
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

export function SignInForm({ demoLogin, demoPassword }: { demoLogin?: string; demoPassword?: string }) {
  const { t } = useLocale();
  const [state, action, pending] = useActionState(signIn, {});
  const loginId = useId();
  const passwordId = useId();
  const loginRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  function fillDemoCredentials() {
    if (loginRef.current && demoLogin) loginRef.current.value = demoLogin;
    if (passwordRef.current && demoPassword) passwordRef.current.value = demoPassword;
  }

  return (
    <form action={action} className="app-auth-form">
      <div className="app-field">
        <label htmlFor={loginId} className="app-label">
          {t('auth.loginLabel')}
        </label>
        <input
          ref={loginRef}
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
          {t('auth.passwordLabel')}
        </label>
        <PasswordInput
          inputRef={passwordRef}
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
        {pending ? t('auth.signingIn') : t('auth.signIn')}
      </button>
      {demoLogin && demoPassword && (
        <button type="button" disabled={pending} onClick={fillDemoCredentials} className="ws-btn app-btn-full mt-2">
          {t('auth.demoQuickFill')}
        </button>
      )}
    </form>
  );
}

export function ChangePasswordForm() {
  const { t } = useLocale();
  const [state, action, pending] = useActionState(changePasswordAction, {});
  const passwordId = useId();

  return (
    <form action={action} className="app-auth-form">
      <div className="app-field">
        <label htmlFor={passwordId} className="app-label">
          {t('auth.newPassword')}
        </label>
        <PasswordInput
          id={passwordId}
          name="password"
          autoComplete="new-password"
          placeholder={t('auth.newPasswordPlaceholder')}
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
        {pending ? t('auth.saving') : t('auth.savePassword')}
      </button>
    </form>
  );
}
