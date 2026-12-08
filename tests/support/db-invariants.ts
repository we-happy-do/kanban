import { db } from '@/server/db';

export type InvariantViolation = {
  rule: string;
  detail: string;
  sampleIds?: string[];
};

export type InvariantOptions = {
  requireEvents?: boolean;
};

type Queryer = Pick<typeof db, 'query'>;

const FORBIDDEN_READ_MODEL_KEYS = new Set([
  'email',
  'login',
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
  'secret',
  'description',
]);

async function checkWorkspaceAdminFloor(sql: Queryer): Promise<InvariantViolation[]> {
  const {
    rows: [row],
  } = await sql.query<{ has_accounts: boolean; has_admin: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM accounts) AS has_accounts,
            EXISTS (
              SELECT 1
              FROM accounts
              WHERE workspace_admin
                AND disabled_at IS NULL
                AND password_hash IS NOT NULL
            ) AS has_admin`,
  );
  if (row?.has_accounts && !row.has_admin) {
    return [
      {
        rule: 'workspace_admin_floor',
        detail: '工作区存在账号但缺少有效工作区管理员（须 workspace_admin=true、未停用且已设置密码）',
      },
    ];
  }
  return [];
}

async function checkActiveProjectAdminFloor(sql: Queryer): Promise<InvariantViolation[]> {
  const { rows } = await sql.query<{ id: string; code: string }>(
    `SELECT p.id, p.code
     FROM projects p
     WHERE p.archived_at IS NULL
       AND NOT EXISTS (
         SELECT 1
         FROM project_members m
         JOIN accounts a ON a.id = m.user_id
         WHERE m.project_id = p.id
           AND m.role = 'admin'
           AND m.exited_at IS NULL
           AND a.disabled_at IS NULL
           AND a.password_hash IS NOT NULL
       )
     ORDER BY p.code, p.id`,
  );
  if (rows.length === 0) return [];
  return [
    {
      rule: 'active_project_admin_floor',
      detail: `未归档项目缺少有效管理员（${rows.map((row) => row.code).join(', ')}）`,
      sampleIds: rows.map((row) => row.id),
    },
  ];
}

async function checkWorkflowStatusCompleteness(sql: Queryer): Promise<InvariantViolation[]> {
  const violations: InvariantViolation[] = [];
  const missing = await sql.query<{ project_id: string; code: string; item_type: string; category: string }>(
    `SELECT p.id AS project_id, p.code, types.item_type, categories.category
     FROM projects p
     CROSS JOIN unnest(ARRAY['task', 'requirement', 'defect']::text[]) AS types(item_type)
     CROSS JOIN unnest(ARRAY['unstarted', 'started', 'completed']::text[]) AS categories(category)
     WHERE NOT EXISTS (
       SELECT 1
       FROM statuses s
       WHERE s.project_id = p.id
         AND s.enabled
         AND s.category = categories.category
         AND types.item_type = ANY(s.applicable_types)
     )
     ORDER BY p.code, p.id, types.item_type, categories.category`,
  );
  if (missing.rows.length > 0) {
    violations.push({
      rule: 'workflow_status_completeness',
      detail: `项目缺少必需的启用工作流状态：${missing.rows
        .slice(0, 5)
        .map((row) => `${row.code}:${row.item_type}/${row.category}`)
        .join(', ')}`,
      sampleIds: [...new Set(missing.rows.map((row) => row.project_id))],
    });
  }

  const invalidDefaults = await sql.query<{ project_id: string; code: string; item_type: string }>(
    `SELECT p.id AS project_id, p.code, types.item_type
     FROM projects p
     CROSS JOIN unnest(ARRAY['task', 'requirement', 'defect']::text[]) AS types(item_type)
     LEFT JOIN project_type_defaults d ON d.project_id = p.id AND d.item_type = types.item_type
     LEFT JOIN statuses legacy ON legacy.project_id = p.id AND legacy.is_default
     LEFT JOIN statuses s ON s.project_id = p.id AND s.id = COALESCE(d.status_id, legacy.id)
     WHERE s.id IS NULL
        OR NOT s.enabled
        OR s.category <> 'unstarted'
        OR NOT (types.item_type = ANY(s.applicable_types))
        OR (types.item_type = 'task' AND NOT s.is_default)
     ORDER BY p.code, p.id, types.item_type`,
  );
  if (invalidDefaults.rows.length > 0) {
    violations.push({
      rule: 'workflow_status_completeness',
      detail: `项目默认未开始状态配置无效：${invalidDefaults.rows
        .slice(0, 5)
        .map((row) => `${row.code}:${row.item_type}`)
        .join(', ')}`,
      sampleIds: [...new Set(invalidDefaults.rows.map((row) => row.project_id))],
    });
  }

  return violations;
}

async function checkWorkItemStatusAndScope(sql: Queryer): Promise<InvariantViolation[]> {
  const { rows } = await sql.query<{ id: string }>(
    `SELECT w.id
     FROM work_items w
     LEFT JOIN statuses s ON s.project_id = w.project_id AND s.id = w.status_id
     LEFT JOIN iterations i ON i.project_id = w.project_id AND i.id = w.iteration_id
     WHERE s.id IS NULL
        OR (w.archived_at IS NULL AND NOT (w.type = ANY(s.applicable_types)))
        OR (w.iteration_id IS NOT NULL AND i.id IS NULL)
     ORDER BY w.id`,
  );
  if (rows.length === 0) return [];
  return [
    {
      rule: 'work_item_status_and_scope',
      detail: `存在 ${rows.length} 条工作项的状态适用范围或迭代归属不合法`,
      sampleIds: rows.map((row) => row.id),
    },
  ];
}

async function checkTwoLevelHierarchy(sql: Queryer): Promise<InvariantViolation[]> {
  const { rows } = await sql.query<{ id: string }>(
    `SELECT c.id
     FROM work_items c
     LEFT JOIN work_items p ON p.id = c.parent_id
     WHERE c.parent_id IS NOT NULL
       AND (
         c.parent_id = c.id
         OR p.id IS NULL
         OR p.project_id <> c.project_id
         OR p.parent_id IS NOT NULL
       )
     ORDER BY c.id`,
  );
  if (rows.length === 0) return [];
  return [
    {
      rule: 'two_level_hierarchy',
      detail: `存在 ${rows.length} 条工作项违反两级同项目无环父子层级不变量`,
      sampleIds: rows.map((row) => row.id),
    },
  ];
}

async function checkBoundsCountersAndEvents(sql: Queryer, requireEvents: boolean): Promise<InvariantViolation[]> {
  const violations: InvariantViolation[] = [];

  const bounds = await sql.query<{ id: string }>(
    `SELECT w.id
     FROM work_items w
     WHERE w.version < 1
        OR (w.start_date IS NOT NULL AND w.due_date IS NOT NULL AND w.start_date > w.due_date)
        OR (w.estimate_days IS NOT NULL AND w.estimate_days < 0)
     ORDER BY w.id`,
  );
  if (bounds.rows.length > 0) {
    violations.push({
      rule: 'work_item_bounds',
      detail: `存在 ${bounds.rows.length} 条工作项违反版本、日期顺序或非负工时约束`,
      sampleIds: bounds.rows.map((row) => row.id),
    });
  }

  const counters = await sql.query<{ project_id: string; code: string }>(
    `SELECT p.id AS project_id, p.code
     FROM projects p
     LEFT JOIN project_counters pc ON pc.project_id = p.id
     LEFT JOIN work_items w ON w.project_id = p.id
     GROUP BY p.id, p.code, pc.project_id, pc.last_number
     HAVING pc.project_id IS NULL OR pc.last_number < COALESCE(MAX(w.number), 0)
     ORDER BY p.code, p.id`,
  );
  if (counters.rows.length > 0) {
    violations.push({
      rule: 'project_counter_monotonic',
      detail: `项目序号计数器落后于现有工作项最大编号（${counters.rows.map((row) => row.code).join(', ')}）`,
      sampleIds: counters.rows.map((row) => row.project_id),
    });
  }

  if (requireEvents) {
    const missingEvents = await sql.query<{ id: string }>(
      `SELECT w.id
       FROM work_items w
       WHERE NOT EXISTS (
         SELECT 1
         FROM work_item_events e
         WHERE e.project_id = w.project_id
           AND e.item_id = w.id
       )
       ORDER BY w.id`,
    );
    if (missingEvents.rows.length > 0) {
      violations.push({
        rule: 'work_item_events_present',
        detail: `存在 ${missingEvents.rows.length} 条工作项缺少对应的审计事件记录`,
        sampleIds: missingEvents.rows.map((row) => row.id),
      });
    }
  }

  return violations;
}

export async function checkDatabaseInvariants(
  sql: Queryer = db,
  options?: InvariantOptions,
): Promise<InvariantViolation[]> {
  const requireEvents = options?.requireEvents !== false;
  const groups = await Promise.all([
    checkWorkspaceAdminFloor(sql),
    checkActiveProjectAdminFloor(sql),
    checkWorkflowStatusCompleteness(sql),
    checkWorkItemStatusAndScope(sql),
    checkTwoLevelHierarchy(sql),
    checkBoundsCountersAndEvents(sql, requireEvents),
  ]);
  return groups.flat();
}

export async function assertDatabaseInvariants(sql: Queryer = db, options?: InvariantOptions): Promise<void> {
  const violations = await checkDatabaseInvariants(sql, options);
  if (violations.length === 0) return;

  const summary = violations
    .map(
      (violation, index) =>
        `${index + 1}. [${violation.rule}] ${violation.detail}${
          violation.sampleIds?.length ? `（样本 ID：${violation.sampleIds.slice(0, 10).join(', ')}）` : ''
        }`,
    )
    .join('\n');
  throw new Error(`数据库全局不变量校验失败（共 ${violations.length} 项违规）：\n${summary}`);
}

export function assertReadModelRedaction(payload: unknown, sensitiveValues: readonly string[]): void {
  const needles = sensitiveValues.filter((value) => value.length > 0);
  const seen = new WeakSet<object>();

  function visit(node: unknown, path: string): void {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      for (const needle of needles) {
        if (node.includes(needle)) {
          throw new Error(`只读响应脱敏失败：路径 "${path}" 的字符串值泄露了敏感内容 "${needle}"`);
        }
      }
      return;
    }
    if (typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (let index = 0; index < node.length; index++) {
        visit(node[index], `${path}[${index}]`);
      }
      return;
    }

    for (const [key, value] of Object.entries(node)) {
      const childPath = path === '$' ? `$.${key}` : `${path}.${key}`;
      if (FORBIDDEN_READ_MODEL_KEYS.has(key)) {
        throw new Error(`只读响应脱敏失败：路径 "${childPath}" 包含禁止暴露的字段名 "${key}"`);
      }
      visit(value, childPath);
    }
  }

  visit(payload, '$');
}
