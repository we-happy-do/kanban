import { expect, test } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { createProject, listProjectMembers } from '../../src/server/projects/access';
import { createAccount, supplementProjectAdmin } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';

test('adding an existing account does not demote a project administrator', async ({ page, context }) => {
  const cleanup = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Browser admin test 2026!';
    const { bootstrapAdmin } = await import('../../src/server/accounts/admin');
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '初始管理员', password })),
    };
    const teammate = await createAccount(actor, { login: 'teammate', displayName: '共同管理员' });
    await changePassword((await login('teammate', teammate.credential)).secret, password);
    const p = await createProject(actor, { code: 'ROLES', name: '成员维护', adminUserId: actor.userId });
    await supplementProjectAdmin(actor, p.id, teammate.userId);
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${p.id}/settings`);
    await page.getByRole('textbox', { name: '成员登录名' }).fill('teammate');
    const posted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/settings'));
    await page.getByRole('button', { name: '添加成员' }).click();
    await posted;
    await expect
      .poll(async () => (await listProjectMembers(actor, p.id)).find((row) => row.id === teammate.userId)?.role)
      .toBe('admin');
    const teammateRow = page.getByRole('listitem').filter({ hasText: '共同管理员 · 项目管理员' });
    await expect(teammateRow.getByRole('button', { name: '改为普通成员' })).toBeVisible();
  } finally {
    try {
      await web?.close();
    } finally {
      await cleanup();
    }
  }
});

test('issues a temporary credential, blocks business actions, and allows password change over loopback HTTP', async ({
  page,
  context,
}) => {
  const cleanup = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const { bootstrapAdmin } = await import('../../src/server/accounts/admin');
    await bootstrapAdmin({ login: 'root', displayName: '初始管理员', password: 'Browser admin test 2026!' });
    web = await startTestWeb();
    const { url } = web;
    await page.goto(`${url}/login`);
    await page.getByLabel('登录名').fill('root');
    await page.getByLabel('密码或临时凭据').fill('Browser admin test 2026!');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.getByRole('heading', { name: '工作区管理' })).toBeVisible();
    await page.getByLabel('新账户登录名').fill('new-user');
    await page.getByLabel('展示名', { exact: true }).fill('新成员');
    await page.getByRole('button', { name: '发放临时凭据' }).click();
    const credential = page.getByTestId('temporary-credential');
    await expect(credential).not.toBeEmpty();
    const secret = (await credential.textContent())!;
    const adminTab = await context.newPage();
    await adminTab.goto(`${url}/admin`);
    await expect(adminTab.getByRole('heading', { name: '工作区管理' })).toBeVisible();
    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page).toHaveURL(`${url}/login`);
    await page.goto(`${url}/login`);
    await page.getByLabel('登录名').fill('new-user');
    await page.getByLabel('密码或临时凭据').fill(secret);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page).toHaveURL(`${url}/change-password`);
    expect((await context.cookies(url)).find((cookie) => cookie.name === 'kanban_session')).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
      path: '/',
    });
    await page.goto(`${url}/admin`);
    await expect(page).toHaveURL(`${url}/change-password`);
    await adminTab.getByLabel('新账户登录名').fill('must-not-create');
    await adminTab.getByLabel('展示名', { exact: true }).fill('不得创建');
    await adminTab.getByRole('button', { name: '发放临时凭据' }).click();
    await expect(adminTab).toHaveURL(`${url}/change-password`);
    const { db } = await import('../../src/server/db');
    expect((await db.query('select id from accounts where login = $1', ['must-not-create'])).rowCount).toBe(0);
    await page.getByLabel('新密码').fill('Browser member password 2026!');
    await page.getByRole('button', { name: '保存密码' }).click();
    await expect(page).toHaveURL(`${url}/projects`);
  } finally {
    try {
      await web?.close();
    } finally {
      await cleanup();
    }
  }
});
