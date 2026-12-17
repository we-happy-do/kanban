import { desktopViewports, wideDesktop } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { resolveTimezone, todayInTimezone } from '../../src/server/reporting/timezone';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const PASSWORD = 'P7B Links Timeline e2e password 2026!';
const MS_PER_DAY = 86_400_000;

function addIsoDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + deltaDays * MS_PER_DAY).toISOString().slice(0, 10);
}

async function expectNoOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);
}

test.describe.serial('P7B: 工作项关联依赖、阻塞软提醒与时间线排期视图 E2E', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;

  let adminSecret = '';
  let projectId = '';
  const projectCode = 'LNK';
  let iterId = '';
  let emptyPastIterId = '';
  let todayIso = '';

  let statusDoingName = '';
  let parentP!: { id: string; number: number; title: string };
  let childP1!: { id: string; number: number; title: string };
  let itemA!: { id: string; number: number; title: string };
  let itemB!: { id: string; number: number; title: string };
  let itemC!: { id: string; number: number; title: string };
  let itemU!: { id: string; number: number; title: string };
  let itemBacklogD!: { id: string; number: number; title: string };

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p7b_admin', displayName: '管理员张三', password: PASSWORD })),
      };
      adminSecret = (await login('p7b_admin', PASSWORD)).secret;

      const bob = await createAccount(root, { login: 'p7b_bob', displayName: '成员李四' });

      const project = await createProject(root, {
        code: projectCode,
        name: '关联与时间线项目',
        adminUserId: root.userId,
      });
      projectId = project.id;
      await setProjectMembership(root, project.id, bob.userId, 'member');

      todayIso = todayInTimezone(resolveTimezone());
      const iteration = await saveIteration(root, project.id, {
        name: 'P7B 验收迭代',
        startsOn: addIsoDays(todayIso, -6),
        endsOn: addIsoDays(todayIso, 20),
      });
      iterId = iteration.id;
      const emptyPastIteration = await saveIteration(root, project.id, {
        name: 'P7B 历史空迭代',
        startsOn: addIsoDays(todayIso, -60),
        endsOn: addIsoDays(todayIso, -40),
      });
      emptyPastIterId = emptyPastIteration.id;
      const iterScope = { kind: 'iteration' as const, iterationId: iterId };

      const statuses = await listStatuses(root, project.id);
      const todo = statuses.find((s) => s.category === 'unstarted')!;
      const doing = statuses.find((s) => s.category === 'started')!;
      statusDoingName = doing.name;

      parentP = await createItem(root, project.id, {
        title: '需求父项 P',
        type: 'requirement',
        scope: iterScope,
        statusId: todo.id,
        assigneeId: root.userId,
        estimateDays: 10,
      });

      childP1 = await createItem(root, project.id, {
        title: '父项子任务 P1',
        type: 'task',
        scope: iterScope,
        parentId: parentP.id,
        statusId: todo.id,
        assigneeId: bob.userId,
        startDate: addIsoDays(todayIso, -3),
        dueDate: addIsoDays(todayIso, 1),
        estimateDays: 4,
      });

      itemA = await createItem(root, project.id, {
        title: '前置依赖任务 A',
        type: 'task',
        scope: iterScope,
        statusId: todo.id,
        assigneeId: root.userId,
        startDate: addIsoDays(todayIso, -4),
        dueDate: addIsoDays(todayIso, 2),
        estimateDays: 6,
      });

      itemB = await createItem(root, project.id, {
        title: '受阻主任务 B',
        type: 'task',
        scope: iterScope,
        statusId: todo.id,
        assigneeId: bob.userId,
        startDate: addIsoDays(todayIso, -1),
        dueDate: addIsoDays(todayIso, 3),
        estimateDays: 5,
      });

      itemC = await createItem(root, project.id, {
        title: '普通关联任务 C',
        type: 'task',
        scope: iterScope,
        statusId: todo.id,
        assigneeId: root.userId,
        startDate: addIsoDays(todayIso, 4),
        dueDate: addIsoDays(todayIso, 6),
        estimateDays: 3,
      });

      itemU = await createItem(root, project.id, {
        title: '待排期任务 U',
        type: 'task',
        scope: iterScope,
        statusId: todo.id,
        assigneeId: bob.userId,
        estimateDays: 3,
      });

      itemBacklogD = await createItem(root, project.id, {
        title: '循环校验待办 D',
        type: 'task',
        scope: { kind: 'backlog' },
        statusId: todo.id,
        assigneeId: root.userId,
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

  test('1. 工作项关联依赖、环形依赖校验、表格/看板阻塞徽章与软提醒状态流转', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
    await page.getByRole('link', { name: itemB.title, exact: true }).click();
    await page.waitForURL(new RegExp(`item=${itemB.id}`));

    const drawer = page.getByRole('region', { name: '工作项详情' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('tab', { name: /^子任务与关联/ }).click();

    const linksCard = drawer.getByRole('region', { name: '关联与依赖' });
    await expect(linksCard).toContainText('暂无关联工作项');

    const addLink = async (direction: 'blocked_by' | 'blocks' | 'relates_to', targetTitle: string) => {
      await linksCard.getByRole('button', { name: '+ 添加关联' }).click();
      await linksCard.getByLabel('关联方向').selectOption(direction);
      const searchInput = linksCard.getByLabel('搜索关联工作项');
      await searchInput.fill(targetTitle);
      const option = page.getByRole('option', { name: new RegExp(targetTitle) });
      await expect(option).toBeVisible();
      await option.click();
    };

    // Add predecessor A (blocked_by) -> top blocked banner & LinksSection update
    await addLink('blocked_by', itemA.title);
    const banner = drawer.getByRole('status', { name: '前置依赖阻塞预警' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('当前被 1 个未完成前置项阻塞');
    await expect(banner).toContainText(itemA.title);
    await expect(linksCard).toContainText('前置依赖（被阻塞）');
    await expect(linksCard).toContainText(itemA.title);

    // Add ordinary relation C (relates_to)
    await addLink('relates_to', itemC.title);
    await expect(linksCard).toContainText('普通关联');
    await expect(linksCard).toContainText(itemC.title);
    await expect(linksCard.getByLabel('关联总数')).toHaveText('2');

    // Add downstream backlog item D (B blocks D) to allow multi-hop cycle test A -> B -> D -> A from A's drawer
    await addLink('blocks', itemBacklogD.title);
    await expect(linksCard).toContainText('阻塞以下工作项');
    await expect(linksCard).toContainText(itemBacklogD.title);
    await expect(banner).toContainText('当前被 1 个未完成前置项阻塞');

    // Navigate to A's drawer via BlockedBanner link and attempt cycle D blocks A
    await banner.getByRole('link', { name: new RegExp(itemA.title) }).click();
    await page.waitForURL(new RegExp(`item=${itemA.id}`));
    await expect(drawer.locator('.item-subbar-key')).toHaveText(`${projectCode}-${itemA.number}`);
    await drawer.getByRole('tab', { name: /^子任务与关联/ }).click();
    await expect(linksCard).toContainText('阻塞以下工作项');
    await expect(linksCard).toContainText(itemB.title);

    await addLink('blocked_by', itemBacklogD.title);
    await expect(linksCard.getByRole('alert')).toContainText('创建该前置依赖会形成循环依赖，请检查链路');
    await linksCard.getByRole('button', { name: '取消', exact: true }).click();

    // Close drawer -> verify Table shows 阻塞 1 badge on B and 已阻塞 quick filter narrows to B
    await drawer.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(drawer).toHaveCount(0);

    const rowB = page.locator('.work-table-body [role="row"]', {
      has: page.getByRole('link', { name: itemB.title, exact: true }),
    });
    const rowA = page.locator('.work-table-body [role="row"]', {
      has: page.getByRole('link', { name: itemA.title, exact: true }),
    });
    await expect(rowB).toContainText('阻塞 1');
    await expect(rowA).not.toContainText('阻塞 1');

    await page.getByRole('link', { name: '已阻塞', exact: true }).click();
    await page.waitForURL(/qf=blocked/);
    await expect(page.getByRole('link', { name: itemB.title, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: itemA.title, exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: itemC.title, exact: true })).toHaveCount(0);

    // Reset quick filter before switching to Board so we verify both unfiltered badge and filtered narrowing
    await page.getByRole('link', { name: '重置', exact: true }).click();
    await page.waitForURL((url) => !url.searchParams.has('qf'));

    // Switch to Board -> verify 阻塞 1 badge and 已阻塞 filter
    await page.getByRole('link', { name: '看板', exact: true }).click();
    await page.waitForURL(/tab=board/);
    await expect(page.getByRole('region', { name: '工作项看板' })).toBeVisible();

    const cardB = page.locator('article.board-card', {
      has: page.getByRole('link', { name: new RegExp(itemB.title) }),
    });
    await expect(cardB).toContainText('阻塞 1');

    await page.getByRole('link', { name: '已阻塞', exact: true }).click();
    await page.waitForURL(/qf=blocked/);
    await expect(cardB).toBeVisible();
    await expect(
      page.locator('article.board-card', { has: page.getByRole('link', { name: new RegExp(itemA.title) }) }),
    ).toHaveCount(0);

    // Open B in drawer, move status to started -> saves directly with soft warning toast (no blocking dialog)
    await cardB.getByRole('link', { name: new RegExp(itemB.title) }).click();
    await page.waitForURL(new RegExp(`item=${itemB.id}`));
    const boardDrawer = page.locator('section.item-drawer-panel[role="dialog"]');
    await expect(boardDrawer).toBeVisible();

    await boardDrawer.getByRole('combobox', { name: '状态', exact: true }).click();
    await page.getByRole('option', { name: statusDoingName, exact: true }).click();
    await boardDrawer.getByRole('button', { name: '保存工作项', exact: true }).click();

    await expect(page.getByRole('status').filter({ hasText: '状态已更新，但仍有 1 个前置依赖未完成' })).toBeVisible();
    await expect(boardDrawer.getByRole('status').filter({ hasText: /已保存工作项/ })).toBeVisible();
    await expect(boardDrawer.getByRole('combobox', { name: '状态', exact: true })).toContainText(statusDoingName);
    await expect(boardDrawer.getByRole('status', { name: '前置依赖阻塞预警' })).toBeVisible();

    await boardDrawer.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(boardDrawer).toHaveCount(0);
  });

  test('2. 时间线排期、父项包络、一键排期、依赖冲突连线、拖拽平移/拉伸、分组与刻度切换', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
    await page.getByRole('link', { name: '时间线', exact: true }).click();
    await page.waitForURL(/tab=timeline/);

    const grid = page.getByRole('region', { name: '时间线排期' });
    await expect(grid).toBeVisible();

    // Scheduled items render explicit bars, undated parent renders envelope bar
    const barP = page.locator(`[data-timeline-bar="${parentP.id}"]`);
    const barP1 = page.locator(`[data-timeline-bar="${childP1.id}"]`);
    const barA = page.locator(`[data-timeline-bar="${itemA.id}"]`);
    const barB = page.locator(`[data-timeline-bar="${itemB.id}"]`);
    const barC = page.locator(`[data-timeline-bar="${itemC.id}"]`);
    const barU = page.locator(`[data-timeline-bar="${itemU.id}"]`);

    await expect(barP).toBeVisible();
    await expect(barP).toHaveAttribute('data-bar-kind', 'envelope');
    await expect(barP1).toBeVisible();
    await expect(barP1).toHaveAttribute('data-bar-kind', 'explicit');
    await expect(barA).toBeVisible();
    await expect(barA).toHaveAttribute('data-bar-kind', 'explicit');
    await expect(barB).toBeVisible();
    await expect(barB).toHaveAttribute('data-bar-kind', 'explicit');
    await expect(barC).toBeVisible();
    await expect(barC).toHaveAttribute('data-bar-kind', 'explicit');
    await expect(barU).toHaveCount(0);

    // Unscheduled item U appears in 未排期工作项 -> 一键排期 moves onto timeline & persists across reload
    const unscheduledSection = page.getByRole('region', { name: '未排期工作项' });
    await unscheduledSection.getByRole('button', { name: /未排期工作项（1）/ }).click();
    const uRow = unscheduledSection.locator('li', { hasText: itemU.title });
    await expect(uRow).toBeVisible();

    const scheduleToast = page.getByRole('status').filter({ hasText: '已更新排期' });
    await uRow.getByRole('button', { name: '一键排期' }).click();
    await expect(barU).toBeVisible();
    await expect(barU).toHaveAttribute('data-bar-kind', 'explicit');
    await expect(unscheduledSection).toContainText('未排期工作项（0）');
    await expect(scheduleToast.last()).toBeVisible();

    await page.reload();
    await expect(scheduleToast).toHaveCount(0);
    await expect(barU).toBeVisible();
    await expect(unscheduledSection).toContainText('未排期工作项（0）');

    // SVG dependency connector between A and B marks data-conflict="true"
    const connectorSvg = page.getByRole('group', { name: '前置依赖连线' });
    await expect(connectorSvg).toBeVisible();
    const connectorPath = connectorSvg.locator('path[data-connector-id]');
    await expect(connectorPath).toHaveCount(1);
    await expect(connectorPath).toHaveAttribute('data-conflict', 'true');
    await expect(connectorSvg.locator('title')).toContainText('排期倒挂');

    // Drag B bar body +5 days (+90px at week scale pxPerDay=18) -> clears conflict & persists across reload
    const expectedMoveStart = addIsoDays(todayIso, 4);
    const expectedMoveEnd = addIsoDays(todayIso, 8);
    const barBBody = barB.locator('[role="button"]');
    await barBBody.scrollIntoViewIfNeeded();
    const bodyBox = await barBBody.boundingBox();
    if (!bodyBox) throw new Error('barB body bounding box missing');

    await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(bodyBox.x + bodyBox.width / 2 + 90, bodyBox.y + bodyBox.height / 2, { steps: 10 });
    await page.mouse.up();

    await expect(page.locator('section.item-drawer-panel')).toHaveCount(0);
    await expect(barBBody).toHaveAttribute('aria-label', new RegExp(`${expectedMoveStart} ~ ${expectedMoveEnd}`));
    await expect(connectorPath).toHaveAttribute('data-conflict', 'false');
    await expect(scheduleToast.last()).toBeVisible();

    await page.reload();
    await expect(scheduleToast).toHaveCount(0);
    await expect(barBBody).toHaveAttribute('aria-label', new RegExp(`${expectedMoveStart} ~ ${expectedMoveEnd}`));
    await expect(connectorPath).toHaveAttribute('data-conflict', 'false');

    // Drag B right resize handle +2 days (+36px at week scale pxPerDay=18) -> persists across reload
    const expectedResizedEnd = addIsoDays(todayIso, 10);
    await barB.hover();
    const resizeHandle = barB.getByRole('button', { name: '调整截止日期', exact: true });
    const handleBox = await resizeHandle.boundingBox();
    if (!handleBox) throw new Error('barB resize handle bounding box missing');

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2 + 36, handleBox.y + handleBox.height / 2, { steps: 6 });
    await page.mouse.up();

    await expect(barBBody).toHaveAttribute('aria-label', new RegExp(`${expectedMoveStart} ~ ${expectedResizedEnd}`));
    await expect(scheduleToast.last()).toBeVisible();

    await page.reload();
    await expect(scheduleToast).toHaveCount(0);
    await expect(barBBody).toHaveAttribute('aria-label', new RegExp(`${expectedMoveStart} ~ ${expectedResizedEnd}`));

    // Switch to 按负责人 grouping
    const groupBar = page.getByRole('group', { name: '分组方式' });
    await groupBar.getByRole('button', { name: '按负责人', exact: true }).click();
    await page.waitForURL(/group=assignee/);
    await expect(groupBar.getByRole('button', { name: '按负责人', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(grid.getByRole('button', { name: '管理员张三' })).toBeVisible();
    await expect(grid.getByRole('button', { name: '成员李四' })).toBeVisible();
    await expect(barP).toHaveAttribute('data-bar-kind', 'envelope');

    // Switch between 日 and 周 scales
    const weekBox = await barB.boundingBox();
    const scaleBar = page.getByRole('group', { name: '时间刻度' });
    await scaleBar.getByRole('button', { name: '日', exact: true }).click();
    await page.waitForURL(/scale=day/);
    await expect(scaleBar.getByRole('button', { name: '日', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await barB.boundingBox())?.width ?? 0).toBeGreaterThan((weekBox?.width ?? 0) * 1.8);

    await scaleBar.getByRole('button', { name: '周', exact: true }).click();
    await expect(scaleBar.getByRole('button', { name: '周', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // Click bar to open detail drawer
    await barBBody.scrollIntoViewIfNeeded();
    await barBBody.click();
    await page.waitForURL(new RegExp(`item=${itemB.id}`));
    const drawer = page.locator('section.item-drawer-panel[role="dialog"]');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText(`${projectCode}-${itemB.number}`);
    await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue(itemB.title);
    await expect(drawer.locator('input[name="startDate"]')).toHaveValue(expectedMoveStart);
    await expect(drawer.locator('input[name="dueDate"]')).toHaveValue(expectedResizedEnd);
  });

  test('3. 时间线页及抽屉在 1280×800 与 1920×1080 双视口零横向溢出', async ({ context, page }) => {
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    // Desktop 1280x800
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=timeline`);
    await expect(page.getByRole('region', { name: '时间线排期' })).toBeVisible();
    await expectNoOverflow(page);

    await page.locator(`[data-timeline-bar="${itemB.id}"] [role="button"]`).click();
    const drawer = page.locator('section.item-drawer-panel[role="dialog"]');
    await expect(drawer).toBeVisible();
    await expectNoOverflow(page);

    // Wide 1920x1080
    await page.setViewportSize(wideDesktop);
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=timeline`);
    await expect(page.getByRole('region', { name: '时间线排期' })).toBeVisible();
    await expectNoOverflow(page);

    await page
      .getByRole('region', { name: '时间线排期' })
      .getByRole('button', { name: new RegExp(itemB.title) })
      .first()
      .click();
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText(`${projectCode}-${itemB.number}`);
    await expectNoOverflow(page);
  });

  test('4. 定位今天后任务列仍可见、日周刻度切换与无今日空迭代新建', async ({ context, page }) => {
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=timeline&scale=day`);

      const grid = page.getByRole('region', { name: '时间线排期' });
      await expect(grid).toBeVisible();

      // 日刻度内定位今天，确认唯一今日刻度语义且冻结任务列可见
      const todayButton = page.getByRole('button', { name: '今天', exact: true });
      await expect(todayButton).toBeEnabled();
      await todayButton.click();
      await expect(grid.locator('[aria-current="date"]')).toHaveCount(1);
      await expect(grid.getByText('编号 / 标题')).toBeInViewport();

      // 横向滚动时间线后，冻结任务列仍保持在视口内
      await grid.evaluate((el) => {
        const scroller = el.querySelector<HTMLElement>('.overflow-auto');
        if (scroller) scroller.scrollLeft = Math.max(400, scroller.scrollWidth);
      });
      await expect(grid.getByText('编号 / 标题')).toBeInViewport();

      // 切周刻度后不再标记日刻度 aria-current="date"，切回日刻度后恢复
      const scaleBar = page.getByRole('group', { name: '时间刻度' });
      await scaleBar.getByRole('button', { name: '周', exact: true }).click();
      await expect(scaleBar.getByRole('button', { name: '周', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(grid.locator('[aria-current="date"]')).toHaveCount(0);

      await scaleBar.getByRole('button', { name: '日', exact: true }).click();
      await page.waitForURL(/scale=day/);
      await expect(scaleBar.getByRole('button', { name: '日', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(grid.locator('[aria-current="date"]')).toHaveCount(1);
      await expect(grid.getByText('编号 / 标题')).toBeInViewport();
      await expectNoOverflow(page);

      // 不包含今天的空迭代：无今日刻度语义、定位按钮禁用，但保留新建入口
      await page.goto(`${web!.url}/projects/${projectId}?scope=${emptyPastIterId}&tab=timeline&scale=day`);
      await expect(grid).toBeVisible();
      await expect(grid.locator('[aria-current="date"]')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '今天', exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: '新建工作项' })).toBeVisible();
      await expectNoOverflow(page);
    }

    // 在空迭代中实际通过工具栏新建入口创建工作项
    await page.setViewportSize(desktopViewports[0]);
    await page.goto(`${web!.url}/projects/${projectId}?scope=${emptyPastIterId}&tab=timeline&scale=day`);
    await page.getByRole('button', { name: '新建工作项' }).click();
    const createDialog = page.getByRole('dialog', { name: '新建工作项' });
    await expect(createDialog).toBeVisible();
    await createDialog.getByLabel('新建标题', { exact: true }).fill('空迭代新建任务');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(createDialog).toHaveCount(0);
    await expect(page.getByRole('region', { name: '未排期工作项' })).toContainText('空迭代新建任务');
  });
});
