'use client';

import { useActionState } from 'react';
import { changePasswordAction, signIn } from '../auth-actions';

export function SignInForm() {
  const [state, action, pending] = useActionState(signIn, {});
  return <form action={action}>
    <p><label>登录名 <input name="login" required autoComplete="username" maxLength={120}/></label></p>
    <p><label>密码或临时凭据 <input type="password" name="password" required autoComplete="current-password" maxLength={256}/></label></p>
    {state.error && <p role="alert">{state.error}</p>}
    <button disabled={pending}>登录</button>
  </form>;
}

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, {});
  return <form action={action}>
    <p><label>新密码 <input type="password" name="password" required autoComplete="new-password" minLength={12} maxLength={256}/></label></p>
    {state.error && <p role="alert">{state.error}</p>}
    <button disabled={pending}>保存密码</button>
  </form>;
}
