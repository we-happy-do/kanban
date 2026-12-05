import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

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

export async function startTestWeb({ unavailable = false } = {}) {
  const listener = await reservePort();
  const url = `http://127.0.0.1:${listener.port}`;
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl || process.env.DATABASE_URL !== databaseUrl) {
    await listener.close();
    throw new Error('Acquire the isolated test database first');
  }
  const missing = new URL(databaseUrl);
  missing.pathname = '/kanban_unavailable_bootstrap_probe';
  await listener.close();
  const child = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(listener.port)],
    {
      env: {
        ...process.env,
        NODE_ENV: 'development',
        DATABASE_URL: unavailable ? missing.toString() : databaseUrl,
        APP_BASE_URL: url,
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  );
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
