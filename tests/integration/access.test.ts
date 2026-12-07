import { afterEach, beforeEach, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';

let cleanup: () => Promise<void>;
let accounts: typeof import('../../src/server/accounts/admin');
let auth: typeof import('../../src/server/accounts/auth');
let projects: typeof import('../../src/server/projects/access');
const password = 'Test-only password 2026!';

beforeEach(async () => {
  cleanup = await withTestDatabase();
  accounts = await import('../../src/server/accounts/admin');
  auth = await import('../../src/server/accounts/auth');
  projects = await import('../../src/server/projects/access');
  root = undefined;
});
afterEach(async () => {
  await cleanup?.();
});

async function member(root: Awaited<ReturnType<typeof auth.requireBusinessActor>>, login: string) {
  const { credential, userId } = await accounts.createAccount(root, {
    login,
    displayName: `展示名 ${login}`,
    email: `${login}@example.test`,
  });
  const temporary = await auth.login(login, credential);
  const session = await auth.changePassword(temporary.secret, password);
  return { userId, secret: session.secret, actor: await auth.requireBusinessActor(session.secret) };
}

let root: Awaited<ReturnType<typeof auth.requireBusinessActor>> | undefined;
async function workspace() {
  if (!root) {
    await accounts.bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password });
    root = await auth.requireBusinessActor((await auth.login('root', password)).secret);
  }
  return root;
}

test('reset_and_disable_revoke_sessions', async () => {
  const admin = await workspace();
  const first = await member(admin, 'first');
  const { credential } = await accounts.resetAccount(admin, first.userId);
  expect(await auth.authenticate(first.secret)).toBeNull();
  const temp = await auth.login('first', credential);
  expect(await auth.authenticate(temp.secret)).toEqual({ userId: first.userId, mustChangePassword: true });
  await expect(auth.login('first', credential)).rejects.toMatchObject({ code: 'unauthenticated' });
  const normal = await auth.changePassword(temp.secret, password);
  expect(await auth.authenticate(temp.secret)).toBeNull();
  await accounts.disableAccount(admin, first.userId);
  expect(await auth.authenticate(normal.secret)).toBeNull();
});

test('workspace_admin_can_replace_project_admin_but_cannot_read_items', async () => {
  const admin = await workspace();
  const old = await member(admin, 'project-old');
  const next = await member(admin, 'project-next');
  const project = await projects.createProject(admin, { code: 'ONE', name: '项目一', adminUserId: old.userId });
  expect(await projects.listVisibleProjects(admin)).toEqual([]);
  await expect(projects.requireProject(admin, project.id, 'read')).rejects.toMatchObject({ code: 'not_found' });
  expect(await accounts.listWorkspaceProjects(admin)).toContainEqual({
    ...project,
    administrators: [{ id: old.userId, displayName: '展示名 project-old' }],
  });
  await expect(accounts.disableAccount(admin, old.userId)).rejects.toMatchObject({ code: 'conflict' });
  await accounts.supplementProjectAdmin(admin, project.id, next.userId);
  await accounts.disableAccount(admin, old.userId);
  await expect(projects.requireProject(next.actor, project.id, 'admin')).resolves.toBeUndefined();
  await expect(projects.requireProject(admin, project.id, 'read')).rejects.toMatchObject({ code: 'not_found' });
});

test('concurrent_removals_preserve_last_admin', async () => {
  const admin = await workspace();
  const a = await member(admin, 'project-a');
  const b = await member(admin, 'project-b');
  const project = await projects.createProject(admin, { code: 'TWO', name: '项目二', adminUserId: a.userId });
  await accounts.supplementProjectAdmin(admin, project.id, b.userId);
  const results = await Promise.allSettled([
    accounts.setProjectMembership(a.actor, project.id, a.userId, 'member'),
    accounts.setProjectMembership(b.actor, project.id, b.userId, null),
  ]);
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  expect((await accounts.listWorkspaceProjects(admin)).find((p) => p.id === project.id)?.administrators).toHaveLength(
    1,
  );
  await accounts.setWorkspaceAdmin(admin, a.userId, true);
  const workspaceResults = await Promise.allSettled([
    accounts.setWorkspaceAdmin(admin, admin.kind === 'user' ? admin.userId : '', false),
    accounts.setWorkspaceAdmin(a.actor, a.userId, false),
  ]);
  expect(workspaceResults.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
});

test('temporary_session_cannot_call_business_entrypoints_directly', async () => {
  const administrator = await workspace();
  const { credential } = await accounts.createAccount(administrator, { login: 'temporary', displayName: '临时成员' });
  const temp = await auth.login('temporary', credential);
  await expect(auth.requireBusinessActor(temp.secret)).rejects.toMatchObject({ code: 'forbidden' });
  await auth.logout(temp.secret);
  expect(await auth.authenticate(temp.secret)).toBeNull();
});

test('pending_or_expired_invites_do_not_satisfy_admin_handoff', async () => {
  const admin = await workspace();
  const pending = await accounts.createAccount(admin, { login: 'pending', displayName: '未激活' });
  const p = await projects.createProject(admin, { code: 'READY', name: '访问保护', adminUserId: admin.userId });
  await expect(
    projects.createProject(admin, { code: 'PENDING', name: '无有效管理员', adminUserId: pending.userId }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await accounts.setWorkspaceAdmin(admin, pending.userId, true);
  await accounts.supplementProjectAdmin(admin, p.id, pending.userId);
  await expect(accounts.setWorkspaceAdmin(admin, admin.userId, false)).rejects.toMatchObject({ code: 'conflict' });
  const { db } = await import('../../src/server/db');
  await db.query("update accounts set temp_expires=clock_timestamp()-interval '1 second' where id=$1", [
    pending.userId,
  ]);
  await expect(accounts.setProjectMembership(admin, p.id, admin.userId, null)).rejects.toMatchObject({
    code: 'conflict',
  });
  await expect(accounts.disableAccount(admin, admin.userId)).rejects.toMatchObject({ code: 'conflict' });
  await expect(projects.requireProject(admin, p.id, 'admin')).resolves.toBeUndefined();
  const { credential } = await accounts.resetAccount(admin, pending.userId);
  const session = await auth.changePassword((await auth.login('pending', credential)).secret, password);
  const successor = await auth.requireBusinessActor(session.secret);
  await accounts.setWorkspaceAdmin(admin, admin.userId, false);
  await accounts.setProjectMembership(admin, p.id, admin.userId, null);
  await expect(projects.requireProject(successor, p.id, 'admin')).resolves.toBeUndefined();
});

test('reset_preserves_the_last_usable_admin_and_their_session', async () => {
  const admin = await workspace();
  const projectAdmin = await member(admin, 'project-owner');
  const replacement = await member(admin, 'replacement');
  const p = await projects.createProject(admin, { code: 'RESET', name: '重置保护', adminUserId: projectAdmin.userId });
  await expect(accounts.resetAccount(admin, admin.userId)).rejects.toMatchObject({ code: 'conflict' });
  await expect(accounts.resetAccount(admin, projectAdmin.userId)).rejects.toMatchObject({ code: 'conflict' });
  expect(await auth.authenticate(projectAdmin.secret)).toMatchObject({ mustChangePassword: false });
  await accounts.supplementProjectAdmin(admin, p.id, replacement.userId);
  await expect(accounts.resetAccount(admin, projectAdmin.userId)).resolves.toHaveProperty('credential');
  expect(await auth.authenticate(projectAdmin.secret)).toBeNull();
});

test('session_cookie_uses_configured_transport', () => {
  expect(auth.sessionCookieOptions('https://kanban.example.test', 'production')).toMatchObject({
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: true,
  });
  expect(auth.sessionCookieOptions('http://127.0.0.1:3030', 'test').secure).toBe(false);
  expect(() => auth.sessionCookieOptions('http://kanban.example.test', 'development')).toThrow();
  expect(() => auth.sessionCookieOptions('http://127.0.0.1:3030', 'production')).toThrow();
  expect(auth.sessionCookieOptions('http://10.65.77.123:3000', 'production', false, true)).toEqual({
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: false,
  });
  expect(auth.sessionCookieOptions('http://127.0.0.1:3030', 'production', false, true).secure).toBe(false);
  expect(() => auth.sessionCookieOptions('http://kanban.example.test', 'production', false, true)).toThrow();
  expect(() => auth.sessionCookieOptions('http://8.8.8.8:3000', 'production', false, true)).toThrow();
});
