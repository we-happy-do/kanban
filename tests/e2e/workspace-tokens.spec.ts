import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { db } from '../../src/server/db';
import { createProject } from '../../src/server/projects/access';
import { archiveItem, createItem } from '../../src/server/work-items/commands';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { desktop, wideDesktop } from './evidence-routes';

async function expectNoHorizontalOverflow(page: Page) {
  const overflowPx = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
  expect(overflowPx).toBeLessThanOrEqual(1);
}

test('workspace_admin_can_issue_and_revoke_global_tokens_and_view_item_external_source', async ({ browser }) => {
  const cleanup = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'WorkspaceTokensE2E!2026';
    const root = await bootstrapAdmin({ login: 'ws_root', displayName: '工作区超管', password });
    const adminActor = { kind: 'user' as const, userId: root.userId };
    const member = await createAccount(adminActor, { login: 'ws_member', displayName: '普通成员' });
    await changePassword((await login('ws_member', member.credential)).secret, password);

    const project = await createProject(adminActor, {
      code: 'EXT',
      name: '外部来源演示项目',
      adminUserId: adminActor.userId,
    });
    await setProjectMembership(adminActor, project.id, member.userId, 'member');

    const plainItem = await createItem(adminActor, project.id, {
      title: '普通工作项无外链',
      scope: { kind: 'backlog' },
    });
    const extItem = await createItem(adminActor, project.id, {
      title: '同步外部需求单',
      scope: { kind: 'backlog' },
      externalKey: 'REQ-2048',
      externalUrl: 'https://tracker.internal.example/issues/REQ-2048',
    });
    const archivedExt = await createItem(adminActor, project.id, {
      title: '已归档外部缺陷单',
      scope: { kind: 'backlog' },
      externalKey: 'BUG-901',
      externalUrl: 'https://tracker.internal.example/issues/BUG-901',
    });
    await archiveItem(adminActor, project.id, archivedExt.id, archivedExt.version);

    await db.query(
      `insert into workspace_tokens(id, name, digest, issued_by, created_at, expires_at, allow_comments, scope)
       values (gen_random_uuid(), $1, $2, $3, now() - interval '2 days', now() - interval '1 day', false, 'read_only')`,
      ['历史过期全局令牌', 'expired-digest-placeholder', adminActor.userId],
    );

    web = await startTestWeb();
    const adminSession = await login('ws_root', password);
    const memberSession = await login('ws_member', password);

    // 5. Non-workspace-admin gets 404 on /admin
    const memberCtx = await browser.newContext({ viewport: desktop });
    try {
      await memberCtx.addCookies([{ name: SESSION_COOKIE, value: memberSession.secret, url: web.url }]);
      const memberPage = await memberCtx.newPage();
      const deniedRes = await memberPage.goto(`${web.url}/admin`);
      expect(deniedRes?.status()).toBe(404);
    } finally {
      await memberCtx.close();
    }

    // Workspace admin desktop context with clipboard permissions
    const adminCtx = await browser.newContext({ viewport: desktop });
    await adminCtx.grantPermissions(['clipboard-read', 'clipboard-write']);
    try {
      await adminCtx.addCookies([{ name: SESSION_COOKIE, value: adminSession.secret, url: web.url }]);
      const page = await adminCtx.newPage();

      // 1. Go to /admin and switch to 「全局令牌」Tab (URL syncs ?section=tokens)
      await page.goto(`${web.url}/admin`);
      await expect(page.getByRole('heading', { level: 1, name: '工作区管理' })).toBeVisible();
      const tokensTab = page.getByRole('tab', { name: /^全局令牌/ });
      await tokensTab.click();
      await expect(tokensTab).toHaveAttribute('aria-selected', 'true');
      await expect(page).toHaveURL(`${web.url}/admin?section=tokens`);

      // Browser back/forward stays in sync with admin section tabs
      await page.goBack();
      await expect(page.getByRole('tab', { name: /^账户/ })).toHaveAttribute('aria-selected', 'true');
      await page.goForward();
      await expect(tokensTab).toHaveAttribute('aria-selected', 'true');

      // Check expired token filter
      await expect(page.getByText('历史过期全局令牌')).toBeVisible();
      await page.getByLabel('筛选令牌状态').selectOption('expired');
      await expect(page.getByText('历史过期全局令牌')).toBeVisible();
      await page.getByLabel('筛选令牌状态').selectOption('all');

      // 2. Issue global token
      await page.getByRole('button', { name: '签发全局令牌' }).click();
      const issueDialog = page.getByRole('dialog', { name: '签发全局令牌' });
      await expect(issueDialog).toBeVisible();

      await issueDialog.getByLabel('令牌名称').fill('OpenCode 全局读写令牌');
      await issueDialog.getByLabel('权限范围').selectOption('read_write');
      await issueDialog.getByRole('checkbox', { name: '允许读取评论' }).check();
      await issueDialog.getByRole('button', { name: '签发全局令牌', exact: true }).click();

      const secretEl = issueDialog.getByTestId('workspace-token-secret');
      await expect(secretEl).toBeVisible();
      const secret = (await secretEl.innerText()).trim();
      expect(secret.length).toBeGreaterThan(16);

      const cliCmdEl = issueDialog.getByTestId('workspace-token-cli-command');
      await expect(cliCmdEl).toBeVisible();
      const cliCmd = (await cliCmdEl.innerText()).trim();
      expect(cliCmd).toContain('tb.mjs config set');
      expect(cliCmd).toContain(web.url);
      expect(cliCmd).toContain(secret);

      await issueDialog.getByRole('button', { name: '复制令牌', exact: true }).click();
      await expect(issueDialog.getByRole('button', { name: '已复制令牌', exact: true })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);

      await issueDialog.getByRole('button', { name: '复制命令', exact: true }).click();
      await expect(issueDialog.getByRole('button', { name: '已复制命令', exact: true })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(cliCmd);

      // Verify LAN HTTP fallback (when navigator.clipboard is unavailable) copies inside modal dialog
      const fallbackCopied = await page.evaluate(async () => {
        const origDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard');
        Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => undefined });
        const origExec = document.execCommand.bind(document);
        let capturedSelection = '';
        let mountedInsideDialog = false;
        document.execCommand = ((cmd: string) => {
          if (cmd === 'copy') {
            const active = document.activeElement as HTMLTextAreaElement | null;
            mountedInsideDialog = Boolean(active?.closest('[role="dialog"]'));
            capturedSelection = active?.value ?? '';
            return mountedInsideDialog && capturedSelection.length > 0;
          }
          return origExec(cmd);
        }) as typeof document.execCommand;
        try {
          const btn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
            (el) => el.textContent?.includes('复制令牌') || el.textContent?.includes('已复制令牌'),
          );
          btn?.click();
          await new Promise((r) => setTimeout(r, 20));
          return { mountedInsideDialog, capturedSelection };
        } finally {
          document.execCommand = origExec;
          if (origDescriptor) Object.defineProperty(Navigator.prototype, 'clipboard', origDescriptor);
          else delete (navigator as { clipboard?: unknown }).clipboard;
        }
      });
      expect(fallbackCopied.mountedInsideDialog).toBe(true);
      expect(fallbackCopied.capturedSelection).toBe(secret);

      await expectNoHorizontalOverflow(page);
      await issueDialog.getByRole('button', { name: '关闭弹窗' }).click();
      await expect(issueDialog).toBeHidden();

      // 3. Reload stays on 「全局令牌」Tab via URL ?section=tokens and confirms list shows token without secret
      await page.reload();
      await expect(page.getByRole('tab', { name: /^全局令牌/ })).toHaveAttribute('aria-selected', 'true');
      const tokenRow = page.getByRole('listitem').filter({ hasText: 'OpenCode 全局读写令牌' });
      await expect(tokenRow).toBeVisible();
      await expect(tokenRow).toContainText('读写');
      await expect(tokenRow).toContainText('含评论');
      await expect(tokenRow).toContainText('正常');
      await expect(page.locator('body')).not.toContainText(secret);

      // 4. Open drawer and revoke token
      await page.getByRole('button', { name: '管理 OpenCode 全局读写令牌' }).click();
      const tokenDrawer = page.getByRole('dialog', { name: 'OpenCode 全局读写令牌' });
      await expect(tokenDrawer).toBeVisible();
      await expect(tokenDrawer).toContainText('全部项目');
      await expect(tokenDrawer).not.toContainText(secret);

      await tokenDrawer.getByRole('button', { name: '吊销令牌', exact: true }).click();
      const confirmDialog = page.getByRole('dialog', { name: '确认吊销全局令牌' });
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole('button', { name: '确认吊销', exact: true }).click();
      await expect(confirmDialog).toBeHidden();

      await expect(tokenDrawer).toContainText('已吊销');
      await tokenDrawer.getByRole('button', { name: '关闭抽屉' }).click();
      await expect(tokenDrawer).toBeHidden();
      await expect(tokenRow).toContainText('已吊销');

      await page.setViewportSize(wideDesktop);
      await expectNoHorizontalOverflow(page);
      await page.setViewportSize(desktop);

      // Guidance banner on project tokens page
      await page.goto(`${web.url}/projects/${project.id}/settings/tokens`);
      const globalGuideLink = page.getByRole('link', { name: '工作区管理 → 全局令牌' });
      await expect(globalGuideLink).toBeVisible();
      await globalGuideLink.click();
      await expect(page).toHaveURL(`${web.url}/admin?section=tokens`);
      await expect(page.getByRole('tab', { name: /^全局令牌/ })).toHaveAttribute('aria-selected', 'true');

      // 6. Item detail external source display (absent vs present vs archived)
      await page.goto(`${web.url}/projects/${project.id}?scope=backlog&item=${plainItem.id}`);
      const drawer = page.getByRole('region', { name: '工作项详情' });
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText('外部编号', { exact: true })).toHaveCount(0);
      await expect(drawer.getByText('外部来源', { exact: true })).toHaveCount(0);

      await page.goto(`${web.url}/projects/${project.id}?scope=backlog&item=${extItem.id}`);
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText('外部编号', { exact: true })).toBeVisible();
      const extLink = drawer.getByRole('link', { name: /REQ-2048/ });
      await expect(extLink).toBeVisible();
      await expect(extLink).toHaveAttribute('href', 'https://tracker.internal.example/issues/REQ-2048');
      await expect(extLink).toHaveAttribute('target', '_blank');
      await expect(extLink).toHaveAttribute('rel', 'noopener noreferrer');

      await page.setViewportSize(wideDesktop);
      await expectNoHorizontalOverflow(page);

      await page.setViewportSize(desktop);
      await page.goto(`${web.url}/projects/${project.id}?scope=backlog&item=${archivedExt.id}`);
      await expect(drawer).toBeVisible();
      const archivedLink = drawer.getByRole('link', { name: /BUG-901/ });
      await expect(archivedLink).toBeVisible();
      await expect(archivedLink).toHaveAttribute('target', '_blank');
      await expect(archivedLink).toHaveAttribute('rel', 'noopener noreferrer');

      await page.goto(`${web.url}/projects/${project.id}/items/${extItem.id}`);
      await expect(page.getByText('外部编号', { exact: true })).toBeVisible();
      const pageExtLink = page.getByRole('link', { name: /REQ-2048/ });
      await expect(pageExtLink).toBeVisible();
      await expect(pageExtLink).toHaveAttribute('href', 'https://tracker.internal.example/issues/REQ-2048');
      await expect(pageExtLink).toHaveAttribute('target', '_blank');
      await expect(pageExtLink).toHaveAttribute('rel', 'noopener noreferrer');
      await expectNoHorizontalOverflow(page);
    } finally {
      await adminCtx.close();
    }
  } finally {
    try {
      await web?.close();
    } finally {
      await cleanup();
    }
  }
});
