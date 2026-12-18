import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as postTbApi } from '@/app/api/tb/route';
import { addProjectMember, bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { db } from '@/server/db';
import { issueToken } from '@/server/integrations/tokens';
import { issueWorkspaceToken } from '@/server/integrations/workspace-tokens';
import { createProject, withTbRemoteTxContext } from '@/server/projects/access';
import { setProjectArchived } from '@/server/projects/lifecycle';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import { runTb } from '../../scripts/tb';
import { withTestDatabase } from '../support/setup-db';

type TbJsonResponse =
  | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

function makeRouteFetch(): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return postTbApi(new Request(url, init));
  };
}

async function execLocalTb(argv: string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runTb([...argv, '--target', 'test', '--json'], {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    stdinText: async () => '',
    closeDbOnExit: false,
  });
  return { code, payload: JSON.parse(stdout.join('\n')) as TbJsonResponse, stderr: stderr.join('\n') };
}

async function execRemoteTb(argv: string[], token: string) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runTb(['--url', 'https://tb.lan', '--token', token, ...argv, '--json'], {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    stdinText: async () => '',
    fetchImpl: makeRouteFetch(),
    closeDbOnExit: false,
  });
  return { code, payload: JSON.parse(stdout.join('\n')) as TbJsonResponse, stderr: stderr.join('\n') };
}

async function postRemoteRaw(argv: string[], token: string, stdin?: string) {
  const response = await postTbApi(
    new Request('https://tb.lan/api/tb', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ argv, ...(stdin !== undefined ? { stdin } : {}) }),
    }),
  );
  return { status: response.status, payload: (await response.json()) as TbJsonResponse };
}

describe('tb workspace tokens & remote policy', () => {
  let clean: (() => Promise<void>) | undefined;
  let adminId: string;
  let otherAdminId: string;
  let projectMain: { id: string; code: string };
  let projectOther: { id: string; code: string };
  let projectArchived: { id: string; code: string };

  afterAll(async () => {
    await clean?.();
  });

  beforeEach(async () => {
    await clean?.();
    clean = await withTestDatabase();

    const root = await bootstrapAdmin({
      login: 'admin',
      displayName: '主管理员',
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });
    adminId = root.userId;
    const adminActor = { kind: 'user' as const, userId: adminId };

    const otherAdmin = await createAccount(adminActor, {
      login: 'other_admin',
      displayName: '他项管理员',
      email: 'other@example.com',
    });
    await changePassword((await login('other_admin', otherAdmin.credential)).secret, 'OtherPass123!');
    otherAdminId = otherAdmin.userId;

    const alice = await createAccount(adminActor, {
      login: 'dev_alice',
      displayName: 'Alice',
      email: 'alice@example.com',
    });
    await changePassword((await login('dev_alice', alice.credential)).secret, 'AlicePass123!');

    projectMain = await createProject(adminActor, {
      code: 'MAIN',
      name: '主项目',
      adminUserId: adminId,
    });
    // admin is intentionally NOT a member of OTHER
    projectOther = await createProject(adminActor, {
      code: 'OTHER',
      name: '未加入项目',
      adminUserId: otherAdminId,
    });
    const otherAdminActor = { kind: 'user' as const, userId: otherAdminId };
    await addProjectMember(otherAdminActor, projectOther.id, 'dev_alice');
    await setProjectMembership(otherAdminActor, projectOther.id, alice.userId, 'member');

    projectArchived = await createProject(adminActor, {
      code: 'ARCH',
      name: '已归档项目',
      adminUserId: otherAdminId,
    });
    await setProjectArchived(adminActor, projectArchived.id, true);
  });

  it('supports_local_workspace_tokens_cli_lifecycle', async () => {
    const created = await execLocalTb([
      'tokens',
      'create',
      '--name',
      'OpenCode',
      '--scope',
      'read_write',
      '--allow-comments',
    ]);
    expect(created.code).toBe(0);
    expect(created.payload.ok).toBe(true);
    if (!created.payload.ok) return;

    expect(created.payload.command).toBe('tokens create');
    const token = created.payload.data.token as {
      id: string;
      secret: string;
      scope: string;
      allowComments: boolean;
    };
    expect(typeof token.id).toBe('string');
    expect(typeof token.secret).toBe('string');
    expect(token.secret.length).toBeGreaterThan(20);
    expect(token.scope).toBe('read_write');
    expect(token.allowComments).toBe(true);

    const listed = await execLocalTb(['tokens', 'list']);
    expect(listed.code).toBe(0);
    expect(listed.payload.ok).toBe(true);
    if (!listed.payload.ok) return;

    expect(listed.payload.command).toBe('tokens list');
    const tokens = listed.payload.data.tokens as Array<{
      id: string;
      name: string;
      issuedByLogin: string;
      scope: string;
      allowComments: boolean;
      revokedAt: string | null;
      digest?: string;
      secret?: string;
    }>;
    const found = tokens.find((t) => t.id === token.id);
    expect(found).toBeDefined();
    expect(found?.name).toBe('OpenCode');
    expect(found?.issuedByLogin).toBe('admin');
    expect(found?.scope).toBe('read_write');
    expect(found?.allowComments).toBe(true);
    expect(found?.revokedAt).toBeNull();
    expect(found?.digest).toBeUndefined();
    expect(found?.secret).toBeUndefined();

    const revoked = await execLocalTb(['tokens', 'revoke', '--id', token.id]);
    expect(revoked.code).toBe(0);
    expect(revoked.payload.ok).toBe(true);
    if (!revoked.payload.ok) return;
    expect(revoked.payload.command).toBe('tokens revoke');
    expect(revoked.payload.data.revokedId).toBe(token.id);

    const afterRevokeList = await execLocalTb(['tokens', 'list']);
    expect(afterRevokeList.code).toBe(0);
    if (afterRevokeList.payload.ok) {
      const revokedRow = (afterRevokeList.payload.data.tokens as Array<{ id: string; revokedAt: string | null }>).find(
        (t) => t.id === token.id,
      );
      expect(revokedRow?.revokedAt).not.toBeNull();
    }

    const revokeMissing = await execLocalTb(['tokens', 'revoke', '--id', '00000000-0000-4000-8000-000000000000']);
    expect(revokeMissing.code).toBe(1);
    expect(revokeMissing.payload.ok).toBe(false);
    if (!revokeMissing.payload.ok) {
      expect(revokeMissing.payload.error.code).toBe('NOT_FOUND');
    }

    const revokedRemote = await postRemoteRaw(['projects', 'list'], token.secret);
    expect(revokedRemote.status).toBe(401);
    expect(revokedRemote.payload.ok).toBe(false);
    if (!revokedRemote.payload.ok) {
      expect(revokedRemote.payload.error.code).toBe('AUTH_ERROR');
    }
  });

  it('enforces_workspace_remote_policy_and_exposes_member_logins', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const wsReadOnly = await issueWorkspaceToken(adminActor, {
      name: '全局只读',
      expiresAt,
      scope: 'read_only',
      allowComments: false,
    });
    const wsReadWrite = await issueWorkspaceToken(adminActor, {
      name: '全局读写',
      expiresAt,
      scope: 'read_write',
      allowComments: true,
    });
    const projectToken = await issueToken(adminActor, projectMain.id, {
      name: '单项目读写',
      expiresAt,
      scope: 'read_write',
    });

    // 1. Global read_only: projects list (all active), accounts list (with login, no passwordHash),
    //    settings members list (with login + email), settings show (on unjoined project)
    const roProjects = await execRemoteTb(['projects', 'list'], wsReadOnly.secret);
    expect(roProjects.code).toBe(0);
    expect(roProjects.payload.ok).toBe(true);
    if (roProjects.payload.ok) {
      const codes = (roProjects.payload.data.projects as Array<{ code: string }>).map((p) => p.code);
      expect(codes).toEqual(['MAIN', 'OTHER']);
    }

    const roProjectsWithArchived = await execRemoteTb(['projects', 'list', '--include-archived'], wsReadOnly.secret);
    expect(roProjectsWithArchived.code).toBe(0);
    if (roProjectsWithArchived.payload.ok) {
      const codes = (roProjectsWithArchived.payload.data.projects as Array<{ code: string }>).map((p) => p.code);
      expect(codes).toEqual(['MAIN', 'OTHER', 'ARCH']);
    }

    const roProjectGetOther = await execRemoteTb(['projects', 'get', '--project', 'OTHER'], wsReadOnly.secret);
    expect(roProjectGetOther.code).toBe(0);
    if (roProjectGetOther.payload.ok) {
      expect((roProjectGetOther.payload.data.project as { code: string }).code).toBe('OTHER');
    }

    const roAccounts = await execRemoteTb(['accounts', 'list'], wsReadOnly.secret);
    expect(roAccounts.code).toBe(0);
    expect(roAccounts.payload.ok).toBe(true);
    if (roAccounts.payload.ok) {
      const accounts = roAccounts.payload.data.accounts as Array<Record<string, unknown>>;
      expect(accounts.map((a) => a.login)).toEqual(expect.arrayContaining(['admin', 'other_admin', 'dev_alice']));
      for (const acc of accounts) {
        expect('passwordHash' in acc).toBe(false);
        expect('password_hash' in acc).toBe(false);
        expect('tempDigest' in acc).toBe(false);
        expect('temp_digest' in acc).toBe(false);
      }
    }

    const roMembers = await execRemoteTb(['settings', 'members', 'list', '--project', 'OTHER'], wsReadOnly.secret);
    expect(roMembers.code).toBe(0);
    expect(roMembers.payload.ok).toBe(true);
    if (roMembers.payload.ok) {
      const members = roMembers.payload.data.members as Array<{
        login: string;
        email: string | null;
        displayName: string;
      }>;
      expect(members).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ login: 'other_admin', email: 'other@example.com' }),
          expect.objectContaining({ login: 'dev_alice', email: 'alice@example.com' }),
        ]),
      );
    }

    const roSettingsShow = await execRemoteTb(['settings', 'show', '--project', 'OTHER'], wsReadOnly.secret);
    expect(roSettingsShow.code).toBe(0);
    expect(roSettingsShow.payload.ok).toBe(true);
    if (roSettingsShow.payload.ok) {
      const proj = roSettingsShow.payload.data.project as { code: string };
      expect(proj.code).toBe('OTHER');
    }

    // 2. Global read_only blocked on writes with 403 FORBIDDEN
    for (const argv of [
      ['items', 'create', '--project', 'MAIN', '--title', '只读禁止'],
      ['projects', 'create', '--code', 'NEWP', '--name', '只读建项'],
    ]) {
      const res = await postRemoteRaw(argv, wsReadOnly.secret);
      expect(res.status).toBe(403);
      expect(res.payload.ok).toBe(false);
      if (!res.payload.ok) {
        expect(res.payload.error.code).toBe('FORBIDDEN');
      }
    }

    // 3. Global read_write can create projects, create items in unjoined projects, and create --shared workflow templates
    const rwCreateProj = await execRemoteTb(
      ['projects', 'create', '--code', 'NEWP', '--name', '远程新建项目'],
      wsReadWrite.secret,
    );
    expect(rwCreateProj.code).toBe(0);
    expect(rwCreateProj.payload.ok).toBe(true);
    if (rwCreateProj.payload.ok) {
      expect((rwCreateProj.payload.data.project as { code: string }).code).toBe('NEWP');
    }

    const rwCreateItem = await execRemoteTb(
      ['items', 'create', '--project', 'OTHER', '--title', '跨未加入项目创建任务'],
      wsReadWrite.secret,
    );
    expect(rwCreateItem.code).toBe(0);
    expect(rwCreateItem.payload.ok).toBe(true);

    const { rows: eventRows } = await db.query<{ actor_id: string }>(
      `select actor_id from work_item_events where project_id=$1 order by occurred_at desc limit 1`,
      [projectOther.id],
    );
    expect(eventRows[0]?.actor_id).toBe(adminId);

    const rwSharedTpl = await execRemoteTb(
      ['settings', 'workflow', 'templates', 'create', '--project', 'OTHER', '--name', '全局共享模板', '--shared'],
      wsReadWrite.secret,
    );
    expect(rwSharedTpl.code).toBe(0);
    expect(rwSharedTpl.payload.ok).toBe(true);
    if (rwSharedTpl.payload.ok) {
      expect((rwSharedTpl.payload.data.template as { projectId: string | null }).projectId).toBeNull();
    }

    // 4. Global read_write blocked on forbidden admin / destructive / token-minting commands (403 FORBIDDEN)
    for (const argv of [
      ['accounts', 'create', '--login', 'bad_user', '--name', '禁止创建'],
      ['projects', 'delete', '--project', 'OTHER', '--confirm-code', 'OTHER'],
      ['projects', 'set-admin', '--project', 'OTHER', '--user', 'dev_alice'],
      ['settings', 'members', 'supplement-admin', '--project', 'OTHER', '--user', 'admin'],
      ['settings', 'tokens', 'create', '--project', 'OTHER', '--name', '禁止签发'],
      ['tokens', 'list'],
      ['tokens', 'create', '--name', '禁止远程签发全局令牌'],
    ]) {
      const res = await postRemoteRaw(argv, wsReadWrite.secret);
      expect(res.status, `expected 403 for ${argv.join(' ')}`).toBe(403);
      expect(res.payload.ok).toBe(false);
      if (!res.payload.ok) {
        expect(res.payload.error.code).toBe('FORBIDDEN');
      }
    }

    // 5. Old single-project token blocked on accounts list, projects create, reports workload (403 FORBIDDEN)
    for (const argv of [
      ['accounts', 'list'],
      ['projects', 'create', '--code', 'BADP', '--name', '单项目禁止建项'],
      ['reports', 'workload'],
    ]) {
      const res = await postRemoteRaw(argv, projectToken.secret);
      expect(res.status, `expected 403 for single-project ${argv.join(' ')}`).toBe(403);
      expect(res.payload.ok).toBe(false);
      if (!res.payload.ok) {
        expect(res.payload.error.code).toBe('FORBIDDEN');
      }
    }
  });

  it('requires_active_workspace_admin_in_loadProjectWorkspaceMeta_when_workspaceRemote_is_true', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const token = await issueWorkspaceToken(adminActor, {
      name: 'meta-guard-test',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      scope: 'read_only',
    });

    // Active workspace admin can load unjoined project metadata with admin role
    const unjoinedMeta = await withTbRemoteTxContext(
      { kind: 'workspace', tokenId: token.id, scope: 'read_only', issuerUserId: adminId },
      () => loadProjectWorkspaceMeta(adminActor, projectOther.id),
    );
    expect(unjoinedMeta.project.code).toBe('OTHER');
    expect(unjoinedMeta.isProjectAdmin).toBe(true);
    expect(unjoinedMeta.isWorkspaceAdmin).toBe(true);

    // Revoking workspace_admin must prevent fallback to m.role on projectMain even though admin is a member of MAIN
    await db.query('update accounts set workspace_admin = false where id = $1', [adminId]);
    await expect(
      withTbRemoteTxContext({ kind: 'workspace', tokenId: token.id, scope: 'read_only', issuerUserId: adminId }, () =>
        loadProjectWorkspaceMeta(adminActor, projectMain.id),
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('rejects_nul_bytes_int4_overflow_and_non_object_json_inputs_without_leaking_500', async () => {
    const adminActor = { kind: 'user' as const, userId: adminId };
    const wsRw = await issueWorkspaceToken(adminActor, {
      name: '边界安全验证令牌',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      scope: 'read_write',
    });

    for (const [label, argv, stdin] of [
      ['NUL in argv', ['items', 'get', '--project', 'MAIN', '--item', 'ext:REQ\u00001'], undefined],
      ['NUL in stdin', ['items', 'import', '--project', 'MAIN', '--file', '-'], '[{"title":"a\u0000b"}]'],
      ['int4 overflow item number', ['items', 'get', '--project', 'MAIN', '--item', '9999999999'], undefined],
      ['non-object --input null', ['items', 'create', '--project', 'MAIN', '--input', 'null'], undefined],
      [
        'non-string startDate in --input',
        ['items', 'create', '--project', 'MAIN', '--input', '{"title":"Bad date","startDate":123}'],
        undefined,
      ],
    ] as const) {
      const res = await postRemoteRaw([...argv], wsRw.secret, stdin);
      expect(res.status, `expected 400 for ${label}`).toBe(400);
      expect(res.payload.ok).toBe(false);
      if (!res.payload.ok) {
        expect(res.payload.error.code).toBe('INVALID_INPUT');
      }
    }
  });
});
