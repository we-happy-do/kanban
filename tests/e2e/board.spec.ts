import { expect, test } from '@playwright/test';
import { desktopViewports } from './evidence-routes';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { db } from '../../src/server/db';

test('finishes_card_from_table_filtered_to_open_statuses', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Board browser password 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '看板负责人', password })),
    };
    const p = await createProject(actor, { code: 'FLOW', name: '看板联动', adminUserId: actor.userId });
    const i = await saveIteration(actor, p.id, { name: '当前迭代', startsOn: '2026-10-01', endsOn: '2026-10-10' });
    const archivedIter = await saveIteration(actor, p.id, {
      name: '历史归档迭代',
      startsOn: '2026-09-01',
      endsOn: '2026-09-10',
    });
    await setIterationArchived(actor, p.id, archivedIter.id, true);
    const scope = { kind: 'iteration' as const, iterationId: i.id };
    const [open, , done] = await listStatuses(actor, p.id);
    const task = await createItem(actor, p.id, { title: '拖入完成列', scope, assigneeId: actor.userId });
    await createItem(actor, p.id, { title: '不匹配类型', scope, type: 'defect' });
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${p.id}?scope=${i.id}`);
    await expect(page.getByRole('link', { name: '看板', exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^筛选/ }).click();
    await page.getByRole('checkbox', { name: open.name, exact: true }).check();
    await page.getByRole('checkbox', { name: '任务', exact: true }).check();
    await page.getByRole('button', { name: '应用', exact: true }).click();
    await expect(page).toHaveURL(/config=/);
    await expect(page.getByRole('button', { name: /^筛选/ }).locator('.ws-popover-badge')).toHaveText('2');
    await page.getByRole('button', { name: '更多', exact: true }).click();
    await page.getByRole('link', { name: '已归档', exact: true }).click();
    const archiveBanner = page.getByRole('region', { name: '归档模式' });
    await expect(archiveBanner).toBeVisible();
    await expect(archiveBanner.getByRole('link', { name: '返回当前工作项' })).toBeVisible();
    await expect(page.getByRole('button', { name: '新建工作项' })).toHaveCount(0);
    await page.getByRole('link', { name: '看板', exact: true }).click();
    await expect(page.getByRole('button', { name: '新建工作项' })).toBeVisible();
    const boardUrl = new URL(page.url());
    expect(boardUrl.searchParams.get('scope')).toBe(i.id);
    expect(boardUrl.searchParams.has('archived')).toBe(false);
    await expect(page.getByText('表格的状态筛选不作用于看板')).toBeVisible();
    await page.getByRole('button', { name: '新建工作项' }).click();
    const createDialog = page.getByRole('dialog');
    await expect(createDialog).toBeVisible();
    await expect(createDialog.getByLabel('新建标题')).toBeVisible();
    await expect(createDialog.getByLabel('初始状态')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(createDialog).not.toBeVisible();
    const legacyUrl = new URL(boardUrl);
    legacyUrl.searchParams.set('archived', '1');
    await page.goto(legacyUrl.href);
    await expect(page.getByRole('button', { name: '新建工作项' })).toBeVisible();
    await expect(page.getByRole('link', { name: '表格', exact: true })).not.toHaveAttribute('href', /archived=/);
    await expect(page.getByRole('link', { name: /不匹配类型/ })).toHaveCount(0);

    const filter = page.getByRole('button', { name: /^筛选/ });
    const clear = page.getByRole('button', { name: '清空', exact: true });
    await filter.click();
    await clear.click();
    await expect(clear).toBeHidden();
    await expect(page.getByRole('link', { name: /不匹配类型/ })).toBeVisible();
    await expect(page.getByText('表格的状态筛选不作用于看板')).toBeVisible();

    // ColumnHeaderMenu keyboard navigation (Review Focus #2)
    const colMenuTrigger = page.getByRole('button', { name: '列操作 进行中' });
    await expect(colMenuTrigger).toBeVisible();
    await colMenuTrigger.click();
    const colMenu = page.getByRole('menu');
    await expect(colMenu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    const focusedMenuItem = await colMenu.evaluate((menu) => ({
      role: document.activeElement?.getAttribute('role') ?? null,
      insideMenu: Boolean(document.activeElement && menu.contains(document.activeElement)),
    }));
    expect(focusedMenuItem).toEqual({ role: 'menuitem', insideMenu: true });
    await page.keyboard.press('Escape');
    await expect(colMenu).toBeHidden();
    await expect(colMenuTrigger).toBeFocused();
    const handle = page.getByTestId(`drag-${task.id}`);
    const column = page.getByRole('region', { name: '已完成', exact: true });
    await expect(column).toBeVisible();
    await handle.scrollIntoViewIfNeeded();
    const a = await handle.boundingBox(),
      b = await column.boundingBox();
    if (!a || !b) throw new Error('board drag nodes are missing');
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2, { steps: 2 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 18 });
    await page.mouse.up();
    await expect(column.getByRole('link', { name: /FLOW-1.*拖入完成列/ })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '状态已更新' })).toBeVisible();
    await column.getByRole('link', { name: /FLOW-1/ }).click();
    await expect(page.getByRole('combobox', { name: '状态', exact: true })).toContainText(done.name);
    await expect(page.getByRole('combobox', { name: '负责人', exact: true })).toContainText('看板负责人');
    await page.goBack();
    await page.getByRole('link', { name: '表格', exact: true }).click();
    await expect(page.getByRole('region', { name: '工作项表格' })).toBeVisible();
    await expect(page.getByRole('link', { name: '拖入完成列' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '不匹配类型' })).toBeVisible();
    await page.getByRole('link', { name: '时间线', exact: true }).click();
    await expect(page.getByRole('region', { name: '时间线排期' })).toBeVisible();
    await expect(filter.locator('.ws-popover-badge')).toHaveText('1');
    await filter.click();
    await clear.click();
    await expect(clear).toBeHidden();
    await expect(filter.locator('.ws-popover-badge')).toHaveCount(0);
    await page.getByRole('link', { name: '表格', exact: true }).click();
    await expect(page.getByRole('link', { name: '拖入完成列' })).toBeVisible();
    await page.getByRole('link', { name: '成员统计' }).click();
    await expect(
      page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '看板负责人' }) }),
    ).toContainText('100%');
    await page.goto(`${web.url}/projects/${p.id}?scope=${archivedIter.id}&tab=board`);
    await expect(page.getByRole('region', { name: '工作项看板' })).toBeVisible();
    await expect(page.getByRole('button', { name: '新建工作项' })).toHaveCount(0);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('shows former assignees on board cards with and without swimlanes', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Board assignee browser password 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '看板管理员', password })),
    };
    const project = await createProject(actor, { code: 'OWNERS', name: '看板负责人', adminUserId: actor.userId });
    const iteration = await saveIteration(actor, project.id, {
      name: '当前迭代',
      startsOn: '2026-10-01',
      endsOn: '2026-10-10',
    });
    const scope = { kind: 'iteration' as const, iterationId: iteration.id };
    const active = await createAccount(actor, { login: 'board_active', displayName: '在职成员' });
    const former = await createAccount(actor, { login: 'board_former', displayName: '历史成员' });
    await setProjectMembership(actor, project.id, active.userId, 'member');
    await setProjectMembership(actor, project.id, former.userId, 'member');
    await createItem(actor, project.id, { title: '在职成员负责的卡片', scope, assigneeId: active.userId });
    await createItem(actor, project.id, { title: '历史成员负责的卡片', scope, assigneeId: former.userId });
    await createItem(actor, project.id, { title: '未指派的卡片', scope });
    await setProjectMembership(actor, project.id, former.userId, null);

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${project.id}?scope=${iteration.id}&tab=board`);
    const cardFields = page.getByRole('button', { name: '卡片字段', exact: true });
    await cardFields.click();
    await expect(page.getByRole('checkbox', { name: '负责人', exact: true })).toBeChecked();
    await cardFields.click();

    const board = page.getByRole('region', { name: '工作项看板' });
    const cardAssignee = (title: RegExp) =>
      board
        .locator('article.board-card')
        .filter({ has: page.getByRole('link', { name: title }) })
        .locator('.board-card-assignee');
    const expectCardAssignees = async () => {
      await expect(cardAssignee(/在职成员负责的卡片$/)).toHaveText('在职成员');
      await expect(cardAssignee(/历史成员负责的卡片$/)).toHaveText('历史成员（已退出）');
      await expect(cardAssignee(/未指派的卡片$/)).toHaveText('未分配');
    };

    const enableSwimlanes = page.getByRole('link', { name: '按负责人分泳道', exact: true });
    await expect(enableSwimlanes).toBeVisible();
    await expectCardAssignees();

    await enableSwimlanes.click();
    await expect(page.getByRole('link', { name: '关闭负责人泳道', exact: true })).toBeVisible();
    await expectCardAssignees();
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('pages a filtered board and returns to the first page', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Board paging browser password 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '看板负责人', password })),
    };
    const p = await createProject(actor, { code: 'PAGES', name: '看板分页', adminUserId: actor.userId });
    const [status] = await listStatuses(actor, p.id);
    await db.query(
      `insert into work_items(id,project_id,number,title,type,status_id,priority,created_at)
      select gen_random_uuid(),$1,n,'分页卡片','task',$2,'normal',timestamptz '2026-01-01' + make_interval(secs => n)
      from generate_series(1,103) n`,
      [p.id, status.id],
    );
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    const query = new URLSearchParams({ scope: 'backlog', tab: 'board', lanes: '1', q: '分页卡片' });
    await page.goto(`${web.url}/projects/${p.id}?${query}`);
    const board = page.getByRole('region', { name: '工作项看板' });
    const cards = board.getByRole('article');
    await expect(cards).toHaveCount(100);
    await board.getByRole('link', { name: '下一页' }).click();
    await expect(cards).toHaveCount(3);
    await expect(board.getByRole('link', { name: /PAGES-101/ })).toBeVisible();
    const pagedUrl = new URL(page.url());
    expect(pagedUrl.searchParams.get('q')).toBe('分页卡片');
    expect(pagedUrl.searchParams.get('lanes')).toBe('1');
    await page.getByRole('button', { name: /^筛选/ }).click();
    await page.getByRole('checkbox', { name: '缺陷', exact: true }).check();
    await page.getByRole('button', { name: '清空', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page).toHaveURL(pagedUrl.href);
    await expect(cards).toHaveCount(3);
    await board.getByRole('link', { name: '返回首页' }).click();
    await expect(cards).toHaveCount(100);
    await expect(board.getByRole('link', { name: /PAGES-1 ·/ })).toBeVisible();
    const anchor = JSON.parse(Buffer.from(pagedUrl.searchParams.get('cursor')!, 'base64url').toString());
    anchor.key.createdAt = '2026-01-01T00:00:00+23:59';
    pagedUrl.searchParams.set('cursor', Buffer.from(JSON.stringify(anchor)).toString('base64url'));
    expect((await page.goto(pagedUrl.toString()))?.status()).toBe(200);
    await expect(cards).toHaveCount(100);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('renders_floating_drag_overlay_and_moves_card_between_columns', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Board overlay browser password 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '看板拖拽负责人', password })),
    };
    const project = await createProject(actor, { code: 'DRAG', name: '看板悬浮拖拽', adminUserId: actor.userId });
    const iteration = await saveIteration(actor, project.id, {
      name: '当前迭代',
      startsOn: '2026-10-01',
      endsOn: '2026-10-10',
    });
    const scope = { kind: 'iteration' as const, iterationId: iteration.id };
    const [, inProgress, done] = await listStatuses(actor, project.id);
    const task = await createItem(actor, project.id, {
      title: '悬浮拖拽卡片',
      scope,
      assigneeId: actor.userId,
    });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${project.id}?scope=${iteration.id}&tab=board`);

    const handle = page.getByTestId(`drag-${task.id}`);
    const sourceCard = page.locator('article.board-card').filter({ has: handle });
    const targetColumn = page.getByRole('region', { name: inProgress.name, exact: true });
    await expect(targetColumn).toBeVisible();
    const columnName = (await targetColumn.locator('.board-column-name').innerText()).trim();
    const lane = page.getByRole('region', { name: columnName, exact: true }).first();
    await expect(lane.locator('.board-column-count')).toBeVisible();
    await expect(page.locator('.board-card-overlay')).toHaveCount(0);
    await handle.scrollIntoViewIfNeeded();

    const a = await handle.boundingBox();
    const b = await targetColumn.boundingBox();
    if (!a || !b) throw new Error('board drag nodes are missing');

    const startX = a.x + a.width / 2;
    const startY = a.y + a.height / 2;
    const midX = (startX + b.x + b.width / 2) / 2;
    const midY = (startY + b.y + b.height / 2) / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 10, startY, { steps: 2 });
    await page.mouse.move(midX, midY, { steps: 8 });

    const overlay = page.getByTestId('board-drag-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText('悬浮拖拽卡片');
    await expect(sourceCard).toHaveAttribute('data-dragging', 'true');

    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
    await page.mouse.up();

    await expect(overlay).toHaveCount(0);
    await expect(page.locator('.board-card-overlay')).toHaveCount(0);
    await expect(lane.locator('.board-column-count')).toHaveText('1');
    await expect(targetColumn.getByRole('link', { name: /DRAG-1.*悬浮拖拽卡片/ })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '状态已更新' })).toBeVisible();

    await page.reload();
    const reloadedLane = page.getByRole('region', { name: columnName, exact: true }).first();
    await expect(reloadedLane.locator('.board-column-count')).toHaveText('1');
    await expect(reloadedLane.getByRole('link', { name: /DRAG-1.*悬浮拖拽卡片/ })).toBeVisible();

    const keyboardHandle = page.getByTestId(`drag-${task.id}`);
    const doneColumn = page.getByRole('region', { name: done.name, exact: true });
    await keyboardHandle.focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('board-drag-overlay')).toBeVisible();
    for (let step = 0; step < 11; step += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.press('Space');
    await expect(page.getByTestId('board-drag-overlay')).toHaveCount(0);
    await expect(doneColumn.getByRole('link', { name: /DRAG-1.*悬浮拖拽卡片/ })).toBeVisible();
    await expect(doneColumn.getByTestId(`drag-${task.id}`)).toBeFocused();
    const liveRegion = page.locator('[id^="DndLiveRegion"]');
    await expect(liveRegion).toContainText(`DRAG-1 悬浮拖拽卡片`);
    await expect(liveRegion).toContainText(done.name);
    await expect(liveRegion).not.toContainText(task.id);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('board_column_dropdown_menus_switch_directly_and_keep_pointer_cursor', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Board dropdown switch 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '看板管理员', password })),
    };
    const p = await createProject(actor, { code: 'MENU', name: '看板菜单切换', adminUserId: actor.userId });
    const [firstStatus, secondStatus] = await listStatuses(actor, p.id);
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${p.id}?tab=board`);

    const firstMenuBtn = page.getByRole('button', { name: `列操作 ${firstStatus.name}`, exact: true });
    const secondMenuBtn = page.getByRole('button', { name: `列操作 ${secondStatus.name}`, exact: true });
    await expect(firstMenuBtn).toHaveCSS('cursor', 'pointer');
    await expect(secondMenuBtn).toHaveCSS('cursor', 'pointer');

    await firstMenuBtn.click();
    const firstMenu = page.getByRole('menu', { name: `${firstStatus.name} 列操作` });
    const secondMenu = page.getByRole('menu', { name: `${secondStatus.name} 列操作` });
    await expect(firstMenu).toBeVisible();

    const secondBox = await secondMenuBtn.boundingBox();
    expect(secondBox).not.toBeNull();
    await page.mouse.click(secondBox!.x + secondBox!.width / 2, secondBox!.y + secondBox!.height / 2);

    await expect(firstMenu).toBeHidden();
    await expect(secondMenu).toBeVisible();
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('看板状态列可定位', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Board region locator password 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '看板定位管理员', password })),
    };
    const member = await createAccount(actor, { login: 'board_loc_member', displayName: '定位成员' });
    const project = await createProject(actor, { code: 'LANE', name: '看板列定位', adminUserId: actor.userId });
    await setProjectMembership(actor, project.id, member.userId, 'member');
    const iteration = await saveIteration(actor, project.id, {
      name: '定位迭代',
      startsOn: '2026-10-01',
      endsOn: '2026-10-10',
    });
    const scope = { kind: 'iteration' as const, iterationId: iteration.id };
    const [, , done] = await listStatuses(actor, project.id);
    await createItem(actor, project.id, {
      title: '三层卡片验证项',
      scope,
      priority: 'high',
      assigneeId: actor.userId,
    });
    await createItem(actor, project.id, {
      title: '第二泳道已完成项',
      scope,
      statusId: done.id,
      assigneeId: member.userId,
    });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);

    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      await page.goto(`${web.url}/projects/${project.id}?scope=${iteration.id}&tab=board&lanes=1&qf=open`);

      await expect(page.getByText('「未完成」快捷筛选不作用于看板')).toBeVisible();
      const names = await page.locator('section.board-column .board-column-name').allInnerTexts();
      expect(names.length).toBeGreaterThanOrEqual(3);
      const columnName = names[0]!.trim();
      const lane = page.getByRole('region', { name: columnName, exact: true }).first();
      await expect(lane.locator('.board-column-count')).toBeVisible();
      await expect(page.locator('.board-card-overlay')).toHaveCount(0);

      // Every column section uses aria-labelledby referencing a unique heading ID across swimlanes
      const headingIds = await page.locator('section.board-column').evaluateAll((sections) =>
        sections.map((el) => {
          const ref = el.getAttribute('aria-labelledby');
          const target = ref ? document.getElementById(ref) : null;
          return { ref, text: target?.textContent?.trim() ?? null };
        }),
      );
      expect(headingIds.every((item) => Boolean(item.ref) && Boolean(item.text))).toBe(true);
      expect(new Set(headingIds.map((item) => item.ref)).size).toBe(headingIds.length);

      // Card follows 3-tier layout: meta (ID + priority) -> title -> optional fields/footer, with no cover placeholder
      const card = page.locator('article.board-card').filter({ hasText: '三层卡片验证项' }).first();
      const meta = card.locator('.board-card-meta');
      const titleLink = card.locator('.board-card-link');
      const statusRow = card.locator('.board-card-status');
      await expect(meta.locator('.board-card-number')).toHaveText('LANE-1');
      await expect(meta.locator('.board-chip-priority')).toHaveText('高');
      await expect(card.locator('img')).toHaveCount(0);

      const [metaBox, titleBox, statusBox] = await Promise.all([
        meta.boundingBox(),
        titleLink.boundingBox(),
        statusRow.boundingBox(),
      ]);
      expect(metaBox).not.toBeNull();
      expect(titleBox).not.toBeNull();
      expect(statusBox).not.toBeNull();
      expect(metaBox!.y + metaBox!.height).toBeLessThanOrEqual(titleBox!.y + 2);
      expect(titleBox!.y + titleBox!.height).toBeLessThanOrEqual(statusBox!.y + 2);
    }
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});
