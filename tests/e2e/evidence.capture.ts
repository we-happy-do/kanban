import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createAccount } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { startTestWeb } from '../support/fixtures';
import { seedScenario } from '../support/seed-scenarios';
import { withTestDatabase } from '../support/setup-db';
import {
  desktop,
  wideDesktop,
  EVIDENCE_ROUTES,
  validateEvidenceRouteSlugs,
  type PageEvidence,
} from './evidence-routes';

export { EVIDENCE_ROUTES, type PageEvidence };

type RouteSpec = {
  slug: string;
  route: string;
  label: string;
  authenticated: boolean | 'temporary';
  waitForReady: (page: Page) => Promise<void>;
  /** Optional interactive step executed after waitForReady to capture a non-default UI state. */
  prepare?: (page: Page) => Promise<void>;
};

const VIEWPORTS: ReadonlyArray<{ name: PageEvidence['viewport']; width: number; height: number }> = [
  { name: '1920x1080', ...wideDesktop },
  { name: '1280x800', ...desktop },
];

const READY_TIMEOUT_MS = 45_000;

function formatSeriousViolations(
  label: string,
  viewport: string,
  violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations'],
): string {
  return violations
    .map((v) => {
      const targets = v.nodes.map((node) => node.target.join(' ')).join('; ');
      return `[${label} @ ${viewport}] [${v.impact}] ${v.id}: ${v.help} (${targets})`;
    })
    .join('\n');
}

async function waitForLayoutSettled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if ('fonts' in document) {
      await document.fonts.ready;
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
  await page.waitForTimeout(250);
}

async function captureSingleRoute(
  context: BrowserContext,
  baseUrl: string,
  spec: RouteSpec,
  viewportName: PageEvidence['viewport'],
  screenshotsDir: string,
): Promise<PageEvidence> {
  const page = await context.newPage();
  try {
    await page.goto(`${baseUrl}${spec.route}`, { waitUntil: 'domcontentloaded', timeout: READY_TIMEOUT_MS });
    await spec.waitForReady(page);
    if (spec.prepare) {
      await spec.prepare(page);
    }
    await page.waitForFunction(() => document.title.trim().length > 0, { timeout: READY_TIMEOUT_MS });
    await waitForLayoutSettled(page);

    const overflowPx = await page.evaluate(() => {
      const pageOverflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      let inputClipPx = 0;
      for (const input of document.querySelectorAll<HTMLInputElement>(
        '.work-table input[type="text"], .work-table input[type="number"]',
      )) {
        if (!input.value || input.offsetParent === null) continue;
        inputClipPx = Math.max(inputClipPx, Math.max(0, input.scrollWidth - input.clientWidth - 1));
      }
      return Math.max(pageOverflow, inputClipPx);
    });

    const scanA11y = async () => {
      await page.waitForFunction(() => document.title.trim().length > 0, { timeout: READY_TIMEOUT_MS });
      const axeResults = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .exclude('.chart-canvas')
        .analyze();
      return axeResults.violations.filter(
        (violation) => violation.impact === 'critical' || violation.impact === 'serious',
      );
    };
    let seriousOrCritical = await scanA11y();
    if (seriousOrCritical.length === 1 && seriousOrCritical[0]?.id === 'document-title') {
      seriousOrCritical = await scanA11y();
    }
    const a11yViolationDetails = seriousOrCritical.map((v) => {
      const targets = v.nodes.map((node) => node.target.join(' ')).join('; ');
      return `[${v.impact ?? 'serious'}] ${v.id}: ${v.help}（节点：${targets}）`;
    });
    if (seriousOrCritical.length > 0) {
      console.error(formatSeriousViolations(spec.label, viewportName, seriousOrCritical));
    }

    const fileName = `${spec.slug}-${viewportName}.png`;
    const absPath = path.join(screenshotsDir, fileName);
    await page.screenshot({ path: absPath, fullPage: true, animations: 'disabled' });

    return {
      route: spec.route,
      label: spec.label,
      viewport: viewportName,
      overflowPx,
      seriousA11yViolations: seriousOrCritical.length,
      screenshotRelPath: path.posix.join('screenshots', fileName),
      ...(a11yViolationDetails.length > 0 ? { a11yViolationDetails } : {}),
    };
  } finally {
    await page.close();
  }
}

/**
 * 在隔离 `kanban_test` 上初始化 `complex-workspace` 场景并采集核心路由双视口截图与 WCAG 2 A/AA 审计证据。
 * 未传 `options.slugs` 时默认采集全部页面和交互状态。
 */
export async function captureVisualEvidence(
  outDir: string,
  options?: { slugs?: readonly string[] },
): Promise<PageEvidence[]> {
  if (options?.slugs !== undefined) {
    validateEvidenceRouteSlugs(options.slugs);
  }

  const screenshotsDir = path.join(outDir, 'screenshots');
  rmSync(screenshotsDir, { recursive: true, force: true });
  mkdirSync(screenshotsDir, { recursive: true });

  if (options?.slugs !== undefined && options.slugs.length === 0) {
    return [];
  }

  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let browser: Browser | undefined;

  try {
    const seeded = await seedScenario('complex-workspace');
    const adminSession = await login(seeded.adminLogin, seeded.adminPassword);
    web = await startTestWeb();
    browser = await chromium.launch();

    const routeSpecs: RouteSpec[] = [
      {
        slug: '01-login',
        route: '/login',
        label: '登录页',
        authenticated: false,
        waitForReady: async (page) => {
          await page.locator('.app-auth-card').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '02-projects',
        route: '/projects',
        label: '项目总览',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.projects-grid').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '03-project-table',
        route: `/projects/${seeded.projectId}?scope=${seeded.activeIterationId}`,
        label: '项目多维表格',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.work-table-scroll').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '03-project-table-bulk',
        route: `/projects/${seeded.projectId}?scope=${seeded.activeIterationId}`,
        label: '项目多维表格（批量选中态）',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.work-table-scroll').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
        prepare: async (page) => {
          await page.locator('.work-table-body .work-table-row .work-col-check input[type="checkbox"]').first().check();
          await page.getByRole('region', { name: '批量操作' }).waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '04-item-drawer',
        route: `/projects/${seeded.projectId}?scope=${seeded.activeIterationId}&item=${seeded.parentItemId}`,
        label: '工作项详情抽屉',
        authenticated: true,
        waitForReady: async (page) => {
          await page
            .getByRole('region', { name: '工作项详情' })
            .waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
          await page
            .locator('section.item-drawer-panel .item-detail-scroll')
            .waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '05-project-board',
        route: `/projects/${seeded.projectId}?scope=${seeded.activeIterationId}&tab=board`,
        label: '项目看板',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.board-card').first().waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '06-project-stats',
        route: `/projects/${seeded.projectId}/stats?scope=${seeded.activeIterationId}`,
        label: '项目成员统计',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.report-kpi-grid').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
          await page.locator('.report-chart-card svg').first().waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '07-workload',
        route: '/workload',
        label: '团队人力总览',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.wl-kpi-grid').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
          await page.locator('.wl-chart-card svg').first().waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
          await page.locator('.ws-scroll-x .wl-heatmap-table').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '08-my-tasks',
        route: '/my-tasks',
        label: '我的工作台',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.ws-page').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
          await page
            .getByRole('heading', { level: 1, name: '我的工作台' })
            .waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '09-project-timeline',
        route: `/projects/${seeded.projectId}?scope=${seeded.activeIterationId}&tab=timeline`,
        label: '项目时间线排期',
        authenticated: true,
        waitForReady: async (page) => {
          await page
            .getByRole('region', { name: '时间线排期' })
            .waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
          await page.locator('[data-conflict="true"]').first().waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '10-changes',
        route: `/projects/${seeded.projectId}/changes?scope=${seeded.activeIterationId}`,
        label: '变更记录',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.report-changes-form').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '11-item',
        route: `/projects/${seeded.projectId}/items/${seeded.parentItemId}`,
        label: '工作项独立详情',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.item-detail-grid').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '12-settings',
        route: `/projects/${seeded.projectId}/settings`,
        label: '项目设置',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('#settings-iterations').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '13-tokens',
        route: `/projects/${seeded.projectId}/settings/tokens`,
        label: '只读令牌',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.mgmt-tokens-issue-card').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '14-admin',
        route: '/admin',
        label: '工作区管理',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.mgmt-browser').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
      {
        slug: '15-create',
        route: `/projects/${seeded.projectId}?scope=${seeded.activeIterationId}`,
        label: '新建工作项',
        authenticated: true,
        waitForReady: async (page) => {
          await page.locator('.work-table-scroll').waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
        prepare: async (page) => {
          await page.getByRole('button', { name: '新建工作项', exact: true }).click();
          await page.getByRole('dialog', { name: '新建工作项' }).waitFor();
        },
      },
      {
        slug: '16-password',
        route: '/change-password',
        label: '首次更换密码',
        authenticated: 'temporary',
        waitForReady: async (page) => {
          await page
            .locator('.app-auth-card input[autocomplete="new-password"]')
            .waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
        },
      },
    ];

    const targetSpecs =
      options?.slugs !== undefined
        ? (() => {
            const slugSet = new Set(options.slugs);
            return routeSpecs.filter((spec) => slugSet.has(spec.slug));
          })()
        : routeSpecs;

    const evidence: PageEvidence[] = [];

    for (const spec of targetSpecs) {
      let session = adminSession;
      if (spec.authenticated === 'temporary') {
        const name = 'evidence_first_login';
        const account = await createAccount(
          { kind: 'user', userId: adminSession.userId },
          { login: name, displayName: '首次登录成员' },
        );
        session = await login(name, account.credential);
      }
      for (const viewport of VIEWPORTS) {
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
        });
        try {
          if (spec.authenticated) {
            await context.addCookies([{ name: SESSION_COOKIE, value: session.secret, url: web.url }]);
          }
          const result = await captureSingleRoute(context, web.url, spec, viewport.name, screenshotsDir);
          evidence.push(result);
        } finally {
          await context.close();
        }
      }
    }

    return evidence;
  } finally {
    await browser?.close().catch(() => undefined);
    await web?.close().catch(() => undefined);
    await clean();
  }
}
