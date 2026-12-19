import { test, expect, type Locator } from '@playwright/test';
import { desktopViewports } from './evidence-routes';
import { createItem } from '../../src/server/work-items/commands';
import { createE2eContext, type E2eContext } from '../support/e2e-harness';

let e2e: E2eContext;

test.beforeAll(async () => {
  e2e = await createE2eContext({ login: 'owner', displayName: 'Owner', password: 'Locale regression 2026!' });
});

test.afterAll(async () => {
  await e2e?.close();
});

test('语言切换跨页面生效，错误、默认状态和导出跟随语言', async ({ page, context }) => {
  const project = await e2e.makeProject({ name: '中文项目', code: 'LANG' });
  await page.goto(`${e2e.url}/login`);
  await page.getByRole('button', { name: 'Switch to English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.reload();
  await page.locator('[name=login]').fill('unknown');
  await page.locator('[name=password]').fill('incorrect password');
  await page.locator('button[type=submit]').click();
  await expect(page.locator('form').getByRole('alert')).toContainText('Sign-in failed');
  await e2e.addSessionCookie(context);
  const path = `${e2e.url}/projects/${project.id}`;
  await page.goto(`${path}?tab=board&scope=backlog`);
  await expect(page.getByText('To Do', { exact: true }).first()).toBeVisible();
  await expect(page.locator('body')).toContainText('中文项目');
  const csv = await context.request.get(`${path}/export?scope=backlog`);
  expect(await csv.text()).toContain('"Title"');
  await page.getByRole('button', { name: '切换到简体中文' }).click();
  await expect(page.getByText('未开始', { exact: true }).first()).toBeVisible();
});

test('英文桌面工具栏按组换行，详情抽屉的关联搜索不溢出', async ({ page, context }) => {
  const project = await e2e.makeProject({ name: 'Layout review', code: 'LAY' });
  const item = await createItem(e2e.actor, project.id, { title: 'Review release notes', scope: { kind: 'backlog' } });
  await e2e.addSessionCookie(context);
  await context.addCookies([{ name: 'kanban_locale', value: 'en', url: e2e.url }]);
  for (const view of desktopViewports) {
    await page.setViewportSize(view);
    await page.goto(`${e2e.url}/projects/${project.id}?scope=backlog`);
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
});
