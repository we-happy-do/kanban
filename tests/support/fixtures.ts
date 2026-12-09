import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { hasStandaloneBuild, syncStandaloneAssets } from '../../scripts/cli/server';

export async function seedReadProjects() {
  const { bootstrapAdmin, createAccount, setProjectMembership } = await import('../../src/server/accounts/admin');
  const { createProject } = await import('../../src/server/projects/access');
  const { saveIteration, listStatuses } = await import('../../src/server/work-items/settings');
  const { createItem, editItem } = await import('../../src/server/work-items/commands');
  const { issueToken } = await import('../../src/server/integrations/tokens');
  const actor = {
    kind: 'user' as const,
    ...(await bootstrapAdmin({ login: 'root', displayName: '可见操作者', password: 'Read fixture password 2026!' })),
  };
  const person = await createAccount(actor, {
    login: 'private-login-name',
    displayName: '历史负责人展示名',
    email: 'private-email@example.test',
  });
  const make = async (code: string) => {
    const project = await createProject(actor, { name: `项目 ${code}`, code, adminUserId: actor.userId });
    const iteration = await saveIteration(actor, project.id, {
      name: `迭代 ${code}`,
      startsOn: '2026-10-01',
      endsOn: '2026-10-10',
    });
    await setProjectMembership(actor, project.id, person.userId, 'member');
    const scope = { kind: 'iteration' as const, iterationId: iteration.id };
    const task = await createItem(actor, project.id, {
      title: `标题 ${code}`,
      scope,
      assigneeId: person.userId,
      description: 'PRIVATE DESCRIPTION',
    });
    const done = (await listStatuses(actor, project.id))[2];
    await editItem(actor, project.id, task.id, task.version, { statusId: done.id });
    await setProjectMembership(actor, project.id, person.userId, null);
    const token = await issueToken(actor, project.id, {
      name: 'AI read token',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    return { project, iteration, scope, task, token };
  };
  return { one: await make('ONE'), two: await make('TWO'), actor };
}

export async function seedPagedComments(projectId: string, itemId: string, authorId: string) {
  const { db } = await import('../../src/server/db');
  await db.query(
    `insert into work_item_comments
      (id,project_id,item_id,author_id,body,mentioned_user_ids,created_at,updated_at,deleted_at)
    select gen_random_uuid(),$1,$2,$3,'评论 ' || n,array[$3]::uuid[],t,t,case when n=2 then t end
    from generate_series(1,52) n
    cross join lateral (select timestamptz '2026-12-05T00:00:00Z' + n * interval '1 second' as t) stamp`,
    [projectId, itemId, authorId],
  );
}

async function reservePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No loopback address');
  return {
    port: address.port,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

export type TestWebMode = 'dev' | 'prod';

export type TestWebLaunchPlan = {
  mode: TestWebMode;
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
};

const STANDALONE_ENTRY_REL = path.join('.next', 'standalone', 'server.js');
const STANDALONE_STATIC_REL = path.join('.next', 'standalone', '.next', 'static');
const BUILD_ID_REL = path.join('.next', 'BUILD_ID');
const syncedStandaloneBuildIds = new Set<string>();

export function resolveTestWebMode(raw: string | undefined): TestWebMode {
  const normalized = raw?.trim().toLowerCase() ?? '';
  if (normalized === '' || normalized === 'dev') return 'dev';
  if (normalized === 'prod') return 'prod';
  throw new Error(`无效的 TEST_WEB_MODE="${raw}"，仅支持 dev 或 prod`);
}

export function prepareTestWebLaunch(input: {
  mode: TestWebMode;
  cwd: string;
  port: number;
  url: string;
  databaseUrl: string;
  unavailable?: boolean;
  baseEnv?: Record<string, string | undefined>;
  hasBuild?: (cwd: string) => boolean;
}): TestWebLaunchPlan {
  const cwd = path.resolve(input.cwd);
  const missing = new URL(input.databaseUrl);
  missing.pathname = '/kanban_unavailable_bootstrap_probe';
  const targetDatabaseUrl = input.unavailable ? missing.toString() : input.databaseUrl;
  const baseEnv = input.baseEnv ?? process.env;

  if (input.mode === 'prod') {
    const checkBuild = input.hasBuild ?? hasStandaloneBuild;
    if (!checkBuild(cwd)) {
      throw new Error(
        'TEST_WEB_MODE=prod 缺少完整的 standalone 生产构建产物（.next/standalone/server.js 或 .next/BUILD_ID），请先执行 npm run build，或改用 TEST_WEB_MODE=dev。',
      );
    }
    const env: NodeJS.ProcessEnv = {
      ...baseEnv,
      NODE_ENV: 'production',
      HOSTNAME: '127.0.0.1',
      PORT: String(input.port),
      DATABASE_URL: targetDatabaseUrl,
      APP_BASE_URL: input.url,
      ALLOW_INSECURE_LAN_HTTP: '1',
      NEXT_TELEMETRY_DISABLED: '1',
    };
    delete env.ALLOW_INSECURE_DEV_ORIGIN;
    delete env.ALLOWED_DEV_ORIGINS;
    return {
      mode: 'prod',
      command: process.execPath,
      args: [path.join(cwd, STANDALONE_ENTRY_REL)],
      cwd,
      env,
    };
  }

  return {
    mode: 'dev',
    command: process.execPath,
    args: ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(input.port)],
    cwd,
    env: {
      ...baseEnv,
      NODE_ENV: 'development',
      DATABASE_URL: targetDatabaseUrl,
      APP_BASE_URL: input.url,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  };
}

export function ensureStandaloneAssetsSynced(
  cwd: string,
  options: {
    syncedBuildIds?: Set<string>;
    readBuildId?: (targetCwd: string) => string;
    sync?: (targetCwd: string) => void;
  } = {},
): boolean {
  const root = path.resolve(cwd);
  const cache = options.syncedBuildIds ?? syncedStandaloneBuildIds;
  const readBuildId =
    options.readBuildId ?? ((targetCwd: string) => readFileSync(path.join(targetCwd, BUILD_ID_REL), 'utf8').trim());
  const sync = options.sync ?? syncStandaloneAssets;
  const buildId = readBuildId(root);
  const cacheKey = `${root}:${buildId}`;
  const hasSyncedStatic = options.sync ? true : existsSync(path.join(root, STANDALONE_STATIC_REL));

  if (cache.has(cacheKey) && hasSyncedStatic) {
    return false;
  }
  sync(root);
  cache.add(cacheKey);
  return true;
}

export async function startTestWeb({ unavailable = false } = {}) {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl || process.env.DATABASE_URL !== databaseUrl) {
    throw new Error('Acquire the isolated test database first');
  }
  const mode = resolveTestWebMode(process.env.TEST_WEB_MODE);
  const cwd = process.cwd();
  const listener = await reservePort();
  const url = `http://127.0.0.1:${listener.port}`;
  await listener.close();

  const plan = prepareTestWebLaunch({
    mode,
    cwd,
    port: listener.port,
    url,
    databaseUrl,
    unavailable,
  });
  if (plan.mode === 'prod') {
    ensureStandaloneAssetsSynced(plan.cwd);
  }
  const child = spawn(plan.command, plan.args, {
    cwd: plan.cwd,
    env: plan.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let logs = '';
  const collect = (data: Buffer) => {
    logs = (logs + data.toString()).slice(-12_000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const stopped = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });
  async function close() {
    function signal(name: NodeJS.Signals) {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, name);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    }
    signal('SIGTERM');
    if ((await Promise.race([stopped.then(() => true), sleep(3_000, false, { ref: false })])) === false) {
      signal('SIGKILL');
      await stopped;
    }
  }
  try {
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        // Readiness only tests HTTP availability, not health semantics.
        await fetch(`${url}/`, { signal: AbortSignal.timeout(4_000), redirect: 'manual' });
        return { url, close };
      } catch {
        await sleep(200);
      }
    }
    throw new Error(`Test web process did not start:\n${logs}`);
  } catch (error) {
    await close();
    throw error;
  }
}
