import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@/shared/contracts';

const mockCookieGet = vi.fn();
const mockHeaderGet = vi.fn();
const mockRedirect = vi.fn((url: string): never => {
  const err = new Error(`NEXT_REDIRECT:${url}`);
  (err as Error & { digest: string }).digest = `NEXT_REDIRECT;replace;${url};307;`;
  throw err;
});
const mockNotFound = vi.fn((): never => {
  const err = new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  (err as Error & { digest: string }).digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
  throw err;
});
const mockRequireBusinessActor = vi.fn();
const mockAuthenticate = vi.fn();
const mockConfiguredAppUrl = vi.fn(() => new URL('http://127.0.0.1:3000'));

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: mockCookieGet })),
  headers: vi.fn(async () => ({ get: mockHeaderGet })),
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  notFound: () => mockNotFound(),
}));

vi.mock('@/server/accounts/auth', () => ({
  SESSION_COOKIE: 'kanban_session',
  authenticate: (...args: unknown[]) => mockAuthenticate(...args),
  configuredAppUrl: () => mockConfiguredAppUrl(),
  requireBusinessActor: (...args: unknown[]) => mockRequireBusinessActor(...args),
}));

import { withProtectedAction, withProtectedForm } from '@/actions/session';

describe('src/actions/session runtime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookieGet.mockReturnValue({ value: 'valid-cookie' });
    mockHeaderGet.mockReturnValue('http://127.0.0.1:3000');
    mockConfiguredAppUrl.mockReturnValue(new URL('http://127.0.0.1:3000'));
    mockRequireBusinessActor.mockResolvedValue({ kind: 'user', userId: 'user-1' });
  });

  it('executes requireBusinessActor -> requireSameOrigin -> run(actor) in strict order', async () => {
    const order: string[] = [];
    mockRequireBusinessActor.mockImplementation(async (cookie: string) => {
      order.push(`actor:${cookie}`);
      return { kind: 'user', userId: 'user-1' };
    });
    mockHeaderGet.mockImplementation((name: string) => {
      order.push(`origin:${name}`);
      return 'http://127.0.0.1:3000';
    });

    const result = await withProtectedAction(
      async (actor) => {
        order.push(`run:${actor.userId}`);
        return { ok: true as const, userId: actor.userId };
      },
      (error) => ({ ok: false as const, error: error.code }),
    );

    expect(result).toEqual({ ok: true, userId: 'user-1' });
    expect(order).toEqual(['actor:valid-cookie', 'origin:origin', 'run:user-1']);
  });

  it('catches only DomainError in withProtectedAction and rethrows non-DomainError', async () => {
    const mapped = await withProtectedAction(
      async () => {
        throw new DomainError('conflict', '版本号冲突');
      },
      (error) => ({ ok: false as const, code: error.code, message: error.message }),
    );
    expect(mapped).toEqual({ ok: false, code: 'conflict', message: '版本号冲突' });

    mockHeaderGet.mockReturnValue('https://evil.example');
    const originMapped = await withProtectedAction(
      async () => ({ ok: true as const }),
      (error) => ({ ok: false as const, code: error.code }),
    );
    expect(originMapped).toEqual({ ok: false, code: 'forbidden' });

    mockHeaderGet.mockReturnValue('http://127.0.0.1:3000');
    const unexpected = new TypeError('db connection lost');
    await expect(
      withProtectedAction(
        async () => {
          throw unexpected;
        },
        () => ({ ok: false as const }),
      ),
    ).rejects.toBe(unexpected);
  });

  it('redirects to returned target path or fallbackPath in withProtectedForm without swallowing NEXT_REDIRECT', async () => {
    await expect(
      withProtectedForm(async () => '/projects/p1/items/i1', { fallbackPath: '/projects/p1' }),
    ).rejects.toThrow('NEXT_REDIRECT:/projects/p1/items/i1');
    expect(mockRedirect).toHaveBeenCalledWith('/projects/p1/items/i1');

    mockRedirect.mockClear();
    await expect(withProtectedForm(async () => undefined, { fallbackPath: '/projects/p1' })).rejects.toThrow(
      'NEXT_REDIRECT:/projects/p1',
    );
    expect(mockRedirect).toHaveBeenCalledWith('/projects/p1');
  });

  it('handles notFoundOnMissing, errorPath, fallbackPath?error=code, and preserves Next control flow errors', async () => {
    await expect(
      withProtectedForm(
        async () => {
          throw new DomainError('not_found');
        },
        { fallbackPath: '/projects/p1', notFoundOnMissing: true },
      ),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
    expect(mockRedirect).not.toHaveBeenCalled();

    mockNotFound.mockClear();
    mockRedirect.mockClear();
    await expect(
      withProtectedForm(
        async () => {
          throw new DomainError('invalid');
        },
        { fallbackPath: '/projects/p1', notFoundOnMissing: true },
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/projects/p1?error=invalid');
    expect(mockRedirect).toHaveBeenCalledWith('/projects/p1?error=invalid');

    mockRedirect.mockClear();
    await expect(
      withProtectedForm(
        async () => {
          throw new DomainError('conflict');
        },
        { fallbackPath: '/projects/p1?scope=backlog' },
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/projects/p1?scope=backlog&error=conflict');
    expect(mockRedirect).toHaveBeenCalledWith('/projects/p1?scope=backlog&error=conflict');

    mockRedirect.mockClear();
    await expect(
      withProtectedForm(
        async () => {
          throw new DomainError('forbidden');
        },
        { fallbackPath: '/projects/p1', errorPath: (code) => `/custom?err=${code}` },
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/custom?err=forbidden');
    expect(mockRedirect).toHaveBeenCalledWith('/custom?err=forbidden');
  });
});
