import { expect, test } from '@playwright/test';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { startTestWeb } from '../support/fixtures';
import { seedScenario } from '../support/seed-scenarios';
import { withTestDatabase } from '../support/setup-db';
import { desktopViewports } from './evidence-routes';

test('并排详情包含自定义字段和子项时，首屏仍能阅读描述和两条验收项', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const seed = await seedScenario('complex-workspace');
    const session = await login(seed.adminLogin, seed.adminPassword);
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: session.secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${seed.projectId}?scope=${seed.activeIterationId}&item=${seed.parentItemId}`);
    const panel = page.getByRole('region', { name: '工作项详情' });
    const description = panel.getByRole('textbox', { name: '详情描述' });
    const checklist = panel.locator('.item-checklist-row');
    await expect(checklist).toHaveCount(2);
    await expect(panel.getByLabel('故事点')).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const shortText = await description.inputValue();
    const longText = Array.from({ length: 50 }, (_, i) => '第' + (i + 1) + '行 核对项目范围与验收结论').join('\n');
    let compactHeight = 0;
    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      const header = page.locator('.ws-header');
      const toolbar = page.getByRole('toolbar', { name: '表格工具栏' });
      for (const bar of [header, toolbar, page.getByRole('navigation', { name: '项目视图' })]) {
        expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(48);
      }
      await expect(description).toBeInViewport({ ratio: 1 });
      expect(await description.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      for (const row of await checklist.all()) await expect(row).toBeInViewport({ ratio: 1 });
      await expect(panel.getByRole('button', { name: '保存工作项' })).toBeInViewport({ ratio: 1 });
      const scroll = panel.locator('.item-detail-scroll');
      expect(await scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      const shortHeight = await description.evaluate((el) => el.clientHeight);
      await description.fill(longText);
      const editorHeight = await description.evaluate((el) => el.clientHeight);
      expect(shortHeight).toBe(editorHeight);
      if (!compactHeight) compactHeight = editorHeight;
      else expect(editorHeight).toBeGreaterThan(compactHeight * 2);
      await expect(checklist.last()).toBeInViewport({ ratio: 1 });
      await panel.getByRole('button', { name: '预览', exact: true }).click();
      await expect(checklist.last()).toBeInViewport({ ratio: 1 });
      expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await panel.getByRole('button', { name: '编辑', exact: true }).click();
      await description.fill(shortText);
    }

    await page.setViewportSize(desktopViewports[0]);
    const add = panel.locator('.item-checklist-add input');
    for (const count of [3, 4]) {
      await add.fill('补充验收项 ' + count);
      await add.press('Enter');
      await expect(checklist).toHaveCount(count);
    }
    expect(await description.evaluate((el) => el.clientHeight)).toBeLessThan(compactHeight);
    for (const area of [description, panel.locator('.item-detail-scroll')]) {
      expect(await area.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    }
    for (const count of [3, 2]) {
      await checklist.last().getByRole('button', { name: '删除', exact: true }).click();
      await expect(checklist).toHaveCount(count);
    }
    expect(await description.evaluate((el) => el.clientHeight)).toBe(compactHeight);

    await page.goto(`${web.url}/projects/${seed.projectId}/items/${seed.parentItemId}`);
    const editor = page.getByRole('textbox', { name: '详情描述' });
    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      await editor.fill(shortText);
      const height = await editor.evaluate((el) => el.clientHeight);
      await editor.fill(longText);
      expect(await editor.evaluate((el) => el.clientHeight)).toBe(height);
      expect(height).toBeGreaterThan(viewport.height - 550);
      await expect(page.locator('.item-checklist-row').last()).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: '预览', exact: true }).click();
      await expect(page.locator('.item-description-preview')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.item-checklist-row').last()).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: '编辑', exact: true }).click();
    }

    // Archived / read-only inline detail keeps checklist & restore button in viewport with a single footer border
    await page.goto(`${web.url}/projects/${seed.projectId}?scope=${seed.activeIterationId}&item=${seed.parentItemId}`);
    await panel.getByRole('button', { name: '归档工作项', exact: true }).click();
    const restoreBtn = panel.getByRole('button', { name: '恢复工作项', exact: true });
    await expect(restoreBtn).toBeVisible();
    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      await expect(restoreBtn).toBeInViewport({ ratio: 1 });
      await expect(panel.locator('.item-title-row')).toBeVisible();
      await expect(panel.locator('.item-checklist-row').last()).toBeInViewport({ ratio: 1 });
      const footerHasNestedBorder = await panel.locator('.item-detail-archive').evaluate((el) => {
        return el.parentElement?.classList.contains('border-t') ?? false;
      });
      expect(footerHasNestedBorder).toBe(false);
    }
  } finally {
    await web?.close();
    await clean();
  }
});

test('保存提示进出场期间不遮挡详情底栏', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const seed = await seedScenario('complex-workspace');
    const session = await login(seed.adminLogin, seed.adminPassword);
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: session.secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${seed.projectId}?scope=${seed.activeIterationId}&item=${seed.parentItemId}`);
    const panel = page.getByRole('region', { name: '工作项详情' });
    const description = panel.getByRole('textbox', { name: '详情描述' });
    const save = panel.getByRole('button', { name: '保存工作项' });
    const archive = panel.getByRole('button', { name: '归档工作项' });
    const toast = page.locator('[data-sonner-toast]');
    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      await description.fill('保存提示测试 ' + viewport.width);
      const buttons = await Promise.all([save.boundingBox(), archive.boundingBox()]);
      const probe = await page.evaluateHandle((boxes) => {
        const rects = boxes.map((box) => {
          if (!box) throw new Error('详情底栏按钮不可见');
          return {
            left: box.x,
            top: box.y,
            right: box.x + box.width,
            bottom: box.y + box.height,
            cx: box.x + box.width / 2,
            cy: box.y + box.height / 2,
          };
        });
        const blocked = new Set<string>();
        const sample = () => {
          for (const rect of rects) {
            const hit = document.elementFromPoint(rect.cx, rect.cy);
            const notice = hit?.closest('[data-sonner-toast]');
            if (notice)
              blocked.add(notice.getAttribute('data-removed') === 'true' ? '点击拦截:退场' : '点击拦截:进场或展示');
          }
          for (const notice of document.querySelectorAll<HTMLElement>('[data-sonner-toast]')) {
            if (Number.parseFloat(getComputedStyle(notice).opacity) <= 0) continue;
            const nRect = notice.getBoundingClientRect();
            if (nRect.width <= 0 || nRect.height <= 0) continue;
            const overlapsButton = rects.some(
              (rect) =>
                nRect.left < rect.right &&
                nRect.right > rect.left &&
                nRect.top < rect.bottom &&
                nRect.bottom > rect.top,
            );
            if (overlapsButton) {
              blocked.add(notice.getAttribute('data-removed') === 'true' ? '视觉遮挡:退场' : '视觉遮挡:进场或展示');
            }
          }
          frame = requestAnimationFrame(sample);
        };
        let frame = requestAnimationFrame(sample);
        let stopped = false;
        return () => {
          if (!stopped) {
            cancelAnimationFrame(frame);
            stopped = true;
          }
          return [...blocked];
        };
      }, buttons);
      try {
        await save.click();
        await expect(toast).toBeVisible();
        await toast.getByRole('button', { name: '关闭提示' }).click();
        await expect(toast).toHaveCount(0);
        expect.soft(await probe.evaluate((stop) => stop()), String(viewport.width)).toEqual([]);
      } finally {
        await probe.evaluate((stop) => stop()).catch(() => {});
        await probe.dispose();
      }
    }
  } finally {
    await web?.close();
    await clean();
  }
});
