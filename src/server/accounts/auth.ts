import { timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';
import type { PoolClient } from 'pg';
import { db, transaction } from '../db';
import { DomainError, parse, type Actor, type Id } from '@/shared/contracts';
import { digest, hashPassword, loginSchema, opaque, passwordSchema, validSecret, verifyPassword } from './passwords';

export const SESSION_COOKIE = 'kanban_session';
export type UserSession = { userId: Id; mustChangePassword: boolean };
export type UserSessionWithAdmin = UserSession & { workspaceAdmin: boolean };
type NewSession = UserSession & { secret: string; expires: Date };
const MINUTE = 60_000;

function isIpv4PrivateOrLoopback(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return false;
    const value = Number(part);
    if (value < 0 || value > 255) return false;
    octets.push(value);
  }
  const [a, b] = octets;
  if (a === 127 || a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isIpv6Loopback(host: string): boolean {
  if (host.includes('.') || !isIPv6(host)) return false;
  const parts = host.split('::');
  if (parts.length > 2) return false;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts[1] ? parts[1].split(':') : [];
  const missing = parts.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0) return false;
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (groups.length !== 8) return false;
  return groups.slice(0, 7).every((group) => /^0{1,4}$/.test(group)) && /^0{0,3}1$/.test(groups[7]);
}

function isIpv6Ula(host: string): boolean {
  return !host.includes('.') && isIPv6(host) && /^f[cd][0-9a-f]{2}:/.test(host);
}

function isMdnsLocalHostname(host: string): boolean {
  if (!host.endsWith('.local') || host.length <= '.local'.length || host.length > 253) return false;
  const labelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  return host.split('.').every((label) => labelPattern.test(label));
}

export function isPrivateLanOrLoopbackHost(rawHostname: string): boolean {
  let host = rawHostname.trim().toLowerCase();
  if (!host || /\s/.test(host) || host.includes('%') || host.endsWith('..')) return false;
  const hasLeft = host.startsWith('[');
  const hasRight = host.endsWith(']');
  if (hasLeft !== hasRight) return false;
  const bracketed = hasLeft && hasRight;
  if (bracketed) {
    host = host.slice(1, -1);
  } else if (host.endsWith('.')) {
    host = host.slice(0, -1);
  }
  if (!host || host.includes('[') || host.includes(']')) return false;
  if (bracketed) {
    return isIpv6Loopback(host) || isIpv6Ula(host);
  }
  if (host === 'localhost') return true;
  return isIpv4PrivateOrLoopback(host) || isIpv6Loopback(host) || isIpv6Ula(host) || isMdnsLocalHostname(host);
}

export function configuredAppUrl(
  value = process.env.APP_BASE_URL,
  environment = process.env.NODE_ENV,
  allowInsecureDevOrigin = process.env.ALLOW_INSECURE_DEV_ORIGIN === '1',
  allowInsecureLanHttp = process.env.ALLOW_INSECURE_LAN_HTTP === '1',
): URL {
  if (!value) throw new Error('APP_BASE_URL is required');
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('APP_BASE_URL must be an origin');
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:') {
    if (
      (environment === 'development' || environment === 'test') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    )
      return url;
    if (environment === 'development' && allowInsecureDevOrigin) return url;
    if (environment === 'production' && allowInsecureLanHttp && isPrivateLanOrLoopbackHost(url.hostname)) return url;
  }
  throw new Error('APP_BASE_URL requires HTTPS except for loopback development/test');
}

export function sessionCookieOptions(
  value = process.env.APP_BASE_URL,
  environment = process.env.NODE_ENV,
  allowInsecureDevOrigin = process.env.ALLOW_INSECURE_DEV_ORIGIN === '1',
  allowInsecureLanHttp = process.env.ALLOW_INSECURE_LAN_HTTP === '1',
) {
  return {
    httpOnly: true as const,
    sameSite: 'lax' as const,
    path: '/' as const,
    secure: configuredAppUrl(value, environment, allowInsecureDevOrigin, allowInsecureLanHttp).protocol === 'https:',
  };
}

async function makeSession(client: PoolClient, userId: Id, mustChangePassword: boolean): Promise<NewSession> {
  const secret = opaque();
  const expires = new Date(Date.now() + (mustChangePassword ? 30 : 60 * 24) * MINUTE);
  await client.query('delete from user_sessions where user_id=$1 and expires_at <= clock_timestamp()', [userId]);
  await client.query('insert into user_sessions values ($1, $2, $3, $4)', [
    digest(secret),
    userId,
    expires,
    mustChangePassword,
  ]);
  return { userId, mustChangePassword, secret, expires };
}

export async function authenticate(sessionCookie: string): Promise<UserSession | null> {
  if (!validSecret(sessionCookie)) return null;
  const { rows } = await db.query<UserSession>(
    `select a.id as "userId", s.must_change_password as "mustChangePassword"
    from user_sessions s join accounts a on a.id = s.user_id
    where s.digest=$1 and s.expires_at > clock_timestamp() and a.disabled_at is null`,
    [digest(sessionCookie)],
  );
  return rows[0] ?? null;
}

export async function authenticateWithAdmin(sessionCookie: string): Promise<UserSessionWithAdmin | null> {
  if (!validSecret(sessionCookie)) return null;
  const { rows } = await db.query<UserSessionWithAdmin>(
    `select a.id as "userId", s.must_change_password as "mustChangePassword",
            (a.workspace_admin and a.password_hash is not null) as "workspaceAdmin"
    from user_sessions s join accounts a on a.id = s.user_id
    where s.digest=$1 and s.expires_at > clock_timestamp() and a.disabled_at is null`,
    [digest(sessionCookie)],
  );
  return rows[0] ?? null;
}

export async function requireBusinessActor(sessionCookie: string): Promise<Extract<Actor, { kind: 'user' }>> {
  const session = await authenticate(sessionCookie);
  if (!session) throw new DomainError('unauthenticated');
  if (session.mustChangePassword) throw new DomainError('forbidden');
  return { kind: 'user', userId: session.userId };
}

type LoginRow = {
  id: Id;
  password_hash: string | null;
  temp_digest: string | null;
  temp_valid: boolean;
  failed_logins: number;
  in_window: boolean;
  disabled_at: Date | null;
};

export async function login(loginName: string, password: string): Promise<NewSession> {
  const normalized = loginSchema.safeParse(loginName);
  if (!normalized.success || !password || password.length > 256) throw new DomainError('unauthenticated');
  const result = await transaction(async (client) => {
    const {
      rows: [account],
    } = await client.query<LoginRow>(
      `select id, password_hash, temp_digest, disabled_at, failed_logins,
      temp_expires > clock_timestamp() as temp_valid,
      first_failure_at > clock_timestamp() - interval '15 minutes' as in_window
      from accounts where login=$1 for update`,
      [normalized.data],
    );
    if (account?.in_window && account.failed_logins >= 8) return null;
    const active = account && !account.disabled_at;
    const regular = await verifyPassword(password, active ? account.password_hash : null).catch(() => false);
    const temporary = !!(
      active &&
      account.temp_valid &&
      account.temp_digest &&
      validSecret(password) &&
      timingSafeEqual(Buffer.from(account.temp_digest, 'hex'), Buffer.from(digest(password), 'hex'))
    );
    if (!account || !active || (!regular && !temporary)) {
      if (active)
        await client.query(
          `update accounts set failed_logins=$2, first_failure_at=case when $3 then first_failure_at else clock_timestamp() end where id=$1`,
          [account.id, account.in_window ? account.failed_logins + 1 : 1, !!account.in_window],
        );
      return null;
    }
    await client.query(
      'update accounts set failed_logins=0, first_failure_at=null, temp_digest=null, temp_expires=null where id=$1',
      [account.id],
    );
    return makeSession(client, account.id, temporary && !regular);
  });
  if (!result) throw new DomainError('unauthenticated');
  return result;
}

export async function changePassword(sessionCookie: string, password: string): Promise<NewSession> {
  const session = await authenticate(sessionCookie);
  if (!session) throw new DomainError('unauthenticated');
  if (!session.mustChangePassword) throw new DomainError('forbidden');
  const encoded = await hashPassword(parse(passwordSchema, password));
  return transaction(async (client) => {
    await client.query('select id from accounts where id=$1 for update', [session.userId]);
    const { rowCount } = await client.query(
      `delete from user_sessions where digest=$1 and user_id=$2 and
      must_change_password and expires_at > clock_timestamp()`,
      [digest(sessionCookie), session.userId],
    );
    if (!rowCount) throw new DomainError('unauthenticated');
    await client.query('update accounts set password_hash=$2 where id=$1 and disabled_at is null', [
      session.userId,
      encoded,
    ]);
    await client.query('delete from user_sessions where user_id=$1', [session.userId]);
    return makeSession(client, session.userId, false);
  });
}

export async function logout(sessionCookie: string): Promise<void> {
  if (validSecret(sessionCookie)) await db.query('delete from user_sessions where digest=$1', [digest(sessionCookie)]);
}
