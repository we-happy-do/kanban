import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, requireBusinessActor } from '../../src/server/accounts/auth';
import { db } from '../../src/server/db';
import { issueToken, listTokens } from '../../src/server/integrations/tokens';
import { createProject, listProjectMembers } from '../../src/server/projects/access';
import { listProjectItemTemplates, saveProjectItemTemplate } from '../../src/server/projects/item-templates';
import { setProjectArchived, updateProjectProfile } from '../../src/server/projects/lifecycle';
import { defaultView } from '../../src/server/views/queries';
import { listViews, saveView } from '../../src/server/views/preferences';
import { createItem, listScopeItems } from '../../src/server/work-items/commands';
import { createComment } from '../../src/server/work-items/comments';
import { listCustomFields, saveCustomField } from '../../src/server/work-items/custom-fields';
import {
  listIterations,
  listStatuses,
  saveIteration,
  saveStatus,
  setStatusEnabled,
} from '../../src/server/work-items/settings';
import { getProjectWorkflowConfig, saveWorkflowRules } from '../../src/server/work-items/workflows';
import { withTestDatabase } from '../support/setup-db';

const password = 'P6 clone integration password 2026!';
let release: (() => Promise<void>) | undefined;
beforeEach(async () => {
  release = await withTestDatabase();
});
afterEach(async () => {
  await release?.();
  release = undefined;
});

async function seedReadyUser(admin: { kind: 'user'; userId: string }, loginName: string, displayName: string) {
  const { userId, credential } = await createAccount(admin, { login: loginName, displayName });
  const temp = await login(loginName, credential);
  const ready = await changePassword(temp.secret, password);
  const actor = await requireBusinessActor(ready.secret);
  return { userId, actor };
}

describe('P6 Phase B — project configuration cloning', () => {
  test('clones workflow, enabled custom fields, item templates, and remapped team views without copying business data', async () => {
    const { userId: rootId } = await bootstrapAdmin({ login: 'clone_root', displayName: '工作区管理员', password });
    const root = { kind: 'user' as const, userId: rootId };
    const newOwner = await seedReadyUser(root, 'new_owner', '新项目负责人');
    const member = await seedReadyUser(root, 'src_member', '源项目成员');

    const src = await createProject(root, { code: 'SRC', name: '源项目', adminUserId: root.userId });
    await updateProjectProfile(root, src.id, { name: '源项目', description: '源项目简介', color: 'violet' });
    await setProjectMembership(root, src.id, member.userId, 'member');

    // Configure statuses (1 extra enabled, 1 disabled) and transition rules
    const baseStatuses = await listStatuses(root, src.id);
    const reviewStatus = await saveStatus(root, src.id, {
      name: '评审中',
      category: 'started',
      color: 'amber',
      applicableTypes: ['task', 'requirement'],
    });
    const disabledStatus = await saveStatus(root, src.id, { name: '废弃态', category: 'started' });
    await setStatusEnabled(root, src.id, disabledStatus.id, false);
    await saveWorkflowRules(root, src.id, 'task', {
      enforceTransitions: true,
      transitions: [
        { fromStatusId: baseStatuses[0].id, toStatusId: reviewStatus.id },
        { fromStatusId: reviewStatus.id, toStatusId: baseStatuses[2].id },
      ],
    });

    // Configure custom fields (1 enabled, 1 disabled)
    const enabledField = await saveCustomField(root, src.id, {
      name: '业务线',
      fieldType: 'single_select',
      options: [{ label: '核心交易' }],
      showInTable: true,
      showInBoard: true,
    });
    const disabledField = await saveCustomField(root, src.id, {
      name: '旧字段',
      fieldType: 'number',
    });
    await saveCustomField(root, src.id, {
      id: disabledField.id,
      name: '旧字段',
      fieldType: 'number',
      enabled: false,
    });

    // Configure item description template
    await saveProjectItemTemplate(root, src.id, 'defect', '## 复现步骤\n1. 打开页面');

    // Configure team view + personal view
    const optId = enabledField.options[0].id;
    await saveView(root, src.id, {
      name: '团队核心视图',
      kind: 'team',
      config: {
        ...defaultView,
        columns: ['number', 'title', `cf:${enabledField.id}`, `cf:${disabledField.id}`, 'status'],
        filters: {
          statusIds: [reviewStatus.id, disabledStatus.id],
          assignees: [member.userId, 'unassigned'],
          customFields: { [enabledField.id]: [optId] },
        },
        groupBy: [`cf:${enabledField.id}`, `cf:${disabledField.id}`],
      },
    });
    await saveView(root, src.id, { name: '我的私有视图', kind: 'personal', config: defaultView });

    // Seed business data that MUST NOT be cloned
    const iter = await saveIteration(root, src.id, { name: 'S1', startsOn: '2026-12-01', endsOn: '2026-12-14' });
    const srcItem = await createItem(root, src.id, {
      title: '源项目工作项',
      scope: { kind: 'iteration', iterationId: iter.id },
      assigneeId: member.userId,
    });
    await createComment(root, src.id, srcItem.id, { body: '源项目评论' });
    await issueToken(root, src.id, { name: '源令牌', expiresAt: new Date(Date.now() + 86_400_000).toISOString() });

    // Archive source project to also prove cloning from archived projects works!
    await setProjectArchived(root, src.id, true);

    // Clone into new project
    const cloned = await createProject(root, {
      code: 'CLN',
      name: '克隆新项目',
      adminUserId: newOwner.userId,
      cloneFromProjectId: src.id,
      cloneOptions: { workflow: true, customFields: true, itemTemplates: true, teamViews: true },
    });

    // Does NOT inherit description or color
    expect(cloned).toMatchObject({ code: 'CLN', name: '克隆新项目', description: '', color: null, archivedAt: null });

    // Statuses & workflow rules cloned (disabled status excluded)
    const clonedStatuses = await listStatuses(newOwner.actor, cloned.id);
    expect(clonedStatuses.map((s) => s.name)).toEqual(['未开始', '进行中', '已完成', '评审中']);
    const clonedReview = clonedStatuses.find((s) => s.name === '评审中')!;
    expect(clonedReview.id).not.toBe(reviewStatus.id);
    expect(clonedReview.color).toBe('amber');
    expect(clonedReview.applicableTypes).toEqual(['task', 'requirement']);

    const clonedWorkflow = await getProjectWorkflowConfig(newOwner.actor, cloned.id);
    expect(clonedWorkflow.rules.task).toBe(true);
    expect(clonedWorkflow.transitions.filter((t) => t.itemType === 'task')).toHaveLength(2);

    // Custom fields cloned (disabled excluded)
    const clonedFields = await listCustomFields(newOwner.actor, cloned.id);
    expect(clonedFields).toHaveLength(1);
    expect(clonedFields[0].name).toBe('业务线');
    expect(clonedFields[0].id).not.toBe(enabledField.id);
    expect(clonedFields[0].showInTable).toBe(true);
    expect(clonedFields[0].showInBoard).toBe(true);

    // Description templates cloned
    const clonedTemplates = await listProjectItemTemplates(newOwner.actor, cloned.id);
    expect(clonedTemplates).toEqual({ task: '', requirement: '', defect: '## 复现步骤\n1. 打开页面' });

    // Team views cloned & remapped; personal views excluded
    const clonedViews = await listViews(newOwner.actor, cloned.id);
    expect(clonedViews).toHaveLength(1);
    expect(clonedViews[0].name).toBe('团队核心视图');
    expect(clonedViews[0].config.columns).toEqual(['number', 'title', `cf:${clonedFields[0].id}`, 'status']);
    expect(clonedViews[0].config.filters.statusIds).toEqual([clonedReview.id]);
    expect(clonedViews[0].config.filters.assignees).toEqual(['unassigned']);
    expect(clonedViews[0].config.filters.customFields).toEqual({ [clonedFields[0].id]: [optId] });
    expect(clonedViews[0].config.groupBy).toEqual([`cf:${clonedFields[0].id}`]);

    // Zero business data copied
    expect(await listScopeItems(newOwner.actor, cloned.id, { kind: 'backlog' })).toHaveLength(0);
    expect(await listIterations(newOwner.actor, cloned.id)).toHaveLength(0);
    expect(await listTokens(newOwner.actor, cloned.id)).toHaveLength(0);
    expect(await listProjectMembers(newOwner.actor, cloned.id)).toHaveLength(1);
    const counter = await db.query<{ last_number: number }>(
      'select last_number from project_counters where project_id=$1',
      [cloned.id],
    );
    expect(counter.rows[0].last_number).toBe(0);

    // workflow: false + teamViews: true falls back to 3 default statuses & clears statusIds
    const partial = await createProject(root, {
      code: 'PRT',
      name: '部分克隆项目',
      adminUserId: newOwner.userId,
      cloneFromProjectId: src.id,
      cloneOptions: { workflow: false, customFields: false, itemTemplates: false, teamViews: true },
    });
    expect((await listStatuses(newOwner.actor, partial.id)).map((s) => s.name)).toEqual(['未开始', '进行中', '已完成']);
    expect(await listCustomFields(newOwner.actor, partial.id)).toHaveLength(0);
    expect((await listViews(newOwner.actor, partial.id))[0].config.filters.statusIds).toBeUndefined();

    // Mutual exclusion and missing source guards
    await expect(
      createProject(root, {
        code: 'BAD1',
        name: '互斥参数',
        adminUserId: newOwner.userId,
        templateId: '00000000-0000-4000-8000-000000000001',
        cloneFromProjectId: src.id,
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      createProject(root, {
        code: 'BAD2',
        name: '源不存在',
        adminUserId: newOwner.userId,
        cloneFromProjectId: '99999999-9999-4999-8999-999999999999',
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
