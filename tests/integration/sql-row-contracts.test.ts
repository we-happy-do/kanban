import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Actor } from '@/shared/contracts';
import { db } from '@/server/db';
import { getProject, listProjectMembers } from '@/server/projects/access';
import { listProjectCards } from '@/server/projects/favorites';
import { defaultView, queryTable } from '@/server/views/queries';
import { getItem } from '@/server/work-items/commands';
import { listCustomFields } from '@/server/work-items/custom-fields';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { seedScenario, type SeededScenarioHandle } from '../support/seed-scenarios';
import { withTestDatabase } from '../support/setup-db';
import {
  customFieldDefSchema,
  iterationSchema,
  projectCardSummarySchema,
  projectMemberSchema,
  projectRefSchema,
  statusSchema,
  tableRowSchema,
  workItemSchema,
} from '../support/sql-row-schemas';

describe('核心 SQL 行结构与 TypeScript 契约一致性', () => {
  let release: (() => Promise<void>) | undefined;
  let seeded: SeededScenarioHandle;
  let actor: Actor;

  beforeAll(async () => {
    release = await withTestDatabase();
    seeded = await seedScenario('complex-workspace');
    const {
      rows: [admin],
    } = await db.query<{ id: string }>('select id from accounts where login=$1', [seeded.adminLogin]);
    if (!admin) throw new Error('测试前置管理员账号不存在');
    actor = { kind: 'user', userId: admin.id };
  });

  afterAll(async () => {
    await release?.();
    release = undefined;
  });

  test('validates_all_core_read_queries_against_pg_row_schemas', async () => {
    const cards = await listProjectCards(actor);
    expect(cards.length).toBeGreaterThanOrEqual(2);
    for (const card of cards) {
      expect(projectCardSummarySchema.parse(card)).toEqual(card);
    }

    const project = await getProject(actor, seeded.projectId);
    expect(projectRefSchema.parse(project)).toEqual(project);

    const members = await listProjectMembers(actor, seeded.projectId);
    expect(members.length).toBeGreaterThanOrEqual(3);
    for (const member of members) {
      expect(projectMemberSchema.parse(member)).toEqual(member);
    }

    const statuses = await listStatuses(actor, seeded.projectId);
    expect(statuses.length).toBeGreaterThanOrEqual(4);
    for (const status of statuses) {
      expect(statusSchema.parse(status)).toEqual(status);
    }

    const iterations = await listIterations(actor, seeded.projectId);
    expect(iterations.length).toBeGreaterThanOrEqual(2);
    for (const iteration of iterations) {
      expect(iterationSchema.parse(iteration)).toEqual(iteration);
    }

    const customFields = await listCustomFields(actor, seeded.projectId);
    expect(customFields.length).toBeGreaterThanOrEqual(3);
    for (const field of customFields) {
      expect(customFieldDefSchema.parse(field)).toEqual(field);
    }

    const parentItem = await getItem(actor, seeded.projectId, seeded.parentItemId);
    const childItem = await getItem(actor, seeded.projectId, seeded.childItemId);
    expect(workItemSchema.parse(parentItem)).toEqual(parentItem);
    expect(workItemSchema.parse(childItem)).toEqual(childItem);

    const hierarchyTable = await queryTable(
      actor,
      seeded.projectId,
      { kind: 'iteration', iterationId: seeded.activeIterationId },
      { config: defaultView, layout: 'hierarchy', isDefaultView: true },
    );
    expect(hierarchyTable.kind).toBe('flat');
    if (hierarchyTable.kind !== 'flat') throw new Error('预期返回 flat 表格结果');
    expect(hierarchyTable.items.length).toBeGreaterThanOrEqual(4);
    expect(hierarchyTable.items.some((row) => row.depth === 1)).toBe(true);
    expect(hierarchyTable.items.some((row) => row.childProgress !== null)).toBe(true);
    for (const row of hierarchyTable.items) {
      expect(tableRowSchema.parse(row)).toEqual(row);
    }

    const backlogTable = await queryTable(
      actor,
      seeded.projectId,
      { kind: 'backlog' },
      { config: defaultView, layout: 'flat', isDefaultView: true },
    );
    expect(backlogTable.kind).toBe('flat');
    if (backlogTable.kind !== 'flat') throw new Error('预期返回 flat 待办池结果');
    expect(backlogTable.items.length).toBeGreaterThanOrEqual(1);
    for (const row of backlogTable.items) {
      expect(tableRowSchema.parse(row)).toEqual(row);
    }
  });

  test('rejects_broken_field_types_and_leaked_columns_precisely', async () => {
    const [card] = await listProjectCards(actor);
    const project = await getProject(actor, seeded.projectId);
    const [member] = await listProjectMembers(actor, seeded.projectId);
    const [status] = await listStatuses(actor, seeded.projectId);
    const [iteration] = await listIterations(actor, seeded.projectId);
    const [customField] = await listCustomFields(actor, seeded.projectId);
    const item = await getItem(actor, seeded.projectId, seeded.childItemId);
    const tableResult = await queryTable(
      actor,
      seeded.projectId,
      { kind: 'iteration', iterationId: seeded.activeIterationId },
      { config: defaultView, layout: 'hierarchy', isDefaultView: true },
    );
    if (tableResult.kind !== 'flat' || tableResult.items.length === 0) {
      throw new Error('缺少可验证的表格行数据');
    }
    const row = tableResult.items[0];

    const brokenCases = [
      {
        name: 'ProjectCardSummary.openItemCount 字符串未转整型',
        result: projectCardSummarySchema.safeParse({ ...card, openItemCount: '3' }),
        expectedPath: ['openItemCount'],
      },
      {
        name: 'ProjectRef.archivedAt 未格式化为 ISO 字符串',
        result: projectRefSchema.safeParse({ ...project, archivedAt: new Date() }),
        expectedPath: ['archivedAt'],
      },
      {
        name: 'ProjectMember.role 非法枚举',
        result: projectMemberSchema.safeParse({ ...member, role: 'owner' }),
        expectedPath: ['role'],
      },
      {
        name: 'Status.category 非法状态大类',
        result: statusSchema.safeParse({ ...status, category: 'blocked' }),
        expectedPath: ['category'],
      },
      {
        name: 'Iteration.startsOn 非 YYYY-MM-DD 格式',
        result: iterationSchema.safeParse({ ...iteration, startsOn: '2026/12/08' }),
        expectedPath: ['startsOn'],
      },
      {
        name: 'CustomFieldDef.fieldType 非法字段类型',
        result: customFieldDefSchema.safeParse({ ...customField, fieldType: 'text' }),
        expectedPath: ['fieldType'],
      },
      {
        name: 'WorkItem.estimateDays 为 PG numeric 原始字符串',
        result: workItemSchema.safeParse({ ...item, estimateDays: '2.50' }),
        expectedPath: ['estimateDays'],
      },
      {
        name: 'TableRow.depth 超出两级层级范围',
        result: tableRowSchema.safeParse({ ...row, depth: 2 }),
        expectedPath: ['depth'],
      },
      {
        name: 'TableRow 意外泄漏内部排序临时列 k0',
        result: tableRowSchema.safeParse({ ...row, k0: 1 }),
        expectedPath: [],
      },
    ];

    for (const testCase of brokenCases) {
      expect(testCase.result.success, testCase.name).toBe(false);
      if (!testCase.result.success) {
        if (testCase.expectedPath.length > 0) {
          expect(testCase.result.error.issues[0]?.path, testCase.name).toEqual(testCase.expectedPath);
        } else {
          expect(testCase.result.error.issues[0]?.code, testCase.name).toBe('unrecognized_keys');
        }
      }
    }
  });
});
