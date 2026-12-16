import { wideDesktop } from './evidence-routes';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const PASSWORD = 'P7 Attachments e2e password 2026!';

// Valid 1x1 transparent PNG (IHDR + IDAT + IEND) so Chromium decodes naturalWidth === 1.
const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function expectNoOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);
}

async function expectImageLoaded(img: Locator) {
  await img.scrollIntoViewIfNeeded();
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((node) => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0))
    .toBe(true);
}

async function pastePngInto(locator: Locator, filename: string, bytes: Buffer = VALID_1X1_PNG) {
  await locator.evaluate(
    (el, payload: { name: string; raw: number[] }) => {
      const dataTransfer = new DataTransfer();
      const file = new File([new Uint8Array(payload.raw)], payload.name, { type: 'image/png' });
      dataTransfer.items.add(file);
      const event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dataTransfer,
      });
      el.dispatchEvent(event);
    },
    { name: filename, raw: Array.from(bytes) },
  );
}

test.describe.serial('P7A: 工作项附件上传、粘贴截图、灯箱预览与只读归档 E2E', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;

  let adminSecret = '';
  let projectId = '';
  let iterId = '';
  let itemId = '';
  const itemTitle = '附件与截图全链路验收任务';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p7_admin', displayName: '附件验收管理员', password: PASSWORD })),
      };
      adminSecret = (await login('p7_admin', PASSWORD)).secret;

      const project = await createProject(root, {
        code: 'ATT',
        name: '附件验收项目',
        adminUserId: root.userId,
      });
      projectId = project.id;

      const iteration = await saveIteration(root, project.id, {
        name: '附件验收迭代',
        startsOn: '2026-03-01',
        endsOn: '2026-03-14',
      });
      iterId = iteration.id;

      const statuses = await listStatuses(root, project.id);
      const todo = statuses.find((s) => s.category === 'unstarted')!;

      const item = await createItem(root, project.id, {
        title: itemTitle,
        type: 'defect',
        scope: { kind: 'iteration', iterationId: iteration.id },
        statusId: todo.id,
        priority: 'high',
        assigneeId: root.userId,
      });
      itemId = item.id;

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

  test('1. 抽屉上传、灯箱与 Esc 隔离、描述/评论粘贴截图、删除回退、归档只读及双视口无溢出', async ({
    context,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    // Open work item in workspace slide-over drawer
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
    await page.getByRole('link', { name: itemTitle, exact: true }).click();
    await page.waitForURL(new RegExp(`item=${itemId}`));

    const drawer = page.getByRole('region', { name: '工作项详情' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('tab', { name: /^详情描述/ }).click();

    const attachmentsCard = drawer.getByRole('region', { name: '附件', exact: true });
    await expect(attachmentsCard).toContainText('0 / 30');

    // 1a. Upload valid 1x1 PNG and .txt log file via 附件 file input
    const txtContent = '2026-12-09T10:00:00Z ERROR timeout\n2026-12-09T10:00:01Z INFO retried\n';
    await attachmentsCard.getByLabel('选择上传附件文件').setInputFiles([
      { name: 'thumb.png', mimeType: 'image/png', buffer: VALID_1X1_PNG },
      { name: 'build.txt', mimeType: 'text/plain', buffer: Buffer.from(txtContent, 'utf8') },
    ]);

    await expect(attachmentsCard).toContainText('2 / 30');
    const thumbButton = attachmentsCard.getByRole('button', { name: '预览图片 thumb.png' });
    await expect(thumbButton).toBeVisible();
    await expectImageLoaded(thumbButton.locator('img'));

    await expect(attachmentsCard).toContainText('build.txt');
    const txtDownloadLink = attachmentsCard.getByRole('link', { name: '下载 build.txt' });
    await expect(txtDownloadLink).toBeVisible();
    const txtHref = await txtDownloadLink.getAttribute('href');
    expect(txtHref).toMatch(/^\/projects\/[0-9a-f-]+\/attachments\/[0-9a-f-]+\?download=1$/);

    const txtRes = await page.request.get(`${web!.url}${txtHref}`);
    expect(txtRes.status()).toBe(200);
    expect(txtRes.headers()['content-disposition']).toMatch(/^attachment;/);
    expect(txtRes.headers()['x-content-type-options']).toBe('nosniff');
    expect(await txtRes.text()).toBe(txtContent);

    // 1b. Click PNG thumbnail -> lightbox opens -> Escape closes ONLY lightbox, keeping drawer open
    await thumbButton.click();
    const lightbox = page.getByRole('dialog', { name: 'thumb.png' });
    await expect(lightbox).toBeVisible();
    await expectImageLoaded(lightbox.locator('img'));

    await page.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    await expect(drawer).toBeVisible();
    expect(page.url()).toContain(`item=${itemId}`);

    // 1c. Paste PNG into description textarea -> preview renders -> save -> reload/reopen confirms persistence
    await drawer.getByRole('tab', { name: /^详情描述/ }).click();
    const descTextarea = drawer.getByRole('textbox', { name: '详情描述', exact: true });
    await descTextarea.click();
    await descTextarea.fill('复现步骤截图如下：');
    await pastePngInto(descTextarea, 'desc-paste.png');

    await expect(descTextarea).toHaveValue(/!\[desc-paste\.png\]\(\/projects\/[0-9a-f-]+\/attachments\/[0-9a-f-]+\)/);
    await expect(attachmentsCard).toContainText('3 / 30');

    await drawer.getByRole('button', { name: '预览', exact: true }).click();
    const descPreviewImg = drawer.locator('.item-description-preview img[alt="desc-paste.png"]');
    await expectImageLoaded(descPreviewImg);

    await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
    await expect(drawer.getByRole('status').filter({ hasText: /已保存工作项/ })).toBeVisible();

    // Reload page (reopens drawer from URL) and confirm description image still renders
    await page.reload();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: '预览', exact: true }).click();
    await expectImageLoaded(descPreviewImg);

    // 1d. Paste PNG into comment box and submit -> comment displays rendered thumbnail image
    await drawer.getByRole('tab', { name: /^评论与动态/ }).click();
    const commentTextarea = drawer.getByLabel('发表评论', { exact: true });
    await commentTextarea.scrollIntoViewIfNeeded();
    await commentTextarea.click();
    await pastePngInto(commentTextarea, 'comment-paste.png');

    await expect(commentTextarea).toHaveValue(
      /!\[comment-paste\.png\]\(\/projects\/[0-9a-f-]+\/attachments\/[0-9a-f-]+\)/,
    );
    await drawer.getByRole('button', { name: '发表评论', exact: true }).click();
    const commentImg = drawer.locator('.item-comment-body img[alt="comment-paste.png"]');
    await expectImageLoaded(commentImg);
    await drawer.getByRole('tab', { name: /^详情描述/ }).click();
    await expect(attachmentsCard).toContainText('4 / 30');

    // 3a. Verify zero horizontal overflow on standalone item detail page while active with all images & attachments
    await page.goto(`${web!.url}/projects/${projectId}/items/${itemId}`);
    await page.getByRole('button', { name: '预览', exact: true }).click();
    await expectImageLoaded(page.locator('.item-description-preview img[alt="desc-paste.png"]'));
    await page.getByRole('tab', { name: /^评论与动态/ }).click();
    await expectImageLoaded(page.locator('.item-comment-body img[alt="comment-paste.png"]'));
    await expectNoOverflow(page);

    await page.setViewportSize(wideDesktop);
    await expectNoOverflow(page);

    // Return to desktop viewport and slide-over drawer for delete & archive assertions
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
    await page.getByRole('link', { name: itemTitle, exact: true }).click();
    await page.waitForURL(new RegExp(`item=${itemId}`));
    await expect(drawer).toBeVisible();
    await drawer.getByRole('tab', { name: /^详情描述/ }).click();

    // 1e. Delete desc-paste.png and comment-paste.png -> verify they disappear and fallback placeholder appears
    const deleteAttachment = async (filename: string) => {
      await attachmentsCard.getByRole('button', { name: `删除 ${filename}`, exact: true }).click();
      const confirmDialog = page.getByRole('dialog', { name: '确认删除附件' });
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole('button', { name: '确认删除', exact: true }).click();
      await expect(confirmDialog).toHaveCount(0);
      await expect(attachmentsCard.getByRole('button', { name: `预览图片 ${filename}` })).toHaveCount(0);
    };

    await deleteAttachment('desc-paste.png');
    await expect(attachmentsCard).toContainText('3 / 30');
    await deleteAttachment('comment-paste.png');
    await expect(attachmentsCard).toContainText('2 / 30');

    // Live session: comment degrades immediately and switching description to 预览 degrades immediately
    await drawer.getByRole('tab', { name: /^评论与动态/ }).click();
    const commentBody = drawer.locator('.item-comment-body');
    await commentBody.scrollIntoViewIfNeeded();
    await expect(commentBody.getByText('图片已删除或无法加载（comment-paste.png）')).toBeVisible();

    await drawer.getByRole('tab', { name: /^详情描述/ }).click();
    await drawer.getByRole('button', { name: '预览', exact: true }).click();
    const descPreview = drawer.locator('.item-description-preview');
    await descPreview.scrollIntoViewIfNeeded();
    await expect(descPreview.getByText('图片已删除或无法加载（desc-paste.png）')).toBeVisible();

    // Fresh reload: <img loading="lazy"> requests hit HTTP 404 -> onError broken-image fallback renders
    await page.reload();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: '预览', exact: true }).click();
    await descPreview.scrollIntoViewIfNeeded();
    await expect(descPreview.getByText('图片已删除或无法加载（desc-paste.png）')).toBeVisible();
    await drawer.getByRole('tab', { name: /^评论与动态/ }).click();
    await commentBody.scrollIntoViewIfNeeded();
    await expect(commentBody.getByText('图片已删除或无法加载（comment-paste.png）')).toBeVisible();

    // 2. Archive work item -> upload and delete buttons hidden, existing attachments viewable/downloadable
    await drawer.getByRole('button', { name: '归档工作项', exact: true }).click();
    await expect(drawer.getByText('工作项已归档', { exact: true })).toBeVisible();
    await drawer.getByRole('tab', { name: /^详情描述/ }).click();

    await expect(attachmentsCard.getByRole('button', { name: '上传附件' })).toHaveCount(0);
    await expect(attachmentsCard.getByLabel('选择上传附件文件')).toHaveCount(0);
    await expect(attachmentsCard.getByRole('button', { name: /^删除 / })).toHaveCount(0);

    await expectImageLoaded(thumbButton.locator('img'));
    await thumbButton.click();
    await expect(lightbox).toBeVisible();
    await expectImageLoaded(lightbox.locator('img'));
    await page.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    await expect(drawer).toBeVisible();

    const archivedHref = await attachmentsCard.getByRole('link', { name: '下载 build.txt' }).getAttribute('href');
    const archivedTxtRes = await page.request.get(`${web!.url}${archivedHref}`);
    expect(archivedTxtRes.status()).toBe(200);
    expect(archivedTxtRes.headers()['content-disposition']).toMatch(/^attachment;/);

    // 3b. Verify standalone item detail page in archived/fallback state has zero overflow at 1280x800 and 1920x1080
    await page.goto(`${web!.url}/projects/${projectId}/items/${itemId}`);
    await expect(page.getByText('工作项已归档', { exact: true })).toBeVisible();
    await expectNoOverflow(page);

    await page.setViewportSize(wideDesktop);
    await expectNoOverflow(page);
  });
});
