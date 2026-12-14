import { test, expect, type Locator } from '@playwright/test';
import { desktopViewports } from './evidence-routes';
import { createItem } from '../../src/server/work-items/commands';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';

test('语言切换跨页面生效，错误、默认状态和导出跟随语言', async ({ page, context }) => {
  const cleanup = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Locale regression 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'owner', displayName: 'Owner', password })),
    };
    const project = await createProject(actor, { name: '中文项目', code: 'LANG', adminUserId: actor.userId });
    web = await startTestWeb();
    await page.goto(web.url + '/login');
    await page.getByRole('button', { name: 'Switch to English' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.reload();
    await page.locator('[name=login]').fill('unknown');
    await page.locator('[name=password]').fill('incorrect password');
    await page.locator('button[type=submit]').click();
    await expect(page.locator('form').getByRole('alert')).toContainText('Sign-in failed');
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('owner', password)).secret, url: web.url }]);
    const path = web.url + '/projects/' + project.id;
    await page.goto(path + '?tab=board&scope=backlog');
    await expect(page.getByText('To Do', { exact: true }).first()).toBeVisible();
    await expect(page.locator('body')).toContainText('中文项目');
    const csv = await context.request.get(path + '/export?scope=backlog');
    expect(await csv.text()).toContain('"Title"');
    await page.getByRole('button', { name: '切换到简体中文' }).click();
    await expect(page.getByText('未开始', { exact: true }).first()).toBeVisible();
  } finally {
    try {
      await web?.close();
    } finally {
      await cleanup();
    }
  }
});

test('英文桌面工具栏按组换行，详情抽屉的关联搜索不溢出', async ({ page, context }) => {
  const cleanup = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Layout regression 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'owner', displayName: 'Owner', password })),
    };
    const project = await createProject(actor, { name: 'Layout review', code: 'LAY', adminUserId: actor.userId });
    const item = await createItem(actor, project.id, { title: 'Review release notes', scope: { kind: 'backlog' } });
    web = await startTestWeb();
    await context.addCookies([
      { name: SESSION_COOKIE, value: (await login('owner', password)).secret, url: web.url },
      { name: 'kanban_locale', value: 'en', url: web.url },
    ]);
    for (const view of desktopViewports) {
      await page.setViewportSize(view);
      await page.goto(web.url + '/projects/' + project.id + '?scope=backlog');
      const toolbar = page.getByRole('toolbar', { name: 'Table toolbar' });
      const create = toolbar.getByRole('button', { name: 'New Item' });
      await expect(create).toBeVisible();
      const peer = toolbar.getByRole('button', { name: view.width === 1920 ? 'Views' : 'Filter', exact: true });
      const buttonTop = async (button: Locator) => button.evaluate((el) => el.getBoundingClientRect().top);
      await expect.poll(async () => Math.abs((await buttonTop(create)) - (await buttonTop(peer)))).toBeLessThan(6);
      await page.getByRole('link', { name: item.title, exact: true }).click();
      await page.getByRole('tab', { name: /Subtasks & links/ }).click();
      await page.getByRole('button', { name: '+ Add link' }).click();
      const search = page.getByLabel('Search work items to link');
      await expect(search).toBeVisible();
      await expect
        .poll(() =>
          search.evaluate((input) => {
            const form = input.closest('form')!;
            return form.scrollWidth - form.clientWidth;
          }),
        )
        .toBeLessThanOrEqual(1);
    }
  } finally {
    try {
      await web?.close();
    } finally {
      await cleanup();
    }
  }
});
