import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Actor, Id, Scope } from '@/shared/contracts';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { withQueryCounter } from '@/server/db';
import { read } from '@/server/integrations/read-model';
import { authenticateToken, issueToken } from '@/server/integrations/tokens';
import { createProject } from '@/server/projects/access';
import { listProjectCards } from '@/server/projects/favorites';
import { deleteProject } from '@/server/projects/lifecycle';
import { getIterationAnalytics } from '@/server/reporting/analytics';
import { getTeamWorkload } from '@/server/reporting/workload';
import { queryBoard } from '@/server/views/board';
import { defaultView, queryTable } from '@/server/views/queries';
import { createItem, editItem } from '@/server/work-items/commands';
import { addChecklistItem, createComment, updateChecklistItem } from '@/server/work-items/comments';
import { saveCustomField } from '@/server/work-items/custom-fields';
import { listStatuses, saveIteration } from '@/server/work-items/settings';
import { withTestDatabase } from '../support/setup-db';

type ReadPathKey =
  'listProjectCards' | 'queryTable' | 'queryBoard' | 'getIterationAnalytics' | 'getTeamWorkload' | 'readListItems';

type BaselineFile = {
  queryCountMax: Record<ReadPathKey, number>;
};

const baselinePath = path.resolve(import.meta.dirname, '../arch/ratchet-baseline.json');

function loadQueryCountMax(): Record<ReadPathKey, number> {
  const parsed = JSON.parse(readFileSync(baselinePath, 'utf8')) as BaselineFile;
  return parsed.queryCountMax;
}

type TierFixture = {
  projectId: Id;
  projectCode: string;
  primaryIterationId: Id;
  primaryScope: Scope;
  tokenActor: Extract<Actor, { kind: 'token' }>;
  primaryScopeItemCount: number;
  totalItemCount: number;
};

type Measurement = Record<ReadPathKey, number>;

let clean: (() => Promise<void>) | undefined;
let rootActor: Extract<Actor, { kind: 'user' }>;
let memberActors: Extract<Actor, { kind: 'user' }>[];

async function createActivatedMember(
  loginName: string,
  displayName: string,
): Promise<Extract<Actor, { kind: 'user' }>> {
  const { userId, credential } = await createAccount(rootActor, { login: loginName, displayName });
  const tempSession = await login(loginName, credential);
  await changePassword(tempSession.secret, `QueryBudget-${loginName}-2026!`);
  return { kind: 'user', userId };
}

async function seedDataset(itemCount: 5 | 25): Promise<TierFixture> {
  const projectCode = itemCount === 5 ? 'QB5' : 'QB25';
  const project = await createProject(rootActor, {
    code: projectCode,
    name: `查询预算项目-${itemCount}`,
    adminUserId: rootActor.userId,
  });

  for (const member of memberActors.slice(1)) {
    await setProjectMembership(rootActor, project.id, member.userId, 'member');
  }

  const iter1 = await saveIteration(rootActor, project.id, {
    name: `主迭代-${itemCount}`,
    startsOn: '2026-04-01',
    endsOn: '2026-04-15',
  });
  const iter2 = await saveIteration(rootActor, project.id, {
    name: `次迭代-${itemCount}`,
    startsOn: '2026-04-16',
    endsOn: '2026-04-30',
  });

  const statuses = await listStatuses(rootActor, project.id);
  const unstarted = statuses.find((s) => s.category === 'unstarted');
  const started = statuses.find((s) => s.category === 'started');
  const completed = statuses.find((s) => s.category === 'completed');
  if (!unstarted || !started || !completed) {
    throw new Error('初始化项目状态不完整');
  }
  const statusTuple = [unstarted, started, completed] as const;

  const moduleField = await saveCustomField(rootActor, project.id, {
    name: '所属模块',
    fieldType: 'single_select',
    options: [{ label: '前端' }, { label: '后端' }],
    showInTable: true,
    showInBoard: true,
  });
  const pointsField = await saveCustomField(rootActor, project.id, {
    name: '故事点',
    fieldType: 'number',
    showInTable: true,
    showInBoard: true,
  });

  const primaryScope: Scope = { kind: 'iteration', iterationId: iter1.id };
  const secondaryScope: Scope = { kind: 'iteration', iterationId: iter2.id };

  const iter1Count = itemCount === 5 ? 4 : 20;
  const iter2Count = itemCount - iter1Count;
  const iter1ParentsCount = itemCount === 5 ? 1 : 4;
  const iter2ParentsCount = itemCount === 5 ? 0 : 1;

  async function seedScopeItems(
    scope: Scope,
    totalInScope: number,
    parentCount: number,
    startDate: string,
    dueDate: string,
    prefix: string,
  ) {
    const parents: Id[] = [];
    for (let i = 0; i < totalInScope; i += 1) {
      const isParent = i < parentCount;
      const member = memberActors[i % memberActors.length];
      const parentId = !isParent && parents.length > 0 && i % 2 === 1 ? parents[i % parents.length] : null;
      const itemType = isParent ? 'requirement' : i % 3 === 0 ? 'defect' : 'task';
      const created = await createItem(member, project.id, {
        title: `${prefix}-${i + 1}`,
        type: itemType,
        scope,
        assigneeId: member.userId,
        parentId,
        priority: i % 4 === 0 ? 'high' : 'normal',
        startDate,
        dueDate,
        estimateDays: (i % 3) + 1,
      });
      if (isParent) {
        parents.push(created.id);
      }

      const targetStatus = i % 3 === 1 ? statusTuple[1] : i % 3 === 2 ? statusTuple[2] : statusTuple[0];
      const optionId = moduleField.options[i % moduleField.options.length].id;
      await editItem(member, project.id, created.id, created.version, {
        statusId: targetStatus.id === created.statusId ? undefined : targetStatus.id,
        customFields: {
          [moduleField.id]: optionId,
          [pointsField.id]: (i % 5) + 1,
        },
      });

      if (i % 2 === 0 || i === 0) {
        await createComment(member, project.id, created.id, {
          body: `预算测试评论 ${prefix}-${i + 1}`,
        });
        const check = await addChecklistItem(member, project.id, created.id, {
          title: `检查项 ${prefix}-${i + 1}`,
        });
        if (i % 4 === 0) {
          await updateChecklistItem(member, project.id, created.id, check.id, { completed: true });
        }
      }
    }
  }

  await seedScopeItems(primaryScope, iter1Count, iter1ParentsCount, '2026-04-02', '2026-04-12', `I1-${itemCount}`);
  await seedScopeItems(secondaryScope, iter2Count, iter2ParentsCount, '2026-04-17', '2026-04-28', `I2-${itemCount}`);

  const token = await issueToken(rootActor, project.id, {
    name: `查询预算只读令牌-${itemCount}`,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const tokenActor = await authenticateToken(token.secret);
  if (!tokenActor) {
    throw new Error('初始化只读令牌鉴权失败');
  }

  return {
    projectId: project.id,
    projectCode: project.code,
    primaryIterationId: iter1.id,
    primaryScope,
    tokenActor,
    primaryScopeItemCount: iter1Count,
    totalItemCount: itemCount,
  };
}

async function measureAllPaths(fixture: TierFixture): Promise<Measurement> {
  const cards = await withQueryCounter(() => listProjectCards(rootActor));
  expect(cards.result).toHaveLength(1);
  expect(cards.result[0].memberCount).toBe(3);

  const table = await withQueryCounter(() =>
    queryTable(rootActor, fixture.projectId, fixture.primaryScope, { config: defaultView }),
  );
  expect(table.result.kind).toBe('flat');
  if (table.result.kind === 'flat') {
    expect(table.result.items).toHaveLength(fixture.primaryScopeItemCount);
  }

  const board = await withQueryCounter(() =>
    queryBoard(rootActor, fixture.projectId, fixture.primaryScope, { filters: {}, swimlanes: true }),
  );
  const boardItemCount = board.result.lanes.reduce(
    (laneSum, lane) => laneSum + lane.columns.reduce((colSum, col) => colSum + col.items.length, 0),
    0,
  );
  expect(boardItemCount).toBe(fixture.primaryScopeItemCount);

  const analytics = await withQueryCounter(() =>
    getIterationAnalytics(rootActor, fixture.projectId, fixture.primaryIterationId, { period: 'iteration' }),
  );
  expect(analytics.result.kpis.totalCount).toBeGreaterThan(0);

  const workload = await withQueryCounter(() => getTeamWorkload(rootActor, { period: 'month', month: '2026-04' }));
  expect(workload.result.members).toHaveLength(3);
  expect(workload.result.kpis.totalScheduledDays).toBeGreaterThan(0);

  const readonlyList = await withQueryCounter(() =>
    read('list_items', fixture.tokenActor, {
      projectId: fixture.projectId,
      scope: fixture.primaryScope,
    }),
  );
  const readItems = readonlyList.result.items as unknown[];
  expect(readItems).toHaveLength(fixture.primaryScopeItemCount);

  return {
    listProjectCards: cards.queries.length,
    queryTable: table.queries.length,
    queryBoard: board.queries.length,
    getIterationAnalytics: analytics.queries.length,
    getTeamWorkload: workload.queries.length,
    readListItems: readonlyList.queries.length,
  };
}

describe('6 条核心读路径防 N+1 SQL 预算棘轮', () => {
  beforeAll(async () => {
    clean = await withTestDatabase();
    rootActor = {
      kind: 'user',
      ...(await bootstrapAdmin({
        login: 'qb-root',
        displayName: '预算管理员',
        password: 'QueryBudget root password 2026!',
      })),
    };
    const memberOne = await createActivatedMember('qb-m1', '预算成员一');
    const memberTwo = await createActivatedMember('qb-m2', '预算成员二');
    memberActors = [rootActor, memberOne, memberTwo];
  });

  afterAll(async () => {
    await clean?.();
  });

  test('enforces_o1_sql_query_budgets_across_6_core_read_paths_from_5_to_25_items', async () => {
    const smallFixture = await seedDataset(5);
    const smallCounts = await measureAllPaths(smallFixture);
    await deleteProject(rootActor, smallFixture.projectId, smallFixture.projectCode);

    const largeFixture = await seedDataset(25);
    const largeCounts = await measureAllPaths(largeFixture);

    const maxBudgets = loadQueryCountMax();
    const keys: ReadPathKey[] = [
      'listProjectCards',
      'queryTable',
      'queryBoard',
      'getIterationAnalytics',
      'getTeamWorkload',
      'readListItems',
    ];

    const failures: string[] = [];
    for (const key of keys) {
      if (largeCounts[key] !== smallCounts[key]) {
        failures.push(
          `${key} 从 5 条扩到 25 条工作项时 SQL 条数必须保持 O(1) 零增长（small=${smallCounts[key]}, large=${largeCounts[key]}）`,
        );
      }
      if (smallCounts[key] > maxBudgets[key] || largeCounts[key] > maxBudgets[key]) {
        failures.push(
          `${key} SQL 条数超出基线上限（small=${smallCounts[key]}, large=${largeCounts[key]}, max=${maxBudgets[key]}）`,
        );
      }
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });
});
