import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

async function dragResizeHandle(page: Page, colKey: string, deltaX: number, returnToStart = false) {
  const handle = page
    .locator(`.work-table-head .work-table-th[data-col-key="${colKey}"] .work-col-resize-handle`)
    .first();
  const box = (await handle.boundingBox())!;
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  if (deltaX !== 0) {
    await page.mouse.move(startX + deltaX, startY, { steps: 6 });
  }
  if (returnToStart) await page.mouse.move(startX, startY);
  await page.mouse.up();
}

async function headerWidth(page: Page, colKey: string): Promise<number> {
  const header = page.locator(`.work-table-head .work-table-th[data-col-key="${colKey}"]`).first();
  const box = (await header.boundingBox())!;
  return Math.round(box.width);
}

test('CSS Grid table fits 1280/1920 in zh-CN & en, supports 1:1 drag resize + persistence, double-click reset, grouped alignment, and iconOnly controls', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Grid column sizing 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'grid-admin', displayName: '工作区管理员长姓名测试', password })),
    };
    const project = await createProject(actor, { code: 'GRID', name: '网格表项目', adminUserId: actor.userId });
    const parent = await createItem(actor, project.id, {
      title: '父任务：验收中英文双视口列宽与拖拽持久化',
      type: 'requirement',
      priority: 'urgent',
      startDate: '2026-12-30',
      dueDate: '2027-01-07',
      scope: { kind: 'backlog' },
    });
    await createItem(actor, project.id, {
      title: '子任务一',
      assigneeId: actor.userId,
      parentId: parent.id,
      type: 'task',
      priority: 'high',
      estimateDays: 2.5,
      startDate: '2026-12-31',
      dueDate: '2027-01-03',
      scope: { kind: 'backlog' },
    });
    await createItem(actor, project.id, {
      title: '子任务二',
      parentId: parent.id,
      type: 'defect',
      priority: 'low',
      estimateDays: 2,
      scope: { kind: 'backlog' },
    });

    web = await startTestWeb();
    const session = (await login('grid-admin', password)).secret;

    // 1. Default zero horizontal scroll & no clipping across 1280x800 and 1920x1080 in both zh-CN and en
    for (const locale of ['zh-CN', 'en'] as const) {
      await context.addCookies([
        { name: SESSION_COOKIE, value: session, url: web.url },
        { name: 'kanban_locale', value: locale, url: web.url },
      ]);
      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 1920, height: 1080 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(`${web.url}/projects/${project.id}`);
        await page.evaluate(() => window.localStorage.removeItem('kanban:table-column-widths'));
        await page.reload();

        const scroller = page.locator('.work-table-scroll').first();
        await expect(scroller).toBeVisible();
        const metrics = await scroller.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
        expect(metrics.scrollWidth, `${locale} ${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(
          metrics.clientWidth,
        );

        // Iconified Priority, Type, Actions & short Estimate header + unclipped rolled-up badge
        await expect(page.locator('[data-priority-icon="urgent"]').first()).toBeVisible();
        await expect(page.locator('[data-item-type-icon="requirement"]').first()).toBeVisible();
        const estHeader = page.locator('.work-table-head .work-table-th[data-col-key="estimateDays"]').first();
        await expect(estHeader).toHaveText(locale === 'zh-CN' ? '人天' : 'Est.');
        const rolledUp = page.locator('[data-rolled-up="true"]').first();
        await expect(rolledUp).toHaveText(locale === 'zh-CN' ? /^4\.5\s*汇总$/ : /^4\.5\s*Rollup$/);
        const estOverflow = await rolledUp.evaluate((el) => {
          const cell = el.closest('.work-table-td')!;
          return cell.scrollWidth - cell.clientWidth;
        });
        expect(estOverflow).toBeLessThanOrEqual(1);

        // Date input shows full ISO date without clipping at rest
        const dateInput = page.locator('.work-table-td[data-col-key="startDate"] input').first();
        await expect(dateInput).toHaveValue('2026-12-30');
        const dateClip = await dateInput.evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(dateClip).toBeLessThanOrEqual(1);

        // Toolbar Filter / Group / Sort / More are iconOnly with title & Sort badge
        const toolbar = page.getByRole('toolbar');
        const sortBtn = toolbar.getByRole('button', { name: locale === 'zh-CN' ? /^排序/ : /^Sort/ });
        await expect(sortBtn).toHaveAttribute('data-icon-only', 'true');
        await expect(sortBtn.locator('.ws-popover-badge')).toHaveText('1');
      }
    }

    // 2. Manual pointer drag on right-of-title column (status): 1:1 follow, zero snap-back, reload persistence, no title write
    await context.addCookies([
      { name: SESSION_COOKIE, value: session, url: web.url },
      { name: 'kanban_locale', value: 'zh-CN', url: web.url },
    ]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web.url}/projects/${project.id}`);
    await page.evaluate(() => window.localStorage.removeItem('kanban:table-column-widths'));
    await page.reload();

    const titleBefore = await headerWidth(page, 'title');
    const statusBefore = await headerWidth(page, 'status');

    await dragResizeHandle(page, 'status', 60);
    const statusAfter = await headerWidth(page, 'status');
    const titleAfter = await headerWidth(page, 'title');
    expect(statusAfter).toBeGreaterThanOrEqual(statusBefore + 55);
    expect(statusAfter).toBeLessThanOrEqual(statusBefore + 65);
    expect(titleAfter).toBe(titleBefore);

    const storedAfterStatus = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('kanban:table-column-widths') ?? '{}'),
    );
    expect(storedAfterStatus.widths.status).toBe(statusAfter);
    expect(storedAfterStatus.widths.title).toBeUndefined();

    // Zero-delta click on title resize handle must NOT write title to localStorage
    await dragResizeHandle(page, 'title', 0);
    await dragResizeHandle(page, 'title', 50, true);
    const storedAfterZeroDelta = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('kanban:table-column-widths') ?? '{}'),
    );
    expect(storedAfterZeroDelta.widths.title).toBeUndefined();

    // Reload preserves resized status width
    await page.reload();
    await expect.poll(() => headerWidth(page, 'status')).toBe(statusAfter);

    // Non-title double-click smart-fit shrinks oversized status column, and second double-click resets to default
    const statusHandle = page
      .locator('.work-table-head .work-table-th[data-col-key="status"] .work-col-resize-handle')
      .first();
    await statusHandle.dblclick();
    await expect.poll(() => headerWidth(page, 'status')).toBeLessThan(statusAfter);
    const statusFit = await headerWidth(page, 'status');
    expect(statusFit).toBeGreaterThanOrEqual(84);
    await statusHandle.dblclick();
    await expect.poll(() => headerWidth(page, 'status')).toBe(statusBefore);

    // Double-clicking a filled optional DatePicker column fits wide enough to keep the full date unclipped when hovered/edited
    const startDateBefore = await headerWidth(page, 'startDate');
    const startDateHandle = page
      .locator('.work-table-head .work-table-th[data-col-key="startDate"] .work-col-resize-handle')
      .first();
    await startDateHandle.dblclick();
    await expect.poll(() => headerWidth(page, 'startDate')).toBeGreaterThan(startDateBefore);
    const startDateInput = page.locator('.work-table-td[data-col-key="startDate"] input').first();
    await startDateInput.hover();
    await expect.poll(() => startDateInput.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await startDateHandle.dblclick();
    await expect.poll(() => headerWidth(page, 'startDate')).toBe(startDateBefore);

    // Re-widen status so toolbar "Reset column widths" below still verifies clearing a non-empty override
    await dragResizeHandle(page, 'status', 60);
    await expect.poll(() => headerWidth(page, 'status')).toBeGreaterThanOrEqual(statusBefore + 55);

    // Drag title column +80px -> persists across reload -> double-click restores adaptive width & clears title key
    await dragResizeHandle(page, 'title', 80);
    const titleResized = await headerWidth(page, 'title');
    expect(titleResized).toBeGreaterThanOrEqual(titleBefore + 75);
    await page.reload();
    await expect.poll(() => headerWidth(page, 'title')).toBe(titleResized);

    await page
      .locator('.work-table-head .work-table-th[data-col-key="title"] .work-col-resize-handle')
      .first()
      .dblclick();
    await expect.poll(() => headerWidth(page, 'title')).toBe(titleBefore);
    const storedAfterTitleDbl = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('kanban:table-column-widths') ?? '{}'),
    );
    expect(storedAfterTitleDbl.widths.title).toBeUndefined();

    // 3. Keyboard resize (+16 / +48 / Home reset) and toolbar Reset column widths
    const assigneeHandle = page.getByRole('separator', { name: '调整负责人列宽' }).first();
    const assigneeBefore = await headerWidth(page, 'assignee');
    await assigneeHandle.focus();
    await page.keyboard.press('ArrowRight');
    expect(await headerWidth(page, 'assignee')).toBe(assigneeBefore + 16);
    await page.keyboard.press('Shift+ArrowRight');
    expect(await headerWidth(page, 'assignee')).toBe(assigneeBefore + 64);
    await page.keyboard.press('Home');
    expect(await headerWidth(page, 'assignee')).toBe(assigneeBefore);

    // Open More -> Reset column widths clears remaining status override
    await page.getByRole('button', { name: '更多', exact: true }).click();
    const resetBtn = page.getByRole('button', { name: '重置列宽', exact: true });
    await expect(resetBtn).toBeEnabled();
    await resetBtn.click();
    expect(await headerWidth(page, 'status')).toBe(statusBefore);
    expect(await page.evaluate(() => window.localStorage.getItem('kanban:table-column-widths'))).toBeNull();

    await page.getByRole('button', { name: /^更多/ }).click();
    await page.getByLabel('冻结标题列').check();
    await page.getByRole('button', { name: '应用', exact: true }).click();
    const pinned = page.locator('.work-table-head .work-table-pinned');
    await expect(pinned).toHaveCSS('position', 'sticky');
    await expect(pinned.getByRole('separator')).toHaveAttribute('aria-valuenow', String(titleBefore));
    await dragResizeHandle(page, 'title', 500);
    await expect(pinned).toHaveCSS('position', 'sticky');
    await page.getByRole('link', { name: /父任务：验收/ }).click();
    const detail = page.getByRole('region', { name: '工作项详情' });
    await expect(detail).toBeVisible();
    await expect(pinned).toHaveCSS('position', 'relative');
    const action = page.locator('.work-row-action-icon').first();
    await action.scrollIntoViewIfNeeded();
    await action.click({ trial: true });
    await page.keyboard.press('Escape');
    await expect(detail).toBeHidden();
    await expect(pinned).toHaveCSS('position', 'sticky');
    await pinned.getByRole('separator').press('Home');
    await expect(pinned).toHaveCSS('position', 'sticky');

    // 4. Grouped view column alignment across multiple group tables (groups are expanded by default)
    await page.getByRole('button', { name: /^分组/ }).click();
    await page.getByLabel('第 1 级分组').selectOption('type');
    await page.getByRole('button', { name: '应用', exact: true }).click();
    const statusHeaders = page.locator('.work-table-head .work-table-th[data-col-key="status"]');
    await expect(statusHeaders).toHaveCount(3);
    await dragResizeHandle(page, 'status', 44);
    const groupBoxes = await statusHeaders.evaluateAll((els) =>
      els.map((el) => ({
        x: Math.round(el.getBoundingClientRect().x),
        w: Math.round(el.getBoundingClientRect().width),
      })),
    );
    expect(groupBoxes[1]).toEqual(groupBoxes[0]);
    expect(groupBoxes[2]).toEqual(groupBoxes[0]);

    // 5. Row action icon button renders cleanly and resize handle z-index stays below pinned title header
    await expect(page.locator('.work-table .work-row-action-icon').first()).toBeVisible();
    const zCheck = await page.evaluate(() => {
      const handle = document.querySelector<HTMLElement>('.work-col-resize-handle');
      const handleZ = handle ? Number.parseInt(window.getComputedStyle(handle).zIndex || '0', 10) : 99;
      return { handleZ };
    });
    expect(zCheck.handleZ).toBeLessThan(4);

    // 归档行的负责人为纯文本，双击贴合时也需要完整显示。
    await page
      .getByRole('row', { name: /子任务一/ })
      .first()
      .getByRole('button', { name: '归档' })
      .click();
    await expect(page.getByRole('link', { name: '子任务一' })).toHaveCount(0);
    await page.getByRole('button', { name: /^更多/ }).click();
    await page.getByRole('link', { name: '已归档' }).click();
    const name = page.locator('.work-table-td[data-col-key="assignee"]').filter({ hasText: '长姓名测试' }).first();
    await expect(name).toBeVisible();
    await page.locator('.work-table-th[data-col-key="assignee"] .work-col-resize-handle').first().dblclick();
    await expect.poll(() => name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});
