import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { authenticate, configuredAppUrl, requireBusinessActor, SESSION_COOKIE } from '@/server/accounts/auth';
import { DomainError } from '@/server/contracts';

export async function sessionCookie() {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? '';
}

export async function currentSession() {
  return authenticate(await sessionCookie());
}

export async function requirePageActor() {
  try {
    return await requireBusinessActor(await sessionCookie());
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    redirect(error.code === 'forbidden' ? '/change-password' : '/login');
  }
}

export async function requireSameOrigin() {
  if ((await headers()).get('origin') !== configuredAppUrl().origin) throw new DomainError('forbidden');
}
