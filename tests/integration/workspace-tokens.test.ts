import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DomainError, type Actor } from '@/shared/contracts';
import {
  addProjectMember,
  bootstrapAdmin,
  createAccount,
  disableAccount,
  setWorkspaceAdmin,
} from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { db, transaction } from '@/server/db';
import {
  authenticateTbToken,
  authenticateToken,
  issueToken,
  listTokens,
  requireBearer,
} from '@/server/integrations/tokens';
import {
  authenticateWorkspaceToken,
  issueWorkspaceToken,
  listWorkspaceTokens,
  revokeWorkspaceToken,
} from '@/server/integrations/workspace-tokens';
import { createProject, listVisibleProjects, requireProject, withTbRemoteTxContext } from '@/server/projects/access';
import { setProjectArchived } from '@/server/projects/lifecycle';
import { createItem } from '@/server/work-items/commands';
import { listWorkflowTemplates, saveWorkflowTemplate, updateWorkflowTemplate } from '@/server/work-items/templates';
import { assertDatabaseInvariants } from '../support/db-invariants';
import { withTestDatabase } from '../support/setup-db';

describe('workspace global tokens & cross-project tx locks', () => {
  let clean: (() => Promise<void>) | undefined;
  let rootUserId: string;
  let wsAdmin2Id: string;
  let memberUserId: string;
  let rootActor: Extract<Actor, { kind: 'user' }>;
  let wsAdmin2Actor: Extract<Actor, { kind: 'user' }>;
  let memberActor: Extract<Actor, { kind: 'user' }>;

  beforeAll(() => {});

  afterAll(async () => {
    await clean?.();
  });

  beforeEach(async () => {
    await clean?.();
    clean = await withTestDatabase();

    const root = await bootstrapAdmin({
      login: 'root-ws',
      displayName: '主管理员',
      password: 'RootWsAdminPassword123!',
    });
    rootUserId = root.userId;
    rootActor = { kind: 'user', userId: rootUserId };

    const admin2 = await createAccount(rootActor, { login: 'ws-admin-2', displayName: '全局管理员二' });
    await changePassword((await login('ws-admin-2', admin2.credential)).secret, 'WsAdmin2Password123!');
    wsAdmin2Id = admin2.userId;
    wsAdmin2Actor = { kind: 'user', userId: wsAdmin2Id };
    await setWorkspaceAdmin(rootActor, wsAdmin2Id, true);

    const member = await createAccount(rootActor, { login: 'plain-member', displayName: '普通成员' });
    await changePassword((await login('plain-member', member.credential)).secret, 'PlainMemberPass123!');
    memberUserId = member.userId;
    memberActor = { kind: 'user', userId: memberUserId };
  });

  it('manages_workspace_tokens_for_workspace_admins_only', async () => {
    const projectA = await createProject(rootActor, {
      code: 'PROJA',
      name: '项目A',
      adminUserId: memberUserId,
    });
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // Even a project admin without workspace_admin cannot manage workspace tokens
    await expect(
      issueWorkspaceToken(memberActor, { name: '越权全局令牌', expiresAt, scope: 'read_write' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(listWorkspaceTokens(memberActor)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(revokeWorkspaceToken(memberActor, randomUUID())).rejects.toMatchObject({ code: 'forbidden' });

    // Project API token actor cannot manage workspace tokens
    const projectToken = await issueToken(memberActor, projectA.id, { name: '单项目令牌', expiresAt });
    const projectTokenActor = await authenticateToken(projectToken.secret);
    expect(projectTokenActor).not.toBeNull();
    await expect(issueWorkspaceToken(projectTokenActor!, { name: '令牌套娃', expiresAt })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(listWorkspaceTokens(projectTokenActor!)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(revokeWorkspaceToken(projectTokenActor!, randomUUID())).rejects.toMatchObject({ code: 'forbidden' });

    // Invalid inputs rejected
    await expect(issueWorkspaceToken(wsAdmin2Actor, { name: '   ', expiresAt })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(
      issueWorkspaceToken(wsAdmin2Actor, {
        name: '已过期输入',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: 'invalid' });

    // Workspace admin issues read_only and read_write tokens
    const ro = await issueWorkspaceToken(wsAdmin2Actor, {
      name: '巡检只读全局令牌',
      expiresAt,
      scope: 'read_only',
    });
    expect(ro.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(ro.scope).toBe('read_only');
    expect(ro.allowComments).toBe(false);

    const rw = await issueWorkspaceToken(rootActor, {
      name: 'OpenCode 读写全局令牌',
      expiresAt,
      scope: 'read_write',
      allowComments: true,
    });
    expect(rw.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rw.scope).toBe('read_write');
    expect(rw.allowComments).toBe(true);

    // List returns metadata in created_at DESC, id order without leaking secrets or digests
    const list = await listWorkspaceTokens(wsAdmin2Actor);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      id: rw.id,
      name: 'OpenCode 读写全局令牌',
      issuedBy: '主管理员',
      issuedByLogin: 'root-ws',
      revokedAt: null,
      allowComments: true,
      scope: 'read_write',
    });
    expect(list[1]).toMatchObject({
      id: ro.id,
      name: '巡检只读全局令牌',
      issuedBy: '全局管理员二',
      issuedByLogin: 'ws-admin-2',
      revokedAt: null,
      allowComments: false,
      scope: 'read_only',
    });
    expect(JSON.stringify(list)).not.toMatch(new RegExp(`${ro.secret}|${rw.secret}|digest`));

    // Revoking unknown ID returns not_found
    await expect(revokeWorkspaceToken(wsAdmin2Actor, randomUUID())).rejects.toMatchObject({ code: 'not_found' });

    // Revoke ro token -> authenticateTbToken rejects with unauthenticated
    await revokeWorkspaceToken(wsAdmin2Actor, ro.id);
    const listAfterRevoke = await listWorkspaceTokens(rootActor);
    expect(listAfterRevoke.find((t) => t.id === ro.id)?.revokedAt).toBeInstanceOf(Date);
    expect(await authenticateWorkspaceToken(ro.secret)).toBeNull();
    await expect(authenticateTbToken(ro.secret)).rejects.toMatchObject({ code: 'unauthenticated' });

    // Expired token also rejects with unauthenticated
    await db.query(
      `update workspace_tokens
       set created_at = clock_timestamp() - interval '2 days',
           expires_at = clock_timestamp() - interval '1 second'
       where id = $1`,
      [rw.id],
    );
    expect(await authenticateWorkspaceToken(rw.secret)).toBeNull();
    await expect(authenticateTbToken(rw.secret)).rejects.toMatchObject({ code: 'unauthenticated' });

    await assertDatabaseInvariants();
  });

  it('authenticates_workspace_token_for_tb_and_rejects_on_v1_api', async () => {
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const wsToken = await issueWorkspaceToken(wsAdmin2Actor, {
      name: '全局验证令牌',
      expiresAt,
      scope: 'read_write',
      allowComments: true,
    });

    const tbAuth = await authenticateTbToken(wsToken.secret);
    expect(tbAuth).toEqual({
      kind: 'workspace',
      tokenId: wsToken.id,
      scope: 'read_write',
      allowComments: true,
      issuerUserId: wsAdmin2Id,
      issuerLogin: 'ws-admin-2',
    });

    // Frozen /api/v1/* authentication must ignore workspace_tokens
    expect(await authenticateToken(wsToken.secret)).toBeNull();
    await expect(
      requireBearer(
        new Request('https://tb.lan/api/v1/projects', {
          headers: { Authorization: `Bearer ${wsToken.secret}` },
        }),
      ),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(
      requireBearer(
        new Request('https://tb.lan/api/v1/projects', {
          headers: { Authorization: `Bearer ${wsToken.secret}` },
        }),
      ),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('allows_global_token_access_across_all_projects_and_enforces_live_tx_locks', async () => {
    const projectA = await createProject(rootActor, {
      code: 'ALPH',
      name: '项目Alpha',
      adminUserId: rootUserId,
    });
    await addProjectMember(rootActor, projectA.id, 'ws-admin-2');
    const projectB = await createProject(rootActor, {
      code: 'BETA',
      name: '项目Beta',
      adminUserId: rootUserId,
    });
    const projectArchived = await createProject(rootActor, {
      code: 'ARCH',
      name: '归档项目',
      adminUserId: rootUserId,
    });
    await setProjectArchived(rootActor, projectArchived.id, true);

    const sharedTemplate = await saveWorkflowTemplate(rootActor, projectA.id, {
      name: '共享全局模板',
      shared: true,
    });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const roToken = await issueWorkspaceToken(wsAdmin2Actor, {
      name: '只读全局',
      expiresAt,
      scope: 'read_only',
    });
    const rwToken = await issueWorkspaceToken(wsAdmin2Actor, {
      name: '读写全局',
      expiresAt,
      scope: 'read_write',
    });

    // Without remote workspace context, wsAdmin2 cannot see projectB
    expect((await listVisibleProjects(wsAdmin2Actor)).map((p) => p.code)).toEqual(['ALPH']);
    await expect(requireProject(wsAdmin2Actor, projectB.id, 'read')).rejects.toMatchObject({ code: 'not_found' });

    // 1. Global read_only token sees all projects & can inspect admin metadata on unjoined projectB, but cannot write
    await withTbRemoteTxContext(
      { kind: 'workspace', tokenId: roToken.id, scope: 'read_only', issuerUserId: wsAdmin2Id },
      async () => {
        const activeProjects = await listVisibleProjects(wsAdmin2Actor);
        expect(activeProjects.map((p) => p.code)).toEqual(['ALPH', 'BETA']);

        const allProjects = await listVisibleProjects(wsAdmin2Actor, { includeArchived: true });
        expect(allProjects.map((p) => p.code)).toEqual(['ALPH', 'BETA', 'ARCH']);

        await expect(requireProject(wsAdmin2Actor, projectB.id, 'admin')).resolves.toBeUndefined();
        await expect(requireProject(wsAdmin2Actor, randomUUID(), 'read')).rejects.toMatchObject({ code: 'not_found' });
        await expect(listTokens(wsAdmin2Actor, projectB.id)).resolves.toEqual([]);
        await expect(listWorkflowTemplates(wsAdmin2Actor, projectB.id)).resolves.toEqual(
          expect.arrayContaining([expect.objectContaining({ id: sharedTemplate.id })]),
        );

        await expect(
          createItem(wsAdmin2Actor, projectB.id, { scope: { kind: 'backlog' }, title: '只读令牌禁止建单' }),
        ).rejects.toMatchObject({ code: 'forbidden' });

        await expect(
          updateWorkflowTemplate(wsAdmin2Actor, sharedTemplate.id, { name: '只读禁止改共享模板' }),
        ).rejects.toMatchObject({ code: 'forbidden' });

        await expect(
          createProject(wsAdmin2Actor, { code: 'FAIL', name: '只读禁止建项目', adminUserId: wsAdmin2Id }),
        ).rejects.toMatchObject({ code: 'forbidden' });
      },
    );

    // 2. Global read_write token can create items in unjoined projectB & create new projects
    await withTbRemoteTxContext(
      { kind: 'workspace', tokenId: rwToken.id, scope: 'read_write', issuerUserId: wsAdmin2Id },
      async () => {
        const createdItem = await createItem(wsAdmin2Actor, projectB.id, {
          scope: { kind: 'backlog' },
          title: '全局读写跨项目创建任务',
        });
        expect(createdItem.projectId).toBe(projectB.id);

        const createdProject = await createProject(wsAdmin2Actor, {
          code: 'GLOB',
          name: '全局新建项目',
          adminUserId: rootUserId,
        });
        expect(createdProject.code).toBe('GLOB');

        const updatedTemplate = await updateWorkflowTemplate(wsAdmin2Actor, sharedTemplate.id, {
          name: '全局读写更新共享模板',
        });
        expect(updatedTemplate.name).toBe('全局读写更新共享模板');
      },
    );

    // 3. Revoking workspace_admin or disabling issuer immediately invalidates auth & in-tx writes
    await setWorkspaceAdmin(rootActor, wsAdmin2Id, false);
    await expect(authenticateTbToken(rwToken.secret)).rejects.toMatchObject({ code: 'forbidden' });
    await withTbRemoteTxContext(
      { kind: 'workspace', tokenId: rwToken.id, scope: 'read_write', issuerUserId: wsAdmin2Id },
      async () => {
        await expect(
          createItem(wsAdmin2Actor, projectB.id, { scope: { kind: 'backlog' }, title: '撤权后禁止建单' }),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(
          updateWorkflowTemplate(wsAdmin2Actor, sharedTemplate.id, { name: '撤权后禁止改模板' }),
        ).rejects.toMatchObject({ code: 'forbidden' });
      },
    );

    await setWorkspaceAdmin(rootActor, wsAdmin2Id, true);
    expect((await authenticateTbToken(rwToken.secret)).kind).toBe('workspace');

    await disableAccount(rootActor, wsAdmin2Id);
    await expect(authenticateTbToken(rwToken.secret)).rejects.toMatchObject({ code: 'forbidden' });
    await withTbRemoteTxContext(
      { kind: 'workspace', tokenId: rwToken.id, scope: 'read_write', issuerUserId: wsAdmin2Id },
      async () => {
        await expect(
          createItem(wsAdmin2Actor, projectB.id, { scope: { kind: 'backlog' }, title: '停用后禁止建单' }),
        ).rejects.toMatchObject({ code: 'forbidden' });
      },
    );

    // Concurrent revocation while write transaction waits on project row lock
    const rootRw = await issueWorkspaceToken(rootActor, {
      name: '并发测试全局令牌',
      expiresAt,
      scope: 'read_write',
    });
    let concurrentWrite!: Promise<unknown>;
    await transaction(async (lockClient) => {
      await lockClient.query('select id from projects where id = $1 for update', [projectB.id]);
      await lockClient.query('update workspace_tokens set revoked_at = clock_timestamp() where id = $1', [rootRw.id]);
      concurrentWrite = withTbRemoteTxContext(
        { kind: 'workspace', tokenId: rootRw.id, scope: 'read_write', issuerUserId: rootUserId },
        () => createItem(rootActor, projectB.id, { scope: { kind: 'backlog' }, title: '并发吊销不应落库' }),
      ).catch((err) => err);
      await new Promise((r) => setTimeout(r, 80));
    });
    const concurrentErr = await concurrentWrite;
    expect(concurrentErr).toMatchObject({ code: 'unauthenticated' });

    // 4. Legacy single-project token remains kind: 'project' and enforces strict project isolation
    const singleToken = await issueToken(rootActor, projectA.id, {
      name: '旧单项目令牌',
      expiresAt,
      scope: 'read_write',
    });
    const singleAuth = await authenticateTbToken(singleToken.secret);
    expect(singleAuth).toEqual({
      kind: 'project',
      tokenId: singleToken.id,
      projectId: projectA.id,
      scope: 'read_write',
      allowComments: false,
      issuerUserId: rootUserId,
      issuerLogin: 'root-ws',
    });

    await withTbRemoteTxContext(
      { kind: 'project', tokenId: singleToken.id, projectId: projectA.id, issuerUserId: rootUserId },
      async () => {
        const okItem = await createItem(rootActor, projectA.id, {
          scope: { kind: 'backlog' },
          title: '单项目允许写本项目',
        });
        expect(okItem.projectId).toBe(projectA.id);

        // Compatible with lockWorkspace -> lockProject flows such as addProjectMember
        await expect(addProjectMember(rootActor, projectA.id, 'plain-member')).resolves.toBeUndefined();

        // Cross-project write blocked
        await expect(
          createItem(rootActor, projectB.id, { scope: { kind: 'backlog' }, title: '单项目禁止写其他项目' }),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(addProjectMember(rootActor, projectB.id, 'plain-member')).rejects.toMatchObject({
          code: 'forbidden',
        });
      },
    );

    await assertDatabaseInvariants();
  });
});
