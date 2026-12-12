import { wideDesktop } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { computeMonthWeeks } from '../../src/server/reporting/capacity-math';
import { monthBounds, todayInTimezone } from '../../src/server/reporting/timezone';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'P4 phase 2 e2e password 2026!';

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
}

test.describe.serial('P4 Phase 2: /workload cross-project capacity & W1-W5 spike matrix', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminSecret = '';
  let projAdminSecret = '';

  const currentMonth = todayInTimezone('Asia/Shanghai').slice(0, 7);
  const { monthStart, monthEnd } = monthBounds(currentMonth);
  const monthWeeks = computeMonthWeeks(currentMonth);
  const w1 = monthWeeks[0]!;
  const w2 = monthWeeks[1]!;
  const w3 = monthWeeks[2]!;
  const w4 = monthWeeks[3]!;
  const wLast = monthWeeks[monthWeeks.length - 1]!;

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p42_root', displayName: '工作区超管', password })),
      };
      adminSecret = (await login('p42_root', password)).secret;

      const memberA = await createAccount(root, { login: 'p42_member_a', displayName: '成员甲' });
      const memberB = await createAccount(root, { login: 'p42_member_b', displayName: '成员乙' });
      const projAdmin = await createAccount(root, { login: 'p42_proj_admin', displayName: '项目管丙' });

      await changePassword((await login('p42_member_a', memberA.credential)).secret, password);
      await changePassword((await login('p42_member_b', memberB.credential)).secret, password);
      projAdminSecret = (await changePassword((await login('p42_proj_admin', projAdmin.credential)).secret, password))
        .secret;

      // Project 1: CORE (admin: root + projAdmin; members: memberA, memberB)
      const proj1 = await createProject(root, {
        code: 'CORE',
        name: '产品核心研发',
        adminUserId: root.userId,
      });
      await setProjectMembership(root, proj1.id, projAdmin.userId, 'admin');
      await setProjectMembership(root, proj1.id, memberA.userId, 'member');
      await setProjectMembership(root, proj1.id, memberB.userId, 'member');

      const iter1 = await saveIteration(root, proj1.id, {
        name: '核心月度迭代',
        startsOn: monthStart,
        endsOn: monthEnd,
      });
      const statuses1 = await listStatuses(root, proj1.id);
      const started1 = statuses1.find((s) => s.category === 'started')!;
      const unstarted1 = statuses1.find((s) => s.category === 'unstarted')!;

      // Project 2: DATA (admin: root only; member: memberA)
      const proj2 = await createProject(root, {
        code: 'DATA',
        name: '数据平台建设',
        adminUserId: root.userId,
      });
      await setProjectMembership(root, proj2.id, memberA.userId, 'member');

      const iter2 = await saveIteration(root, proj2.id, {
        name: '数据月度迭代',
        startsOn: monthStart,
        endsOn: monthEnd,
      });
      const statuses2 = await listStatuses(root, proj2.id);
      const started2 = statuses2.find((s) => s.category === 'started')!;

      // Member A: spans CORE (14d) + DATA (10d) = 24d > 21d (overloaded)
      await createItem(root, proj1.id, {
        title: '核心架构重构',
        type: 'requirement',
        scope: { kind: 'iteration', iterationId: iter1.id },
        assigneeId: memberA.userId,
        statusId: started1.id,
        startDate: monthStart,
        dueDate: monthEnd,
        estimateDays: 14,
      });
      await createItem(root, proj2.id, {
        title: '数据管道迁移',
        type: 'task',
        scope: { kind: 'iteration', iterationId: iter2.id },
        assigneeId: memberA.userId,
        statusId: started2.id,
        startDate: monthStart,
        dueDate: monthEnd,
        estimateDays: 10,
      });

      // Member B: 18d total in current month, with 6.5d spiked in W2 (red 撞期) and no other week overloaded.
      // In a 4-week February starting on Monday (e.g. 2027-02), wLast aliases w4, so place all 3.5d in w1 (5 workdays).
      const hasSeparateLastWeek = wLast.index !== w4.index;
      const w1Days = hasSeparateLastWeek
        ? Math.round(((3.5 * w1.workdaysInMonth) / (w1.workdaysInMonth + wLast.workdaysInMonth)) * 4) / 4
        : 3.5;
      const wLastDays = hasSeparateLastWeek ? Math.round((3.5 - w1Days) * 100) / 100 : 0;

      await createItem(root, proj1.id, {
        title: 'W2 集中联调冲刺',
        type: 'task',
        scope: { kind: 'iteration', iterationId: iter1.id },
        assigneeId: memberB.userId,
        statusId: started1.id,
        startDate: w2.clippedStart,
        dueDate: w2.clippedEnd,
        estimateDays: 6.5,
      });
      await createItem(root, proj1.id, {
        title: 'W3 常规开发任务',
        type: 'task',
        scope: { kind: 'iteration', iterationId: iter1.id },
        assigneeId: memberB.userId,
        statusId: started1.id,
        startDate: w3.clippedStart,
        dueDate: w3.clippedEnd,
        estimateDays: 4,
      });
      await createItem(root, proj1.id, {
        title: 'W4 集成回归测试',
        type: 'defect',
        scope: { kind: 'iteration', iterationId: iter1.id },
        assigneeId: memberB.userId,
        statusId: started1.id,
        startDate: w4.clippedStart,
        dueDate: w4.clippedEnd,
        estimateDays: 4,
      });
      if (w1Days > 0) {
        await createItem(root, proj1.id, {
          title: 'W1 前置方案设计',
          type: 'requirement',
          scope: { kind: 'iteration', iterationId: iter1.id },
          assigneeId: memberB.userId,
          statusId: started1.id,
          startDate: w1.clippedStart,
          dueDate: w1.clippedEnd,
          estimateDays: w1Days,
        });
      }
      if (wLastDays > 0) {
        await createItem(root, proj1.id, {
          title: '月末发布收尾',
          type: 'task',
          scope: { kind: 'iteration', iterationId: iter1.id },
          assigneeId: memberB.userId,
          statusId: started1.id,
          startDate: wLast.clippedStart,
          dueDate: wLast.clippedEnd,
          estimateDays: wLastDays,
        });
      }

      // 1 unestimated dated task assigned to root
      await createItem(root, proj1.id, {
        title: '待补填工时任务',
        type: 'task',
        scope: { kind: 'iteration', iterationId: iter1.id },
        assigneeId: root.userId,
        statusId: unstarted1.id,
        startDate: w3.clippedStart,
        dueDate: w3.clippedEnd,
        estimateDays: null,
      });

      web = await startTestWeb();
    } catch (error) {
      await web?.close().catch(() => undefined);
      await clean?.().catch(() => undefined);
      throw error;
    }
  });

  test.afterAll(async () => {
    try {
      await web?.close();
    } finally {
      await clean?.();
    }
  });

  test('workload_cross_project_overload_w1_w5_spike_and_drawer_edit', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      // Navigate from /projects via workspace rail 团队人力 -> /workload
      await page.goto(`${web!.url}/projects`);
      await expect(page.getByRole('navigation', { name: '工作区导航' })).toBeVisible();
      await page
        .getByRole('navigation', { name: '工作区导航' })
        .getByRole('link', { name: '团队人力', exact: true })
        .click();
      await page.waitForURL(/\/workload/);
      await expect(page.getByRole('heading', { level: 1, name: '团队人力总览' })).toBeVisible();

      // Assert ECharts <svg> renders for member ranking bar & dual donuts
      await expect(page.locator('.wl-chart-card svg').first()).toBeVisible();
      const donutCards = page.locator('.wl-donut-card');
      await expect(donutCards).toHaveCount(2);
      await expect(donutCards.nth(0).locator('svg').first()).toBeVisible();
      await expect(donutCards.nth(1).locator('svg').first()).toBeVisible();

      // Assert Member A is pinned top as overloaded (24d > 21d -> 114%) and 人力超标人数 shows 1
      const overloadedCard = page.locator('.wl-kpi-card-btn');
      await expect(overloadedCard).toContainText('人力超标人数');
      await expect(overloadedCard).toContainText('1 人');
      await expect(page.locator('.wl-kpi-grid')).not.toContainText('NaN');

      const firstHeatmapRow = page.locator('.wl-heatmap-table tbody tr').first();
      await expect(firstHeatmapRow).toContainText('成员甲');
      await expect(firstHeatmapRow.locator('.wl-hm-total-overloaded')).toContainText('24天 (114%)');

      const drilldown = page.locator('.wl-drilldown-panel');
      await expect(drilldown.locator('.wl-drilldown-title')).toContainText('成员甲');
      await expect(drilldown.locator('.wl-load-badge-overloaded')).toContainText('24 / 21 天 · 114% 超标');

      // Click Member B's red W2 spike cell (6.5天 · 撞期) -> right drilldown filters to W2 tasks
      const memberBRow = page.locator('.wl-heatmap-table tbody tr').filter({ hasText: '成员乙' });
      const w2SpikeCell = memberBRow.locator('button.wl-hm-cell.wl-heat-overloaded').filter({ hasText: '撞期' });
      await expect(w2SpikeCell).toHaveCount(1);
      await expect(w2SpikeCell).toContainText('6.5天');
      await w2SpikeCell.click();

      await page.waitForURL(/weekIdx=2/);
      await expect(drilldown.locator('.wl-drilldown-title')).toContainText(`成员乙 · ${currentMonth} W2 人力明细`);
      await expect(drilldown.getByRole('button', { name: /W2 集中联调冲刺/ })).toBeVisible();
      await expect(drilldown.getByRole('button', { name: /W3 常规开发任务/ })).toHaveCount(0);

      // Click 未填预估人天 alert -> open slide-over ItemDetailDrawer -> fill estimateDays & save -> alert decrements live
      const unestimatedAlertBtn = page.locator('.wl-alert-banner').getByRole('button', { name: /未填预估人天 1 项/ });
      await expect(unestimatedAlertBtn).toBeVisible();
      await unestimatedAlertBtn.click();

      await page.waitForURL(/alert=unestimated/);
      await expect(drilldown.locator('.wl-drilldown-title')).toContainText('未填预估人天（1 项）');
      await drilldown.getByRole('button', { name: /待补填工时任务/ }).click();

      const drawer = page.locator('section.item-drawer-panel[role="dialog"]');
      await expect(drawer).toBeVisible();
      await drawer.getByLabel('预估人天', { exact: true }).fill('2');
      await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
      await expect(drawer.getByRole('status')).toContainText('已保存工作项');

      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toHaveCount(0);

      // Alert count decremented from 1 -> 0 so banner disappears
      await expect(page.locator('.wl-alert-banner')).toHaveCount(0);

      // Change period + type, open detail drawer from drilldown, close it, and verify exact URL & filter region
      await drilldown.getByRole('button', { name: '重置', exact: true }).click();
      await page.waitForURL((url) => !url.searchParams.has('alert'));
      await expect(drilldown.locator('.wl-drilldown-title')).toContainText('人力明细');
      await page.getByRole('button', { name: '按周', exact: true }).click();
      await page.waitForURL(/period=week/);
      await expect(page.getByRole('button', { name: '按周', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await page.getByLabel('工作项类型筛选', { exact: true }).selectOption('task');
      await page.waitForURL(/type=task/);
      await expect(page.getByLabel('工作项类型筛选', { exact: true })).toHaveValue('task');
      const taskBtn = drilldown.locator('.wl-task-title-btn').first();
      await expect(taskBtn).toBeVisible();
      const before = page.url();
      await taskBtn.click();
      await expect(drawer).toBeVisible();
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toHaveCount(0);
      await expect(page).toHaveURL(before);
      await expect(
        page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '团队人力' }),
      ).toBeVisible();
      await expect(page.getByRole('region', { name: '报表筛选' })).toBeVisible();
      await expect(page.getByRole('region', { name: '人力筛选条件' })).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test('workload_capacity_modal_permissions_and_live_recalculation', async ({ browser }) => {
    // 1. Workspace admin edits month working days to 18 and Member B leave to 15 (年假 3 天)
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await adminCtx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await adminCtx.newPage();

      await page.goto(`${web!.url}/workload`);
      await expect(page.locator('.wl-stepper-label')).toContainText(`${currentMonth}（标准 21 天）`);

      await page.getByRole('button', { name: '容量设置', exact: true }).click();
      const modal = page.getByRole('dialog', { name: '容量与工作日设置' });
      await expect(modal).toBeVisible();

      await modal.getByLabel(`${currentMonth} 特定月份工作日`, { exact: true }).fill('18');
      await modal.getByLabel(`成员乙 ${currentMonth} 可用人天`, { exact: true }).fill('15');
      await modal.getByLabel('成员乙 调整备注', { exact: true }).fill('年假 3 天');
      await modal.getByRole('button', { name: '保存配置', exact: true }).click();

      await expect(modal).toHaveCount(0);

      // Page standard updates to 18 and Member B (18d / 15d = 120%) recalculates immediately as overloaded
      await expect(page.locator('.wl-stepper-label')).toContainText(`${currentMonth}（标准 18 天）`);
      const memberBRow = page.locator('.wl-heatmap-table tbody tr').filter({ hasText: '成员乙' });
      await expect(memberBRow).toContainText('微调');
      await expect(memberBRow.locator('.wl-hm-total-overloaded')).toContainText('18天 (120%)');
      await expect(page.locator('.wl-kpi-card-btn')).toContainText('2 人');
    } finally {
      await adminCtx.close();
    }

    // 2. Project-only admin opens 容量设置: company defaults & month working days disabled, shared member row editable
    const projAdminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await projAdminCtx.addCookies([{ name: SESSION_COOKIE, value: projAdminSecret, url: web!.url }]);
      const page = await projAdminCtx.newPage();

      await page.goto(`${web!.url}/workload`);
      await expect(page.getByRole('button', { name: '容量设置', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '容量设置', exact: true }).click();

      const modal = page.getByRole('dialog', { name: '容量与工作日设置' });
      await expect(modal).toBeVisible();
      await expect(modal.locator('.wl-modal-permission-note')).toBeVisible();

      await expect(modal.getByLabel('默认每月可用工作日（人天）')).toBeDisabled();
      await expect(modal.getByLabel('默认每周可用工作日（人天）')).toBeDisabled();
      await expect(modal.getByLabel(`${currentMonth} 特定月份工作日`, { exact: true })).toBeDisabled();

      // Shared CORE project member (成员甲) is editable
      const memberADaysInput = modal.getByLabel(`成员甲 ${currentMonth} 可用人天`, { exact: true });
      const memberANoteInput = modal.getByLabel('成员甲 调整备注', { exact: true });
      await expect(memberADaysInput).toBeEnabled();
      await expect(memberANoteInput).toBeEnabled();

      await memberADaysInput.fill('20');
      await memberANoteInput.fill('项目内培训微调');
      await modal.getByRole('button', { name: '保存配置', exact: true }).click();

      await expect(modal).toHaveCount(0);

      // Project-only admin sees only CORE (14d) for 成员甲: 14 / 20 = 70% with 微调 badge
      const memberARow = page.locator('.wl-heatmap-table tbody tr').filter({ hasText: '成员甲' });
      await expect(memberARow).toContainText('微调');
      await expect(memberARow.locator('.wl-hm-total-cell')).toContainText('14天 (70%)');
    } finally {
      await projAdminCtx.close();
    }
  });

  test('workload_responsive_zero_overflow_on_both_desktop_sizes', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/workload`);
      await expect(page.locator('.wl-kpi-grid')).toBeVisible();
      await expect(page.locator('.wl-chart-card svg').first()).toBeVisible();
      await expect(page.locator('.ws-scroll-x .wl-heatmap-table')).toBeVisible();
      await expectNoPageOverflow(page);

      // Open Capacity Modal on desktop and verify zero overflow
      await page.getByRole('button', { name: '容量设置', exact: true }).click();
      const modal = page.getByRole('dialog', { name: '容量与工作日设置' });
      await expect(modal).toBeVisible();
      await expectNoPageOverflow(page);
      await modal.getByRole('button', { name: '取消', exact: true }).click();
      await expect(modal).toHaveCount(0);

      // Wide 1920x1080 wide viewport check (page + W1-W5 matrix inside .ws-scroll-x + open Capacity Modal)
      await page.setViewportSize(wideDesktop);
      await expect(page.locator('.wl-kpi-grid')).toBeVisible();
      await expect(page.locator('.ws-scroll-x .wl-heatmap-table')).toBeVisible();
      await expectNoPageOverflow(page);

      await page.getByRole('button', { name: '容量设置', exact: true }).click();
      await expect(modal).toBeVisible();
      await expectNoPageOverflow(page);
    } finally {
      await ctx.close();
    }
  });
});
