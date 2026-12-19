import { POST as postTbApi } from '@/app/api/tb/route';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login, requireBusinessActor } from '@/server/accounts/auth';
import { createProject, type ProjectRef } from '@/server/projects/access';
import { listStatuses, saveIteration } from '@/server/work-items/settings';
import { DomainError, type Actor, type Id, type Scope } from '@/shared/contracts';
import type { Status } from '@/shared/work-item-types';
import { runTb } from '../../scripts/tb';
import { withTestDatabase } from './setup-db';

export type UserActor = Extract<Actor, { kind: 'user' }>;

export type SeededUser = {
  userId: Id;
  actor: UserActor;
  secret: string;
  tempSecret: string;
  password: string;
  credential: string;
};

export type TbJsonResponse =
  | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

export const BACKLOG_SCOPE: Scope = { kind: 'backlog' };
export const iterationScope = (iterationId: Id): Scope => ({ kind: 'iteration', iterationId });

export async function createIntegrationEnv(
  opts: {
    login?: string;
    displayName?: string;
    password?: string;
    email?: string;
  } = {},
) {
  const cleanup = await withTestDatabase();
  const rootLogin = opts.login ?? 'test-root';
  const rootPassword = opts.password ?? 'Integration test password 2026!';
  let seq = 0;

  try {
    const root = await bootstrapAdmin({
      login: rootLogin,
      displayName: opts.displayName ?? '工作区管理员',
      password: rootPassword,
      ...(opts.email ? { email: opts.email } : {}),
    });
    const actor: UserActor = { kind: 'user', userId: root.userId };

    async function signIn(loginName = rootLogin, password = rootPassword): Promise<string> {
      return (await login(loginName, password)).secret;
    }

    async function createReadyUser(
      loginName: string,
      displayName: string,
      userOpts: { password?: string; email?: string; projectId?: Id; role?: 'admin' | 'member' } = {},
    ): Promise<SeededUser> {
      const pw = userOpts.password ?? rootPassword;
      const created = await createAccount(actor, {
        login: loginName,
        displayName,
        ...(userOpts.email ? { email: userOpts.email } : {}),
      });
      const tempSecret = (await login(loginName, created.credential)).secret;
      const ready = await changePassword(tempSecret, pw);
      if (userOpts.projectId) {
        await setProjectMembership(actor, userOpts.projectId, created.userId, userOpts.role ?? 'member');
      }
      return {
        userId: created.userId,
        actor: { kind: 'user', userId: created.userId },
        secret: ready.secret,
        tempSecret,
        password: pw,
        credential: created.credential,
      };
    }

    async function makeProject(
      projectOpts: {
        code?: string;
        name?: string;
        adminUserId?: Id;
        members?: Array<{ userId: Id; role?: 'admin' | 'member' }>;
      } = {},
    ): Promise<ProjectRef> {
      const n = ++seq;
      const code = projectOpts.code ?? `PRJ${n}`;
      const project = await createProject(actor, {
        code,
        name: projectOpts.name ?? `测试项目-${code}`,
        adminUserId: projectOpts.adminUserId ?? root.userId,
      });
      for (const m of projectOpts.members ?? []) {
        await setProjectMembership(actor, project.id, m.userId, m.role ?? 'member');
      }
      return project;
    }

    async function makeSprint(projectId: Id, sprintOpts: { name?: string; startsOn?: string; endsOn?: string } = {}) {
      const iter = await saveIteration(actor, projectId, {
        name: sprintOpts.name ?? `迭代-${++seq}`,
        startsOn: sprintOpts.startsOn ?? '2026-10-01',
        endsOn: sprintOpts.endsOn ?? '2026-10-14',
      });
      return { ...iter, scope: iterationScope(iter.id) };
    }

    async function getStatuses(projectId: Id): Promise<{
      all: Status[];
      unstarted: Status;
      started: Status;
      completed: Status;
    }> {
      const all = await listStatuses(actor, projectId);
      return {
        all,
        unstarted: all.find((s) => s.category === 'unstarted')!,
        started: all.find((s) => s.category === 'started')!,
        completed: all.find((s) => s.category === 'completed')!,
      };
    }

    return {
      userId: root.userId,
      actor,
      password: rootPassword,
      cleanup,
      signIn,
      createReadyUser,
      makeProject,
      makeSprint,
      getStatuses,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export function makeTbRouteFetch(): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return postTbApi(new Request(url, init));
  };
}

export async function invokeLocalTb(args: string[], stdinValue = '') {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTb([...args, '--target', 'test', '--json'], {
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    stdinText: async () => stdinValue,
    closeDbOnExit: false,
  });
  return { code, payload: out.length > 0 ? JSON.parse(out.join('\n')) : null, stderr: err.join('\n') };
}

export async function invokeRemoteTb(args: string[], token: string, stdinValue = '') {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runTb(['--url', 'https://tb.lan', '--token', token, ...args, '--json'], {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    stdinText: async () => stdinValue,
    fetchImpl: makeTbRouteFetch(),
    closeDbOnExit: false,
  });
  return { code, payload: JSON.parse(stdout.join('\n')) as TbJsonResponse, stderr: stderr.join('\n') };
}

export async function seedReadyUser(
  admin: Actor,
  loginName: string,
  displayName: string,
  password: string,
): Promise<{ userId: Id; actor: UserActor; cookie: string; tempCookie: string; displayName: string }> {
  const { userId, credential } = await createAccount(admin, { login: loginName, displayName });
  const temp = await login(loginName, credential);
  const ready = await changePassword(temp.secret, password);
  const actor = (await requireBusinessActor(ready.secret)) as UserActor;
  return { userId, actor, cookie: ready.secret, tempCookie: temp.secret, displayName };
}

export async function expectDomainError(
  promise: Promise<unknown>,
  code: DomainError['code'],
  messagePart?: string,
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof DomainError)) {
      throw new Error(`Expected DomainError(${code}), got ${String(error)}`);
    }
    if (error.code !== code) {
      throw new Error(`Expected DomainError code "${code}", got "${error.code}" (${error.message})`);
    }
    if (messagePart && !error.message.includes(messagePart)) {
      throw new Error(`Expected DomainError message to contain "${messagePart}", got "${error.message}"`);
    }
    return;
  }
  throw new Error(`Expected promise to reject with DomainError(${code}), but it resolved`);
}
