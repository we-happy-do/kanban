'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { changePassword, login, logout, SESSION_COOKIE, sessionCookieOptions } from '@/server/accounts/auth';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { DomainError } from '@/server/contracts';
import { requireSameOrigin, sessionCookie } from './login/session';

export type LoginState = { error?: string };

type Session = Awaited<ReturnType<typeof login>>;
async function applySession(session: Session): Promise<never> {
  (await cookies()).set(SESSION_COOKIE, session.secret, { ...sessionCookieOptions(), expires: session.expires });
  if (session.mustChangePassword) redirect('/change-password');
  const admin = await canAdministerWorkspace({ kind: 'user', userId: session.userId });
  redirect(admin ? '/admin' : '/projects');
}

export async function signIn(_state: LoginState, form: FormData): Promise<LoginState> {
  let session;
  try {
    await requireSameOrigin();
    session = await login(String(form.get('login') ?? ''), String(form.get('password') ?? ''));
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { error: '登录失败，请检查凭据或稍后再试。' };
  }
  return applySession(session);
}

export async function changePasswordAction(_state: LoginState, form: FormData): Promise<LoginState> {
  let session;
  try {
    await requireSameOrigin();
    session = await changePassword(await sessionCookie(), String(form.get('password') ?? ''));
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if (error.code === 'unauthenticated') redirect('/login');
    return { error: '无法更改密码，请确认当前凭据有效且新密码至少有 12 个字符。' };
  }
  return applySession(session);
}

export async function signOut() {
  await requireSameOrigin();
  await logout(await sessionCookie());
  (await cookies()).set(SESSION_COOKIE, '', { ...sessionCookieOptions(), maxAge: 0 });
  redirect('/login');
}
