import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as postTbApi } from '@/app/api/tb/route';
import {
  addProjectMember,
  bootstrapAdmin,
  createAccount,
  disableAccount,
  setProjectMembership,
} from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { db, transaction } from '@/server/db';
import { issueToken, listTokens } from '@/server/integrations/tokens';
import { createProject } from '@/server/projects/access';
import { createComment } from '@/server/work-items/comments';
import { createItem } from '@/server/work-items/commands';
import { runTb } from '../../scripts/tb';
import { withTestDatabase } from '../support/setup-db';

type TbJsonResponse =
  | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

function makeRouteFetch(): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const req = new Request(url, init);
    return postTbApi(req);
  };
}

async function execRemoteTb(argv: string[], token: string, stdin?: string) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runTb(['--url', 'https://tb.lan', '--token', token, ...argv, '--json'], {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    stdinText: async () => stdin ?? '',
    fetchImpl: makeRouteFetch(),
    closeDbOnExit: false,
  });
  return { code, payload: JSON.parse(stdout.join('\n')) as TbJsonResponse, stderr: stderr.join('\n') };
}

describe('tb remote token auth & dual-mode CLI', () => {
  let adminId: string;
  let backupAdminId: string;
  let projectA: { id: string; code: string };
  let projectB: { id: string; code: string };
  let tempDir: string;

  let clean: (() => Promise<void>) | undefined;

  beforeAll(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'tb-remote-test-'));
  });

  afterAll(async () => {
    await clean?.();
    rmSync(tempDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await clean?.();
    clean = await withTestDatabase();
    const seeded = await bootstrapAdmin({ login: 'admin', displayName: '主管理员', password: 'AdminPassword123!' });
    adminId = seeded.userId;
    const adminActor = { kind: 'user' as const, userId: adminId };

    const backup = await createAccount(adminActor, { login: 'backup-admin', displayName: '备管理员' });
    const tempSession = await login('backup-admin', backup.credential);
    await changePassword(tempSession.secret, 'BackupPass123!');
    backupAdminId = backup.userId;

    projectA = await createProject(adminActor, { code: 'REM', name: '远程项目A', adminUserId: adminId });
    projectB = await createProject(adminActor, { code: 'OTH', name: '其他项目B', adminUserId: adminId });

    await addProjectMember(adminActor, projectA.id, 'backup-admin');
    await setProjectMembership(adminActor, projectA.id, backupAdminId, 'admin');
  });

  it('supports primary and backup admin issuing read_only & read_write tokens and enforces scope & project isolation', async () => {
    const backupActor = { kind: 'user' as const, userId: backupAdminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const roToken = await issueToken(backupActor, projectA.id, {
      name: '备管理员只读令牌',
      expiresAt,
      scope: 'read_only',
    });
    const rwToken = await issueToken(backupActor, projectA.id, {
      name: '备管理员读写令牌',
      expiresAt,
      scope: 'read_write',
    });

    const tokens = await listTokens(backupActor, projectA.id);
    expect(tokens.find((t) => t.id === roToken.id)?.scope).toBe('read_only');
    expect(tokens.find((t) => t.id === rwToken.id)?.scope).toBe('read_write');

    // 1. read_only token can read bound project (even without --project)
    const roList = await execRemoteTb(['projects', 'list'], roToken.secret);
    expect(roList.code).toBe(0);
    expect(roList.payload.ok).toBe(true);
    if (roList.payload.ok) {
      const projects = roList.payload.data.projects as Array<{ code: string }>;
      expect(projects.map((p) => p.code)).toEqual(['REM']);
    }

    // 2. read_only token cannot write
    const roCreate = await execRemoteTb(['items', 'create', '--title', '只读拦截'], roToken.secret);
    expect(roCreate.code).toBe(1);
    expect(roCreate.payload.ok).toBe(false);
    if (!roCreate.payload.ok) {
      expect(roCreate.payload.error.code).toBe('FORBIDDEN');
    }

    // 3. read_write token can create items & update project settings without specifying --project
    const rwCreate = await execRemoteTb(
      ['items', 'create', '--title', '内网远程任务', '--priority', 'high'],
      rwToken.secret,
    );
    expect(rwCreate.code).toBe(0);
    expect(rwCreate.payload.ok).toBe(true);

    const rwIter = await execRemoteTb(
      [
        'settings',
        'iterations',
        'save',
        '--name',
        'Remote Sprint 1',
        '--start-date',
        '2026-12-01',
        '--end-date',
        '2026-12-14',
      ],
      rwToken.secret,
    );
    expect(rwIter.code).toBe(0);

    // 4. Client-side --file import and --out export bridge transparently over HTTP
    const csvFile = path.join(tempDir, 'batch.csv');
    writeFileSync(csvFile, '标题,类型,优先级\n远程导表任务1,任务,高\n远程导表任务2,缺陷,紧急\n', 'utf8');
    const rwImport = await execRemoteTb(['items', 'import', '--file', csvFile, '--format', 'csv'], rwToken.secret);
    expect(rwImport.code).toBe(0);
    if (rwImport.payload.ok) {
      expect(rwImport.payload.data.created).toBe(2);
    }

    const outFile = path.join(tempDir, 'exported.csv');
    const rwExport = await execRemoteTb(['items', 'export', '--format', 'csv', '--out', outFile], rwToken.secret);
    expect(rwExport.code).toBe(0);
    const exportedContent = readFileSync(outFile, 'utf8');
    expect(exportedContent).toContain('远程导表任务1');
    expect(exportedContent).toContain('远程导表任务2');

    // 5. Audit event records the issuing backup admin
    const { rows: eventRows } = await db.query<{ actor_id: string }>(
      `select actor_id from work_item_events where project_id=$1 order by occurred_at desc limit 1`,
      [projectA.id],
    );
    expect(eventRows[0]?.actor_id).toBe(backupAdminId);

    // 6. Single-project isolation & workspace/token-minting commands are blocked
    const crossProj = await execRemoteTb(['items', 'list', '--project', projectB.code], rwToken.secret);
    expect(crossProj.code).toBe(1);
    if (!crossProj.payload.ok) expect(crossProj.payload.error.code).toBe('FORBIDDEN');

    const wsAccounts = await execRemoteTb(['accounts', 'list'], rwToken.secret);
    expect(wsAccounts.code).toBe(1);
    if (!wsAccounts.payload.ok) expect(wsAccounts.payload.error.code).toBe('FORBIDDEN');

    const selfMint = await execRemoteTb(
      ['settings', 'tokens', 'create', '--name', 'x', '--scope', 'read_write'],
      rwToken.secret,
    );
    expect(selfMint.code).toBe(1);
    if (!selfMint.payload.ok) expect(selfMint.payload.error.code).toBe('FORBIDDEN');
  });

  it('immediately invalidates remote token when issuer is demoted or disabled', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const backupActor = { kind: 'user' as const, userId: backupAdminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const rwToken = await issueToken(backupActor, projectA.id, {
      name: '即将失效的令牌',
      expiresAt,
      scope: 'read_write',
    });

    const beforeDemote = await execRemoteTb(['items', 'list'], rwToken.secret);
    expect(beforeDemote.code).toBe(0);

    // Demote backup admin to regular member
    await setProjectMembership(adminActor, projectA.id, backupAdminId, 'member');
    const afterDemote = await execRemoteTb(['items', 'create', '--title', '降级后拦截'], rwToken.secret);
    expect(afterDemote.code).toBe(1);
    if (!afterDemote.payload.ok) expect(afterDemote.payload.error.code).toBe('FORBIDDEN');

    // Re-promote then disable account
    await setProjectMembership(adminActor, projectA.id, backupAdminId, 'admin');
    const afterPromote = await execRemoteTb(['items', 'list'], rwToken.secret);
    expect(afterPromote.code).toBe(0);

    await disableAccount(adminActor, backupAdminId);
    const afterDisable = await execRemoteTb(['items', 'list'], rwToken.secret);
    expect(afterDisable.code).toBe(1);
    if (!afterDisable.payload.ok) expect(afterDisable.payload.error.code).toBe('FORBIDDEN');
  });

  it('rejects server-side local file reads directly sent to POST /api/tb', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const rwToken = await issueToken(adminActor, projectA.id, {
      name: '直调测试',
      expiresAt,
      scope: 'read_write',
    });

    const res = await postTbApi(
      new Request('https://tb.lan/api/tb', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rwToken.secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ argv: ['items', 'import', '--file', '/etc/passwd'] }),
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as TbJsonResponse;
    expect(body.ok).toBe(false);
    if (!body.ok) expect(body.error.code).toBe('INVALID_INPUT');
  });

  it('auto-loads LAN host, port, and token saved via tb config set', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const rwToken = await issueToken(adminActor, projectA.id, {
      name: '配置文件测试令牌',
      expiresAt,
      scope: 'read_write',
    });

    const cfgPath = path.join(tempDir, 'tb-profile.json');
    const env = { TB_CONFIG: cfgPath };

    const setOut: string[] = [];
    const setCode = await runTb(
      [
        'config',
        'set',
        '--profile',
        'REM',
        '--host',
        '192.168.10.8',
        '--port',
        '3000',
        '--token',
        rwToken.secret,
        '--default',
        '--json',
      ],
      { stdout: (l) => setOut.push(l), env, closeDbOnExit: false },
    );
    expect(setCode).toBe(0);
    const setPayload = JSON.parse(setOut.join('\n')) as TbJsonResponse;
    expect(setPayload.ok).toBe(true);
    if (setPayload.ok) {
      expect(setPayload.data.url).toBe('http://192.168.10.8:3000');
      expect(String(setPayload.data.token)).toMatch(/^\*\*\*/);
    }

    // Run a write command WITHOUT --url or --token; should auto-load from TB_CONFIG
    const runOut: string[] = [];
    let requestedUrl = '';
    const runCode = await runTb(['items', 'create', '--title', '通过本地配置远程创建', '--json'], {
      stdout: (l) => runOut.push(l),
      env,
      fetchImpl: async (input, init) => {
        requestedUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        return postTbApi(new Request(requestedUrl, init));
      },
      closeDbOnExit: false,
    });
    expect(runCode).toBe(0);
    expect(requestedUrl).toBe('http://192.168.10.8:3000/api/tb');
    const runPayload = JSON.parse(runOut.join('\n')) as TbJsonResponse;
    expect(runPayload.ok).toBe(true);
  });

  it('redacts_comments_for_metadata_only_tokens_and_allows_comment_tokens', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const item = await createItem(adminActor, projectA.id, {
      scope: { kind: 'backlog' },
      title: '含评论工作项',
    });
    await createComment(adminActor, projectA.id, item.id, { body: '仅授权令牌可见的敏感评论' });

    const metaToken = await issueToken(adminActor, projectA.id, {
      name: '仅元数据只读令牌',
      expiresAt,
      allowComments: false,
      scope: 'read_only',
    });
    const commentToken = await issueToken(adminActor, projectA.id, {
      name: '允许评论只读令牌',
      expiresAt,
      allowComments: true,
      scope: 'read_only',
    });

    const key = `${projectA.code}-${item.number}`;
    const metaRes = await execRemoteTb(['items', 'get', '--item', key], metaToken.secret);
    expect(metaRes.code).toBe(0);
    expect(metaRes.payload.ok).toBe(true);
    if (metaRes.payload.ok) {
      expect(metaRes.payload.data.comments).toEqual([]);
      expect(metaRes.payload.data.commentsNextCursor).toBeNull();
    }

    const commentRes = await execRemoteTb(['items', 'get', '--item', key], commentToken.secret);
    expect(commentRes.code).toBe(0);
    expect(commentRes.payload.ok).toBe(true);
    if (commentRes.payload.ok) {
      const comments = commentRes.payload.data.comments as Array<{ body: string }>;
      expect(comments).toHaveLength(1);
      expect(comments[0]?.body).toBe('仅授权令牌可见的敏感评论');
    }
  });

  it('revalidates_token_revocation_and_issuer_admin_role_inside_write_transaction', async () => {
    const backupActor = { kind: 'user' as const, userId: backupAdminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // Case 1: Token revoked while write request waits on project row lock
    const revokeTarget = await issueToken(backupActor, projectA.id, {
      name: '并发吊销测试令牌',
      expiresAt,
      scope: 'read_write',
    });

    let pendingRevokeWrite!: Promise<Response>;
    await transaction(async (lockClient1) => {
      await lockClient1.query('select id from projects where id=$1 for update', [projectA.id]);
      await lockClient1.query('update project_tokens set revoked_at=clock_timestamp() where id=$1', [revokeTarget.id]);
      pendingRevokeWrite = postTbApi(
        new Request('https://tb.lan/api/tb', {
          method: 'POST',
          headers: { Authorization: `Bearer ${revokeTarget.secret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ argv: ['items', 'create', '--title', '并发吊销不应落库'] }),
        }),
      );
      await new Promise((r) => setTimeout(r, 80));
    });
    const revokeRes = await pendingRevokeWrite;
    expect(revokeRes.status).toBe(401);
    const revokeBody = (await revokeRes.json()) as TbJsonResponse;
    expect(revokeBody.ok).toBe(false);
    if (!revokeBody.ok) expect(revokeBody.error.code).toBe('AUTH_ERROR');

    // Case 2: Issuer demoted from admin to member while write request waits on project row lock
    const demoteTarget = await issueToken(backupActor, projectA.id, {
      name: '并发降级测试令牌',
      expiresAt,
      scope: 'read_write',
    });

    let pendingDemoteWrite!: Promise<Response>;
    await transaction(async (lockClient2) => {
      await lockClient2.query('select id from projects where id=$1 for update', [projectA.id]);
      await lockClient2.query(`update project_members set role='member' where project_id=$1 and user_id=$2`, [
        projectA.id,
        backupAdminId,
      ]);
      pendingDemoteWrite = postTbApi(
        new Request('https://tb.lan/api/tb', {
          method: 'POST',
          headers: { Authorization: `Bearer ${demoteTarget.secret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ argv: ['items', 'create', '--title', '并发降级不应落库'] }),
        }),
      );
      await new Promise((r) => setTimeout(r, 80));
    });
    const demoteRes = await pendingDemoteWrite;
    expect(demoteRes.status).toBe(403);
    const demoteBody = (await demoteRes.json()) as TbJsonResponse;
    expect(demoteBody.ok).toBe(false);
    if (!demoteBody.ok) expect(demoteBody.error.code).toBe('FORBIDDEN');

    const { rows: leaked } = await db.query(
      `select title from work_items where project_id=$1 and title in ('并发吊销不应落库', '并发降级不应落库')`,
      [projectA.id],
    );
    expect(leaked).toHaveLength(0);
  });

  it('supports_remote_set_required_builtins_and_explicit_profile_over_env_and_streams_body_limit', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const tokenA = await issueToken(adminActor, projectA.id, { name: 'A读写', expiresAt, scope: 'read_write' });
    const tokenB = await issueToken(adminActor, projectB.id, { name: 'B读写', expiresAt, scope: 'read_write' });

    // 1. Remote settings fields set-required-builtins passes --fields as plain CSV keys
    const reqRes = await execRemoteTb(
      ['settings', 'fields', 'set-required-builtins', '--fields', 'assignee,dueDate'],
      tokenA.secret,
    );
    expect(reqRes.code).toBe(0);
    expect(reqRes.payload.ok).toBe(true);
    if (reqRes.payload.ok) {
      expect(reqRes.payload.data.requiredBuiltinFields).toEqual(['assignee', 'dueDate']);
    }

    // 2. Explicit --profile beats TB_URL and TB_TOKEN in env
    const cfgPath = path.join(tempDir, 'multi-profile.json');
    await runTb(
      ['config', 'set', '--profile', 'PROJA', '--url', 'https://a.lan', '--token', tokenA.secret, '--default'],
      { stdout: () => {}, env: { TB_CONFIG: cfgPath }, closeDbOnExit: false },
    );
    await runTb(['config', 'set', '--profile', 'PROJB', '--url', 'https://b.lan', '--token', tokenB.secret], {
      stdout: () => {},
      env: { TB_CONFIG: cfgPath },
      closeDbOnExit: false,
    });

    const profOut: string[] = [];
    let calledUrl = '';
    const profCode = await runTb(['--profile', 'PROJB', 'projects', 'list', '--json'], {
      stdout: (l) => profOut.push(l),
      env: { TB_CONFIG: cfgPath, TB_URL: 'https://wrong.lan', TB_TOKEN: tokenA.secret },
      fetchImpl: async (input, init) => {
        calledUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        return postTbApi(new Request(calledUrl, init));
      },
      closeDbOnExit: false,
    });
    expect(profCode).toBe(0);
    expect(calledUrl).toBe('https://b.lan/api/tb');
    const profPayload = JSON.parse(profOut.join('\n')) as TbJsonResponse;
    expect(profPayload.ok).toBe(true);
    if (profPayload.ok) {
      const projects = profPayload.data.projects as Array<{ code: string }>;
      expect(projects.map((p) => p.code)).toEqual([projectB.code]);
    }

    // 3. Streamed 5 MiB body limit cancels oversized stream before buffering full payload
    let chunksPulled = 0;
    let cancelled = false;
    const oneMiB = new Uint8Array(1024 * 1024).fill(65);
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        if (chunksPulled <= 20) {
          controller.enqueue(oneMiB);
        } else {
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    const reqInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA.secret}`,
        'Content-Type': 'application/json',
      },
      body: oversizedStream,
      duplex: 'half',
    };
    const oversizedRes = await postTbApi(new Request('https://tb.lan/api/tb', reqInit));
    expect(oversizedRes.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(7);
  });
});
