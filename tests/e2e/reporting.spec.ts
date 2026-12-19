import { desktopViewports } from './evidence-routes';
import { expect, test } from '@playwright/test';
import { withE2eTest, expectNoPageOverflow } from '../support/e2e-harness';
import { createItem } from '../../src/server/work-items/commands';
import { setIterationArchived } from '../../src/server/work-items/settings';

test('member count drills into the same items; backlog has changes but no member report', async ({ page, context }) => {
  await withE2eTest(
    async (ctx) => {
      const { actor } = ctx;
      const p = await ctx.makeProject({ code: 'REPORT', name: '项目报表' });
      const member = await ctx.createReadyUser('member', '普通成员', { projectId: p.id, role: 'member' });
      const i = await ctx.makeSprint(p.id, { name: '报表迭代', startsOn: '2026-10-01', endsOn: '2026-10-10' });
      const archivedIter = await ctx.makeSprint(p.id, {
        name: '归档迭代',
        startsOn: '2026-09-01',
        endsOn: '2026-09-10',
      });
      await setIterationArchived(actor, p.id, archivedIter.id, true);
      const scope = { kind: 'iteration' as const, iterationId: i.id };
      const done = (await ctx.getStatuses(p.id))[2];
      await createItem(actor, p.id, { title: '成员已完成任务', scope, assigneeId: actor.userId, statusId: done.id });
      await createItem(actor, p.id, {
        title: '成员未完成任务_超长变更事件标题用于验收桌面双视口下局部表格横向滚动且页面不溢出',
        scope,
        assigneeId: actor.userId,
      });
      await createItem(actor, p.id, { title: '待办池新建', scope: { kind: 'backlog' } });
      await ctx.addSessionCookie(context);

      // 1. Verify shared header across all 4 tabs in iteration scope
      const header = page.locator('header.ws-header');
      const viewNav = page.getByRole('navigation', { name: '项目视图' });

      await page.goto(`${ctx.url}/projects/${p.id}?scope=${i.id}`);
      await expect(header).toBeVisible();
      await expect(header.getByRole('heading', { level: 1 })).toContainText('项目报表');
      await expect(header.getByRole('heading', { level: 1 })).toContainText('REPORT');
      await expect(header).toContainText('2026-10-01 ~ 2026-10-10');
      await expect(header.locator('.ws-badge-archived')).toHaveCount(0);
      await expect(header.getByRole('link', { name: '项目设置' })).toBeVisible();
      await expect(viewNav.getByRole('link', { name: '表格' })).toHaveAttribute('aria-current', 'page');

      // Switch to board tab
      await viewNav.getByRole('link', { name: '看板' }).click();
      await expect(header).toBeVisible();
      await expect(header).toContainText('2026-10-01 ~ 2026-10-10');
      await expect(viewNav.getByRole('link', { name: '看板' })).toHaveAttribute('aria-current', 'page');

      // Switch to stats tab and verify existing drill-down assertions
      await viewNav.getByRole('link', { name: '成员统计' }).click();
      await expect(header).toBeVisible();
      await expect(header).toContainText('2026-10-01 ~ 2026-10-10');
      await expect(viewNav.getByRole('link', { name: '成员统计' })).toHaveAttribute('aria-current', 'page');
      const row = page
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: '统计负责人', exact: true }) });
      await expect(row).toContainText('50%');
      await row.locator('a[href*="filter=completed"]').click();
      await expect(page.getByRole('link', { name: /成员已完成任务/ })).toBeVisible();
      await expect(page.getByRole('link', { name: /成员未完成任务/ })).toHaveCount(0);

      // Switch to changes tab and verify filter region, timezone, presets, invalid range, long event & empty state
      await viewNav.getByRole('link', { name: '变更记录' }).click();
      await expect(header).toBeVisible();
      await expect(header).toContainText('2026-10-01 ~ 2026-10-10');
      await expect(viewNav.getByRole('link', { name: '变更记录' })).toHaveAttribute('aria-current', 'page');
      await expect(
        page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '团队人力' }),
      ).toBeVisible();
      const changesFilterRegion = page.getByRole('region', { name: '报表筛选' });
      await expect(changesFilterRegion).toBeVisible();
      await expect(changesFilterRegion).toContainText('本地时区');
      await expect(changesFilterRegion.getByRole('button', { name: '今天', exact: true })).toBeVisible();
      await expect(changesFilterRegion.getByRole('button', { name: '近 7 天', exact: true })).toBeVisible();
      await expect(changesFilterRegion.getByRole('button', { name: '本周', exact: true })).toBeVisible();
      await expect(changesFilterRegion.getByRole('button', { name: '当前迭代', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: /超长变更事件标题/ })).toBeVisible();
      for (const vp of desktopViewports) {
        await page.setViewportSize(vp);
        await expectNoPageOverflow(page);
      }
      await page.setViewportSize(desktopViewports[0]);

      // Invalid date range feedback
      await page.locator('#changes-start-date').fill('2026-10-10');
      await page.locator('#changes-end-date').fill('2026-10-01');
      await changesFilterRegion.getByRole('button', { name: '查询变更', exact: true }).click();
      const rangeAlert = changesFilterRegion.getByRole('alert');
      await expect(rangeAlert).toContainText('开始日期不能晚于结束日期');
      await expect(rangeAlert).toHaveClass(/ws-alert/);

      // Empty state for out-of-range query
      await page.locator('#changes-start-date').fill('2020-01-01');
      await page.locator('#changes-end-date').fill('2020-01-02');
      await changesFilterRegion.getByRole('button', { name: '查询变更', exact: true }).click();
      await expect(page.getByText('没有匹配的变更。')).toBeVisible();

      // Restore via preset
      await changesFilterRegion.getByRole('button', { name: '近 7 天', exact: true }).click();
      await expect(page.getByRole('link', { name: /超长变更事件标题/ })).toBeVisible();

      // 2. Scope popover: historic iterations collapsed in <details>, keyboard browsing does not navigate, expanding & Enter switches and shows 已归档
      await header.getByRole('button', { name: '切换范围' }).click();
      const scopeDialog = page.getByRole('dialog');
      const details = scopeDialog.locator('details');
      await expect(details).toBeVisible();
      await expect(details).not.toHaveAttribute('open', '');
      await expect(details.locator('summary')).toContainText('历史迭代');
      const urlBeforeBrowse = page.url();
      await scopeDialog.getByRole('button', { name: '待办池', exact: true }).focus();
      await page.keyboard.press('Tab');
      expect(page.url()).toBe(urlBeforeBrowse);
      await details.locator('summary').click();
      await expect(details).toHaveAttribute('open', '');
      const archivedOption = details.getByRole('button', { name: /归档迭代/ });
      await archivedOption.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL(new RegExp(`scope=${archivedIter.id}`));
      await expect(header.getByRole('button', { name: '切换范围' })).toHaveAttribute('aria-expanded', 'false');
      await expect(header).toContainText('2026-09-01 ~ 2026-09-10');
      await expect(header.locator('.ws-badge-archived')).toHaveText('已归档');

      // Archived iteration hides 新建工作项 on both table & board tabs
      await viewNav.getByRole('link', { name: '表格' }).click();
      await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toHaveCount(0);
      await viewNav.getByRole('link', { name: '看板' }).click();
      await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toHaveCount(0);

      // 3. From stats header, switch scope to backlog -> redirects to backlog table; direct /stats?scope=backlog still shows notice
      await page.goto(`${ctx.url}/projects/${p.id}/stats?scope=${i.id}`);
      await header.getByRole('button', { name: '切换范围' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '待办池', exact: true }).click();
      await page.waitForURL(`${ctx.url}/projects/${p.id}?scope=backlog`);
      await expect(header.locator('.ws-header-dates')).toHaveCount(0);
      await expect(header.locator('.ws-badge-archived')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
      await expect(viewNav.getByRole('link', { name: '成员统计' })).toHaveCount(0);
      await viewNav.getByRole('link', { name: '变更记录' }).click();
      await expect(page.getByRole('link', { name: /待办池新建/ })).toBeVisible();

      await page.goto(`${ctx.url}/projects/${p.id}/stats?scope=backlog`);
      await expect(page.getByRole('heading', { name: /待办池不提供成员统计/ })).toBeVisible();

      // 4. Ordinary member does not see 项目设置 link, has 成员统计 in iteration, and has 新建工作项 in backlog
      await context.clearCookies();
      await ctx.addSessionCookie(context, member.secret);
      await page.goto(`${ctx.url}/projects/${p.id}?scope=${i.id}`);
      await expect(header).toBeVisible();
      await expect(header.getByRole('link', { name: '项目设置' })).toHaveCount(0);
      await expect(viewNav.getByRole('link', { name: '成员统计' })).toBeVisible();
      await page.goto(`${ctx.url}/projects/${p.id}/stats?scope=${i.id}`);
      await expect(header.getByRole('link', { name: '项目设置' })).toHaveCount(0);
      await page.goto(`${ctx.url}/projects/${p.id}/changes?scope=${i.id}`);
      await expect(header.getByRole('link', { name: '项目设置' })).toHaveCount(0);
      await page.goto(`${ctx.url}/projects/${p.id}?scope=backlog`);
      await expect(viewNav.getByRole('link', { name: '成员统计' })).toHaveCount(0);
      await expect(header.getByRole('link', { name: '项目设置' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
    },
    { displayName: '统计负责人', password: 'Reporting browser password 2026!' },
  );
});
