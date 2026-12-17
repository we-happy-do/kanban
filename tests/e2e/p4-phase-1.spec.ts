import { wideDesktop } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem, editItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'P4 phase 1 e2e password 2026!';

function todayInShanghai(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
}

test.describe.serial('P4 Phase 1: schedule estimates & /stats analytics dashboard', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminSecret = '';
  let tableProjectId = '';
  let tableIterId = '';
  let statsProjectId = '';
  let statsIterId = '';
  let unestimatedIterId = '';

  const today = todayInShanghai();
  const iterStart = shiftIsoDate(today, -6);
  const iterEnd = shiftIsoDate(today, 8);
  const taskStart = shiftIsoDate(today, -4);
  const taskDue = shiftIsoDate(today, 4);
  const invalidStartAfterDue = shiftIsoDate(today, 6);
  const overdueDue = shiftIsoDate(today, -2);

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p4_root', displayName: '排期负责人', password })),
      };
      adminSecret = (await login('p4_root', password)).secret;

      const member = await createAccount(root, { login: 'p4_member', displayName: '研发成员甲' });
      await changePassword((await login('p4_member', member.credential)).secret, password);

      // Project 1: table & board schedule/estimate journey
      const tableProj = await createProject(root, {
        code: 'SCH',
        name: '排期与看板测试项目',
        adminUserId: root.userId,
      });
      tableProjectId = tableProj.id;
      const tIter = await saveIteration(root, tableProjectId, {
        name: '排期迭代 01',
        startsOn: iterStart,
        endsOn: iterEnd,
      });
      tableIterId = tIter.id;

      // Project 2: /stats analytics dashboard journey
      const statsProj = await createProject(root, {
        code: 'ANA',
        name: '统计分析验收项目',
        adminUserId: root.userId,
      });
      statsProjectId = statsProj.id;
      await setProjectMembership(root, statsProjectId, member.userId, 'member');

      const sIter = await saveIteration(root, statsProjectId, {
        name: '统计迭代 01',
        startsOn: iterStart,
        endsOn: iterEnd,
      });
      statsIterId = sIter.id;

      const uIter = await saveIteration(root, statsProjectId, {
        name: '无预估迭代',
        startsOn: shiftIsoDate(today, 10),
        endsOn: shiftIsoDate(today, 24),
      });
      unestimatedIterId = uIter.id;

      const statuses = await listStatuses(root, statsProjectId);
      const unstarted = statuses.find((s) => s.category === 'unstarted')!;
      const started = statuses.find((s) => s.category === 'started')!;
      const completed = statuses.find((s) => s.category === 'completed')!;

      // 1. Dated & estimated completed task (3 days) assigned to root
      const doneTask = await createItem(root, statsProjectId, {
        title: '已完成估时任务',
        scope: { kind: 'iteration', iterationId: statsIterId },
        assigneeId: root.userId,
        statusId: started.id,
        startDate: taskStart,
        dueDate: taskDue,
        estimateDays: 3,
      });
      await editItem(root, statsProjectId, doneTask.id, 1, { statusId: completed.id });

      // 2. Dated & estimated overdue open task (2 days) assigned to root
      await createItem(root, statsProjectId, {
        title: '已逾期进行中任务',
        scope: { kind: 'iteration', iterationId: statsIterId },
        assigneeId: root.userId,
        statusId: started.id,
        startDate: iterStart,
        dueDate: overdueDue,
        estimateDays: 2,
      });

      // 3. Unestimated open task assigned to root (null estimateDays, has dates)
      await createItem(root, statsProjectId, {
        title: '待补填预估任务',
        scope: { kind: 'iteration', iterationId: statsIterId },
        assigneeId: root.userId,
        statusId: unstarted.id,
        startDate: today,
        dueDate: taskDue,
        estimateDays: null,
      });

      // 4. Dated & estimated open task (1.5 days) assigned to member
      await createItem(root, statsProjectId, {
        title: '成员进行中估时任务',
        scope: { kind: 'iteration', iterationId: statsIterId },
        assigneeId: member.userId,
        statusId: started.id,
        startDate: today,
        dueDate: taskDue,
        estimateDays: 1.5,
      });

      // Seed 1 unestimated task in unestimatedIterId to verify auto-fallback & explicit ?unit=days zero-NaN
      await createItem(root, statsProjectId, {
        title: '无预估迭代任务',
        scope: { kind: 'iteration', iterationId: unestimatedIterId },
        assigneeId: root.userId,
        statusId: unstarted.id,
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

  test('table_create_inline_edit_schedule_and_board_card_toggle', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${tableProjectId}?scope=${tableIterId}`);
      await expect(page.locator('.ws-page')).toBeVisible();

      // 1. Create item with startDate, dueDate & estimateDays via CreateItemDialog
      await page.getByRole('button', { name: '新建工作项', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '新建工作项' });
      await expect(dialog).toBeVisible();

      await dialog.getByLabel('新建标题').fill('排期与工时验收任务');
      await dialog.getByLabel('开始日期').fill(taskStart);
      await dialog.getByLabel('截止日期').fill(taskDue);
      await dialog.getByLabel('预估人天').fill('2.5');
      await dialog.getByRole('button', { name: '创建', exact: true }).click();

      await expect(dialog).toBeHidden();
      await expect(page.getByRole('link', { name: '排期与工时验收任务', exact: true })).toBeVisible();

      const row = page.locator('.work-table-body .work-table-row').filter({ hasText: '排期与工时验收任务' });
      const startInput = row.getByLabel('计划开始 SCH-1', { exact: true });
      const dueInput = row.getByLabel('截止日期', { exact: true });
      const estimateInput = row.getByLabel('预估人天 SCH-1', { exact: true });

      await expect(startInput).toHaveValue(taskStart);
      await expect(dueInput).toHaveValue(taskDue);
      await expect(estimateInput).toHaveValue('2.5');

      // 1b. Create item with 2-decimal estimateDays (1.25) via CreateItemDialog
      await page.getByRole('button', { name: '新建工作项', exact: true }).click();
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('新建标题').fill('细粒度人天验收任务');
      await dialog.getByLabel('预估人天').fill('1.25');
      await dialog.getByRole('button', { name: '创建', exact: true }).click();

      await expect(dialog).toBeHidden();
      await expect(page.getByRole('link', { name: '细粒度人天验收任务', exact: true })).toBeVisible();
      await expect(page.getByLabel('预估人天 SCH-2', { exact: true })).toHaveValue('1.25');

      // 1c. Table schedule cells share the range calendar with auto-advance, inline clear, and clear-all
      const row2 = page.locator('.work-table-body .work-table-row').filter({ hasText: '细粒度人天验收任务' });
      const row2Start = row2.getByLabel('计划开始 SCH-2', { exact: true });
      const row2Due = row2.getByLabel('截止日期', { exact: true });
      await row2Start.click();
      const schedulePopover = page.getByRole('dialog', { name: '排期日历' });
      await expect(schedulePopover).toBeVisible();
      await expect(schedulePopover.getByRole('button', { name: /^开始/ })).toHaveAttribute('aria-pressed', 'true');
      await schedulePopover.getByRole('button', { name: '今天', exact: true }).click();
      await expect(schedulePopover).toBeVisible();
      await expect(schedulePopover.getByRole('button', { name: /^截止/ })).toHaveAttribute('aria-pressed', 'true');
      const saveScheduleRes = page.waitForResponse((res) => res.request().method() === 'POST' && res.status() === 200);
      await schedulePopover.getByRole('button', { name: '本月末', exact: true }).click();
      await saveScheduleRes;
      await expect(schedulePopover).toBeHidden();
      await expect(row2Start).not.toHaveValue('');
      await expect(row2Due).not.toHaveValue('');
      expect(await row2Start.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await row2Due.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

      // Scrolling the inline detail drawer while 排期日历 is open must not trigger a second document scrollbar
      await page.getByRole('link', { name: '细粒度人天验收任务', exact: true }).click();
      const inlineDrawer = page.getByRole('region', { name: '工作项详情' });
      await expect(inlineDrawer).toBeVisible();
      await inlineDrawer.getByLabel('开始日期').click();
      await expect(schedulePopover).toBeVisible();
      const pageOverflowWhileScrolling = await page.evaluate(() => {
        const scroll = document.querySelector<HTMLElement>('.item-detail-scroll');
        if (!scroll) return Number.POSITIVE_INFINITY;
        scroll.scrollTop = scroll.scrollHeight;
        return document.documentElement.scrollHeight - window.innerHeight;
      });
      expect(pageOverflowWhileScrolling).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(schedulePopover).toBeHidden();
      await inlineDrawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(inlineDrawer).toBeHidden();

      const clearStartRes = page.waitForResponse((res) => res.request().method() === 'POST' && res.status() === 200);
      await row2.getByRole('button', { name: '清除开始', exact: true }).click();
      await clearStartRes;
      await expect(row2Start).toHaveValue('');
      await expect(row2Due).not.toHaveValue('');

      await row2Due.click();
      await expect(schedulePopover).toBeVisible();
      const clearAllRes = page.waitForResponse((res) => res.request().method() === 'POST' && res.status() === 200);
      await schedulePopover.getByRole('button', { name: '全部清除', exact: true }).click();
      await clearAllRes;
      await expect(schedulePopover).toBeHidden();
      await expect(row2Due).toHaveValue('');

      // Picking start date A in calendar then manually typing B + Enter + closing calendar must NOT overwrite B with A
      await row2Start.click();
      await expect(schedulePopover).toBeVisible();
      await schedulePopover.getByRole('button', { name: '今天', exact: true }).click();
      await expect(schedulePopover).toBeVisible();
      const manualStartRes = page.waitForResponse((res) => res.request().method() === 'POST' && res.status() === 200);
      await row2Start.fill(taskStart);
      await row2Start.press('Enter');
      await manualStartRes;
      await page.locator('header').click();
      await expect(schedulePopover).toBeHidden();
      await expect(row2Start).toHaveValue(taskStart);
      await page.reload();
      await expect(page.getByLabel('计划开始 SCH-2', { exact: true })).toHaveValue(taskStart);
      const clearRow2StartRes = page.waitForResponse(
        (res) => res.request().method() === 'POST' && res.status() === 200,
      );
      await page
        .locator('.work-table-body .work-table-row')
        .filter({ hasText: '细粒度人天验收任务' })
        .getByRole('button', { name: '清除开始', exact: true })
        .click();
      await clearRow2StartRes;

      // 2. Edit estimateDays inline in table
      const saveEstimateResponse = page.waitForResponse(
        (res) => res.request().method() === 'POST' && res.status() === 200,
      );
      await estimateInput.fill('4');
      await estimateInput.press('Enter');
      await saveEstimateResponse;
      await page.reload();
      await expect(page.getByLabel('预估人天 SCH-1', { exact: true })).toHaveValue('4');

      // 3. Attempt setting startDate > dueDate inline and assert alert without overwriting
      const reloadedStartInput = page.getByLabel('计划开始 SCH-1', { exact: true });
      await reloadedStartInput.fill(invalidStartAfterDue);
      await reloadedStartInput.blur();

      const alert = page.locator('main').getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(/计划开始日期|截止日期/);
      await expect(reloadedStartInput).toHaveValue(taskStart);

      await page.reload();
      await expect(page.getByLabel('计划开始 SCH-1', { exact: true })).toHaveValue(taskStart);

      // 4. Switch to board and toggle 预估人天 & 计划开始 in 卡片字段
      const viewNav = page.getByRole('navigation', { name: '项目视图' });
      await viewNav.getByRole('link', { name: '看板', exact: true }).click();
      await page.waitForURL(new RegExp(`tab=board`));

      const card = page.locator('article.board-card').filter({ hasText: '排期与工时验收任务' });
      await expect(card).toBeVisible();
      // Default: estimateDays=true, startDate=false
      await expect(card.locator('.board-chip-estimate')).toContainText('4天');
      await expect(card.locator('.board-chip-schedule')).toHaveCount(0);

      await page.getByRole('button', { name: '卡片字段' }).click();
      const fieldsPopover = page.locator('.board-fields-popover');
      await expect(fieldsPopover).toBeVisible();

      // Enable 计划开始 (deduplicates separate dueDate badge)
      await fieldsPopover.getByLabel('计划开始', { exact: true }).check();
      await expect(card.locator('.board-chip-schedule')).toBeVisible();
      await expect(card.locator('.board-chip-schedule')).toContainText(`${taskStart} ~ ${taskDue}`);
      await expect(card.locator('.board-card-due')).toHaveCount(0);

      // Uncheck 截止日期 while 计划开始 stays enabled -> hides dueDate from schedule chip
      await fieldsPopover.getByLabel('截止日期', { exact: true }).uncheck();
      await expect(card.locator('.board-chip-schedule')).toHaveText(`始 ${taskStart}`);
      await expect(card.locator('.board-card-due')).toHaveCount(0);

      // Re-check 截止日期
      await fieldsPopover.getByLabel('截止日期', { exact: true }).check();
      await expect(card.locator('.board-chip-schedule')).toContainText(`${taskStart} ~ ${taskDue}`);

      // Disable 预估人天
      await fieldsPopover.getByLabel('预估人天', { exact: true }).uncheck();
      await expect(card.locator('.board-chip-estimate')).toHaveCount(0);

      // Re-enable 预估人天
      await fieldsPopover.getByLabel('预估人天', { exact: true }).check();
      await expect(card.locator('.board-chip-estimate')).toContainText('4天');

      // Overdue card on stats board merges overdue badge when 计划开始 + 截止日期 are both enabled,
      // and drops overdue styling + dueDate when 截止日期 is disabled
      await page.goto(`${web!.url}/projects/${statsProjectId}?scope=${statsIterId}&tab=board`);
      const overdueCard = page.locator('article.board-card').filter({ hasText: '已逾期进行中任务' });
      await expect(overdueCard).toBeVisible();
      await page.getByRole('button', { name: '卡片字段' }).click();
      const statsFieldsPopover = page.locator('.board-fields-popover');
      await expect(statsFieldsPopover).toBeVisible();
      await statsFieldsPopover.getByLabel('计划开始', { exact: true }).setChecked(true);
      await statsFieldsPopover.getByLabel('截止日期', { exact: true }).setChecked(true);
      const overdueScheduleChip = overdueCard.locator(
        '.board-chip-schedule.board-card-due-overdue[data-overdue="true"]',
      );
      await expect(overdueScheduleChip).toBeVisible();
      await expect(overdueScheduleChip).toContainText(`已逾期 · ${iterStart} ~ ${overdueDue}`);
      await expect(overdueCard.locator('.board-card-due')).toHaveCount(0);

      await statsFieldsPopover.getByLabel('截止日期', { exact: true }).setChecked(false);
      await expect(overdueCard.locator('.board-chip-schedule')).toHaveText(`始 ${iterStart}`);
      await expect(overdueCard.locator('.board-chip-schedule.board-card-due-overdue')).toHaveCount(0);
      await expect(overdueCard.locator('.board-chip-schedule[data-overdue="true"]')).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test('stats_dashboard_charts_period_switch_drilldown_and_drawer_edit', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      // First verify no-estimate auto-fallback & explicit ?unit=days produce zero NaN
      await page.goto(`${web!.url}/projects/${statsProjectId}/stats?scope=${unestimatedIterId}`);
      await expect(page.locator('.report-info-banner')).toContainText('已暂按事项数展示');
      await expect(page.locator('.report-kpi-grid')).not.toContainText('NaN');
      await page.goto(`${web!.url}/projects/${statsProjectId}/stats?scope=${unestimatedIterId}&unit=days`);
      await expect(page.locator('.report-kpi-grid')).not.toContainText('NaN');

      // Open active stats iteration in default days mode (initial planned days: 3 + 2 + 1.5 = 6.5)
      await page.goto(`${web!.url}/projects/${statsProjectId}/stats?scope=${statsIterId}`);
      await expect(page.locator('.ws-page')).toBeVisible();

      const kpiCards = page.locator('.report-kpi-card');
      await expect(kpiCards).toHaveCount(4);
      await expect(kpiCards.nth(0)).toContainText('当期计划总量');
      await expect(kpiCards.nth(0)).toContainText('6.5');
      await expect(kpiCards.nth(0)).toContainText('人天');
      await expect(kpiCards.nth(2)).toContainText('其中已逾期 1 项');
      await expect(page.locator('.report-kpi-grid')).not.toContainText('NaN');

      // Assert ECharts <svg> elements render inside all 4 chart cards
      const chartCards = page.locator('.report-chart-card');
      await expect(chartCards).toHaveCount(4);
      for (let i = 0; i < 4; i++) {
        await expect(chartCards.nth(i).locator('svg').first()).toBeVisible();
      }

      // Toggle 燃起图
      const burnupBtn = page.getByRole('button', { name: '燃起图', exact: true });
      await burnupBtn.click();
      await expect(burnupBtn).toHaveAttribute('data-active', 'true');
      await expect(chartCards.nth(0).locator('svg').first()).toBeVisible();

      // Switch 按月 -> 本周 -> 按事项数 -> back to 整迭代 + 按人天
      await page.getByRole('link', { name: '按月', exact: true }).click();
      await page.waitForURL(/period=month/);
      await expect(page.getByRole('link', { name: '按月', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(kpiCards.nth(0)).toContainText('本月计划总量');
      await expect(page.locator('.report-kpi-grid')).not.toContainText('NaN');

      await page.getByRole('link', { name: '本周', exact: true }).click();
      await page.waitForURL(/period=week/);
      await expect(page.getByRole('link', { name: '本周', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(kpiCards.nth(0)).toContainText('本周计划总量');
      await expect(page.locator('.report-kpi-grid')).not.toContainText('NaN');

      await page.getByRole('link', { name: '按事项数', exact: true }).click();
      await page.waitForURL(/unit=count/);
      await expect(page.getByRole('link', { name: '按事项数', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(kpiCards.nth(0)).toContainText('项');

      await page.getByRole('link', { name: '整迭代', exact: true }).click();
      await page.waitForURL((url) => !url.searchParams.has('period'));
      await page.getByRole('link', { name: '按人天', exact: true }).click();
      await page.waitForURL(/unit=days/);
      await expect(kpiCards.nth(0)).toContainText('6.5');

      // Click 未填预估人天 alert link -> click item in right drilldown -> drawer opens -> set estimateDays = 3 & save -> close drawer
      const unestimatedLink = page.locator('.report-alert-strip').getByRole('link', { name: /未填预估人天 1 项/ });
      await expect(unestimatedLink).toBeVisible();
      await unestimatedLink.click();

      const detailCard = page.locator('.report-detail-card');
      const unestimatedItemLink = detailCard.getByRole('link', { name: /待补填预估任务/ });
      await expect(unestimatedItemLink).toBeVisible();
      await unestimatedItemLink.click();

      const drawer = page.locator('section.item-drawer-panel[role="dialog"]');
      await expect(drawer).toBeVisible();
      await drawer.getByLabel('预估人天', { exact: true }).fill('3');
      await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
      await expect(drawer.getByRole('status')).toContainText('已保存工作项');

      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toHaveCount(0);

      // KPI planned days increased by 3 (6.5 -> 9.5) and 未填预估人天 alert count dropped by 1 (1 -> 0, link gone)
      await expect(kpiCards.nth(0)).toContainText('9.5');
      await expect(page.locator('.report-alert-strip').getByRole('link', { name: /未填预估人天/ })).toHaveCount(0);

      // Click member's 未完成 count link (column 4: 已完成=1, 未完成=2, 总数=3) and verify only non-completed items appear
      const leadRow = page.getByRole('row').filter({
        has: page.getByRole('rowheader', { name: '排期负责人', exact: true }),
      });
      await leadRow.locator('td').nth(2).getByRole('link', { name: '2', exact: true }).click();
      await page.waitForURL((url) => url.searchParams.has('a') && url.searchParams.get('filter') === 'open');
      await expect(detailCard.getByRole('link', { name: '未完成', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(detailCard.getByRole('link', { name: /已逾期进行中任务/ })).toBeVisible();
      await expect(detailCard.getByRole('link', { name: /待补填预估任务/ })).toBeVisible();
      await expect(detailCard.getByRole('link', { name: /已完成估时任务/ })).toHaveCount(0);
      await expect(detailCard.getByRole('link', { name: /成员进行中估时任务/ })).toHaveCount(0);

      // Clicking a status distribution legend link clears member filter `a` and shows project-wide items
      await chartCards.nth(1).locator('.report-donut-legend-link').filter({ hasText: '进行中' }).click();
      await page.waitForURL((url) => !url.searchParams.has('a') && url.searchParams.get('filter') === 'open');
      await expect(detailCard.getByRole('link', { name: /成员进行中估时任务/ })).toBeVisible();
      await expect(detailCard.getByRole('link', { name: /已逾期进行中任务/ })).toBeVisible();
      await expect(detailCard.getByRole('link', { name: /待补填预估任务/ })).toBeVisible();
      await expect(detailCard.getByRole('link', { name: /已完成估时任务/ })).toHaveCount(0);

      // Change period + type, open detail drawer from drilldown, close it, and verify exact URL & filter region
      await page.getByRole('link', { name: '按月', exact: true }).click();
      await page.waitForURL(/period=month/);
      await page.locator('#stats-type').selectOption('all');
      await page.waitForURL(/type=all/);
      const drilldownLink = detailCard.locator('.report-detail-link').first();
      await expect(drilldownLink).toBeVisible();
      const before = page.url();
      await drilldownLink.click();
      await expect(drawer).toBeVisible();
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toHaveCount(0);
      await expect(page).toHaveURL(before);
      await expect(
        page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '团队人力' }),
      ).toBeVisible();
      await expect(page.getByRole('region', { name: '报表筛选' })).toBeVisible();
      await expect(page.getByRole('region', { name: '统计筛选控制条' })).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test('stats_responsive_zero_overflow_on_both_desktop_sizes', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${statsProjectId}/stats?scope=${statsIterId}`);
      await expect(page.locator('.report-kpi-grid')).toBeVisible();
      await expect(page.locator('.report-chart-card svg').first()).toBeVisible();
      await expectNoPageOverflow(page);

      await page.setViewportSize(wideDesktop);
      await expect(page.locator('.report-kpi-grid')).toBeVisible();
      await expectNoPageOverflow(page);
    } finally {
      await ctx.close();
    }
  });
});
