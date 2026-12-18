import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { seedReadProjects } from '../support/fixtures';
import { createAccount, disableAccount } from '../../src/server/accounts/admin';
import { hashPassword } from '../../src/server/accounts/passwords';
import { createProject } from '../../src/server/projects/access';
import { db } from '../../src/server/db';
import { runTb } from '../../scripts/tb';

async function invokeTb(args: string[], stdinValue = '') {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTb([...args, '--target', 'test', '--json'], {
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    stdinText: async () => stdinValue,
    closeDbOnExit: false,
  });
  const payload = out.length > 0 ? JSON.parse(out.join('\n')) : null;
  return { code, payload, stderr: err.join('\n') };
}

describe('tb settings commands across all 8 project settings panels', () => {
  let clean: () => Promise<void>;
  let projectCode: string;
  let adminActor: Awaited<ReturnType<typeof seedReadProjects>>['actor'];

  beforeAll(async () => {
    clean = await withTestDatabase();
    const seeded = await seedReadProjects();
    adminActor = seeded.actor;
    projectCode = seeded.one.project.code;
  });

  afterAll(async () => {
    await clean?.();
  });

  it('covers_show_iterations_rollover_statuses_members_workflow_fields_templates_and_tokens', async () => {
    const showRes = await invokeTb(['settings', 'show', '--project', projectCode]);
    expect(showRes.code).toBe(0);
    expect(showRes.payload.data.project.code).toBe(projectCode);
    expect(Array.isArray(showRes.payload.data.statuses)).toBe(true);

    // 1. Iterations + rollover
    const iterSaved = await invokeTb([
      'settings',
      'iterations',
      'save',
      '--project',
      projectCode,
      '--name',
      'Sprint-CLI',
      '--start-date',
      '2026-12-01',
      '--end-date',
      '2026-12-14',
    ]);
    expect(iterSaved.code).toBe(0);
    const iterId = iterSaved.payload.data.iteration.id as string;

    const itemInIter = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'Sprint-CLI',
      '--title',
      '待结转任务',
    ]);
    expect(itemInIter.code).toBe(0);
    const itemInIterKey = itemInIter.payload.data.key as string;

    const itemInIter2 = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'Sprint-CLI',
      '--title',
      '待结转任务2',
    ]);
    expect(itemInIter2.code).toBe(0);

    const rolloverDry = await invokeTb([
      'settings',
      'iterations',
      'rollover',
      '--project',
      projectCode,
      '--from',
      'Sprint-CLI',
      '--to',
      'backlog',
      '--item-ids',
      itemInIterKey,
      '--archive-source',
      '--dry-run',
    ]);
    expect(rolloverDry.code).toBe(0);
    expect(rolloverDry.payload.dryRun).toBe(true);
    expect(rolloverDry.payload.data.candidates.length).toBe(2);
    expect(rolloverDry.payload.data.selectedCount).toBe(1);
    expect(rolloverDry.payload.data.selectedItems).toHaveLength(1);
    expect(rolloverDry.payload.data.selectedItems[0].id).toBe(itemInIter.payload.data.item.id);
    expect(rolloverDry.payload.data.target).toEqual({ kind: 'backlog' });
    expect(rolloverDry.payload.data.archiveSource).toBe(true);

    const rolloverSelfDry = await invokeTb([
      'settings',
      'iterations',
      'rollover',
      '--project',
      projectCode,
      '--from',
      'Sprint-CLI',
      '--to',
      'Sprint-CLI',
      '--dry-run',
    ]);
    expect(rolloverSelfDry.code).toBe(1);
    expect(rolloverSelfDry.payload.error.code).toBe('INVALID_INPUT');

    const rolloverReal = await invokeTb([
      'settings',
      'iterations',
      'rollover',
      '--project',
      projectCode,
      '--from',
      'Sprint-CLI',
      '--to-new-name',
      'Sprint-CLI-Next',
      '--to-new-start-date',
      '2026-12-15',
      '--to-new-end-date',
      '2026-12-28',
      '--archive-source',
    ]);
    expect(rolloverReal.code).toBe(0);
    expect(rolloverReal.payload.data.sourceArchived).toBe(true);
    expect(rolloverReal.payload.data.createdIteration.name).toBe('Sprint-CLI-Next');

    const unarchivedIter = await invokeTb([
      'settings',
      'iterations',
      'unarchive',
      '--project',
      projectCode,
      '--id',
      iterId,
    ]);
    expect(unarchivedIter.code).toBe(0);

    // 2. Statuses
    const statusSaved = await invokeTb([
      'settings',
      'statuses',
      'save',
      '--project',
      projectCode,
      '--name',
      '待验收',
      '--category',
      'started',
      '--color',
      'amber',
      '--types',
      'task,requirement',
    ]);
    expect(statusSaved.code).toBe(0);
    const statusId = statusSaved.payload.data.status.id as string;

    for (const badTypes of ['', ',']) {
      const badStatusTypes = await invokeTb([
        'settings',
        'statuses',
        'save',
        '--project',
        projectCode,
        '--name',
        '非法类型状态',
        '--category',
        'started',
        '--types',
        badTypes,
      ]);
      expect(badStatusTypes.code).toBe(1);
      expect(badStatusTypes.payload.ok).toBe(false);
      expect(badStatusTypes.payload.error.code).toBe('INVALID_INPUT');
    }

    const statusDisabled = await invokeTb([
      'settings',
      'statuses',
      'disable',
      '--project',
      projectCode,
      '--id',
      statusId,
    ]);
    expect(statusDisabled.code).toBe(0);

    const statusEnabled = await invokeTb([
      'settings',
      'statuses',
      'enable',
      '--project',
      projectCode,
      '--id',
      statusId,
    ]);
    expect(statusEnabled.code).toBe(0);

    const statusList = await invokeTb(['settings', 'statuses', 'list', '--project', projectCode]);
    expect(statusList.code).toBe(0);
    const allIds = (statusList.payload.data.statuses as Array<{ id: string }>).map((s) => s.id);
    const reordered = await invokeTb([
      'settings',
      'statuses',
      'reorder',
      '--project',
      projectCode,
      '--order',
      [...allIds].reverse().join(','),
    ]);
    expect(reordered.code).toBe(0);

    // 3. Members & guardrails
    const createdAcc = await createAccount(adminActor, { login: 'dev_bob', displayName: 'Bob' });
    const pwHash = await hashPassword('BobPassword123!');
    await db.query('update accounts set password_hash=$2, temp_digest=null, temp_expires=null where id=$1', [
      createdAcc.userId,
      pwHash,
    ]);

    const memAdd = await invokeTb(['settings', 'members', 'add', '--project', projectCode, '--user', 'dev_bob']);
    expect(memAdd.code).toBe(0);
    const memPromote = await invokeTb([
      'settings',
      'members',
      'set-role',
      '--project',
      projectCode,
      '--user',
      'dev_bob',
      '--role',
      'admin',
    ]);
    expect(memPromote.code).toBe(0);
    const memRemove = await invokeTb(['settings', 'members', 'remove', '--project', projectCode, '--user', 'dev_bob']);
    expect(memRemove.code).toBe(0);

    const accs = await invokeTb(['accounts', 'list']);
    const adminLogin = (accs.payload.data.accounts as Array<{ id: string; login: string }>).find(
      (a) => a.id === adminActor.userId,
    )!.login;

    // Cannot remove last admin
    const removeLastAdmin = await invokeTb([
      'settings',
      'members',
      'remove',
      '--project',
      projectCode,
      '--user',
      adminLogin,
    ]);
    expect(removeLastAdmin.code).toBe(1);

    // Workspace admin can update non-member project profile directly without supplement-admin
    const otherProj = await createProject(adminActor, {
      code: 'OTHER',
      name: '他人项目',
      adminUserId: createdAcc.userId,
    });
    const otherUpdate = await invokeTb([
      'projects',
      'update',
      '--project',
      otherProj.code,
      '--description',
      '工作区管理员直接更新简介',
    ]);
    expect(otherUpdate.code).toBe(0);
    expect(otherUpdate.payload.data.project.description).toBe('工作区管理员直接更新简介');

    // Ambiguous display name on members add surfaces AMBIGUOUS instead of INVALID_INPUT
    await createAccount(adminActor, { login: 'dup_alice_1', displayName: '重名同学' });
    await createAccount(adminActor, { login: 'dup_alice_2', displayName: '重名同学' });
    const ambAdd = await invokeTb(['settings', 'members', 'add', '--project', projectCode, '--user', '重名同学']);
    expect(ambAdd.code).toBe(1);
    expect(ambAdd.payload.error.code).toBe('AMBIGUOUS');

    // Workspace admin supplement-admin for non-member project
    const supplement = await invokeTb([
      'settings',
      'members',
      'supplement-admin',
      '--project',
      otherProj.code,
      '--user',
      adminLogin,
    ]);
    expect(supplement.code).toBe(0);
    const otherShow = await invokeTb(['settings', 'show', '--project', otherProj.code]);
    expect(otherShow.code).toBe(0);

    // Disabled account rejected for --as
    const disabledAcc = await createAccount(adminActor, { login: 'disabled_u', displayName: '停用账号' });
    await disableAccount(adminActor, disabledAcc.userId);
    const asDisabled = await invokeTb(['projects', 'list', '--as', 'disabled_u']);
    expect(asDisabled.code).toBe(1);
    expect(asDisabled.payload.error.code).toBe('AUTH_ERROR');

    // 4. Workflow + templates
    const wfShow = await invokeTb(['settings', 'workflow', 'show', '--project', projectCode]);
    expect(wfShow.code).toBe(0);
    const wfDefault = await invokeTb([
      'settings',
      'workflow',
      'set-default',
      '--project',
      projectCode,
      '--type',
      'task',
      '--status',
      '未开始',
    ]);
    expect(wfDefault.code).toBe(0);

    const wfRules = await invokeTb([
      'settings',
      'workflow',
      'save-rules',
      '--project',
      projectCode,
      '--input',
      JSON.stringify({ itemType: 'task', enforceTransitions: false, transitions: [] }),
    ]);
    expect(wfRules.code).toBe(0);

    const tplCreate = await invokeTb([
      'settings',
      'workflow',
      'templates',
      'create',
      '--project',
      projectCode,
      '--name',
      '标准研发模板',
      '--description',
      'CLI 创建',
    ]);
    expect(tplCreate.code).toBe(0);
    const tplId = tplCreate.payload.data.template.id as string;

    const tplApplyDry = await invokeTb([
      'settings',
      'workflow',
      'templates',
      'apply',
      '--project',
      projectCode,
      '--template-id',
      tplId,
      '--dry-run',
    ]);
    expect(tplApplyDry.code).toBe(0);
    expect(tplApplyDry.payload.dryRun).toBe(true);

    const tplDel = await invokeTb([
      'settings',
      'workflow',
      'templates',
      'delete',
      '--project',
      projectCode,
      '--template-id',
      tplId,
    ]);
    expect(tplDel.code).toBe(0);

    // 5. Custom fields + required builtins
    const cfSave = await invokeTb([
      'settings',
      'fields',
      'save',
      '--project',
      projectCode,
      '--input',
      JSON.stringify({
        name: '故事点',
        fieldType: 'number',
        showInTable: true,
        required: false,
      }),
    ]);
    expect(cfSave.code).toBe(0);
    const cfReq = await invokeTb([
      'settings',
      'fields',
      'set-required-builtins',
      '--project',
      projectCode,
      '--fields',
      'assignee,dueDate',
    ]);
    expect(cfReq.code).toBe(0);
    expect(cfReq.payload.data.requiredBuiltinFields).toEqual(['assignee', 'dueDate']);

    // 6. Item description templates
    const itemTplSet = await invokeTb([
      'settings',
      'templates',
      'set',
      '--project',
      projectCode,
      '--type',
      'task',
      '--body',
      '## 验收标准',
    ]);
    expect(itemTplSet.code).toBe(0);
    const itemTplList = await invokeTb(['settings', 'templates', 'list', '--project', projectCode]);
    expect(itemTplList.code).toBe(0);
    expect(itemTplList.payload.data.templates.task).toBe('## 验收标准');

    // 7. Read-only tokens
    const tokCreate = await invokeTb([
      'settings',
      'tokens',
      'create',
      '--project',
      projectCode,
      '--name',
      'CLI只读令牌',
      '--expires-in-days',
      '30',
    ]);
    expect(tokCreate.code).toBe(0);
    const tokId = tokCreate.payload.data.token.id as string;

    const tokList = await invokeTb(['settings', 'tokens', 'list', '--project', projectCode]);
    expect(tokList.code).toBe(0);
    expect(tokList.payload.data.tokens.some((t: { id: string }) => t.id === tokId)).toBe(true);

    const tokRevoke = await invokeTb(['settings', 'tokens', 'revoke', '--project', projectCode, '--id', tokId]);
    expect(tokRevoke.code).toBe(0);

    // 8. Non-JSON output preserves one-time credentials/secrets
    const plainAccOut: string[] = [];
    const plainAccCode = await runTb(
      ['accounts', 'create', '--login', 'plain_user', '--name', '普通输出用户', '--target', 'test'],
      { stdout: (l) => plainAccOut.push(l), stderr: () => {}, closeDbOnExit: false },
    );
    expect(plainAccCode).toBe(0);
    expect(plainAccOut.join('\n')).toContain('一次性凭据');

    const plainTokOut: string[] = [];
    const plainTokCode = await runTb(
      ['settings', 'tokens', 'create', '--project', projectCode, '--name', '普通输出令牌', '--target', 'test'],
      { stdout: (l) => plainTokOut.push(l), stderr: () => {}, closeDbOnExit: false },
    );
    expect(plainTokCode).toBe(0);
    expect(plainTokOut.join('\n')).toContain('一次性令牌');
  });

  it('rejects_incomplete_workflow_save_rules_payload_without_erasing_existing_transitions', async () => {
    const initial = await invokeTb([
      'settings',
      'workflow',
      'save-rules',
      '--project',
      projectCode,
      '--input',
      JSON.stringify({
        itemType: 'task',
        enforceTransitions: true,
        transitions: [{ from: '未开始', to: '进行中' }],
      }),
    ]);
    expect(initial.code).toBe(0);
    expect(initial.payload.data.transitionCount).toBe(1);

    try {
      const invalidPayloads = [
        { itemType: 'task', enforceTransitions: true },
        { itemType: 'task', transitions: [] },
        { itemType: 'task', enforceTransitions: 'false', transitions: [] },
        { itemType: 'task', enforceTransitions: true, transitions: 'invalid' },
        { itemType: 'task', enforceTransitions: true, transitions: [null] },
        { itemType: 'task', enforceTransitions: true, transitions: [{ from: '未开始' }] },
      ];

      for (const bad of invalidPayloads) {
        const res = await invokeTb([
          'settings',
          'workflow',
          'save-rules',
          '--project',
          projectCode,
          '--input',
          JSON.stringify(bad),
        ]);
        expect(res.code).toBe(1);
        expect(res.payload.error.code).toBe('INVALID_INPUT');
      }

      const after = await invokeTb(['settings', 'workflow', 'show', '--project', projectCode]);
      expect(after.code).toBe(0);
      expect(after.payload.data.workflow.rules.task).toBe(true);
      const taskTransitions = (after.payload.data.workflow.transitions as Array<{ itemType: string }>).filter(
        (t) => t.itemType === 'task',
      );
      expect(taskTransitions).toHaveLength(1);
    } finally {
      await invokeTb([
        'settings',
        'workflow',
        'save-rules',
        '--project',
        projectCode,
        '--input',
        JSON.stringify({ itemType: 'task', enforceTransitions: false, transitions: [] }),
      ]);
    }
  });
});
