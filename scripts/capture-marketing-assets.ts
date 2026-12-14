import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../src/server/accounts/auth';
import { db } from '../src/server/db';
import { issueToken } from '../src/server/integrations/tokens';
import { createProject } from '../src/server/projects/access';
import { setProjectFavorite } from '../src/server/projects/favorites';
import { createItem, editItem } from '../src/server/work-items/commands';
import { listStatuses, saveIteration, saveStatus } from '../src/server/work-items/settings';
import { startTestWeb } from '../tests/support/fixtures';
import { withTestDatabase } from '../tests/support/setup-db';

const DEMO_LOGIN = 'demo_admin';
const DEMO_PASSWORD = 'DemoUser2026!';

async function seedEnglishShowcase() {
  const actor = {
    kind: 'user' as const,
    ...(await bootstrapAdmin({ login: DEMO_LOGIN, displayName: 'Demo Admin', password: DEMO_PASSWORD })),
  };

  const [alex, maya, liam] = await Promise.all([
    createAccount(actor, { login: 'alex', displayName: 'Alex Chen', email: 'alex@traceboard.dev' }),
    createAccount(actor, { login: 'maya', displayName: 'Maya Patel', email: 'maya@traceboard.dev' }),
    createAccount(actor, { login: 'liam', displayName: "Liam O'Connor", email: 'liam@traceboard.dev' }),
  ]);

  const core = await createProject(actor, {
    name: 'TraceBoard Core',
    code: 'TB',
    description: 'Lightweight self-hosted sprint workspace, grouped tables & stateless read-only MCP server.',
    color: 'blue',
    adminUserId: actor.userId,
  });

  const sync = await createProject(actor, {
    name: 'Cloud Deploy & Backup',
    code: 'OPS',
    description: 'Single-node Docker Compose + Caddy automatic HTTPS and zero-downtime restore drills.',
    color: 'indigo',
    adminUserId: actor.userId,
  });

  await setProjectFavorite(actor, core.id, true);
  await Promise.all([
    setProjectMembership(actor, core.id, alex.userId, 'member'),
    setProjectMembership(actor, core.id, maya.userId, 'member'),
    setProjectMembership(actor, core.id, liam.userId, 'member'),
    setProjectMembership(actor, sync.id, alex.userId, 'member'),
    setProjectMembership(actor, sync.id, maya.userId, 'member'),
  ]);

  // Rename default statuses to English and add an "In Review" column before "Done"
  const statuses = await listStatuses(actor, core.id);
  const [todoStatus, doingStatus, doneStatus] = statuses;
  await db.query(`update statuses set name = 'To Do', position = 1 where id = $1`, [todoStatus.id]);
  await db.query(`update statuses set name = 'In Progress', position = 2 where id = $1`, [doingStatus.id]);
  await db.query(`update statuses set name = 'Done', position = 4 where id = $1`, [doneStatus.id]);
  const reviewStatus = await saveStatus(actor, core.id, {
    name: 'In Review',
    category: 'started',
    color: 'violet',
  });
  await db.query(`update statuses set position = 3 where id = $1`, [reviewStatus.id]);

  const sprint = await saveIteration(actor, core.id, {
    name: 'Sprint 14 · MCP & Analytics',
    startsOn: '2026-12-08',
    endsOn: '2026-12-21',
  });
  const scope = { kind: 'iteration' as const, iterationId: sprint.id };

  const itemsSpec: Array<{
    title: string;
    type: 'requirement' | 'task' | 'defect';
    priority: 'low' | 'normal' | 'high' | 'urgent';
    assigneeId: string;
    estimateDays: number;
    dueDate: string;
    statusId: string;
  }> = [
    {
      title: 'Add cursor pagination to MCP list_changes provenance endpoint',
      type: 'requirement',
      priority: 'high',
      assigneeId: alex.userId,
      estimateDays: 2,
      dueDate: '2026-12-16',
      statusId: todoStatus.id,
    },
    {
      title: 'Expose blockedByCount badge on Kanban cards & OpenAPI contract',
      type: 'task',
      priority: 'normal',
      assigneeId: maya.userId,
      estimateDays: 1.5,
      dueDate: '2026-12-18',
      statusId: todoStatus.id,
    },
    {
      title: 'Enforce opt-in comment scope on read-only Bearer tokens',
      type: 'requirement',
      priority: 'urgent',
      assigneeId: alex.userId,
      estimateDays: 3,
      dueDate: '2026-12-15',
      statusId: doingStatus.id,
    },
    {
      title: 'Add ECharts sprint burndown & member workload rate breakdown',
      type: 'task',
      priority: 'high',
      assigneeId: liam.userId,
      estimateDays: 2.5,
      dueDate: '2026-12-17',
      statusId: doingStatus.id,
    },
    {
      title: 'Fix timezone rollover on week-scoped iteration analytics',
      type: 'defect',
      priority: 'high',
      assigneeId: maya.userId,
      estimateDays: 1,
      dueDate: '2026-12-15',
      statusId: reviewStatus.id,
    },
    {
      title: 'Harden Caddy TLS headers for single-node Docker deployment',
      type: 'task',
      priority: 'normal',
      assigneeId: liam.userId,
      estimateDays: 1,
      dueDate: '2026-12-16',
      statusId: reviewStatus.id,
    },
    {
      title: 'Ship stateless Streamable HTTP /api/mcp server (POST-only)',
      type: 'requirement',
      priority: 'urgent',
      assigneeId: alex.userId,
      estimateDays: 3,
      dueDate: '2026-12-12',
      statusId: doneStatus.id,
    },
    {
      title: 'Add interactive @clack/prompts TUI for dev/prod/LAN switching',
      type: 'task',
      priority: 'normal',
      assigneeId: maya.userId,
      estimateDays: 2,
      dueDate: '2026-12-13',
      statusId: doneStatus.id,
    },
  ];

  for (const spec of itemsSpec) {
    const created = await createItem(actor, core.id, {
      title: spec.title,
      type: spec.type,
      priority: spec.priority,
      assigneeId: spec.assigneeId,
      estimateDays: spec.estimateDays,
      dueDate: spec.dueDate,
      scope,
    });
    if (spec.statusId !== todoStatus.id) {
      await editItem(actor, core.id, created.id, created.version, { statusId: spec.statusId });
    }
  }

  // Seed a couple of items in the second project so its progress bar looks alive
  const syncSprint = await saveIteration(actor, sync.id, {
    name: 'v1.0 Launch Prep',
    startsOn: '2026-12-10',
    endsOn: '2026-12-20',
  });
  const syncStatuses = await listStatuses(actor, sync.id);
  const s1 = await createItem(actor, sync.id, {
    title: 'Automate 2-hour public demo DB reset cron',
    scope: { kind: 'iteration', iterationId: syncSprint.id },
    assigneeId: alex.userId,
  });
  await editItem(actor, sync.id, s1.id, s1.version, { statusId: syncStatuses[2].id });
  await createItem(actor, sync.id, {
    title: 'Verify pg_dump backup & restore credentials drill',
    scope: { kind: 'iteration', iterationId: syncSprint.id },
    assigneeId: maya.userId,
  });

  // Issue two realistic read-only MCP tokens
  await issueToken(actor, core.id, {
    name: 'Claude Desktop · Weekly Sprint Brief',
    expiresAt: '2027-06-30T23:59:59Z',
    allowComments: false,
  });
  await issueToken(actor, core.id, {
    name: 'Cursor · Blocker & PR Context',
    expiresAt: '2027-03-31T23:59:59Z',
    allowComments: true,
  });

  return { core, sprint };
}

async function waitForSettled(page: import('@playwright/test').Page) {
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.evaluate(async () => {
    if ('fonts' in document) await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await page.waitForTimeout(350);
}

async function main() {
  const outDir = path.resolve('docs/assets');
  mkdirSync(outDir, { recursive: true });

  const releaseDb = await withTestDatabase();
  const prevLocale = process.env.APP_DEFAULT_LOCALE;
  const prevDemoLogin = process.env.DEMO_AUTO_LOGIN;
  const prevDemoPassword = process.env.DEMO_AUTO_PASSWORD;

  process.env.APP_DEFAULT_LOCALE = 'en';
  process.env.DEMO_AUTO_LOGIN = DEMO_LOGIN;
  process.env.DEMO_AUTO_PASSWORD = DEMO_PASSWORD;

  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

  try {
    const { core, sprint } = await seedEnglishShowcase();
    web = await startTestWeb();
    const session = await login(DEMO_LOGIN, DEMO_PASSWORD);
    if (!session) throw new Error('Failed to create demo session');

    browser = await chromium.launch({ headless: true });

    // 1. Unauthenticated login screenshot
    const anonCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const loginPage = await anonCtx.newPage();
    await loginPage.goto(`${web.url}/login`, { waitUntil: 'networkidle' });
    await waitForSettled(loginPage);
    await loginPage.screenshot({ path: path.join(outDir, '01-login-en.png') });
    await anonCtx.close();

    // 2. Authenticated showcase screenshots
    const authCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    await authCtx.addCookies([
      {
        name: SESSION_COOKIE,
        value: session.secret,
        url: web.url,
      },
      {
        name: 'kanban_locale',
        value: 'en',
        url: web.url,
      },
    ]);

    const page = await authCtx.newPage();

    await page.goto(`${web.url}/projects`, { waitUntil: 'networkidle' });
    await waitForSettled(page);
    await page.screenshot({ path: path.join(outDir, '02-projects-en.png') });

    await page.goto(`${web.url}/projects/${core.id}?tab=board&scope=${sprint.id}`, {
      waitUntil: 'networkidle',
    });
    await waitForSettled(page);
    await page.screenshot({ path: path.join(outDir, '03-board-en.png') });

    await page.goto(`${web.url}/projects/${core.id}/settings/tokens`, {
      waitUntil: 'networkidle',
    });
    await waitForSettled(page);
    await page.screenshot({ path: path.join(outDir, '04-mcp-tokens-en.png') });

    await authCtx.close();
    console.log('Captured 4 marketing screenshots in docs/assets/');
  } finally {
    await browser?.close().catch(() => undefined);
    await web?.close().catch(() => undefined);
    if (prevLocale === undefined) delete process.env.APP_DEFAULT_LOCALE;
    else process.env.APP_DEFAULT_LOCALE = prevLocale;
    if (prevDemoLogin === undefined) delete process.env.DEMO_AUTO_LOGIN;
    else process.env.DEMO_AUTO_LOGIN = prevDemoLogin;
    if (prevDemoPassword === undefined) delete process.env.DEMO_AUTO_PASSWORD;
    else process.env.DEMO_AUTO_PASSWORD = prevDemoPassword;
    await releaseDb();
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
