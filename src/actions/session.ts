import { cache } from 'react';
import { englishError } from '@/shared/i18n/errors';
import { getRequestLocale } from './locale';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import {
  authenticateWithAdmin,
  configuredAppUrl,
  requireBusinessActor,
  SESSION_COOKIE,
  type UserSessionWithAdmin,
} from '@/server/accounts/auth';
import { DomainError, type Actor, type ErrorCode } from '@/shared/contracts';

export async function localizeFailure<T>(result: T): Promise<T> {
  if (
    result &&
    typeof result === 'object' &&
    'error' in result &&
    typeof result.error === 'string' &&
    (await getRequestLocale()) === 'en'
  ) {
    return { ...result, error: englishError(result.error) };
  }
  return result;
}

export type UserActor = Extract<Actor, { kind: 'user' }>;

export async function sessionCookie(): Promise<string> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? '';
}

export const currentSession = cache(async (): Promise<UserSessionWithAdmin | null> => {
  return authenticateWithAdmin(await sessionCookie());
});

export const requirePageActor = cache(async (): Promise<UserActor> => {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (session.mustChangePassword) redirect('/change-password');
  return { kind: 'user', userId: session.userId };
});

export const getPageWorkspaceAdmin = cache(async (): Promise<boolean> => {
  const session = await currentSession();
  return Boolean(session && !session.mustChangePassword && session.workspaceAdmin);
});

export async function requireSameOrigin(): Promise<void> {
  if ((await headers()).get('origin') !== configuredAppUrl().origin) throw new DomainError('forbidden');
}

async function requireActionActor(): Promise<UserActor> {
  try {
    return await requireBusinessActor(await sessionCookie());
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    redirect(error.code === 'forbidden' ? '/change-password' : '/login');
  }
}

export async function withProtectedAction<T, E = T>(
  run: (actor: UserActor) => Promise<T>,
  mapError: (error: DomainError) => E,
): Promise<T | E> {
  const actor = await requireActionActor();
  try {
    await requireSameOrigin();
    return localizeFailure(await run(actor));
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return localizeFailure(mapError(error));
  }
}

export async function withProtectedForm(
  run: (actor: UserActor) => Promise<string | void>,
  options: { fallbackPath: string; notFoundOnMissing?: boolean; errorPath?: (code: ErrorCode) => string },
): Promise<never> {
  const actor = await requireActionActor();
  let target: string | void;
  try {
    await requireSameOrigin();
    target = await run(actor);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if (options.notFoundOnMissing && error.code === 'not_found') notFound();
    const errorUrl =
      options.errorPath?.(error.code) ??
      `${options.fallbackPath}${options.fallbackPath.includes('?') ? '&' : '?'}error=${error.code}`;
    redirect(errorUrl);
  }
  redirect(target ?? options.fallbackPath);
}
