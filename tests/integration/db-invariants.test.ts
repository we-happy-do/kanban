import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Actor } from '@/shared/contracts';
import { bootstrapAdmin, updateWorkspaceProjectAdmin } from '@/server/accounts/admin';
import { db } from '@/server/db';
import { createProject } from '@/server/projects/access';
import { setProjectArchived } from '@/server/projects/lifecycle';
import { createItem } from '@/server/work-items/commands';
import { listStatuses, saveIteration, saveStatus } from '@/server/work-items/settings';
import { assertDatabaseInvariants, assertReadModelRedaction, checkDatabaseInvariants } from '../support/db-invariants';
import { withTestDatabase } from '../support/setup-db';

const PASSWORD = 'Db invariants test 2026!';

async function seedWorkspaceAdmin(login = 'inv-root'): Promise<Actor & { kind: 'user' }> {
  const { userId } = await bootstrapAdmin({ login, displayName: '不变量管理员', password: PASSWORD });
  return { kind: 'user', userId };
}

describe('全局 DB 不变量审计器', () => {
  let release: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    release = await withTestDatabase();
  });

  afterEach(async () => {
    await release?.();
    release = undefined;
  });

  test('passes_on_valid_seeded_workspace_and_archived_project_without_admin', async () => {
    const actor = await seedWorkspaceAdmin();
    const activeProject = await createProject(actor, {
      code: 'ACT1',
      name: '活跃不变量项目',
      adminUserId: actor.userId,
    });
    const archivedProject = await createProject(actor, {
      code: 'ARC1',
      name: '归档不变量项目',
      adminUserId: actor.userId,
    });

    await setProjectArchived(actor, archivedProject.id, true);
    await updateWorkspaceProjectAdmin(actor, archivedProject.id, actor.userId, null);

    const iteration = await saveIteration(actor, activeProject.id, {
      name: '不变量迭代',
      startsOn: '2026-12-01',
      endsOn: '2026-12-14',
    });
    const parent = await createItem(actor, activeProject.id, {
      title: '父需求',
      type: 'requirement',
      scope: { kind: 'iteration', iterationId: iteration.id },
      assigneeId: actor.userId,
      startDate: '2026-12-02',
      dueDate: '2026-12-10',
      estimateDays: 3,
    });
    await createItem(actor, activeProject.id, {
      title: '子任务',
      type: 'task',
      scope: { kind: 'iteration', iterationId: iteration.id },
      parentId: parent.id,
    });

    expect(await checkDatabaseInvariants()).toEqual([]);
    await expect(assertDatabaseInvariants()).resolves.toBeUndefined();
  });

  test('detects_active_project_missing_admin', async () => {
    const actor = await seedWorkspaceAdmin();
    const project = await createProject(actor, {
      code: 'ADM1',
      name: '缺失管理员测试项目',
      adminUserId: actor.userId,
    });

    await db.query(`UPDATE project_members SET exited_at = now() WHERE project_id = $1 AND role = 'admin'`, [
      project.id,
    ]);

    const violations = await checkDatabaseInvariants();
    expect(violations.some((v) => v.rule === 'active_project_admin_floor' && v.sampleIds?.includes(project.id))).toBe(
      true,
    );
    await expect(assertDatabaseInvariants()).rejects.toThrow(/active_project_admin_floor/);
  });

  test('detects_three_level_hierarchy_and_counter_drift', async () => {
    const actor = await seedWorkspaceAdmin();
    const project = await createProject(actor, {
      code: 'HIE1',
      name: '层级与计数器测试项目',
      adminUserId: actor.userId,
    });

    const grandparent = await createItem(actor, project.id, { title: '祖父项', scope: { kind: 'backlog' } });
    const parent = await createItem(actor, project.id, { title: '父项', scope: { kind: 'backlog' } });
    const child = await createItem(actor, project.id, { title: '子项', scope: { kind: 'backlog' } });

    await db.query('UPDATE work_items SET parent_id = $1 WHERE id = $2', [grandparent.id, parent.id]);
    await db.query('UPDATE work_items SET parent_id = $1 WHERE id = $2', [parent.id, child.id]);
    await db.query('UPDATE project_counters SET last_number = 1 WHERE project_id = $1', [project.id]);

    const violations = await checkDatabaseInvariants();
    expect(violations.some((v) => v.rule === 'two_level_hierarchy' && v.sampleIds?.includes(child.id))).toBe(true);
    expect(violations.some((v) => v.rule === 'project_counter_monotonic' && v.sampleIds?.includes(project.id))).toBe(
      true,
    );
  });

  test('detects_missing_events_unless_opted_out', async () => {
    const actor = await seedWorkspaceAdmin();
    const project = await createProject(actor, {
      code: 'EVT1',
      name: '事件审计测试项目',
      adminUserId: actor.userId,
    });
    const [defaultStatus] = await listStatuses(actor, project.id);
    const orphanId = randomUUID();

    await db.query(
      `INSERT INTO work_items (id, project_id, number, title, type, status_id, priority)
       VALUES ($1, $2, 1, '无事件夹具项', 'task', $3, 'normal')`,
      [orphanId, project.id, defaultStatus.id],
    );
    await db.query('UPDATE project_counters SET last_number = 1 WHERE project_id = $1', [project.id]);

    const withEvents = await checkDatabaseInvariants();
    expect(withEvents.some((v) => v.rule === 'work_item_events_present' && v.sampleIds?.includes(orphanId))).toBe(true);

    expect(await checkDatabaseInvariants(undefined, { requireEvents: false })).toEqual([]);
    await expect(assertDatabaseInvariants(undefined, { requireEvents: false })).resolves.toBeUndefined();
  });

  test('detects_workflow_invariant_violation', async () => {
    const actor = await seedWorkspaceAdmin();
    const project = await createProject(actor, {
      code: 'WF1',
      name: '工作流完备性测试项目',
      adminUserId: actor.userId,
    });

    await db.query(`UPDATE statuses SET enabled = false WHERE project_id = $1 AND category = 'completed'`, [
      project.id,
    ]);

    const violations = await checkDatabaseInvariants();
    expect(violations.some((v) => v.rule === 'workflow_status_completeness' && v.sampleIds?.includes(project.id))).toBe(
      true,
    );
  });

  test('detects_workspace_admin_floor_and_inapplicable_item_status', async () => {
    const actor = await seedWorkspaceAdmin();
    const project = await createProject(actor, {
      code: 'WS1',
      name: '管理员底线与状态适用性测试',
      adminUserId: actor.userId,
    });

    const reqOnlyStatus = await saveStatus(actor, project.id, {
      name: '仅需求可用',
      category: 'started',
      applicableTypes: ['requirement'],
    });
    const task = await createItem(actor, project.id, {
      title: '任务项',
      type: 'task',
      scope: { kind: 'backlog' },
    });

    await db.query('UPDATE work_items SET status_id = $1 WHERE id = $2', [reqOnlyStatus.id, task.id]);
    await db.query('UPDATE accounts SET disabled_at = now() WHERE id = $1', [actor.userId]);

    const violations = await checkDatabaseInvariants();
    expect(violations.some((v) => v.rule === 'workspace_admin_floor')).toBe(true);
    expect(violations.some((v) => v.rule === 'work_item_status_and_scope' && v.sampleIds?.includes(task.id))).toBe(
      true,
    );
  });
});

describe('只读脱敏深度扫描器', () => {
  test('assertReadModelRedaction_blocks_forbidden_keys_and_sensitive_values', () => {
    const cleanPayload = {
      projectId: '11111111-1111-4111-8111-111111111111',
      items: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          shortNumber: 'DEMO-1',
          title: '合法只读工作项标题',
          assignee: { id: '33333333-3333-4333-8333-333333333333', displayName: '张三' },
          customFields: [{ fieldId: '44444444-4444-4444-8444-444444444444', displayValue: '官网' }],
          url: 'https://example.test/projects/11111111-1111-4111-8111-111111111111',
        },
      ],
      nextCursor: null,
    };

    expect(() =>
      assertReadModelRedaction(cleanPayload, ['private-email@example.test', 'PRIVATE DESCRIPTION', '']),
    ).not.toThrow();

    const forbiddenSamples = [
      { nested: { email: 'user@example.test' } },
      { items: [{ author: { login: 'secret-login' } }] },
      { auth: { passwordHash: 'hashed' } },
      { auth: { password_hash: 'hashed' } },
      { token: { tokenHash: 'digest' } },
      { token: { token_hash: 'digest' } },
      { token: { secret: 'raw-secret' } },
      { items: [{ description: '内部描述' }] },
    ];

    for (const sample of forbiddenSamples) {
      expect(() => assertReadModelRedaction(sample, [])).toThrow(/脱敏失败|禁止/);
    }

    const leakedValuePayload = {
      items: [
        {
          title: '正常前缀 PRIVATE DESCRIPTION 后缀',
        },
      ],
    };
    expect(() =>
      assertReadModelRedaction(leakedValuePayload, ['private-email@example.test', 'PRIVATE DESCRIPTION']),
    ).toThrow(/脱敏失败|敏感/);
  });
});
