import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  bootstrapAdmin,
  createAccount,
  disableAccount,
  setProjectMembership,
  supplementProjectAdmin,
  updateWorkspaceProjectAdmin,
} from '@/server/accounts/admin';
import { changePassword, login, requireBusinessActor } from '@/server/accounts/auth';
import { authenticateToken, issueToken, revokeToken } from '@/server/integrations/tokens';
import { createProject, getProject } from '@/server/projects/access';
import { saveProjectItemTemplate } from '@/server/projects/item-templates';
import {
  deleteProject,
  getProjectDeletionSummary,
  setProjectArchived,
  updateProjectProfile,
} from '@/server/projects/lifecycle';
import { createItem, listScopeItems } from '@/server/work-items/commands';
import { createComment, listItemComments } from '@/server/work-items/comments';
import { saveRequiredBuiltinFields } from '@/server/work-items/custom-fields';
import { saveStatus } from '@/server/work-items/settings';
import { DomainError, type Actor, type ErrorCode, type Id } from '@/shared/contracts';
import { assertDatabaseInvariants } from '../support/db-invariants';
import { withTestDatabase } from '../support/setup-db';

const PASSWORD = 'Matrix-integration-password-2026!';

const ACTOR_KEYS = [
  'workspaceAdmin',
  'projectAdmin',
  'projectMember',
  'exitedMember',
  'disabledUser',
  'foreignUser',
  'readOnlyToken',
  'commentToken',
] as const;
type ActorKey = (typeof ACTOR_KEYS)[number];

const PROJECT_KEYS = ['activeProject', 'archivedProject', 'foreignProject'] as const;
type ProjectKey = (typeof PROJECT_KEYS)[number];

type Outcome = 'ok' | ErrorCode;
type MatrixExpectation = Record<ProjectKey, Record<ActorKey, Outcome>>;

type SeededProjectContext = {
  id: Id;
  code: string;
  itemId: Id;
  revocableTokenId: Id;
};

type MatrixFixture = {
  actors: Record<ActorKey, Actor>;
  userIds: {
    workspaceAdmin: Id;
    projectAdmin: Id;
    projectMember: Id;
    exitedMember: Id;
    disabledUser: Id;
    foreignUser: Id;
  };
  projects: Record<ProjectKey, SeededProjectContext>;
  archivedTokens: {
    readOnlyToken: Actor;
    commentToken: Actor;
  };
};

async function createReadyUser(rootActor: Actor, loginName: string, displayName: string) {
  const { userId, credential } = await createAccount(rootActor, { login: loginName, displayName });
  const temp = await login(loginName, credential);
  const session = await changePassword(temp.secret, PASSWORD);
  const actor = await requireBusinessActor(session.secret);
  return { userId, actor };
}

async function seedMatrixFixture(): Promise<MatrixFixture> {
  await bootstrapAdmin({ login: 'matrix_ws_admin', displayName: '矩阵工作区管理员', password: PASSWORD });
  const wsSession = await login('matrix_ws_admin', PASSWORD);
  const workspaceAdmin = await requireBusinessActor(wsSession.secret);

  const projectAdmin = await createReadyUser(workspaceAdmin, 'matrix_proj_admin', '矩阵项目管理员');
  const projectMember = await createReadyUser(workspaceAdmin, 'matrix_proj_member', '矩阵项目成员');
  const exitedMember = await createReadyUser(workspaceAdmin, 'matrix_exited', '矩阵已退出成员');
  const disabledUser = await createReadyUser(workspaceAdmin, 'matrix_disabled', '矩阵已停用用户');
  const foreignUser = await createReadyUser(workspaceAdmin, 'matrix_foreign', '矩阵跨项目用户');

  const active = await createProject(workspaceAdmin, {
    code: 'ACTM',
    name: '矩阵活跃项目',
    adminUserId: projectAdmin.userId,
  });
  await setProjectMembership(projectAdmin.actor, active.id, projectMember.userId, 'member');
  await setProjectMembership(projectAdmin.actor, active.id, exitedMember.userId, 'member');
  await setProjectMembership(projectAdmin.actor, active.id, exitedMember.userId, null);
  await setProjectMembership(projectAdmin.actor, active.id, disabledUser.userId, 'member');

  const activeItem = await createItem(projectAdmin.actor, active.id, {
    title: '活跃项目基准工作项',
    scope: { kind: 'backlog' },
  });
  await createComment(projectAdmin.actor, active.id, activeItem.id, { body: '活跃项目基准评论' });

  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  const activeReadOnlyIssued = await issueToken(projectAdmin.actor, active.id, {
    name: '活跃只读令牌',
    expiresAt,
    allowComments: false,
  });
  const activeCommentIssued = await issueToken(projectAdmin.actor, active.id, {
    name: '活跃评论令牌',
    expiresAt,
    allowComments: true,
  });
  const activeRevocableIssued = await issueToken(projectAdmin.actor, active.id, {
    name: '活跃待撤销令牌',
    expiresAt,
    allowComments: false,
  });

  const archived = await createProject(workspaceAdmin, {
    code: 'ARCM',
    name: '矩阵归档项目',
    adminUserId: projectAdmin.userId,
  });
  await setProjectMembership(projectAdmin.actor, archived.id, projectMember.userId, 'member');
  await setProjectMembership(projectAdmin.actor, archived.id, exitedMember.userId, 'member');
  await setProjectMembership(projectAdmin.actor, archived.id, exitedMember.userId, null);
  await setProjectMembership(projectAdmin.actor, archived.id, disabledUser.userId, 'member');

  const archivedItem = await createItem(projectAdmin.actor, archived.id, {
    title: '归档项目基准工作项',
    scope: { kind: 'backlog' },
  });
  await createComment(projectAdmin.actor, archived.id, archivedItem.id, { body: '归档项目基准评论' });

  const archivedReadOnlyIssued = await issueToken(projectAdmin.actor, archived.id, {
    name: '归档只读令牌',
    expiresAt,
    allowComments: false,
  });
  const archivedCommentIssued = await issueToken(projectAdmin.actor, archived.id, {
    name: '归档评论令牌',
    expiresAt,
    allowComments: true,
  });
  const archivedRevocableIssued = await issueToken(projectAdmin.actor, archived.id, {
    name: '归档待撤销令牌',
    expiresAt,
    allowComments: false,
  });
  await setProjectArchived(projectAdmin.actor, archived.id, true);

  const foreign = await createProject(workspaceAdmin, {
    code: 'FORM',
    name: '矩阵外部项目',
    adminUserId: foreignUser.userId,
  });
  const foreignItem = await createItem(foreignUser.actor, foreign.id, {
    title: '外部项目基准工作项',
    scope: { kind: 'backlog' },
  });
  await createComment(foreignUser.actor, foreign.id, foreignItem.id, { body: '外部项目基准评论' });
  const foreignRevocableIssued = await issueToken(foreignUser.actor, foreign.id, {
    name: '外部待撤销令牌',
    expiresAt,
    allowComments: false,
  });

  await disableAccount(workspaceAdmin, disabledUser.userId);

  const readOnlyToken = await authenticateToken(activeReadOnlyIssued.secret);
  const commentToken = await authenticateToken(activeCommentIssued.secret);
  const archivedReadOnlyToken = await authenticateToken(archivedReadOnlyIssued.secret);
  const archivedCommentToken = await authenticateToken(archivedCommentIssued.secret);

  if (!readOnlyToken || !commentToken || !archivedReadOnlyToken || !archivedCommentToken) {
    throw new Error('测试夹具初始化令牌认证失败');
  }

  return {
    actors: {
      workspaceAdmin,
      projectAdmin: projectAdmin.actor,
      projectMember: projectMember.actor,
      exitedMember: exitedMember.actor,
      disabledUser: disabledUser.actor,
      foreignUser: foreignUser.actor,
      readOnlyToken,
      commentToken,
    },
    userIds: {
      workspaceAdmin: workspaceAdmin.userId,
      projectAdmin: projectAdmin.userId,
      projectMember: projectMember.userId,
      exitedMember: exitedMember.userId,
      disabledUser: disabledUser.userId,
      foreignUser: foreignUser.userId,
    },
    projects: {
      activeProject: {
        id: active.id,
        code: active.code,
        itemId: activeItem.id,
        revocableTokenId: activeRevocableIssued.id,
      },
      archivedProject: {
        id: archived.id,
        code: archived.code,
        itemId: archivedItem.id,
        revocableTokenId: archivedRevocableIssued.id,
      },
      foreignProject: {
        id: foreign.id,
        code: foreign.code,
        itemId: foreignItem.id,
        revocableTokenId: foreignRevocableIssued.id,
      },
    },
    archivedTokens: {
      readOnlyToken: archivedReadOnlyToken,
      commentToken: archivedCommentToken,
    },
  };
}

async function assertOutcome<T>(label: string, run: () => Promise<T>, expected: Outcome): Promise<T | undefined> {
  if (expected === 'ok') {
    return await run();
  }
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught, `${label} 应抛出 DomainError(${expected})`).toBeInstanceOf(DomainError);
  expect((caught as DomainError).code, `${label} 返回错误码不匹配`).toBe(expected);
  return undefined;
}

async function runCartesianMatrix(
  operationName: string,
  fixture: MatrixFixture,
  expectations: MatrixExpectation,
  invoke: (actor: Actor, project: SeededProjectContext, actorKey: ActorKey, projectKey: ProjectKey) => Promise<unknown>,
): Promise<void> {
  for (const projectKey of PROJECT_KEYS) {
    const project = fixture.projects[projectKey];
    for (const actorKey of ACTOR_KEYS) {
      const actor = fixture.actors[actorKey];
      const expected = expectations[projectKey][actorKey];
      await assertOutcome(
        `${operationName}[${projectKey} × ${actorKey}]`,
        () => invoke(actor, project, actorKey, projectKey),
        expected,
      );
    }
  }
}

describe('真实 DB 8 身份 × 3 项目态权限笛卡尔矩阵', () => {
  let release: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    release = await withTestDatabase();
  });

  afterEach(async () => {
    await release?.();
    release = undefined;
  });

  test('workspace-admin 权限档位：createProject 与 updateWorkspaceProjectAdmin', async () => {
    const fixture = await seedMatrixFixture();

    const createProjectExpectations: Record<ActorKey, Outcome> = {
      workspaceAdmin: 'ok',
      projectAdmin: 'forbidden',
      projectMember: 'forbidden',
      exitedMember: 'forbidden',
      disabledUser: 'forbidden',
      foreignUser: 'forbidden',
      readOnlyToken: 'forbidden',
      commentToken: 'forbidden',
    };

    for (const [index, actorKey] of ACTOR_KEYS.entries()) {
      await assertOutcome(
        `createProject[${actorKey}]`,
        () =>
          createProject(fixture.actors[actorKey], {
            code: `NEW${index}`,
            name: `新建矩阵项目 ${actorKey}`,
            adminUserId: fixture.userIds.projectAdmin,
          }),
        createProjectExpectations[actorKey],
      );
    }

    const extraAdmin = await createReadyUser(fixture.actors.workspaceAdmin, 'matrix_extra_admin', '矩阵补位管理员');
    for (const projectKey of PROJECT_KEYS) {
      await supplementProjectAdmin(fixture.actors.workspaceAdmin, fixture.projects[projectKey].id, extraAdmin.userId);
    }

    const updateAdminExpectations: MatrixExpectation = {
      activeProject: {
        workspaceAdmin: 'ok',
        projectAdmin: 'forbidden',
        projectMember: 'forbidden',
        exitedMember: 'forbidden',
        disabledUser: 'forbidden',
        foreignUser: 'forbidden',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      archivedProject: {
        workspaceAdmin: 'ok',
        projectAdmin: 'forbidden',
        projectMember: 'forbidden',
        exitedMember: 'forbidden',
        disabledUser: 'forbidden',
        foreignUser: 'forbidden',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      foreignProject: {
        workspaceAdmin: 'ok',
        projectAdmin: 'forbidden',
        projectMember: 'forbidden',
        exitedMember: 'forbidden',
        disabledUser: 'forbidden',
        foreignUser: 'forbidden',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
    };

    await runCartesianMatrix('updateWorkspaceProjectAdmin', fixture, updateAdminExpectations, (actor, project) =>
      updateWorkspaceProjectAdmin(actor, project.id, extraAdmin.userId, 'member'),
    );

    // 活跃项目最后一位管理员不可降级或移除；已归档项目允许移除最后一位管理员
    await assertOutcome(
      'updateWorkspaceProjectAdmin[activeProject sole admin conflict]',
      () =>
        updateWorkspaceProjectAdmin(
          fixture.actors.workspaceAdmin,
          fixture.projects.activeProject.id,
          fixture.userIds.projectAdmin,
          null,
        ),
      'conflict',
    );
    await assertOutcome(
      'updateWorkspaceProjectAdmin[archivedProject sole admin allow]',
      () =>
        updateWorkspaceProjectAdmin(
          fixture.actors.workspaceAdmin,
          fixture.projects.archivedProject.id,
          fixture.userIds.projectAdmin,
          null,
        ),
      'ok',
    );

    await assertDatabaseInvariants();
  });

  test('project-read 权限档位：getProject / listScopeItems / listItemComments（含 allowComments 开关）', async () => {
    const fixture = await seedMatrixFixture();

    const baseReadExpectations: MatrixExpectation = {
      activeProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'ok',
        projectMember: 'ok',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'ok',
        commentToken: 'ok',
      },
      archivedProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'ok',
        projectMember: 'ok',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
      foreignProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'not_found',
        projectMember: 'not_found',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'ok',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
    };

    await runCartesianMatrix('getProject', fixture, baseReadExpectations, (actor, project) =>
      getProject(actor, project.id),
    );
    await runCartesianMatrix('listScopeItems', fixture, baseReadExpectations, (actor, project) =>
      listScopeItems(actor, project.id, { kind: 'backlog' }),
    );

    const commentsExpectations: MatrixExpectation = {
      activeProject: {
        ...baseReadExpectations.activeProject,
        readOnlyToken: 'forbidden',
      },
      archivedProject: baseReadExpectations.archivedProject,
      foreignProject: baseReadExpectations.foreignProject,
    };

    await runCartesianMatrix('listItemComments', fixture, commentsExpectations, (actor, project) =>
      listItemComments(actor, project.id, project.itemId),
    );

    // 验证归档项目自身签发的只读令牌与评论令牌同样受 allowComments 开关约束
    const archivedProject = fixture.projects.archivedProject;
    await assertOutcome(
      'getProject[archivedProject × archivedReadOnlyToken]',
      () => getProject(fixture.archivedTokens.readOnlyToken, archivedProject.id),
      'ok',
    );
    await assertOutcome(
      'listScopeItems[archivedProject × archivedReadOnlyToken]',
      () => listScopeItems(fixture.archivedTokens.readOnlyToken, archivedProject.id, { kind: 'backlog' }),
      'ok',
    );
    await assertOutcome(
      'listItemComments[archivedProject × archivedReadOnlyToken]',
      () => listItemComments(fixture.archivedTokens.readOnlyToken, archivedProject.id, archivedProject.itemId),
      'forbidden',
    );
    await assertOutcome(
      'listItemComments[archivedProject × archivedCommentToken]',
      () => listItemComments(fixture.archivedTokens.commentToken, archivedProject.id, archivedProject.itemId),
      'ok',
    );

    await assertDatabaseInvariants();
  });

  test('project-write 权限档位：createItem 与 createComment', async () => {
    const fixture = await seedMatrixFixture();

    const createItemExpectations: MatrixExpectation = {
      activeProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'ok',
        projectMember: 'ok',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      archivedProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'conflict',
        projectMember: 'conflict',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
      foreignProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'not_found',
        projectMember: 'not_found',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'ok',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
    };

    await runCartesianMatrix('createItem', fixture, createItemExpectations, (actor, project, actorKey) =>
      createItem(actor, project.id, { title: `矩阵写入-${actorKey}`, scope: { kind: 'backlog' } }),
    );

    const createCommentExpectations: MatrixExpectation = {
      activeProject: createItemExpectations.activeProject,
      archivedProject: {
        ...createItemExpectations.archivedProject,
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      foreignProject: {
        ...createItemExpectations.foreignProject,
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
    };

    await runCartesianMatrix('createComment', fixture, createCommentExpectations, (actor, project, actorKey) =>
      createComment(actor, project.id, project.itemId, { body: `矩阵评论-${actorKey}` }),
    );

    const archivedProject = fixture.projects.archivedProject;
    await assertOutcome(
      'createItem[archivedProject × archivedCommentToken]',
      () =>
        createItem(fixture.archivedTokens.commentToken, archivedProject.id, {
          title: '禁写',
          scope: { kind: 'backlog' },
        }),
      'forbidden',
    );
    await assertOutcome(
      'createComment[archivedProject × archivedCommentToken]',
      () =>
        createComment(fixture.archivedTokens.commentToken, archivedProject.id, archivedProject.itemId, {
          body: '禁评',
        }),
      'forbidden',
    );

    await assertDatabaseInvariants();
  });

  test('project-admin（归档拒写）权限档位：saveStatus / issueToken / saveProjectItemTemplate / saveRequiredBuiltinFields', async () => {
    const fixture = await seedMatrixFixture();

    const projectAdminWriteExpectations: MatrixExpectation = {
      activeProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'ok',
        projectMember: 'forbidden',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      archivedProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'conflict',
        projectMember: 'forbidden',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
      foreignProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'not_found',
        projectMember: 'not_found',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'ok',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
    };

    await runCartesianMatrix('saveStatus', fixture, projectAdminWriteExpectations, (actor, project, actorKey) =>
      saveStatus(actor, project.id, { name: `矩阵状态-${project.code}-${actorKey}`, category: 'started' }),
    );

    const issueTokenExpectations: MatrixExpectation = {
      activeProject: projectAdminWriteExpectations.activeProject,
      archivedProject: {
        ...projectAdminWriteExpectations.archivedProject,
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      foreignProject: {
        ...projectAdminWriteExpectations.foreignProject,
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
    };
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();

    await runCartesianMatrix('issueToken', fixture, issueTokenExpectations, (actor, project, actorKey) =>
      issueToken(actor, project.id, { name: `矩阵令牌-${actorKey}`, expiresAt }),
    );

    await runCartesianMatrix(
      'saveProjectItemTemplate',
      fixture,
      projectAdminWriteExpectations,
      (actor, project, actorKey) =>
        saveProjectItemTemplate(actor, project.id, 'task', `## 矩阵模板-${project.code}-${actorKey}`),
    );

    await runCartesianMatrix('saveRequiredBuiltinFields', fixture, projectAdminWriteExpectations, (actor, project) =>
      saveRequiredBuiltinFields(actor, project.id, ['assignee']),
    );

    const archivedProject = fixture.projects.archivedProject;
    await assertOutcome(
      'saveStatus[archivedProject × archivedReadOnlyToken]',
      () =>
        saveStatus(fixture.archivedTokens.readOnlyToken, archivedProject.id, {
          name: '令牌禁建状态',
          category: 'started',
        }),
      'forbidden',
    );
    await assertOutcome(
      'saveProjectItemTemplate[archivedProject × archivedCommentToken]',
      () => saveProjectItemTemplate(fixture.archivedTokens.commentToken, archivedProject.id, 'task', '令牌禁写模板'),
      'forbidden',
    );

    await assertDatabaseInvariants();
  });

  test('project-admin（归档允许）权限档位：revokeToken', async () => {
    const fixture = await seedMatrixFixture();

    const revokeTokenExpectations: MatrixExpectation = {
      activeProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'ok',
        projectMember: 'forbidden',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      archivedProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'ok',
        projectMember: 'forbidden',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
      foreignProject: {
        workspaceAdmin: 'not_found',
        projectAdmin: 'not_found',
        projectMember: 'not_found',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'ok',
        readOnlyToken: 'not_found',
        commentToken: 'not_found',
      },
    };

    await runCartesianMatrix('revokeToken', fixture, revokeTokenExpectations, (actor, project) =>
      revokeToken(actor, project.id, project.revocableTokenId),
    );

    await assertOutcome(
      'revokeToken[archivedProject × archivedCommentToken]',
      () =>
        revokeToken(
          fixture.archivedTokens.commentToken,
          fixture.projects.archivedProject.id,
          fixture.projects.archivedProject.revocableTokenId,
        ),
      'forbidden',
    );

    await assertDatabaseInvariants();
  });

  test('project-or-workspace-admin 与生命周期档位：updateProjectProfile / setProjectArchived / deleteProject', async () => {
    const fixture = await seedMatrixFixture();

    const updateProfileExpectations: MatrixExpectation = {
      activeProject: {
        workspaceAdmin: 'ok',
        projectAdmin: 'ok',
        projectMember: 'forbidden',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      archivedProject: {
        workspaceAdmin: 'conflict',
        projectAdmin: 'conflict',
        projectMember: 'forbidden',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'not_found',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
      foreignProject: {
        workspaceAdmin: 'ok',
        projectAdmin: 'not_found',
        projectMember: 'not_found',
        exitedMember: 'not_found',
        disabledUser: 'not_found',
        foreignUser: 'ok',
        readOnlyToken: 'forbidden',
        commentToken: 'forbidden',
      },
    };

    await runCartesianMatrix('updateProjectProfile', fixture, updateProfileExpectations, (actor, project, actorKey) =>
      updateProjectProfile(actor, project.id, { name: `改名-${project.code}-${actorKey}` }),
    );

    const setArchivedExpectations: MatrixExpectation = {
      activeProject: updateProfileExpectations.activeProject,
      archivedProject: {
        ...updateProfileExpectations.archivedProject,
        workspaceAdmin: 'ok',
        projectAdmin: 'ok',
      },
      foreignProject: updateProfileExpectations.foreignProject,
    };

    await runCartesianMatrix(
      'setProjectArchived',
      fixture,
      setArchivedExpectations,
      async (actor, project, _actorKey, projectKey) => {
        const initiallyArchived = projectKey === 'archivedProject';
        const result = await setProjectArchived(actor, project.id, !initiallyArchived);
        // 放行身份验证后立即还原归档状态，保证其余角色面对相同的项目基线态
        await setProjectArchived(fixture.actors.workspaceAdmin, project.id, initiallyArchived);
        return result;
      },
    );

    // 物理删除（getProjectDeletionSummary / deleteProject）在领域层严格限定仅 workspace-admin 可调用
    const rejectedDeleteActors: ActorKey[] = ACTOR_KEYS.filter((key) => key !== 'workspaceAdmin');
    for (const projectKey of PROJECT_KEYS) {
      const project = fixture.projects[projectKey];
      for (const actorKey of rejectedDeleteActors) {
        await assertOutcome(
          `getProjectDeletionSummary[${projectKey} × ${actorKey}]`,
          () => getProjectDeletionSummary(fixture.actors[actorKey], project.id),
          'forbidden',
        );
        await assertOutcome(
          `deleteProject[${projectKey} × ${actorKey}]`,
          () => deleteProject(fixture.actors[actorKey], project.id, project.code),
          'forbidden',
        );
      }
    }

    // 为 workspaceAdmin 构建活跃态、已归档态、外部项目三类可物理删除目标，保留原夹具以供全局不变量巡检
    const disposableActive = await createProject(fixture.actors.workspaceAdmin, {
      code: 'DELA',
      name: '待删活跃项目',
      adminUserId: fixture.userIds.projectAdmin,
    });
    const disposableArchived = await createProject(fixture.actors.workspaceAdmin, {
      code: 'DELR',
      name: '待删归档项目',
      adminUserId: fixture.userIds.projectAdmin,
    });
    await setProjectArchived(fixture.actors.workspaceAdmin, disposableArchived.id, true);
    const disposableForeign = await createProject(fixture.actors.workspaceAdmin, {
      code: 'DELF',
      name: '待删外部项目',
      adminUserId: fixture.userIds.foreignUser,
    });

    for (const target of [disposableActive, disposableArchived, disposableForeign]) {
      const summary = await assertOutcome(
        `getProjectDeletionSummary[${target.code} × workspaceAdmin]`,
        () => getProjectDeletionSummary(fixture.actors.workspaceAdmin, target.id),
        'ok',
      );
      expect(summary?.project.id).toBe(target.id);
      const deleted = await assertOutcome(
        `deleteProject[${target.code} × workspaceAdmin]`,
        () => deleteProject(fixture.actors.workspaceAdmin, target.id, target.code),
        'ok',
      );
      expect(deleted?.code).toBe(target.code);
    }

    await assertDatabaseInvariants();
  });
});
