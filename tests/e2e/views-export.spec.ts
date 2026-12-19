import { expect, test } from '@playwright/test';
import { pickOption } from '../support/ui-helpers';
import { withE2eTest } from '../support/e2e-harness';
import { createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createItem } from '../../src/server/work-items/commands';
import { db } from '../../src/server/db';

test('isolates personal views, restricts team edits, falls back after deletion, and exports matching pages only', async ({
  page,
  context,
  browser,
}) => {
  await withE2eTest(
    async (web) => {
      const { actor: root, password } = web;
      const member = await createAccount(root, { login: 'member', displayName: '成员' });
      const p = await web.makeProject({ code: 'VIEWS', name: '视图管理' });
      const foreign = await web.makeProject({ code: 'OTHER', name: '另一项目' });
      await setProjectMembership(root, p.id, member.userId, 'member');
      await createItem(root, foreign.id, { title: '目标 其他项目', scope: { kind: 'backlog' } });
      const first = await createItem(root, p.id, { title: '目标 1', scope: { kind: 'backlog' } });
      await db.query(
        `insert into work_items(id,project_id,number,title,type,status_id,priority)
        select gen_random_uuid(),$1,n,'目标 '||n,'task',$2,'normal' from generate_series(2,51) n`,
        [p.id, first.statusId],
      );
      await db.query(
        `insert into work_items(id,project_id,number,title,type,status_id,priority)
        values(gen_random_uuid(),$1,52,'其他标题','task',$2,'normal')`,
        [p.id, first.statusId],
      );
      const url = `${web.url}/projects/${p.id}`;
      await web.addSessionCookie(context);
      await page.goto(url);
      const adminViewsBtn = page.getByRole('button', { name: '视图', exact: true });
      await adminViewsBtn.click();
      await expect(page.getByLabel('视图名称')).toBeVisible();
      await page.getByLabel('视图名称').fill('管理员个人');
      await page.getByRole('button', { name: '保存新视图' }).click();
      await expect(page).toHaveURL(/view=/);
      await expect(adminViewsBtn).toHaveAttribute('aria-expanded', 'false');
      const privateUrl = page.url();
      const privateViewId = new URL(privateUrl).searchParams.get('view');
      await page.getByRole('button', { name: '更多', exact: true }).click();
      const privateExportHref = (await page.getByRole('link', { name: '导出 CSV' }).getAttribute('href'))!;
      await adminViewsBtn.click();
      await page.getByLabel('视图名称', { exact: true }).fill('全组例会');
      await pickOption(page, '视图可见性', '团队视图', true);
      await page.getByRole('button', { name: '保存新视图' }).click();
      await page.waitForURL((url) => {
        const viewId = url.searchParams.get('view');
        return viewId !== null && viewId !== privateViewId;
      });
      const teamUrl = page.url();
      await expect(adminViewsBtn).toHaveAttribute('aria-expanded', 'false');
      await adminViewsBtn.click();
      await expect(page.getByRole('combobox', { name: '已保存视图', exact: true })).toHaveText('团队 · 全组例会');
      await page.getByLabel('当前视图名称').fill('全组例会更新');
      const updateResp = page.waitForResponse((res) => res.request().method() === 'POST');
      await page.getByRole('button', { name: '更新当前视图' }).click();
      await updateResp;
      await expect(adminViewsBtn).toHaveAttribute('aria-expanded', 'false');
      await expect
        .poll(async () => {
          if ((await adminViewsBtn.getAttribute('aria-expanded')) !== 'true') {
            await adminViewsBtn.click();
          }
          return (await page.getByRole('combobox', { name: '已保存视图', exact: true }).textContent())?.trim();
        })
        .toBe('团队 · 全组例会更新');
      // Updating current view without renaming still closes the popover
      await page.getByRole('button', { name: '更新当前视图' }).click();
      await expect(adminViewsBtn).toHaveAttribute('aria-expanded', 'false');
      // Opening the already selected view still closes the popover
      await adminViewsBtn.click();
      await page.getByRole('button', { name: '打开视图' }).click();
      await expect(adminViewsBtn).toHaveAttribute('aria-expanded', 'false');
      await adminViewsBtn.click();
      await pickOption(page, '已保存视图', '个人 · 管理员个人', true);
      await page.getByRole('button', { name: '打开视图' }).click();
      await page.waitForURL((url) => url.searchParams.get('view') === privateViewId);
      await expect(adminViewsBtn).toHaveAttribute('aria-expanded', 'false');
      await adminViewsBtn.click();
      await expect(page.getByRole('combobox', { name: '已保存视图', exact: true })).toHaveText('个人 · 管理员个人');
      const teamViewId = new URL(teamUrl).searchParams.get('view');
      await pickOption(page, '已保存视图', '团队 · 全组例会更新', true);
      await page.getByRole('button', { name: '打开视图' }).click();
      await page.waitForURL((url) => url.searchParams.get('view') === teamViewId);
      await expect(adminViewsBtn).toHaveAttribute('aria-expanded', 'false');
      await adminViewsBtn.click();
      await expect(page.getByRole('combobox', { name: '已保存视图', exact: true })).toHaveText('团队 · 全组例会更新');
      const other = await browser.newContext();
      try {
        const temporary = await login('member', member.credential);
        await other.addCookies([{ name: SESSION_COOKIE, value: temporary.secret, url: web.url }]);
        expect((await other.request.get(`${url}/export`)).status()).toBe(403);
        const session = await changePassword(temporary.secret, password);
        await other.addCookies([{ name: SESSION_COOKIE, value: session.secret, url: web.url }]);
        const memberPage = await other.newPage();
        await memberPage.goto(privateUrl);
        await expect(memberPage.getByRole('alert').filter({ hasText: '已删除或不可见' })).toBeVisible();
        await memberPage.getByRole('button', { name: '视图', exact: true }).click();
        await memberPage.getByRole('combobox', { name: '已保存视图', exact: true }).click();
        await expect(memberPage.getByRole('option', { name: '个人 · 管理员个人' })).toHaveCount(0);
        await memberPage.keyboard.press('Escape');
        const privateExport = await other.request.get(new URL(privateExportHref, web.url).href);
        expect(privateExport.status()).toBe(404);
        expect(await privateExport.json()).toEqual({ error: 'not_found' });
        await memberPage.goto(teamUrl);
        await memberPage.getByRole('button', { name: '视图', exact: true }).click();
        await expect(memberPage.getByRole('combobox', { name: '已保存视图', exact: true })).toHaveText(
          '团队 · 全组例会更新',
        );
        await expect(memberPage.getByLabel('视图可见性')).toHaveCount(0);
        await expect(memberPage.getByRole('button', { name: '保存新视图', exact: true })).toBeVisible();
        await expect(memberPage.getByRole('button', { name: '更新当前视图' })).toHaveCount(0);
        await expect(memberPage.getByRole('button', { name: '删除当前视图' })).toHaveCount(0);
        await memberPage.getByRole('button', { name: '更多', exact: true }).click();
        const staleHref = (await memberPage.getByRole('link', { name: '导出 CSV' }).getAttribute('href'))!;
        const staleUrl = new URL(staleHref, web.url).href;
        expect((await other.request.get(staleUrl)).status()).toBe(200);
        await page.getByRole('button', { name: '删除当前视图' }).click();
        await expect(page.getByRole('alert').filter({ hasText: '已删除或不可见' })).toBeVisible();
        const deletedExport = await other.request.get(staleUrl);
        expect(deletedExport.status()).toBe(404);
        expect(await deletedExport.json()).toEqual({ error: 'not_found' });
        await memberPage.goto(url);
        await memberPage.getByLabel('搜索标题或编号').fill('目标');
        await memberPage.getByRole('button', { name: '搜索', exact: true }).click();
        await expect(memberPage).toHaveURL(/q=/);
        await expect(memberPage.getByRole('link', { name: '下一页' })).toBeVisible();
        await expect(memberPage.getByRole('link', { name: '目标 51', exact: true })).toHaveCount(0);
        const firstPage = memberPage.url();
        await memberPage.getByRole('link', { name: '下一页' }).click();
        const lastItem = memberPage.getByRole('link', { name: '目标 51', exact: true });
        await expect(lastItem).toBeVisible();
        const urlBeforeDraft = memberPage.url();
        const filterTrigger = memberPage.getByRole('button', { name: /^筛选/ });
        await filterTrigger.click();
        await memberPage.getByRole('checkbox', { name: '缺陷', exact: true }).check();
        await expect(memberPage.getByRole('checkbox', { name: '缺陷', exact: true })).toBeChecked();
        await memberPage.keyboard.press('Escape');
        expect(memberPage.url()).toBe(urlBeforeDraft);
        await expect(filterTrigger).toHaveAccessibleName('筛选');
        await expect(filterTrigger.locator('.ws-popover-badge')).toHaveCount(0);
        const closePopover = async (name: string) => {
          const dialog = memberPage.getByRole('dialog');
          const firstFrame = await dialog.evaluateHandle((popup) => ({
            result: new Promise<{ hidden: boolean; hitPopover: boolean; hitTag: string | null }>((resolve) => {
              popup.addEventListener(
                'click',
                () => {
                  const box = popup.getBoundingClientRect();
                  requestAnimationFrame(() => {
                    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
                    const hidden = !popup.checkVisibility({ opacityProperty: true, visibilityProperty: true });
                    resolve({
                      hidden,
                      hitPopover: Boolean(hit?.closest('[data-slot="popover-content"]')),
                      hitTag: hit?.tagName ?? null,
                    });
                  });
                },
                { capture: true, once: true },
              );
            }),
          }));
          try {
            await dialog.getByRole('button', { name, exact: true }).click();
            expect(await firstFrame.evaluate((frame) => frame.result)).toEqual({
              hidden: true,
              hitPopover: false,
              hitTag: expect.any(String),
            });
          } finally {
            await firstFrame.dispose();
          }
          await expect(dialog).toBeHidden();
        };
        await filterTrigger.click();
        await expect(memberPage.getByRole('checkbox', { name: '缺陷', exact: true })).not.toBeChecked();
        await memberPage.keyboard.press('Escape');
        await expect(memberPage.getByRole('dialog')).toBeHidden();
        await filterTrigger.click();
        await memberPage.getByRole('checkbox', { name: '缺陷', exact: true }).check();
        await closePopover('清空');
        await memberPage.getByRole('button', { name: /^分组/ }).click();
        await memberPage.getByLabel('第 1 级分组').selectOption('status');
        await closePopover('清空');
        await memberPage.getByRole('button', { name: /^排序/ }).click();
        await memberPage.getByRole('button', { name: '升序', exact: true }).click();
        await closePopover('重置');
        await expect(memberPage).toHaveURL(urlBeforeDraft);
        await expect(lastItem).toBeVisible();
        await memberPage.goto(firstPage);
        await memberPage.getByRole('button', { name: '视图', exact: true }).click();
        await memberPage.getByLabel('视图名称', { exact: true }).fill('成员搜索视图');
        await memberPage.getByRole('button', { name: '保存新视图' }).click();
        await expect(memberPage).toHaveURL(/view=/);
        await expect(memberPage.getByRole('link', { name: '目标 1', exact: true })).toBeVisible();
        await memberPage.getByRole('button', { name: '更多', exact: true }).click();
        const href = await memberPage.getByRole('link', { name: '导出 CSV' }).getAttribute('href');
        const response = await other.request.get(new URL(href!, web.url).href);
        expect(response.ok()).toBe(true);
        const csv = await response.text();
        expect(csv).toContain('目标 51');
        expect(csv).not.toMatch(/其他项目|其他标题/);
      } finally {
        await other.close();
      }
    },
    { displayName: '管理员', password: 'View browser password 2026!' },
  );
});
