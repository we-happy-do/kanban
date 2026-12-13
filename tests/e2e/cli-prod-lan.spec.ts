import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test } from '@playwright/test';
import {
  buildIsolatedServerCliEnv,
  CLI_ENTRY,
  getFreePort,
  needsStandaloneRebuild,
  REPO_ROOT,
  runCliCommand,
  TSX_BIN,
  waitForReadyFile,
} from '../support/cli-helpers';
import { withTestDatabase } from '../support/setup-db';

const ADMIN_LOGIN = 'cli_admin';
const ADMIN_NAME = 'CLI管理员';
const INIT_PASSWORD = 'CliInitPassword2026!';
const RESET_PASSWORD = 'CliResetPassword2026!';

test('CLI standalone prod server over LAN HTTP serves assets, authenticates via login, and stops cleanly on SIGTERM', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const cleanupDb = await withTestDatabase();
  const tempDir = mkdtempSync(path.join(tmpdir(), 'cli-prod-e2e-'));
  const readyFile = path.join(tempDir, 'ready.json');

  let child: ReturnType<typeof spawn> | undefined;
  let exitPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;
  const state = {
    exited: false,
    code: null as number | null,
    signal: null as NodeJS.Signals | null,
    stdout: '',
    stderr: '',
  };

  try {
    const initRes = await runCliCommand(
      ['admin', 'init', '--target', 'test', '--login', ADMIN_LOGIN, '--name', ADMIN_NAME, '--json'],
      { stdin: `${INIT_PASSWORD}\n` },
    );
    expect(initRes.exitCode, initRes.stderr).toBe(0);

    const resetRes = await runCliCommand(
      ['admin', 'reset-password', '--target', 'test', '--login', ADMIN_LOGIN, '--json'],
      { stdin: `${RESET_PASSWORD}\n` },
    );
    expect(resetRes.exitCode, resetRes.stderr).toBe(0);

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const needsBuild = needsStandaloneRebuild(REPO_ROOT);

    const args = [
      CLI_ENTRY,
      'server',
      'start',
      '--mode',
      'prod',
      '--target',
      'test',
      '--port',
      String(port),
      '--allow-lan-http',
      'true',
      '--no-db',
      '--no-migrate',
      '--ready-file',
      readyFile,
      ...(needsBuild ? ['--build'] : []),
    ];

    child = spawn(TSX_BIN, args, {
      cwd: REPO_ROOT,
      env: buildIsolatedServerCliEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });

    const appendLog = (field: 'stdout' | 'stderr', chunk: Buffer) => {
      state[field] = (state[field] + chunk.toString('utf8')).slice(-16_000);
    };
    child.stdout?.on('data', (chunk: Buffer) => appendLog('stdout', chunk));
    child.stderr?.on('data', (chunk: Buffer) => appendLog('stderr', chunk));

    exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child!.once('error', (error) => {
        state.exited = true;
        reject(error);
      });
      child!.once('exit', (code, signal) => {
        state.exited = true;
        state.code = code;
        state.signal = signal;
        resolve({ code, signal });
      });
    });
    exitPromise.catch(() => undefined);

    const readyPayload = await waitForReadyFile(readyFile, state);
    expect(readyPayload).toMatchObject({
      ok: true,
      mode: 'prod',
      target: 'test',
      url: baseUrl,
      listenUrl: baseUrl,
    });

    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: 'ok' });

    const loginRes = await fetch(`${baseUrl}/login`);
    expect(loginRes.status).toBe(200);
    const loginHtml = await loginRes.text();
    const staticAssetMatch = loginHtml.match(/\/_next\/static\/[^"'\\<>\s)]+\.(?:css|js)/);
    expect(staticAssetMatch, 'login 页面 HTML 应包含 /_next/static/ CSS/JS 资源').not.toBeNull();
    const staticRes = await fetch(`${baseUrl}${staticAssetMatch![0]}`);
    expect(staticRes.status).toBe(200);
    await staticRes.arrayBuffer();

    const context = await browser.newContext();
    try {
      const page = await context.newPage();

      await page.goto(`${baseUrl}/login`);
      await page.getByLabel('登录名').fill(ADMIN_LOGIN);
      await page.getByLabel('密码或临时凭据').fill(RESET_PASSWORD);
      await page.getByRole('button', { name: '登录', exact: true }).click();
      await page.waitForURL((url) => url.pathname === '/my-tasks', {
        timeout: 15_000,
      });

      const cookies = await context.cookies(baseUrl);
      const sessionCookie = cookies.find((cookie) => cookie.name === 'kanban_session');
      expect(sessionCookie).toMatchObject({
        name: 'kanban_session',
        httpOnly: true,
        secure: false,
        sameSite: 'Lax',
        path: '/',
      });
      expect(sessionCookie?.value).toBeTruthy();

      if (new URL(page.url()).pathname !== '/admin') {
        await page.goto(`${baseUrl}/admin`);
      }
      await page.getByRole('tab', { name: /^项目/ }).click();
      await page.getByRole('button', { name: '创建项目', exact: true }).click();
      const createDialog = page.getByRole('dialog', { name: '创建项目' });
      await createDialog.getByLabel('代号').fill('CLIPROD');
      await createDialog.getByLabel('项目名称').fill('CLI内网写校验');
      await createDialog.getByLabel('首位管理员').selectOption({ label: `${ADMIN_NAME}（${ADMIN_LOGIN}）` });
      await createDialog.getByRole('button', { name: '创建项目', exact: true }).click();
      await page.getByRole('status').filter({ hasText: '操作已完成。' }).waitFor({ state: 'visible', timeout: 15_000 });

      const projectsRes = await page.goto(`${baseUrl}/projects`);
      expect(projectsRes?.status()).toBe(200);
      expect(new URL(page.url()).pathname).toBe('/projects');
      await page.getByRole('link', { name: /CLI内网写校验/ }).waitFor({ state: 'visible', timeout: 15_000 });
    } finally {
      await context.close();
    }

    child.kill('SIGTERM');
    const exitResult = await Promise.race([
      exitPromise,
      delay(10_000).then(() => {
        throw new Error(`等待 CLI server SIGTERM 退出超时\nstdout:\n${state.stdout}\nstderr:\n${state.stderr}`);
      }),
    ]);
    expect(
      exitResult.code === 0 || exitResult.code === 143 || exitResult.signal === 'SIGTERM',
      `预期退出码 0 / 143 或 SIGTERM，实际 code=${exitResult.code}, signal=${exitResult.signal}`,
    ).toBe(true);
  } finally {
    if (child?.pid) {
      const killGroup = (sig: NodeJS.Signals) => {
        try {
          process.kill(-child!.pid!, sig);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        }
      };
      if (!state.exited) {
        killGroup('SIGTERM');
        await Promise.race([exitPromise?.catch(() => undefined) ?? Promise.resolve(), delay(2_000)]);
      }
      killGroup('SIGKILL');
    }
    rmSync(tempDir, { recursive: true, force: true });
    await cleanupDb();
  }
});
