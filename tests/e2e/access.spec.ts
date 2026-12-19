import { wideDesktop } from './evidence-routes';
import { expect, test } from '@playwright/test';
import { createE2eContext, expectNoPageOverflow, type E2eContext } from '../support/e2e-harness';
import { listProjectMembers } from '../../src/server/projects/access';
import { supplementProjectAdmin } from '../../src/server/accounts/admin';
import { db } from '../../src/server/db';

test.describe.serial('access, auth guard, and landing', () => {
  let ctx: E2eContext;

  test.beforeAll(async () => {
    ctx = await createE2eContext({
      displayName: '初始管理员',
      password: 'Browser admin test 2026!',
    });
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('adding an existing account does not demote a project administrator', async ({ page, context }) => {
    const teammate = await ctx.createReadyUser('teammate', '共同管理员');
    const p = await ctx.makeProject({ code: 'ROLES', name: '成员维护' });
    await supplementProjectAdmin(ctx.actor, p.id, teammate.userId);
    await ctx.addSessionCookie(context);
    await page.goto(`${ctx.url}/projects/${p.id}/settings`);
    await page.getByRole('textbox', { name: '成员登录名' }).fill('teammate');
    const posted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/settings'));
    await page.getByRole('button', { name: '添加成员' }).click();
    await posted;
    await expect
      .poll(async () => (await listProjectMembers(ctx.actor, p.id)).find((row) => row.id === teammate.userId)?.role)
      .toBe('admin');
    const teammateRow = page.getByRole('listitem').filter({ hasText: '共同管理员 · 项目管理员' });
    await expect(teammateRow.getByRole('button', { name: '改为普通成员' })).toBeVisible();
  });

  test('issues a temporary credential, blocks business actions, and allows password change over loopback HTTP', async ({
    page,
    context,
  }) => {
    const { url } = ctx;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${url}/login`);
    await page.getByLabel('登录名').fill('root');
    await page.getByLabel('密码或临时凭据').fill(ctx.password);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page).toHaveURL(new URL('/my-tasks', page.url()).href);
    await expect(page.getByRole('heading', { name: '我的工作台' })).toBeVisible();
    await page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '工作区管理' }).click();
    await expect(page).toHaveURL(`${url}/admin`);
    await expect(page.getByRole('heading', { name: '工作区管理' })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^账户/ })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: '新建账户' }).click();
    const createAccountDialog = page.getByRole('dialog', { name: '新建账户' });
    await expect(createAccountDialog).toBeVisible();
    await createAccountDialog.getByLabel('新账户登录名').fill('new-user');
    await createAccountDialog.getByLabel('展示名', { exact: true }).fill('新成员');
    await createAccountDialog.getByRole('button', { name: '发放临时凭据' }).click();
    const credential = createAccountDialog.getByTestId('temporary-credential');
    await expect(credential).not.toBeEmpty();
    const secret = (await credential.textContent())!;
    await createAccountDialog.getByRole('button', { name: '关闭弹窗' }).click();
    await expect(createAccountDialog).toBeHidden();
    const adminTab = await context.newPage();
    await adminTab.goto(`${url}/admin`);
    await expect(adminTab.getByRole('heading', { name: '工作区管理' })).toBeVisible();
    await adminTab.getByRole('button', { name: '新建账户' }).click();
    const adminCreateDialog = adminTab.getByRole('dialog', { name: '新建账户' });
    await expect(adminCreateDialog).toBeVisible();
    await expect(adminCreateDialog.getByTestId('temporary-credential')).toHaveCount(0);
    await page.getByRole('button', { name: '账户菜单' }).click();
    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page).toHaveURL(`${url}/login`);
    await page.goto(`${url}/login`);
    await page.getByLabel('登录名').fill('new-user');
    await page.getByLabel('密码或临时凭据').fill(secret);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page).toHaveURL(`${url}/change-password`);
    await expect(page.getByRole('navigation', { name: '工作区导航' })).toHaveCount(0);
    await expect(page.locator('.ws-page')).toBeVisible();
    await expect(page.locator('.app-auth-card')).toBeVisible();
    await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
    await page.setViewportSize(wideDesktop);
    await expectNoPageOverflow(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    expect((await context.cookies(url)).find((cookie) => cookie.name === 'kanban_session')).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
      path: '/',
    });
    await page.goto(`${url}/admin`);
    await expect(page).toHaveURL(`${url}/change-password`);
    await adminCreateDialog.getByLabel('新账户登录名').fill('must-not-create');
    await adminCreateDialog.getByLabel('展示名', { exact: true }).fill('不得创建');
    await adminCreateDialog.getByRole('button', { name: '发放临时凭据' }).click();
    await expect(adminTab).toHaveURL(`${url}/change-password`);
    expect((await db.query('select id from accounts where login = $1', ['must-not-create'])).rowCount).toBe(0);
    await page.getByLabel('新密码').fill('Browser member password 2026!');
    await page.getByRole('button', { name: '保存密码' }).click();
    await expect(page).toHaveURL(new URL('/my-tasks', page.url()).href);
    await expect(page.getByRole('heading', { name: '我的工作台' })).toBeVisible();
  });

  test('unauthenticated root redirects to /login; admin/member land on /my-tasks, deep links preserve URL, and /projects enforces role & empty state', async ({
    page,
    browser,
  }) => {
    const project = await ctx.makeProject({ code: 'LAND', name: '默认落点验证' });
    await ctx.createReadyUser('member', '普通成员', { projectId: project.id, role: 'member' });
    const emptyUser = await ctx.createReadyUser('empty_member', '无项目成员');

    const { url } = ctx;
    const projectUrl = `${url}/projects/${project.id}`;
    await page.setViewportSize({ width: 1280, height: 800 });

    // Unauthenticated root redirects to /login
    await page.goto(url);
    await expect(page).toHaveURL(`${url}/login`);

    for (const loginName of ['root', 'member']) {
      await page.goto(`${url}/login`);
      await page.getByLabel('登录名').fill(loginName);
      await page.getByLabel('密码或临时凭据').fill(ctx.password);
      await page.getByRole('button', { name: '登录', exact: true }).click();
      await expect(page).toHaveURL(new URL('/my-tasks', page.url()).href);
      await expect(page.getByRole('heading', { name: '我的工作台' })).toBeVisible();

      await page.goto(url);
      await expect(page).toHaveURL(new URL('/my-tasks', page.url()).href);

      await page.goto(`${url}/login`);
      await expect(page).toHaveURL(new URL('/my-tasks', page.url()).href);

      await page.goto(`${url}/change-password`);
      await expect(page).toHaveURL(new URL('/my-tasks', page.url()).href);

      await page.goto(`${url}/projects`);
      await expect(page.locator('.ws-page')).toBeVisible();
      await expect(page.locator('.app-topbar')).toBeVisible();
      await expect(page.locator(`.projects-grid a[href="/projects/${project.id}"]`)).toContainText('默认落点验证');
      if (loginName === 'root') {
        await expect(page.getByRole('link', { name: '工作区管理', exact: true })).toBeVisible();
      } else {
        await expect(page.getByRole('link', { name: '工作区管理', exact: true })).toHaveCount(0);
      }
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      await page.setViewportSize({ width: 1280, height: 800 });

      await page.goto(projectUrl);
      await expect(page).toHaveURL(projectUrl);
      await expect(page.getByRole('heading', { name: '默认落点验证' })).toBeVisible();

      await page.getByRole('button', { name: '账户菜单' }).click();
      await page.getByRole('button', { name: '退出登录' }).click();
      await expect(page).toHaveURL(`${url}/login`);
    }

    // Zero-project member sees empty state on /projects without 1920px overflow
    const emptyCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addSessionCookie(emptyCtx, emptyUser.secret);
      const emptyPage = await emptyCtx.newPage();
      await emptyPage.goto(`${url}/projects`);
      await expect(emptyPage.locator('.app-topbar')).toBeVisible();
      await expect(emptyPage.getByText('暂无项目。请联系管理员。')).toBeVisible();
      await emptyPage.setViewportSize(wideDesktop);
      await expectNoPageOverflow(emptyPage);
    } finally {
      await emptyCtx.close();
    }
  });
});
