import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '@/server/accounts/auth';
import { createProject, type ProjectRef } from '@/server/projects/access';
import { listStatuses, saveIteration } from '@/server/work-items/settings';
import type { Actor, Id } from '@/shared/contracts';
import { startTestWeb } from './fixtures';
import { withTestDatabase } from './setup-db';

export type E2eActor = Extract<Actor, { kind: 'user' }>;

export type E2eContext = {
  url: string;
  actor: E2eActor;
  password: string;
  session: string;
  addSessionCookie: (context: BrowserContext, secret?: string) => Promise<void>;
  createReadyUser: (
    loginName: string,
    displayName: string,
    opts?: { password?: string; projectId?: Id; role?: 'admin' | 'member' },
  ) => Promise<{ userId: Id; actor: E2eActor; secret: string; credential: string }>;
  makeProject: (opts?: { code?: string; name?: string; adminUserId?: Id }) => Promise<ProjectRef>;
  makeSprint: (
    projectId: Id,
    opts?: { name?: string; startsOn?: string; endsOn?: string; actor?: E2eActor },
  ) => Promise<Awaited<ReturnType<typeof saveIteration>>>;
  getStatuses: (projectId: Id, asActor?: E2eActor) => Promise<Awaited<ReturnType<typeof listStatuses>>>;
  close: () => Promise<void>;
};

export async function createE2eContext(
  opts: {
    login?: string;
    displayName?: string;
    password?: string;
    seed?: (ctx: Omit<E2eContext, 'url' | 'addSessionCookie' | 'close'>) => Promise<void>;
  } = {},
): Promise<E2eContext> {
  const clean = await withTestDatabase();
  const rootLogin = opts.login ?? 'root';
  const password = opts.password ?? 'E2E browser test password 2026!';
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let seq = 0;

  try {
    const actor: E2eActor = {
      kind: 'user',
      ...(await bootstrapAdmin({
        login: rootLogin,
        displayName: opts.displayName ?? '工作区管理员',
        password,
      })),
    };
    const session = (await login(rootLogin, password)).secret;

    const createReadyUser: E2eContext['createReadyUser'] = async (loginName, displayName, userOpts = {}) => {
      const pw = userOpts.password ?? password;
      const created = await createAccount(actor, { login: loginName, displayName });
      const ready = await changePassword((await login(loginName, created.credential)).secret, pw);
      if (userOpts.projectId) {
        await setProjectMembership(actor, userOpts.projectId, created.userId, userOpts.role ?? 'member');
      }
      return {
        userId: created.userId,
        actor: { kind: 'user', userId: created.userId },
        secret: ready.secret,
        credential: created.credential,
      };
    };

    const makeProject: E2eContext['makeProject'] = async (projectOpts = {}) => {
      const code = projectOpts.code ?? `E2E${++seq}`;
      return createProject(actor, {
        code,
        name: projectOpts.name ?? `测试项目-${code}`,
        adminUserId: projectOpts.adminUserId ?? actor.userId,
      });
    };

    const makeSprint: E2eContext['makeSprint'] = async (projectId, sprintOpts = {}) =>
      saveIteration(sprintOpts.actor ?? actor, projectId, {
        name: sprintOpts.name ?? `迭代-${++seq}`,
        startsOn: sprintOpts.startsOn ?? '2026-11-01',
        endsOn: sprintOpts.endsOn ?? '2026-11-14',
      });

    const getStatuses: E2eContext['getStatuses'] = (projectId, asActor = actor) => listStatuses(asActor, projectId);

    if (opts.seed) {
      await opts.seed({ actor, password, session, createReadyUser, makeProject, makeSprint, getStatuses });
    }

    web = await startTestWeb();
    const url = web.url;

    return {
      url,
      actor,
      password,
      session,
      addSessionCookie: async (context, secret = session) => {
        await context.addCookies([{ name: SESSION_COOKIE, value: secret, url }]);
      },
      createReadyUser,
      makeProject,
      makeSprint,
      getStatuses,
      close: async () => {
        try {
          await web?.close();
        } finally {
          await clean();
        }
      },
    };
  } catch (error) {
    await web?.close().catch(() => undefined);
    await clean().catch(() => undefined);
    throw error;
  }
}

export async function withE2eTest<T>(
  run: (ctx: E2eContext) => Promise<T>,
  opts?: Parameters<typeof createE2eContext>[0],
): Promise<T> {
  const ctx = await createE2eContext(opts);
  try {
    return await run(ctx);
  } finally {
    await ctx.close();
  }
}

export async function expectNoPageOverflow(page: Page, poll = false): Promise<void> {
  if (poll) {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
      .toBeLessThanOrEqual(0);
    return;
  }
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
}

export async function expectNoSeriousA11yViolations(page: Page, label: string): Promise<void> {
  const scan = async () => {
    await expect(page).toHaveTitle(/\S+/);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('.chart-canvas').analyze();
    return results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  };
  let bad = await scan();
  if (bad.length === 1 && bad[0]?.id === 'document-title') {
    bad = await scan();
  }
  const msg =
    bad.length === 0
      ? ''
      : `WCAG 2 A/AA violations on ${label}:\n\n${bad
          .map((v) => {
            const nodes = v.nodes
              .map((n) => `    - target: ${n.target.join(' ')}\n      summary: ${n.failureSummary ?? '(none)'}`)
              .join('\n');
            return `[${v.impact}] ${v.id}: ${v.help} (${v.helpUrl})\n${nodes}`;
          })
          .join('\n\n')}`;
  expect(bad, msg).toEqual([]);
}
