import { expect, test } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'Workspace style password 2026!';

test.describe.serial('P1 workspace layout, narrow viewport, and permission matrix', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminSecret = '';
  let memberSecret = '';
  let projectUrl = '';
  let activeIterId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'ws_root', displayName: '工作区管理员', password })),
      };
      const admin = await createAccount(root, { login: 'ws_admin', displayName: '项目管理员' });
      const member = await createAccount(root, { login: 'ws_member', displayName: '普通成员' });
      const signIn = async (loginName: string, credential: string) =>
        changePassword((await login(loginName, credential)).secret, password);
      adminSecret = (await signIn('ws_admin', admin.credential)).secret;
      memberSecret = (await signIn('ws_member', member.credential)).secret;

      const adminActor = { kind: 'user' as const, userId: admin.userId };
      const project = await createProject(root, { code: 'WSP', name: '工作台样式验收', adminUserId: admin.userId });
      await setProjectMembership(adminActor, project.id, member.userId, 'member');

      const activeIter = await saveIteration(adminActor, project.id, {
        name: '当前迭代',
        startsOn: '2026-11-01',
        endsOn: '2026-11-14',
      });
      const archivedIter = await saveIteration(adminActor, project.id, {
        name: '归档迭代',
        startsOn: '2026-10-01',
        endsOn: '2026-10-14',
      });
      activeIterId = activeIter.id;

      await createItem(adminActor, project.id, {
        title: '待办池验证工作项',
        scope: { kind: 'backlog' },
        priority: 'normal',
      });
      await createItem(adminActor, project.id, {
        title:
          '迭代核心任务：验证冻结标题列与宽表横向滚动展示效果，这是一个超长标题用于测试窄屏下省略号截断不会遮挡其他列内容',
        scope: { kind: 'iteration', iterationId: activeIter.id },
        priority: 'high',
        assigneeId: member.userId,
        dueDate: '2026-11-10',
      });
      await createItem(adminActor, project.id, {
        title: '历史归档只读项',
        scope: { kind: 'iteration', iterationId: archivedIter.id },
        priority: 'low',
      });
      await setIterationArchived(adminActor, project.id, archivedIter.id, true);

      web = await startTestWeb();
      projectUrl = `${web.url}/projects/${project.id}`;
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

  test('desktop 1280x800: full-width table without sidebar and seamless shared header across 4 tabs', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    const header = page.locator('.ws-header');
    await expect(header).toBeVisible();
    await expect(header).toContainText('工作台样式验收');
    await expect(header).toContainText('WSP');
    await expect(page.locator('aside')).toHaveCount(0);

    const tableScroll = page.locator('.work-table-scroll');
    await expect(tableScroll).toBeVisible();
    const tableBox = await tableScroll.boundingBox();
    expect(tableBox).not.toBeNull();
    expect(tableBox!.width).toBeGreaterThanOrEqual(1280 * 0.85);

    const tabs = ['看板', '成员统计', '变更记录', '表格'] as const;
    for (const tabName of tabs) {
      await page
        .getByRole('navigation', { name: '项目视图' })
        .getByRole('link', { name: tabName, exact: true })
        .click();
      await expect(header).toBeVisible();
      await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('当前迭代');
      await expect(
        page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: tabName, exact: true }),
      ).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('aside')).toHaveCount(0);
    }
  });

  test('narrow 390x844: no page horizontal overflow, wrapped toolbar, in-viewport popovers, scrollable table with sticky title', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    const tableScroll = page.locator('.work-table-scroll');
    await expect(tableScroll).toBeVisible();

    const checkNoPageOverflow = async () => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    };

    await checkNoPageOverflow();

    // Toolbar wraps into multiple rows without exceeding viewport width
    const toolbar = page.getByRole('toolbar', { name: '表格工具栏' });
    const toolbarBox = await toolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.x + toolbarBox!.width).toBeLessThanOrEqual(390);
    expect(toolbarBox!.height).toBeGreaterThan(56);

    // Filter popover stays within viewport bounds (x & y), including when scrolled
    await page.getByRole('button', { name: /^筛选/ }).click();
    const filterDialog = page.getByRole('dialog');
    await expect(filterDialog).toBeVisible();
    const filterBox = await filterDialog.boundingBox();
    expect(filterBox).not.toBeNull();
    expect(filterBox!.x).toBeGreaterThanOrEqual(0);
    expect(filterBox!.x + filterBox!.width).toBeLessThanOrEqual(390);
    expect(filterBox!.y).toBeGreaterThanOrEqual(0);
    expect(filterBox!.y + filterBox!.height).toBeLessThanOrEqual(844);
    await checkNoPageOverflow();
    await page.keyboard.press('Escape');
    await expect(filterDialog).toHaveCount(0);

    // Scrolled narrow viewport: popover still fits inside [0, 390] x [0, 844]
    await page.evaluate(() => window.scrollTo(0, 120));
    await page.getByRole('button', { name: /^筛选/ }).click();
    await expect(filterDialog).toBeVisible();
    const scrolledFilterBox = await filterDialog.boundingBox();
    expect(scrolledFilterBox).not.toBeNull();
    expect(scrolledFilterBox!.x).toBeGreaterThanOrEqual(0);
    expect(scrolledFilterBox!.x + scrolledFilterBox!.width).toBeLessThanOrEqual(390);
    expect(scrolledFilterBox!.y).toBeGreaterThanOrEqual(0);
    expect(scrolledFilterBox!.y + scrolledFilterBox!.height).toBeLessThanOrEqual(844);
    await checkNoPageOverflow();
    await page.keyboard.press('Escape');
    await expect(filterDialog).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));

    // More popover stays within viewport bounds and enables frozen title column
    await page.getByRole('button', { name: '更多', exact: true }).click();
    const moreDialog = page.getByRole('dialog');
    await expect(moreDialog).toBeVisible();
    const moreBox = await moreDialog.boundingBox();
    expect(moreBox).not.toBeNull();
    expect(moreBox!.x).toBeGreaterThanOrEqual(0);
    expect(moreBox!.x + moreBox!.width).toBeLessThanOrEqual(390);
    expect(moreBox!.y).toBeGreaterThanOrEqual(0);
    expect(moreBox!.y + moreBox!.height).toBeLessThanOrEqual(844);
    await checkNoPageOverflow();

    await moreDialog.getByRole('checkbox', { name: '冻结标题列', exact: true }).check();
    await moreDialog.getByRole('button', { name: '应用', exact: true }).click();

    const pinnedTitleCell = page.locator('tbody td.work-table-pinned').first();
    await expect(pinnedTitleCell).toBeVisible();

    // Long frozen title truncates within narrow viewport, leaving room for other columns
    const pinnedBox = await pinnedTitleCell.boundingBox();
    expect(pinnedBox).not.toBeNull();
    expect(pinnedBox!.width).toBeLessThanOrEqual(270);

    // Table container scrolls horizontally while frozen title column stays fixed at left edge
    const scrollMetrics = await tableScroll.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollMetrics.scrollWidth).toBeGreaterThan(scrollMetrics.clientWidth);

    const containerLeft = (await tableScroll.boundingBox())!.x;
    const firstScroll = await tableScroll.evaluate((el) => {
      el.scrollLeft = Math.min(80, el.scrollWidth - el.clientWidth);
      return el.scrollLeft;
    });
    expect(firstScroll).toBeGreaterThan(0);
    const stickyLeftAtFirst = (await pinnedTitleCell.boundingBox())!.x;
    expect(Math.abs(stickyLeftAtFirst - containerLeft)).toBeLessThanOrEqual(2);

    const secondScroll = await tableScroll.evaluate((el) => {
      el.scrollLeft = Math.min(260, el.scrollWidth - el.clientWidth);
      return el.scrollLeft;
    });
    expect(secondScroll).toBeGreaterThan(firstScroll);
    const stickyLeftAtSecond = (await pinnedTitleCell.boundingBox())!.x;
    expect(Math.abs(stickyLeftAtSecond - stickyLeftAtFirst)).toBeLessThanOrEqual(1);
    await checkNoPageOverflow();

    // Narrow reporting pages wrap wide tables in .ws-scroll-x without page overflow
    await page
      .getByRole('navigation', { name: '项目视图' })
      .getByRole('link', { name: '成员统计', exact: true })
      .click();
    await expect(page).toHaveURL(/\/stats/);
    await expect(page.locator('.ws-scroll-x table')).toBeVisible();
    await checkNoPageOverflow();

    await page
      .getByRole('navigation', { name: '项目视图' })
      .getByRole('link', { name: '变更记录', exact: true })
      .click();
    await expect(page).toHaveURL(/\/changes/);
    const changesScroll = page.locator('.ws-scroll-x').last();
    await expect(changesScroll.locator('table')).toBeVisible();
    await checkNoPageOverflow();
    const changesMetrics = await changesScroll.evaluate((el) => {
      el.scrollLeft = 80;
      return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft };
    });
    expect(changesMetrics.scrollWidth).toBeGreaterThanOrEqual(changesMetrics.clientWidth);
    if (changesMetrics.scrollWidth > changesMetrics.clientWidth) {
      expect(changesMetrics.scrollLeft).toBeGreaterThan(0);
    }
  });

  test('popover keyboard Tab-out, More draft reset on CSV export, and CreateItemDialog whitespace validation', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    // 1. Tabbing out, Escape, and outside click dismiss 筛选 and discard unapplied draft;
    //    open popover stays within [0, 1280] x [0, 800] even when scrolled
    const filterBtn = page.getByRole('button', { name: /^筛选/ });
    const groupBtn = page.getByRole('button', { name: /^分组/ });
    await filterBtn.click();
    const filterDialog = page.getByRole('dialog');
    await expect(filterDialog).toBeVisible();
    const desktopFilterBox = await filterDialog.boundingBox();
    expect(desktopFilterBox).not.toBeNull();
    expect(desktopFilterBox!.x).toBeGreaterThanOrEqual(0);
    expect(desktopFilterBox!.x + desktopFilterBox!.width).toBeLessThanOrEqual(1280);
    expect(desktopFilterBox!.y).toBeGreaterThanOrEqual(0);
    expect(desktopFilterBox!.y + desktopFilterBox!.height).toBeLessThanOrEqual(800);

    await filterDialog.getByRole('checkbox', { name: '缺陷', exact: true }).check();
    await filterDialog.getByRole('button', { name: '应用', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(filterBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(groupBtn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(groupBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Reopen after Tab-out: draft discarded; toggle again and dismiss via Escape
    await filterBtn.click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true })).not.toBeChecked();
    await page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true }).check();
    await page.keyboard.press('Escape');
    await expect(filterBtn).toHaveAttribute('aria-expanded', 'false');

    // Reopen after Escape: draft discarded; toggle again and dismiss via outside click
    await filterBtn.click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true })).not.toBeChecked();
    await page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true }).check();
    await page.locator('.ws-header').click({ position: { x: 10, y: 10 } });
    await expect(filterBtn).toHaveAttribute('aria-expanded', 'false');

    // Reopen after outside click (and scrolled): draft discarded and bounding box stays in viewport
    await page.evaluate(() => window.scrollTo(0, 120));
    await filterBtn.click();
    const scrolledDesktopBox = await page.getByRole('dialog').boundingBox();
    expect(scrolledDesktopBox).not.toBeNull();
    expect(scrolledDesktopBox!.x).toBeGreaterThanOrEqual(0);
    expect(scrolledDesktopBox!.x + scrolledDesktopBox!.width).toBeLessThanOrEqual(1280);
    expect(scrolledDesktopBox!.y).toBeGreaterThanOrEqual(0);
    expect(scrolledDesktopBox!.y + scrolledDesktopBox!.height).toBeLessThanOrEqual(800);
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true })).not.toBeChecked();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.scrollTo(0, 0));

    // 2. Clicking 导出 CSV inside 更多 closes popover and discards unapplied columnsDraft
    const moreBtn = page.getByRole('button', { name: '更多', exact: true });
    await moreBtn.click();
    const moreDialog = page.getByRole('dialog');
    const pinCheckbox = moreDialog.getByRole('checkbox', { name: '冻结标题列', exact: true });
    const wasChecked = await pinCheckbox.isChecked();
    await pinCheckbox.setChecked(!wasChecked);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      moreDialog.getByRole('link', { name: '导出 CSV', exact: true }).click(),
    ]);
    await download.cancel().catch(() => undefined);
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    await moreBtn.click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '冻结标题列', exact: true })).toBeChecked({
      checked: wasChecked,
    });
    await page.keyboard.press('Escape');

    // 3. CreateItemDialog rejects whitespace-only title with custom validity and succeeds on valid title
    await page.getByRole('button', { name: '新建工作项', exact: true }).click();
    const createDialog = page.getByRole('dialog');
    await expect(createDialog).toBeVisible();
    const titleInput = createDialog.getByLabel('新建标题');
    await titleInput.fill('   ');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(createDialog).toBeVisible();
    await expect(page).not.toHaveURL(/error=invalid/);
    const validationMessage = await titleInput.evaluate((el: HTMLInputElement) => el.validationMessage);
    expect(validationMessage).toBe('标题不能为空');

    await titleInput.fill('弹窗新建验证任务');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(createDialog).not.toBeVisible();
    await expect(page).toHaveURL(new RegExp(`scope=${activeIterId}`));
    const createdToast = page.getByRole('status');
    await expect(createdToast).toContainText('已创建');
    await expect(page.getByRole('link', { name: '弹窗新建验证任务' })).toBeVisible();
    await createdToast.getByRole('link', { name: '查看详情' }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+\/items\//);
    await expect(page.getByLabel('标题', { exact: true })).toHaveValue('弹窗新建验证任务');
  });

  test('scope and permission matrix: backlog, active iteration, archived iteration, admin vs member', async ({
    page,
    context,
    browser,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    // 1. Admin on backlog
    await page.goto(`${projectUrl}?scope=backlog`);
    await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('待办池');
    await expect(page.locator('.ws-header-dates')).toHaveCount(0);
    await expect(page.locator('.ws-header .ws-badge-archived')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '项目设置', exact: true })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
    ).toHaveCount(0);

    // 2. Admin switches to active iteration
    await page.getByRole('button', { name: '切换范围', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /当前迭代/ })
      .click();
    await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('当前迭代');
    await expect(page.locator('.ws-header-dates')).toHaveText('2026-11-01 ~ 2026-11-14');
    await expect(page.locator('.ws-header .ws-badge-archived')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '项目设置', exact: true })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
    ).toBeVisible();

    // Admin can save team views
    await page.getByRole('button', { name: '视图', exact: true }).click();
    const visibilitySelect = page.getByLabel('视图可见性');
    await expect(visibilitySelect).toBeVisible();
    await expect(visibilitySelect.locator('option[value="team"]')).toHaveText('团队视图');
    await page.keyboard.press('Escape');

    // 3. Admin switches to archived iteration
    await page.getByRole('button', { name: '切换范围', exact: true }).click();
    const scopeDialog = page.getByRole('dialog');
    await scopeDialog.locator('summary', { hasText: '历史迭代（1）' }).click();
    await scopeDialog.getByRole('button', { name: /归档迭代/ }).click();
    await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('归档迭代');
    await expect(page.locator('.ws-header .ws-badge-archived')).toHaveText('已归档');
    await expect(page.locator('.ws-header-dates')).toHaveText('2026-10-01 ~ 2026-10-14');
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toHaveCount(0);

    // Board tab on archived iteration also hides 新建工作项
    await page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '看板', exact: true }).click();
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toHaveCount(0);

    // 4. Normal project member permissions
    const memberContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await memberContext.addCookies([{ name: SESSION_COOKIE, value: memberSecret, url: web!.url }]);
      const memberPage = await memberContext.newPage();

      // Active iteration: no 项目设置, has 成员统计, cannot save team views
      await memberPage.goto(`${projectUrl}?scope=${activeIterId}`);
      await expect(memberPage.getByRole('link', { name: '项目设置', exact: true })).toHaveCount(0);
      await expect(
        memberPage.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
      ).toBeVisible();
      await memberPage.getByRole('button', { name: '视图', exact: true }).click();
      await expect(memberPage.getByLabel('视图可见性')).toHaveCount(0);
      await expect(memberPage.getByRole('button', { name: '保存新视图', exact: true })).toBeVisible();
      await memberPage.keyboard.press('Escape');

      // Member can open 成员统计 tab and still has no 项目设置
      await memberPage.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }).click();
      await expect(memberPage.locator('.ws-header')).toBeVisible();
      await expect(memberPage.getByRole('link', { name: '项目设置', exact: true })).toHaveCount(0);

      // Backlog: no 成员统计, no 项目设置, has 新建工作项
      await memberPage.goto(`${projectUrl}?scope=backlog`);
      await expect(
        memberPage.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
      ).toHaveCount(0);
      await expect(memberPage.getByRole('link', { name: '项目设置', exact: true })).toHaveCount(0);
      await expect(memberPage.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
    } finally {
      await memberContext.close();
    }
  });
});
