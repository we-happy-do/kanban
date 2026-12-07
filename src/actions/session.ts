import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import {
  authenticate,
  configuredAppUrl,
  requireBusinessActor,
  SESSION_COOKIE,
  type UserSession,
} from '@/server/accounts/auth';
import { DomainError, type Actor, type ErrorCode } from '@/shared/contracts';

export type UserActor = Extract<Actor, { kind: 'user' }>;

export async function sessionCookie(): Promise<string> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? '';
}

export async function currentSession(): Promise<UserSession | null> {
  return authenticate(await sessionCookie());
}

export async function requirePageActor(): Promise<UserActor> {
  try {
    return await requireBusinessActor(await sessionCookie());
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    redirect(error.code === 'forbidden' ? '/change-password' : '/login');
  }
}

export async function requireSameOrigin(): Promise<void> {
  if ((await headers()).get('origin') !== configuredAppUrl().origin) throw new DomainError('forbidden');
}

export async function withProtectedAction<T, E = T>(
  run: (actor: UserActor) => Promise<T>,
  mapError: (error: DomainError) => E,
): Promise<T | E> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    return await run(actor);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return mapError(error);
  }
}

export async function withProtectedForm(
  run: (actor: UserActor) => Promise<string | void>,
  options: { fallbackPath: string; notFoundOnMissing?: boolean; errorPath?: (code: ErrorCode) => string },
): Promise<never> {
  const actor = await requirePageActor();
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
