import { desktopViewports } from './evidence-routes';
import { expect, test } from '@playwright/test';
import { setProjectMembership } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createItem } from '../../src/server/work-items/commands';
import { setIterationArchived } from '../../src/server/work-items/settings';
import { createE2eContext, expectNoPageOverflow, type E2eActor, type E2eContext } from '../support/e2e-harness';

const password = 'Workspace style password 2026!';

test.describe.serial('P1 workspace layout and desktop scrolling', () => {
  let e2e: E2eContext;
  let adminActor: E2eActor;
  let adminSecret = '';
  let memberSecret = '';
  let projectUrl = '';
  let projectId = '';
  let activeIterId = '';

  test.beforeAll(async () => {
    e2e = await createE2eContext({
      login: 'ws_root',
      displayName: '工作区管理员',
      password,
      seed: async (s) => {
        const admin = await s.createReadyUser('ws_admin', '项目管理员');
        const member = await s.createReadyUser('ws_member', '普通成员');
        adminSecret = admin.secret;
        memberSecret = member.secret;
        adminActor = admin.actor;

        const project = await s.makeProject({ code: 'WSP', name: '工作台样式验收', adminUserId: admin.userId });
        projectId = project.id;
        await setProjectMembership(adminActor, project.id, member.userId, 'member');

        const activeIter = await s.makeSprint(project.id, {
          name: '当前迭代',
          startsOn: '2026-11-01',
          endsOn: '2026-11-14',
          actor: adminActor,
        });
        const archivedIter = await s.makeSprint(project.id, {
          name: '归档迭代',
          startsOn: '2026-10-01',
          endsOn: '2026-10-14',
          actor: adminActor,
        });
        activeIterId = activeIter.id;

        await createItem(adminActor, project.id, {
          title: '待办池验证工作项',
          scope: { kind: 'backlog' },
          priority: 'normal',
        });
        await createItem(adminActor, project.id, {
          title:
            '迭代核心任务：验证冻结标题列与宽表横向滚动展示效果，这是一个超长标题用于测试省略号截断不会遮挡其他列内容',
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
      },
    });
    projectUrl = `${e2e.url}/projects/${projectId}`;
  });

  test.afterAll(async () => {
    await e2e?.close();
  });

  test('desktop 1280x800: wide table with workspace rail and seamless shared header across 4 tabs', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await e2e.addSessionCookie(context, adminSecret);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    const header = page.locator('.ws-header');
    await expect(header).toBeVisible();
    await expect(header).toContainText('工作台样式验收');
    await expect(header).toContainText('WSP');
    await expect(
      page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '当前项目' }),
    ).toHaveAttribute('aria-current', 'page');

    const tableScroll = page.locator('.work-table-scroll');
    await expect(tableScroll).toBeVisible();
    const tableBox = await tableScroll.boundingBox();
    expect(tableBox).not.toBeNull();
    expect(tableBox!.width).toBeGreaterThanOrEqual(1280 * 0.85);

    const title = page.getByRole('link', { name: /迭代核心任务：/ });
    const row = page.getByRole('row').filter({ has: title });
    const actions = row.locator('.work-title-edit-btn');
    const titleWidth = () => title.evaluate((el) => el.clientWidth);
    await header.hover();
    await expect(actions).toHaveCount(2);
    await expect(actions.first()).toHaveCSS('opacity', '0');
    const fullWidth = await titleWidth();
    await row.locator('.work-cell-number').hover();
    await expect(actions.first()).toHaveCSS('opacity', '1');
    await expect(actions.last()).toHaveCSS('opacity', '1');
    expect(await titleWidth()).toBeLessThan(fullWidth);
    await header.hover();
    expect(await titleWidth()).toBe(fullWidth);
    await title.focus();
    await page.keyboard.press('Tab');
    await expect(actions.first()).toBeFocused();
    await expect(actions.first()).toHaveCSS('opacity', '1');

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
      await expect(
        page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '当前项目' }),
      ).toHaveAttribute('aria-current', 'page');
    }
  });

  test('项目管理员与工作区管理员分离，旧项目失权回退项目库', async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const projectPath = `/projects/${projectId}`;
    const loginName = 'ws_temp_1280';
    const member = await e2e.createReadyUser(loginName, '临时项目成员');
    await setProjectMembership(adminActor, projectId, member.userId, 'member');
    // 换号会撤销当前会话，不能复用其它回归用例的管理员凭据。
    const session = await login('ws_admin', password);
    await context.addCookies([{ name: SESSION_COOKIE, value: session.secret, url: e2e.url }]);
    await page.goto(projectUrl);
    const rail = page.getByRole('navigation', { name: '工作区导航' });
    await expect(rail).toHaveCSS('width', '76px');
    const current = rail.getByRole('link', { name: '当前项目' });
    const admin = rail.getByRole('link', { name: '工作区管理' });
    await expect(admin).toHaveCount(0);
    await expect(current).toHaveAttribute('href', projectPath);
    await rail.getByRole('link', { name: '工作台' }).click();
    await expect(page).toHaveURL(`${e2e.url}/my-tasks`);
    await expect(current).toHaveAttribute('href', projectPath);
    await rail.getByRole('button', { name: '账户菜单' }).click();
    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page).toHaveURL(`${e2e.url}/login`);
    await expect(rail).toHaveCount(0);
    await page.getByLabel('登录名').fill(loginName);
    await page.getByLabel('密码或临时凭据').fill(password);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(rail).toBeVisible();
    await rail.getByRole('link', { name: '工作台' }).click();
    await expect(page).toHaveURL(`${e2e.url}/my-tasks`);
    await expect(current).toHaveAttribute('href', '/projects');
    await current.click();
    await expect(page).toHaveURL(`${e2e.url}/projects`);
    await page.goto(projectUrl);
    await rail.getByRole('link', { name: '工作台' }).click();
    await expect(page).toHaveURL(`${e2e.url}/my-tasks`);
    await expect(current).toHaveAttribute('href', projectPath);
    await setProjectMembership(adminActor, projectId, member.userId, null);
    await page.reload();
    await expect(rail).toBeVisible();
    await expect(admin).toHaveCount(0);
    await expect(current).toHaveAttribute('href', '/projects');
    await current.click();
    await expect(page).toHaveURL(`${e2e.url}/projects`);
  });

  test('禁用会话存储时仅在项目内保留当前入口', async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await e2e.addSessionCookie(context, memberSecret);
    await page.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          throw new DOMException('会话存储不可用', 'SecurityError');
        },
      });
    });
    await page.goto(projectUrl);
    const rail = page.getByRole('navigation', { name: '工作区导航' });
    const current = rail.getByRole('link', { name: '当前项目' });
    await expect(current).toHaveAttribute('href', `/projects/${projectId}`);
    await rail.getByRole('link', { name: '工作台' }).click();
    await expect(rail.getByRole('link', { name: '工作台' })).toHaveAttribute('aria-current', 'page');
    await expect(current).toHaveAttribute('href', '/projects');
  });

  for (const viewport of desktopViewports) {
    test(`宽表打开详情后可继续操作（${viewport.width}×${viewport.height}）`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await e2e.addSessionCookie(context, adminSecret);
      await page.goto(`${projectUrl}?scope=${activeIterId}`);
      await expect(page.getByRole('navigation', { name: '工作区导航' })).toHaveCSS('width', '76px');

      await page.getByRole('button', { name: '更多', exact: true }).click();
      const moreDialog = page.getByRole('dialog');
      await expect(moreDialog).toBeVisible();
      await moreDialog.getByRole('checkbox', { name: '冻结标题列', exact: true }).check();
      const showColumnButtons = moreDialog.getByRole('button', { name: /^显示/ });
      while ((await showColumnButtons.count()) > 0) {
        await showColumnButtons.first().click();
      }
      await moreDialog.getByRole('button', { name: '应用', exact: true }).click();
      await expect(moreDialog).toHaveCount(0);

      const pinnedTitleCell = page.locator('.work-table-body .work-table-td.work-table-pinned').first();
      await expect(pinnedTitleCell).toBeVisible();

      const headers = page.locator('.work-table-head .work-table-th');
      const selectedColumns = await headers.allTextContents();
      const trigger = page.getByRole('link', { name: /迭代核心任务：/ });
      await expect(trigger).toBeVisible();
      await trigger.click();

      const panel = page.getByRole('region', { name: '工作项详情' });
      await expect(panel).toBeVisible();
      const title = panel.getByLabel('标题', { exact: true });
      await expect(title).toHaveValue(/迭代核心任务：/);
      await expect(headers).toHaveText(selectedColumns);
      const scroll = panel.locator('.item-detail-scroll');
      const save = panel.getByRole('button', { name: '保存工作项' });
      const description = panel.getByRole('textbox', { name: '详情描述', exact: true });
      await expect(save).toBeInViewport({ ratio: 1 });
      await expect(panel.getByLabel('负责人', { exact: true }).first()).toBeInViewport({ ratio: 1 });
      const due = panel.getByLabel('截止日期', { exact: true });
      await expect(due).toBeInViewport({ ratio: 1 });
      expect((await due.boundingBox())!.y).toBeLessThan((await description.boundingBox())!.y);
      for (const area of [title, scroll]) {
        expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        expect(await area.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      }
      const firstTab = panel.getByRole('tab', { name: '详情描述' });
      await firstTab.press('ArrowRight');
      await expect(panel.getByRole('tab', { name: /子任务与关联/, selected: true })).toBeFocused();
      await page.keyboard.press('Home');
      await expect(firstTab).toBeFocused();
      const original = await title.inputValue();
      await title.focus();
      await page.keyboard.press('Enter');
      await expect(title).toHaveValue(original);
      await expect(save).toBeDisabled();
      await panel.getByLabel('负责人', { exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(panel.getByLabel('类型', { exact: true })).toBeFocused();
      await panel.getByLabel('预估人天', { exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(panel.getByLabel('开始日期', { exact: true })).toBeFocused();
      await title.fill('长'.repeat(240));
      expect(await title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await expect(save).toBeEnabled();
      const archiveBtn = panel.getByRole('button', { name: '归档工作项' });
      await expect(archiveBtn).toBeDisabled();
      await expect(archiveBtn).toHaveAttribute('title', '请先保存或放弃当前修改后再归档');
      await scroll.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expect(save).toBeInViewport({ ratio: 1 });
      await title.fill(original);
      await scroll.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(save).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      const tableScroll = page.locator('.work-table-scroll');
      const titleResizeHandle = page.getByRole('separator', { name: '调整标题列宽' }).first();
      const needsOverflow = await tableScroll.evaluate((el) => el.scrollWidth <= el.clientWidth);
      if (needsOverflow) {
        await titleResizeHandle.focus();
        for (let step = 0; step < 8; step += 1) {
          await page.keyboard.press('Shift+ArrowRight');
        }
      }
      const containerLeft = (await tableScroll.boundingBox())!.x;
      const scrolledLeft = await tableScroll.evaluate((el) => {
        el.scrollLeft = Math.min(200, el.scrollWidth - el.clientWidth);
        return el.scrollLeft;
      });
      expect(scrolledLeft).toBeGreaterThan(0);
      const pinnedLeft = (await pinnedTitleCell.boundingBox())!.x;
      expect(Math.abs(pinnedLeft - containerLeft)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (needsOverflow) {
        await titleResizeHandle.focus();
        await page.keyboard.press('Home');
      }

      await panel.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(panel).toHaveCount(0);
      const afterClose = await tableScroll.evaluate((el) => ({
        scrollLeft: el.scrollLeft,
        maxScrollLeft: Math.max(0, el.scrollWidth - el.clientWidth),
      }));
      expect(afterClose.scrollLeft).toBe(Math.min(scrolledLeft, afterClose.maxScrollLeft));
      await expect(trigger).toBeFocused();
    });
  }

  test('desktop 1280x800: no page horizontal overflow, toolbar, in-viewport popovers, scrollable table with sticky title', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await e2e.addSessionCookie(context, adminSecret);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    const tableScroll = page.locator('.work-table-scroll');
    await expect(tableScroll).toBeVisible();
    await expectNoPageOverflow(page);

    // Toolbar fits the viewport
    const toolbar = page.getByRole('toolbar', { name: '表格工具栏' });
    const toolbarBox = await toolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.x + toolbarBox!.width).toBeLessThanOrEqual(1280);

    // More popover stays within viewport bounds and enables frozen title column
    await page.getByRole('button', { name: '更多', exact: true }).click();
    const moreDialog = page.getByRole('dialog');
    await expect(moreDialog).toBeVisible();
    const moreBox = await moreDialog.boundingBox();
    expect(moreBox).not.toBeNull();
    expect(moreBox!.x).toBeGreaterThanOrEqual(0);
    expect(moreBox!.x + moreBox!.width).toBeLessThanOrEqual(1280);
    expect(moreBox!.y).toBeGreaterThanOrEqual(0);
    expect(moreBox!.y + moreBox!.height).toBeLessThanOrEqual(800);
    await expectNoPageOverflow(page);

    await moreDialog.getByRole('checkbox', { name: '冻结标题列', exact: true }).check();
    await moreDialog.getByRole('button', { name: '应用', exact: true }).click();

    const pinnedTitleCell = page.locator('.work-table-body .work-table-td.work-table-pinned').first();
    await expect(pinnedTitleCell).toBeVisible();

    // Widen title column via keyboard resize handle to verify horizontal scroll keeps frozen title pinned
    const titleResizeHandle = page.getByRole('separator', { name: '调整标题列宽' }).first();
    await titleResizeHandle.focus();
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Shift+ArrowRight');
    }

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
    await titleResizeHandle.focus();
    await page.keyboard.press('Home');
    await expectNoPageOverflow(page);

    // Changes page wraps wide table in .ws-scroll-x with horizontal scrollability
    await page
      .getByRole('navigation', { name: '项目视图' })
      .getByRole('link', { name: '变更记录', exact: true })
      .click();
    await expect(page).toHaveURL(/\/changes/);
    const changesScroll = page.locator('.ws-scroll-x').last();
    await expect(changesScroll.locator('table')).toBeVisible();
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
    await e2e.addSessionCookie(context, adminSecret);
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
});
