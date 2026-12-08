import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser } from '@playwright/test';
import { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testDatabaseUrl, withTestDatabase } from '../support/setup-db';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const TSX_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
const CLI_ENTRY = path.join(REPO_ROOT, 'scripts', 'cli.ts');

const ADMIN_LOGIN = 'cli_admin';
const ADMIN_NAME = 'CLI管理员';
const INIT_PASSWORD = 'CliInitPassword2026!';
const RESET_PASSWORD = 'CliResetPassword2026!';

type CliExecResult = {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
};

let cleanupDb: (() => Promise<void>) | undefined;

beforeEach(async () => {
  cleanupDb = await withTestDatabase();
});

afterEach(async () => {
  await cleanupDb?.();
  cleanupDb = undefined;
});

async function runCliCommand(
  args: string[],
  options: { stdin?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<CliExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX_BIN, [CLI_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.once('error', reject);
    child.once('close', (exitCode, signal) => {
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
    if (options.stdin !== undefined) child.stdin.write(options.stdin);
    child.stdin.end();
  });
}

function parseSingleJsonLine(stdout: string): Record<string, unknown> {
  const lines = stdout
    .trimEnd()
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
  expect(lines, `预期单行 JSON stdout，实际为：\n${stdout}`).toHaveLength(1);
  return JSON.parse(lines[0]) as Record<string, unknown>;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('无法分配本地空闲端口')));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function latestMtimeMs(targetPath: string): number {
  if (!existsSync(targetPath)) return 0;
  const stats = statSync(targetPath);
  if (!stats.isDirectory()) return stats.mtimeMs;
  let latest = stats.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    latest = Math.max(latest, latestMtimeMs(path.join(targetPath, entry.name)));
  }
  return latest;
}

function needsStandaloneRebuild(repoRoot: string): boolean {
  const standaloneEntry = path.join(repoRoot, '.next', 'standalone', 'server.js');
  const buildIdPath = path.join(repoRoot, '.next', 'BUILD_ID');
  if (!existsSync(standaloneEntry) || !existsSync(buildIdPath)) return true;

  const buildMtimeMs = Math.min(statSync(standaloneEntry).mtimeMs, statSync(buildIdPath).mtimeMs);
  const inputs = [
    'src',
    'public',
    'next.config.ts',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'postcss.config.mjs',
  ];
  return inputs.some((relPath) => latestMtimeMs(path.join(repoRoot, relPath)) > buildMtimeMs);
}

function buildIsolatedServerCliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    'APP_BASE_URL',
    'APP_MODE',
    'HOSTNAME',
    'PORT',
    'ALLOW_INSECURE_LAN_HTTP',
    'ALLOW_INSECURE_DEV_ORIGIN',
    'ALLOWED_DEV_ORIGINS',
    'DATABASE_URL',
    'VITEST',
    'VITEST_POOL_ID',
    'VITEST_WORKER_ID',
  ]) {
    delete env[key];
  }
  return env;
}

async function waitForReadyFile(
  readyFile: string,
  state: { exited: boolean; code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string },
  timeoutMs = 90_000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(readyFile)) {
      return JSON.parse(readFileSync(readyFile, 'utf8')) as Record<string, unknown>;
    }
    if (state.exited) {
      throw new Error(
        `CLI server 在写入 readyFile 前提前退出 (code=${state.code}, signal=${state.signal})\nstdout:\n${state.stdout}\nstderr:\n${state.stderr}`,
      );
    }
    await delay(150);
  }
  throw new Error(`等待 CLI server readyFile 超时 (${readyFile})\nstdout:\n${state.stdout}\nstderr:\n${state.stderr}`);
}

describe('CLI 数据库隔离、非交互管理员操作与轻量 prod 全链路集成验收', () => {
  it('enforces test/dev database isolation via black-box CLI commands', async () => {
    const statusRes = await runCliCommand(['db', 'status', '--target', 'test', '--json']);
    expect(statusRes.exitCode, statusRes.stderr).toBe(0);
    const statusJson = parseSingleJsonLine(statusRes.stdout);
    expect(statusJson.ok).toBe(true);
    expect(statusJson.databases).toEqual([
      expect.objectContaining({
        target: 'test',
        service: 'postgres-test',
        host: '127.0.0.1',
        port: 55433,
        database: 'kanban_test',
        user: 'kanban_test',
        persistent: false,
        running: true,
        healthy: true,
      }),
    ]);

    const devBeforeRes = await runCliCommand(['db', 'status', '--target', 'dev', '--json']);
    expect(devBeforeRes.exitCode, devBeforeRes.stderr).toBe(0);
    const devBefore = parseSingleJsonLine(devBeforeRes.stdout);

    const stopDevRes = await runCliCommand(['db', 'stop', '--target', 'dev', '--json']);
    expect(stopDevRes.exitCode).toBe(2);
    expect(parseSingleJsonLine(stopDevRes.stdout)).toMatchObject({
      ok: false,
      code: 'dev_db_blocked_in_test',
    });

    const devAfterRes = await runCliCommand(['db', 'status', '--target', 'dev', '--json']);
    expect(devAfterRes.exitCode, devAfterRes.stderr).toBe(0);
    expect(parseSingleJsonLine(devAfterRes.stdout)).toEqual(devBefore);
  });

  it('initializes and resets workspace admin non-interactively via stdin on test DB', async () => {
    const initialStatus = await runCliCommand(['admin', 'status', '--target', 'test', '--json']);
    expect(initialStatus.exitCode, initialStatus.stderr).toBe(0);
    expect(parseSingleJsonLine(initialStatus.stdout)).toMatchObject({
      ok: true,
      target: 'test',
      reachable: true,
      hasAccounts: false,
    });

    const initRes = await runCliCommand(
      ['admin', 'init', '--target', 'test', '--login', ADMIN_LOGIN, '--name', ADMIN_NAME, '--json'],
      { stdin: `${INIT_PASSWORD}\n` },
    );
    expect(initRes.exitCode, initRes.stderr).toBe(0);
    expect(parseSingleJsonLine(initRes.stdout)).toEqual({
      ok: true,
      target: 'test',
      login: ADMIN_LOGIN,
      displayName: ADMIN_NAME,
    });

    const afterInitStatus = await runCliCommand(['admin', 'status', '--target', 'test', '--json']);
    expect(afterInitStatus.exitCode, afterInitStatus.stderr).toBe(0);
    expect(parseSingleJsonLine(afterInitStatus.stdout)).toMatchObject({
      ok: true,
      target: 'test',
      reachable: true,
      hasAccounts: true,
    });

    const resetRes = await runCliCommand(
      ['admin', 'reset-password', '--target', 'test', '--login', ADMIN_LOGIN, '--json'],
      { stdin: `${RESET_PASSWORD}\n` },
    );
    expect(resetRes.exitCode, resetRes.stderr).toBe(0);
    expect(parseSingleJsonLine(resetRes.stdout)).toEqual({
      ok: true,
      target: 'test',
      login: ADMIN_LOGIN,
    });
  }, 60_000);

  it('starts standalone prod server over LAN HTTP, serves assets, authenticates via login, and stops cleanly on SIGTERM', async () => {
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
    const tempDir = mkdtempSync(path.join(tmpdir(), 'cli-prod-test-'));
    const readyFile = path.join(tempDir, 'ready.json');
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

    const child = spawn(TSX_BIN, args, {
      cwd: REPO_ROOT,
      env: buildIsolatedServerCliEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });

    const state = {
      exited: false,
      code: null as number | null,
      signal: null as NodeJS.Signals | null,
      stdout: '',
      stderr: '',
    };
    const appendLog = (field: 'stdout' | 'stderr', chunk: Buffer) => {
      state[field] = (state[field] + chunk.toString('utf8')).slice(-16_000);
    };
    child.stdout.on('data', (chunk: Buffer) => appendLog('stdout', chunk));
    child.stderr.on('data', (chunk: Buffer) => appendLog('stderr', chunk));

    const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.once('error', (error) => {
        state.exited = true;
        reject(error);
      });
      child.once('exit', (code, signal) => {
        state.exited = true;
        state.code = code;
        state.signal = signal;
        resolve({ code, signal });
      });
    });
    exitPromise.catch(() => undefined);

    let browser: Browser | undefined;
    try {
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

      browser = await chromium.launch();
      const context = await browser.newContext();
      const page = await context.newPage();

      await page.goto(`${baseUrl}/login`);
      await page.getByLabel('登录名').fill(ADMIN_LOGIN);
      await page.getByLabel('密码或临时凭据').fill(RESET_PASSWORD);
      await page.getByRole('button', { name: '登录', exact: true }).click();
      await page.waitForURL((url) => url.pathname === '/admin' || url.pathname === '/projects', {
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
      await page.getByLabel('代号').fill('CLIPROD');
      await page.getByLabel('项目名称').fill('CLI内网写校验');
      await page.getByLabel('首位管理员').selectOption({ label: `${ADMIN_NAME}（${ADMIN_LOGIN}）` });
      await page.getByRole('button', { name: '创建项目', exact: true }).click();
      await page.getByRole('status').filter({ hasText: '操作已完成。' }).waitFor({ state: 'visible', timeout: 15_000 });

      const projectsRes = await page.goto(`${baseUrl}/projects`);
      expect(projectsRes?.status()).toBe(200);
      expect(new URL(page.url()).pathname).toBe('/projects');
      await page.getByRole('link', { name: /CLI内网写校验/ }).waitFor({ state: 'visible', timeout: 15_000 });

      await browser.close();
      browser = undefined;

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
      await browser?.close().catch(() => undefined);
      if (child.pid) {
        const killGroup = (sig: NodeJS.Signals) => {
          try {
            process.kill(-child.pid!, sig);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
          }
        };
        if (!state.exited) {
          killGroup('SIGTERM');
          await Promise.race([exitPromise.catch(() => undefined), delay(2_000)]);
        }
        killGroup('SIGKILL');
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('rejects dev target and allow-dev-db on cli test commands without touching dev database', async () => {
    const cases: string[][] = [
      ['test', 'seed', '--target', 'dev', '--json'],
      ['test', 'seed', '--target', 'all', '--json'],
      ['test', 'seed', '--allow-dev-db', '--json'],
      ['test', 'check-invariants', '--target', 'dev', '--json'],
      ['test', 'check-invariants', '--allow-dev-db', '--json'],
    ];

    for (const args of cases) {
      const res = await runCliCommand(args);
      expect(res.exitCode, `命令 ${args.join(' ')} 应拒绝并返回退出码 2`).toBe(2);
      expect(parseSingleJsonLine(res.stdout)).toMatchObject({
        ok: false,
        code: 'test_probe_dev_db_forbidden',
      });
    }

    const badScenario = await runCliCommand(['test', 'seed', '--scenario', 'nonexistent', '--json']);
    expect(badScenario.exitCode).toBe(2);
    expect(parseSingleJsonLine(badScenario.stdout)).toMatchObject({
      ok: false,
      code: 'invalid_arguments',
    });
  });

  it('seeds complex-workspace and archived-project scenarios and verifies check-invariants on isolated kanban_test', async () => {
    // 释放父进程持有的 advisory lock 821445，使黑盒 CLI 子进程可独立获取该锁操作 kanban_test
    await cleanupDb?.();
    cleanupDb = undefined;

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    const complexRes = await runCliCommand(['test', 'seed', '--scenario', 'complex-workspace', '--json']);
    expect(complexRes.exitCode, complexRes.stderr).toBe(0);
    const complexJson = parseSingleJsonLine(complexRes.stdout);
    expect(complexJson).toMatchObject({
      ok: true,
      scenario: 'complex-workspace',
      adminLogin: expect.any(String),
      adminPassword: expect.any(String),
      memberLogin: expect.any(String),
    });
    expect(String(complexJson.projectId)).toMatch(uuidRegex);
    expect(String(complexJson.activeIterationId)).toMatch(uuidRegex);
    expect(String(complexJson.parentItemId)).toMatch(uuidRegex);
    expect(String(complexJson.childItemId)).toMatch(uuidRegex);

    const invRes = await runCliCommand(['test', 'check-invariants', '--json']);
    expect(invRes.exitCode, invRes.stderr).toBe(0);
    expect(parseSingleJsonLine(invRes.stdout)).toEqual({
      ok: true,
      violations: [],
    });

    const archivedRes = await runCliCommand(['test', 'seed', '--scenario', 'archived-project', '--json']);
    expect(archivedRes.exitCode, archivedRes.stderr).toBe(0);
    const archivedJson = parseSingleJsonLine(archivedRes.stdout);
    expect(archivedJson).toMatchObject({
      ok: true,
      scenario: 'archived-project',
    });
    expect(String(archivedJson.projectId)).toMatch(uuidRegex);
    expect(String(archivedJson.archivedProjectId)).toMatch(uuidRegex);
    expect(String(archivedJson.activeIterationId)).toMatch(uuidRegex);

    const invArchivedRes = await runCliCommand(['test', 'check-invariants', '--json']);
    expect(invArchivedRes.exitCode, invArchivedRes.stderr).toBe(0);
    expect(parseSingleJsonLine(invArchivedRes.stdout)).toEqual({
      ok: true,
      violations: [],
    });

    const client = new Client({ connectionString: testDatabaseUrl(), connectionTimeoutMillis: 3_000 });
    await client.connect();
    try {
      await client.query('UPDATE project_counters SET last_number = 0 WHERE project_id = $1', [archivedJson.projectId]);
    } finally {
      await client.end();
    }

    const failedInvRes = await runCliCommand(['test', 'check-invariants', '--json']);
    expect(failedInvRes.exitCode).toBe(1);
    const failedInvJson = parseSingleJsonLine(failedInvRes.stdout);
    expect(failedInvJson).toMatchObject({
      ok: false,
      code: 'invariants_violated',
    });
    expect(Array.isArray(failedInvJson.violations)).toBe(true);
    expect(
      (failedInvJson.violations as Array<{ rule: string }>).some((v) => v.rule === 'project_counter_monotonic'),
    ).toBe(true);
  }, 60_000);

  it('detects and cleanly stops a live isolated prod server via cli server status and server stop', async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'cli-server-stop-it-'));
    const readyFile = path.join(tempDir, 'ready.json');
    const freePort = await getFreePort();
    const shouldBuild = needsStandaloneRebuild(REPO_ROOT);

    const serverArgs = [
      CLI_ENTRY,
      'server',
      'start',
      '--mode',
      'prod',
      '--target',
      'test',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(freePort),
      '--allow-lan-http',
      'true',
      '--no-db',
      '--no-migrate',
      '--ready-file',
      readyFile,
      ...(shouldBuild ? ['--build'] : []),
    ];

    const child = spawn(TSX_BIN, serverArgs, {
      cwd: REPO_ROOT,
      env: buildIsolatedServerCliEnv(),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const state = {
      exited: false,
      code: null as number | null,
      signal: null as NodeJS.Signals | null,
      stdout: '',
      stderr: '',
    };
    child.stdout.on('data', (chunk: Buffer) => {
      state.stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      state.stderr += chunk.toString('utf8');
    });
    const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => {
        state.exited = true;
        state.code = code;
        state.signal = signal;
        resolve({ code, signal });
      });
    });

    try {
      const ready = await waitForReadyFile(readyFile, state, shouldBuild ? 90_000 : 30_000);
      const serverPid = Number(ready.pid);
      expect(serverPid).toBeGreaterThan(0);

      const statusRes = await runCliCommand([
        'server',
        'status',
        '--mode',
        'prod',
        '--port',
        String(freePort),
        '--json',
      ]);
      expect(statusRes.exitCode, statusRes.stderr).toBe(0);
      const statusJson = parseSingleJsonLine(statusRes.stdout);
      expect(statusJson).toMatchObject({ ok: true, server: { running: true } });
      const instances = (statusJson.server as { instances: Array<{ pid: number; mode: string; ports: number[] }> })
        .instances;
      expect(instances.some((i) => i.pid === serverPid && i.mode === 'prod' && i.ports.includes(freePort))).toBe(true);

      const stopRes = await runCliCommand(['server', 'stop', '--mode', 'prod', '--port', String(freePort), '--json']);
      expect(stopRes.exitCode, stopRes.stderr).toBe(0);
      const stopJson = parseSingleJsonLine(stopRes.stdout);
      expect(stopJson).toMatchObject({ ok: true, mode: 'prod', remaining: [] });
      expect((stopJson.stopped as Array<{ pid: number }>).some((i) => i.pid === serverPid)).toBe(true);

      await Promise.race([
        exitPromise,
        delay(10_000).then(() => {
          throw new Error(`等待被 server stop 停止的进程退出超时\nstdout:\n${state.stdout}\nstderr:\n${state.stderr}`);
        }),
      ]);

      const afterStatus = await runCliCommand([
        'server',
        'status',
        '--mode',
        'prod',
        '--port',
        String(freePort),
        '--json',
      ]);
      expect(afterStatus.exitCode, afterStatus.stderr).toBe(0);
      const afterInstances = (parseSingleJsonLine(afterStatus.stdout).server as { instances: Array<{ pid: number }> })
        .instances;
      expect(afterInstances.some((i) => i.pid === serverPid)).toBe(false);

      const secondStop = await runCliCommand([
        'server',
        'stop',
        '--mode',
        'prod',
        '--port',
        String(freePort),
        '--json',
      ]);
      expect(secondStop.exitCode, secondStop.stderr).toBe(0);
      expect(parseSingleJsonLine(secondStop.stdout)).toMatchObject({ ok: true, stopped: [], remaining: [] });
    } finally {
      if (child.pid) {
        const killGroup = (sig: NodeJS.Signals) => {
          try {
            process.kill(-child.pid!, sig);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
          }
        };
        if (!state.exited) {
          killGroup('SIGTERM');
          await Promise.race([exitPromise.catch(() => undefined), delay(2_000)]);
        }
        killGroup('SIGKILL');
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  }, 120_000);
});
