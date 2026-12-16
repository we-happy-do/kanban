import { afterAll, beforeAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import {
  bootstrapAdmin,
  createAccount,
  setProjectMembership,
  supplementProjectAdmin,
} from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { createProject, requireProject } from '../../src/server/projects/access';
import { db } from '../../src/server/db';

let clean: () => Promise<void>;
beforeAll(async () => {
  clean = await withTestDatabase();
});
afterAll(async () => {
  await clean?.();
});

test('project_can_rotate_named_tokens_without_showing_secret_again', async () => {
  const { issueToken, listTokens, revokeToken, authenticateToken } =
    await import('../../src/server/integrations/tokens');
  const old = {
    kind: 'user' as const,
    ...(await bootstrapAdmin({ login: 'root', displayName: '旧管理员', password: 'Test token admin password!' })),
  };
  const { userId, credential } = await createAccount(old, { login: 'next', displayName: '新管理员' });
  await changePassword((await login('next', credential)).secret, 'Second admin test password!');
  const next = { kind: 'user' as const, userId };
  const p = await createProject(old, { code: 'TOKEN', name: '令牌', adminUserId: old.userId });
  const dates = { expiresAt: new Date(Date.now() + 86_400_000).toISOString() };
  const a = await issueToken(old, p.id, { name: '周报', ...dates });
  await supplementProjectAdmin(old, p.id, userId);
  await setProjectMembership(next, p.id, old.userId, null);
  const actor = await authenticateToken(a.secret);
  expect(actor).toEqual({ kind: 'token', tokenId: a.id, projectId: p.id, allowComments: false, scope: 'read_only' });
  await expect(requireProject(actor!, p.id, 'write')).rejects.toMatchObject({ code: 'forbidden' });
  const b = await issueToken(next, p.id, { name: '周报', ...dates, allowComments: true });
  expect(await authenticateToken(b.secret)).toEqual({
    kind: 'token',
    tokenId: b.id,
    projectId: p.id,
    allowComments: true,
    scope: 'read_only',
  });
  const metadata = await listTokens(next, p.id);
  expect(Object.fromEntries(metadata.map((row) => [row.id, row.allowComments]))).toEqual({
    [a.id]: false,
    [b.id]: true,
  });
  expect(JSON.stringify(metadata)).not.toMatch(new RegExp(`${a.secret}|${b.secret}|digest`));
  await expect(revokeToken(old, p.id, a.id)).rejects.toMatchObject({ code: 'not_found' });
  await revokeToken(next, p.id, a.id);
  expect(await authenticateToken(a.secret)).toBeNull();
  await db.query(
    "update project_tokens set created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 second' where id=$1",
    [b.id],
  );
  expect(await authenticateToken(b.secret)).toBeNull();
});
