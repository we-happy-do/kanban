import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { Client } from 'pg';
import { testDatabaseUrl } from '../tests/support/setup-db';

type BudgetRule = { maxTotalMs: number; maxTtfbMs?: number };

type PerfBudgetConfig = {
  runsPerRoute: number;
  steadySsr: Record<string, BudgetRule>;
  navTransitions: Record<string, BudgetRule>;
  modals: Record<string, BudgetRule>;
};

type Measurement = {
  category: 'SSR (steady)' | 'Nav Transition' | 'Modal/Drawer';
  name: string;
  ttfbMs?: number;
  ttfbBudgetMs?: number;
  totalMs: number;
  budgetMs: number;
  passed: boolean;
  note?: string;
};

const BASE_URL = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3108';
const ADMIN_LOGIN = 'seed_admin';
const ADMIN_PASSWORD = 'SeedAdminPass2026!';

async function acquireIsolatedTestDbLock(url: string): Promise<() => Promise<void>> {
  const lock = new Client({ connectionString: url, connectionTimeoutMillis: 3_000 });
  try {
    await lock.connect();
    const identity = (
      await lock.query<{ db: string; role: string }>('select current_database() as db, current_user as role')
    ).rows[0];
    if (identity?.db !== 'kanban_test' || identity?.role !== 'kanban_test') {
      throw new Error(`性能基线脚本必须连接隔离测试库 kanban_test，当前为 ${identity?.role}@${identity?.db}`);
    }
    await lock.query('select pg_advisory_lock(821445)');
    return async () => {
      await lock.end().catch(() => {});
    };
  } catch (error) {
    await lock.end().catch(() => {});
    throw error;
  }
}

function loadBudgetConfig(): PerfBudgetConfig {
  const budgetPath = path.resolve(process.cwd(), 'tests/arch/perf-budget.json');
  return JSON.parse(readFileSync(budgetPath, 'utf8')) as PerfBudgetConfig;
}

export type ServerMonitor = {
  child: ChildProcess;
  isReady: () => boolean;
  getFailure: () => Error | null;
  getLogs: () => string;
  waitForFailure: () => Promise<never>;
  waitForExit: () => Promise<void>;
};

export async function assertPortAvailable(hostname: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`目标端口 ${hostname}:${port} 已被占用，请先停止占用进程或通过 PERF_BASE_URL 指定空闲端口。`));
        return;
      }
      reject(error);
    });
    probe.listen({ host: hostname, port, exclusive: true }, () => {
      probe.close((closeError) => {
        if (closeError) reject(closeError);
        else resolve();
      });
    });
  });
}

export function createServerMonitor(child: ChildProcess, readyPattern?: RegExp): ServerMonitor {
  let logs = '';
  let ready = readyPattern === undefined;
  let failure: Error | null = null;
  let exited = child.exitCode !== null || child.signalCode !== null;

  const formatLogTail = () => {
    const trimmed = logs.trim();
    return trimmed ? `\n子进程输出:\n${trimmed}` : '';
  };

  let rejectFailure!: (error: Error) => void;
  const failurePromise = new Promise<never>((_, reject) => {
    rejectFailure = reject;
  });
  // Avoid unhandled rejection if nobody awaits waitForFailure() after startup.
  failurePromise.catch(() => {});

  let resolveExit!: () => void;
  const exitPromise = new Promise<void>((resolve) => {
    resolveExit = resolve;
  });

  const recordFailure = (message: string) => {
    if (failure) return;
    failure = new Error(`${message}${formatLogTail()}`);
    rejectFailure(failure);
  };

  if (exited) {
    recordFailure(
      `性能测试服务在就绪检查前已退出（code=${child.exitCode ?? 'null'}, signal=${child.signalCode ?? 'null'}）`,
    );
    resolveExit();
  }

  const appendLogs = (chunk: Buffer | string) => {
    logs = (logs + chunk.toString()).slice(-8_000);
    if (!ready && readyPattern?.test(logs)) {
      ready = true;
    }
  };

  child.stdout?.on('data', appendLogs);
  child.stderr?.on('data', appendLogs);
  child.once('error', (error) => {
    exited = true;
    recordFailure(`启动性能测试服务失败：${error.message}`);
    resolveExit();
  });
  child.once('exit', (code, signal) => {
    exited = true;
    recordFailure(`性能测试服务在就绪前退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）`);
    resolveExit();
  });

  return {
    child,
    isReady: () => ready,
    getFailure: () => failure,
    getLogs: () => logs,
    waitForFailure: () => failurePromise,
    waitForExit: () => (exited ? Promise.resolve() : exitPromise),
  };
}

async function stopServer(monitor: ServerMonitor): Promise<void> {
  const { child } = monitor;
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (!child.killed) {
    child.kill('SIGTERM');
  }
  const exitedInTime = await Promise.race([
    monitor.waitForExit().then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2_000).unref()),
  ]);
  if (!exitedInTime && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await monitor.waitForExit();
  }
}

export async function waitForServer(
  url: string,
  monitor: ServerMonitor,
  options: { expectedBuildId?: string; timeoutMs?: number } = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const start = Date.now();
  let lastReason = '尚未收到健康检查响应';

  const assertAlive = () => {
    const failure = monitor.getFailure();
    if (failure) throw failure;
  };

  const raceWithFailure = async <T>(promise: Promise<T>): Promise<T> => {
    assertAlive();
    return Promise.race([promise, monitor.waitForFailure()]);
  };

  while (Date.now() - start < timeoutMs) {
    assertAlive();
    if (!monitor.isReady()) {
      lastReason = '子进程尚未报告监听就绪';
      await raceWithFailure(new Promise<void>((resolve) => setTimeout(resolve, 100)));
      continue;
    }

    try {
      const healthRes = await raceWithFailure(fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2_000) }));
      if (!healthRes.ok) {
        lastReason = `/api/health 返回 HTTP ${healthRes.status}`;
      } else if (options.expectedBuildId) {
        const manifestUrl = `${url}/_next/static/${encodeURIComponent(options.expectedBuildId)}/_buildManifest.js`;
        const manifestRes = await raceWithFailure(fetch(manifestUrl, { signal: AbortSignal.timeout(2_000) }));
        if (manifestRes.ok) {
          assertAlive();
          return;
        }
        lastReason = `响应服务的构建产物与当前 .next/BUILD_ID (${options.expectedBuildId}) 不匹配（HTTP ${manifestRes.status}）`;
      } else {
        assertAlive();
        return;
      }
    } catch (error) {
      assertAlive();
      lastReason = error instanceof Error ? error.message : String(error);
    }

    await raceWithFailure(new Promise<void>((resolve) => setTimeout(resolve, 200)));
  }

  assertAlive();
  const logs = monitor.getLogs().trim();
  throw new Error(`服务 ${url} 在 ${timeoutMs}ms 内未就绪（${lastReason}）${logs ? `\n子进程输出:\n${logs}` : ''}`);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

async function main(): Promise<void> {
  const testDbUrl = testDatabaseUrl();
  const parsedDb = new URL(testDbUrl);
  if (parsedDb.hostname !== '127.0.0.1' || parsedDb.port !== '55433') {
    throw new Error(
      `性能基线脚本仅允许连接 127.0.0.1:55433/kanban_test，当前为 ${parsedDb.hostname}:${parsedDb.port || '(default)'}`,
    );
  }
  const buildIdPath = path.resolve(process.cwd(), '.next/BUILD_ID');
  if (!existsSync(buildIdPath)) {
    throw new Error('未检测到生产构建产物 .next/BUILD_ID，请先运行 npm run build');
  }
  const expectedBuildId = readFileSync(buildIdPath, 'utf8').trim();
  if (!expectedBuildId) {
    throw new Error('生产构建产物 .next/BUILD_ID 为空，请重新运行 npm run build');
  }

  const budget = loadBudgetConfig();
  const runs = Math.max(1, budget.runsPerRoute);

  if (process.env.PERF_SKIP_SEED !== '1') {
    const seed = spawnSync('npm', ['run', 'cli', '--', 'test', 'seed', '--scenario', 'complex-workspace'], {
      env: { ...process.env, TEST_DATABASE_URL: testDbUrl },
      stdio: 'inherit',
    });
    if (seed.status !== 0) {
      throw new Error('初始化 complex-workspace 测试数据失败');
    }
  }

  const releaseDbLock = await acquireIsolatedTestDbLock(testDbUrl);
  const parsedBaseUrl = new URL(BASE_URL);
  const hostname = parsedBaseUrl.hostname;
  const port = Number(parsedBaseUrl.port || (parsedBaseUrl.protocol === 'https:' ? 443 : 80));

  let serverMonitor: ServerMonitor | null = null;
  try {
    await assertPortAvailable(hostname, port);
    const nextBin = path.resolve(process.cwd(), 'node_modules/next/dist/bin/next');
    const server = spawn(process.execPath, [nextBin, 'start', '-H', hostname, '-p', String(port)], {
      env: {
        ...process.env,
        DATABASE_URL: testDbUrl,
        APP_BASE_URL: BASE_URL,
        ALLOW_INSECURE_LAN_HTTP: '1',
        NODE_ENV: 'production',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverMonitor = createServerMonitor(server, /\bReady in\b/i);
    await waitForServer(BASE_URL, serverMonitor, { expectedBuildId });
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);

    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.locator('input[name="login"]').fill(ADMIN_LOGIN);
    await page.locator('input[name="password"]').fill(ADMIN_PASSWORD);
    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith('/login')),
      page.locator('button[type="submit"]').click(),
    ]);
    await page.waitForLoadState('networkidle');

    // 发现当前可用项目与迭代 ID（优先打开带迭代 scope 的项目页以获取真实工作项）
    await page.goto(`${BASE_URL}/projects`, { waitUntil: 'networkidle' });
    const firstProjHref = await page.locator('main a[href^="/projects/"]').first().getAttribute('href');
    const projectId = firstProjHref?.match(/^\/projects\/([^/?#]+)/)?.[1];
    if (!projectId) throw new Error('未能从 /projects 发现有效项目 ID');

    await page.goto(`${BASE_URL}/projects/${projectId}`, { waitUntil: 'networkidle' });
    let iterationId = '';
    const statsHref = await page
      .locator('a[href*="/stats?scope="]')
      .first()
      .getAttribute('href')
      .catch(() => null);
    if (statsHref) {
      iterationId = new URL(statsHref, BASE_URL).searchParams.get('scope') ?? '';
    }
    if (!iterationId) {
      const scopeBtn = page
        .locator('.ws-header button[aria-label*="迭代"], .ws-header button[aria-label*="范围"]')
        .first();
      if (await scopeBtn.isVisible().catch(() => false)) {
        await scopeBtn.click();
        const iterBtn = page.locator('button[name="scope"]:not([value="backlog"])').first();
        iterationId = (await iterBtn.getAttribute('value').catch(() => '')) ?? '';
      }
    }

    const scopeQuery = iterationId ? `scope=${iterationId}` : '';
    const scopePrefix = scopeQuery ? `?${scopeQuery}` : '';
    const scopeAnd = scopeQuery ? `&${scopeQuery}` : '';

    await page.goto(`${BASE_URL}/projects/${projectId}${scopePrefix}`, { waitUntil: 'networkidle' });
    const firstItemHref = await page
      .locator('a[href*="item="], a[href*="/items/"]')
      .first()
      .getAttribute('href')
      .catch(() => null);
    const sampleItemId =
      firstItemHref?.match(/\/items\/([^/?#]+)/)?.[1] ??
      (firstItemHref ? new URL(firstItemHref, BASE_URL).searchParams.get('item') : null);
    if (!sampleItemId) throw new Error('未能从项目页发现有效工作项 ID');

    const results: Measurement[] = [];

    const record = (
      category: Measurement['category'],
      name: string,
      totalMs: number,
      budgetMs: number,
      extra?: { ttfbMs?: number; ttfbBudgetMs?: number; note?: string },
    ) => {
      const roundedTotal = Math.round(totalMs);
      const roundedTtfb = extra?.ttfbMs !== undefined ? Math.round(extra.ttfbMs) : undefined;
      const ttfbOk =
        extra?.ttfbBudgetMs === undefined || roundedTtfb === undefined || roundedTtfb <= extra.ttfbBudgetMs;
      results.push({
        category,
        name,
        ttfbMs: roundedTtfb,
        ttfbBudgetMs: extra?.ttfbBudgetMs,
        totalMs: roundedTotal,
        budgetMs,
        passed: roundedTotal <= budgetMs && ttfbOk,
        note: extra?.note,
      });
    };

    const measureSteadySsr = async (name: string, routePath: string, readySelector: string) => {
      const rule = budget.steadySsr[name];
      if (!rule) return;
      // 2 次预热（消除首次连接/V8 JIT 抖动）+ N 次正式采样取中位数；每次采样前重置为空白页避免上一次后台预取干扰
      const totals: number[] = [];
      const ttfbs: number[] = [];
      const warmups = 2;
      for (let i = 0; i < runs + warmups; i += 1) {
        await page.goto('about:blank');
        const t0 = performance.now();
        const resp = await page.goto(`${BASE_URL}${routePath}`, { waitUntil: 'domcontentloaded' });
        if (!resp || resp.status() >= 400) {
          throw new Error(`HTTP ${resp?.status()} on ${routePath}`);
        }
        await page.locator(readySelector).first().waitFor({ state: 'visible' });
        const total = performance.now() - t0;
        const ttfb = await page.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
          return nav ? nav.responseStart - nav.requestStart : 0;
        });
        if (i >= warmups) {
          totals.push(total);
          ttfbs.push(ttfb);
        }
      }
      record('SSR (steady)', name, median(totals), rule.maxTotalMs, {
        ttfbMs: median(ttfbs),
        ttfbBudgetMs: rule.maxTtfbMs,
      });
    };

    // 1. 稳态整页文档 SSR（2 次预热消除 V8 JIT 抖动 + 采样间 about:blank 隔离）
    await measureSteadySsr('/projects', '/projects', '.projects-title');
    await measureSteadySsr('/my-tasks', '/my-tasks', '.mt-container');
    await measureSteadySsr('/workload', '/workload', '.wl-container');
    await measureSteadySsr('/admin', '/admin', 'main table, main h1');
    await measureSteadySsr('/projects/[id] (Table)', `/projects/${projectId}${scopePrefix}`, 'table tbody tr');
    await measureSteadySsr(
      '/projects/[id]?tab=board',
      `/projects/${projectId}?tab=board${scopeAnd}`,
      'main.ws-main a[href*="item="], main.ws-main a[href*="/items/"]',
    );
    await measureSteadySsr(
      '/projects/[id]?tab=timeline',
      `/projects/${projectId}?tab=timeline${scopeAnd}`,
      'main.ws-main section[aria-label]',
    );
    await measureSteadySsr('/projects/[id]/stats', `/projects/${projectId}/stats${scopePrefix}`, '.report-main');
    await measureSteadySsr(
      '/projects/[id]/changes',
      `/projects/${projectId}/changes${scopePrefix}`,
      'main table, main h1',
    );
    await measureSteadySsr('/projects/[id]/settings', `/projects/${projectId}/settings`, '#settings-general');
    await measureSteadySsr(
      '/projects/[id]/items/[itemId]',
      `/projects/${projectId}/items/${sampleItemId}`,
      '.item-subbar-key',
    );

    // 2. 客户端路由切换（温缓存主路由 + 项目 Tab，各循环 runs 次取中位数，消除 Playwright 鼠标动画开销）

    // 先预热主路由进入 Router Cache
    await page.goto(`${BASE_URL}/projects`, { waitUntil: 'networkidle' });
    await page.locator('nav a[href="/my-tasks"]').first().click();
    await page.waitForURL('**/my-tasks**');
    await page.locator('.mt-container').waitFor({ state: 'visible' });
    await page.locator('nav a[href="/workload"]').first().click();
    await page.waitForURL('**/workload**');
    await page.locator('.wl-container').waitFor({ state: 'visible' });
    await page.locator('nav a[href="/projects"]').first().click();
    await page.waitForURL((u) => u.pathname === '/projects');
    await page.locator('.projects-title').waitFor({ state: 'visible' });

    const navProjectsToMyTasks: number[] = [];
    const navMyTasksToWorkload: number[] = [];
    const navWorkloadToProjects: number[] = [];
    const runNavStep = async (selector: string, waitReady: () => Promise<void>) => {
      const loc = page.locator(selector).first();
      await loc.waitFor({ state: 'visible' });
      const t0 = performance.now();
      await loc.evaluate((el) => (el as HTMLElement).click());
      await waitReady();
      return performance.now() - t0;
    };
    for (let i = 0; i < runs; i += 1) {
      navProjectsToMyTasks.push(
        await runNavStep('nav a[href="/my-tasks"]', async () => {
          await page.waitForURL('**/my-tasks**');
          await page.locator('.mt-container').waitFor({ state: 'visible' });
        }),
      );
      navMyTasksToWorkload.push(
        await runNavStep('nav a[href="/workload"]', async () => {
          await page.waitForURL('**/workload**');
          await page.locator('.wl-container').waitFor({ state: 'visible' });
        }),
      );
      navWorkloadToProjects.push(
        await runNavStep('nav a[href="/projects"]', async () => {
          await page.waitForURL((u) => u.pathname === '/projects');
          await page.locator('.projects-title').waitFor({ state: 'visible' });
        }),
      );
    }
    record(
      'Nav Transition',
      'Projects -> My Tasks (warm cache)',
      median(navProjectsToMyTasks),
      budget.navTransitions['Projects -> My Tasks (warm cache)'].maxTotalMs,
    );
    record(
      'Nav Transition',
      'My Tasks -> Workload (warm cache)',
      median(navMyTasksToWorkload),
      budget.navTransitions['My Tasks -> Workload (warm cache)'].maxTotalMs,
    );
    record(
      'Nav Transition',
      'Workload -> Projects (warm cache)',
      median(navWorkloadToProjects),
      budget.navTransitions['Workload -> Projects (warm cache)'].maxTotalMs,
    );

    // 项目内 Tab 切换（各循环 runs 次取中位数）
    const navTableToBoard: number[] = [];
    const navBoardToTimeline: number[] = [];
    const navStatsToChanges: number[] = [];
    const navChangesToTable: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      await page.goto(`${BASE_URL}/projects/${projectId}${scopePrefix}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      navTableToBoard.push(
        await runNavStep('a[href*="tab=board"]', async () => {
          await page.waitForURL('**tab=board**');
          await page.locator('main.ws-main a[href*="item="], main.ws-main a[href*="/items/"]').first().waitFor({
            state: 'visible',
          });
        }),
      );
      navBoardToTimeline.push(
        await runNavStep('a[href*="tab=timeline"]', async () => {
          await page.waitForURL('**tab=timeline**');
          await page.locator('main.ws-main section[aria-label]').first().waitFor({ state: 'visible' });
        }),
      );
      await page.goto(`${BASE_URL}/projects/${projectId}/stats${scopePrefix}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      navStatsToChanges.push(
        await runNavStep('a[href*="/changes"]', async () => {
          await page.waitForURL('**/changes**');
          await page.locator('main table, main h1').first().waitFor({ state: 'visible' });
        }),
      );
      await page.waitForTimeout(350);
      navChangesToTable.push(
        await runNavStep(`a[href*="/projects/${projectId}?"]:not([href*="tab="])`, async () => {
          await page.waitForURL((u) => u.pathname === `/projects/${projectId}` && !u.searchParams.has('tab'));
          await page.locator('table tbody tr').first().waitFor({ state: 'visible' });
        }),
      );
    }
    record(
      'Nav Transition',
      'Table -> Board tab',
      median(navTableToBoard),
      budget.navTransitions['Table -> Board tab'].maxTotalMs,
    );
    record(
      'Nav Transition',
      'Board -> Timeline tab',
      median(navBoardToTimeline),
      budget.navTransitions['Board -> Timeline tab'].maxTotalMs,
    );
    record(
      'Nav Transition',
      'Stats -> Changes tab',
      median(navStatsToChanges),
      budget.navTransitions['Stats -> Changes tab'].maxTotalMs,
    );
    record(
      'Nav Transition',
      'Changes -> Table tab',
      median(navChangesToTable),
      budget.navTransitions['Changes -> Table tab'].maxTotalMs,
    );

    // 3. 弹窗与抽屉交互（等待 .item-detail-shell 确保详情编辑器加载成功而非错误页，各循环 runs 次取中位数）
    const coldDrawerSamples: number[] = [];
    const closeDrawerSamples: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      await page.goto('about:blank');
      await page.goto(`${BASE_URL}/projects/${projectId}${scopePrefix}`, { waitUntil: 'networkidle' });
      const coldItemLink = page.locator('a[href*="item="], a[href*="/items/"]').first();
      const tColdDrawer = performance.now();
      await coldItemLink.dispatchEvent('click');
      await page.locator('.item-detail-shell').waitFor({ state: 'visible' });
      coldDrawerSamples.push(performance.now() - tColdDrawer);

      const tClose = performance.now();
      await page.keyboard.press('Escape');
      await page.locator('.item-detail-shell').waitFor({ state: 'hidden' });
      closeDrawerSamples.push(performance.now() - tClose);
    }
    record(
      'Modal/Drawer',
      'Table -> ItemDetailDrawer (cold click)',
      median(coldDrawerSamples),
      budget.modals['Table -> ItemDetailDrawer (cold click)'].maxTotalMs,
    );
    record(
      'Modal/Drawer',
      'Table -> Close ItemDetailDrawer',
      median(closeDrawerSamples),
      budget.modals['Table -> Close ItemDetailDrawer'].maxTotalMs,
    );

    const firstItemLink = page.locator('a[href*="item="], a[href*="/items/"]').first();
    const reopenSamples: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      const tReopen = performance.now();
      await firstItemLink.dispatchEvent('click');
      await page.locator('.item-detail-shell').waitFor({ state: 'visible' });
      reopenSamples.push(performance.now() - tReopen);
      await page.keyboard.press('Escape');
      await page.locator('.item-detail-shell').waitFor({ state: 'hidden' });
    }
    record(
      'Modal/Drawer',
      'Table -> ItemDetailDrawer (re-open cached)',
      median(reopenSamples),
      budget.modals['Table -> ItemDetailDrawer (re-open cached)'].maxTotalMs,
    );

    const createBtn = page.getByRole('button', { name: /新建/ }).first();
    await createBtn.waitFor({ state: 'visible' });
    const createSamples: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      const tCreate = performance.now();
      await createBtn.evaluate((el) => (el as HTMLElement).click());
      await page.getByRole('dialog').waitFor({ state: 'visible' });
      createSamples.push(performance.now() - tCreate);
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
    }
    record(
      'Modal/Drawer',
      'Table -> CreateItemDialog',
      median(createSamples),
      budget.modals['Table -> CreateItemDialog'].maxTotalMs,
    );
    await page.goto(`${BASE_URL}/workload`, { waitUntil: 'networkidle' });
    const capBtn = page.getByRole('button', { name: /容量|配置/ }).first();
    await capBtn.waitFor({ state: 'visible' });
    const capSamples: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      const tCap = performance.now();
      await capBtn.evaluate((el) => (el as HTMLElement).click());
      await page.getByRole('dialog').waitFor({ state: 'visible' });
      capSamples.push(performance.now() - tCap);
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
    }
    record(
      'Modal/Drawer',
      'Workload -> CapacityModal',
      median(capSamples),
      budget.modals['Workload -> CapacityModal'].maxTotalMs,
    );

    await browser.close();

    console.log('\n| Category | Target | TTFB (ms) | TTFB Budget | Total (ms) | Total Budget | Status |');
    console.log('| --- | --- | ---: | ---: | ---: | ---: | :---: |');
    for (const row of results) {
      console.log(
        `| ${row.category} | ${row.name} | ${row.ttfbMs ?? '-'} | ${row.ttfbBudgetMs !== undefined ? `<= ${row.ttfbBudgetMs}` : '-'} | ${row.totalMs} | <= ${row.budgetMs} | ${row.passed ? 'PASS' : 'FAIL'} |`,
      );
    }

    const failed = results.filter((row) => !row.passed);
    if (failed.length > 0) {
      console.error(`\n❌ 性能预算看护未通过：共 ${failed.length} 项超出基线：`);
      for (const f of failed) {
        const reasons: string[] = [];
        if (f.ttfbBudgetMs !== undefined && f.ttfbMs !== undefined && f.ttfbMs > f.ttfbBudgetMs) {
          reasons.push(`TTFB ${f.ttfbMs}ms > ${f.ttfbBudgetMs}ms`);
        }
        if (f.totalMs > f.budgetMs) {
          reasons.push(`Total ${f.totalMs}ms > ${f.budgetMs}ms`);
        }
        console.error(`  - [${f.category}] ${f.name}: ${reasons.join(', ')}`);
      }
      process.exitCode = 1;
    } else {
      console.log(
        `\n✅ 性能预算看护全部通过：${results.length}/${results.length} 项均满足 TTFB <= 30ms 且 Total <= 100ms！`,
      );
    }
  } finally {
    if (serverMonitor) {
      await stopServer(serverMonitor);
    }
    await releaseDbLock();
  }
}

function isMainModule(): boolean {
  if (process.env.VITEST) {
    return false;
  }
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url;
  }
}

if (isMainModule()) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
