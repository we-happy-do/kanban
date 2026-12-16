import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { seedReadProjects } from '../support/fixtures';
import { saveCustomField, saveRequiredBuiltinFields } from '../../src/server/work-items/custom-fields';
import { getItem } from '../../src/server/work-items/commands';
import { transaction } from '../../src/server/db';
import { listStatuses } from '../../src/server/work-items/settings';
import { saveWorkflowRules } from '../../src/server/work-items/workflows';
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

describe('tb items import (JSON, CSV, dry-run, atomic rollback, continue-on-error)', () => {
  let clean: () => Promise<void>;
  let projectCode: string;
  let projectId: string;
  let actor: Awaited<ReturnType<typeof seedReadProjects>>['actor'];

  beforeAll(async () => {
    clean = await withTestDatabase();
    const seeded = await seedReadProjects();
    actor = seeded.actor;
    projectCode = seeded.one.project.code;
    projectId = seeded.one.project.id;
    await saveCustomField(actor, projectId, {
      name: '模块',
      fieldType: 'single_select',
      showInTable: true,
      required: false,
      options: [{ label: '核心' }, { label: '外围' }],
    });
  });

  afterAll(async () => {
    await clean?.();
  });

  it('imports_json_with_parentRef_topology_and_dry_run', async () => {
    const jsonPayload = JSON.stringify([
      { ref: 'sub-1', parentRef: 'epic-1', title: '子任务1', type: 'task', estimateDays: 1.5 },
      { ref: 'epic-1', title: '史诗需求1', type: 'requirement', fields: { 模块: '核心' } },
    ]);

    const dry = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--dry-run',
      ],
      jsonPayload,
    );
    expect(dry.code).toBe(0);
    expect(dry.payload.dryRun).toBe(true);
    expect(dry.payload.data.total).toBe(2);
    expect(dry.payload.data.toCreate).toBe(2);
    expect(dry.payload.data.toUpdate).toBe(0);
    expect(dry.payload.data.errors).toEqual([]);

    const real = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      jsonPayload,
    );
    expect(real.code).toBe(0);
    expect(real.payload.data.created).toBe(2);
    const parentResult = real.payload.data.results.find((r: { ref?: string }) => r.ref === 'epic-1');
    const childResult = real.payload.data.results.find((r: { ref?: string }) => r.ref === 'sub-1');
    expect(childResult.item.parentId).toBe(parentResult.item.id);
  });

  it('roundtrips_csv_export_with_formula_guard_and_upsert', async () => {
    const formulaItem = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '=SUM(A1)',
      '--fields',
      '{"模块":"核心"}',
    ]);
    expect(formulaItem.code).toBe(0);
    const key = formulaItem.payload.data.key as string;

    const exported = await invokeTb([
      'items',
      'export',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--format',
      'csv',
    ]);
    expect(exported.code).toBe(0);
    const csvText = exported.payload.data.csv as string;
    const csvWithNewRow = `${csvText.trimEnd()}\n"","CSV新建任务","未开始","","任务","高","","","3","外围"\n`;

    const imported = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'csv',
        '--mode',
        'upsert',
      ],
      csvWithNewRow,
    );
    expect(imported.code).toBe(0);
    expect(imported.payload.data.created).toBe(1);
    expect(imported.payload.data.updated).toBeGreaterThanOrEqual(1);

    const checkFormula = await invokeTb(['items', 'get', '--project', projectCode, '--item', key]);
    expect(checkFormula.code).toBe(0);
    expect(checkFormula.payload.data.item.title).toBe('=SUM(A1)');
  });

  it('rolls_back_entire_batch_on_mid_flight_domain_error_and_supports_continue_on_error', async () => {
    const statuses = await listStatuses(actor, projectId);
    const unstarted = statuses.find((s) => s.category === 'unstarted')!;
    const started = statuses.find((s) => s.category === 'started')!;
    const completed = statuses.find((s) => s.category === 'completed')!;

    await saveWorkflowRules(actor, projectId, 'task', {
      enforceTransitions: true,
      transitions: [{ fromStatusId: unstarted.id, toStatusId: started.id }],
    });

    const target = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '受限任务',
      '--type',
      'task',
    ]);
    expect(target.code).toBe(0);
    const targetKey = target.payload.data.key as string;

    const batchJson = JSON.stringify([
      { title: '回滚探针任务', type: 'task' },
      { key: targetKey, status: completed.name },
    ]);

    const atomicFail = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      batchJson,
    );
    expect(atomicFail.code).toBe(1);

    const probeSearch = await invokeTb([
      'items',
      'list',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--search',
      '回滚探针任务',
    ]);
    expect(probeSearch.code).toBe(0);
    expect(probeSearch.payload.data.items).toHaveLength(0);

    const partial = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--continue-on-error',
      ],
      batchJson,
    );
    expect(partial.code).toBe(0);
    expect(partial.payload.data.created).toBe(1);
    expect(partial.payload.data.failed).toHaveLength(1);
  });

  it('rejects_moving_updated_item_into_archived_iteration_in_atomic_import', async () => {
    const iter = await invokeTb([
      'settings',
      'iterations',
      'save',
      '--project',
      projectCode,
      '--name',
      'Archived-Iter-Check',
      '--start-date',
      '2026-11-01',
      '--end-date',
      '2026-11-14',
    ]);
    expect(iter.code).toBe(0);
    const archivedIter = await invokeTb([
      'settings',
      'iterations',
      'archive',
      '--project',
      projectCode,
      '--id',
      'Archived-Iter-Check',
    ]);
    expect(archivedIter.code).toBe(0);

    const created = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '禁止移入归档迭代',
    ]);
    expect(created.code).toBe(0);
    const key = created.payload.data.key as string;

    const res = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([{ key, scope: 'Archived-Iter-Check' }]),
    );
    expect(res.code).toBe(1);
  });

  it('does_not_create_orphans_or_cyclic_items_under_continue_on_error', async () => {
    // 1. Cycle rows must NOT be created under --continue-on-error
    const cycleRes = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--continue-on-error',
      ],
      JSON.stringify([
        { ref: 'cyc-a', parentRef: 'cyc-b', title: '环任务A' },
        { ref: 'cyc-b', parentRef: 'cyc-a', title: '环任务B' },
      ]),
    );
    expect(cycleRes.payload.data.created).toBe(0);
    expect(cycleRes.payload.data.failed.length).toBeGreaterThan(0);

    // 2. When parent creation fails at runtime, dependent child must fail instead of creating an orphan
    const orphanRes = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--continue-on-error',
      ],
      JSON.stringify([
        { ref: 'bad-parent', title: '非法日期父任务', startDate: '2026-12-20', dueDate: '2026-12-01' },
        { ref: 'dep-child', parentRef: 'bad-parent', title: '依赖子任务不应成孤儿' },
      ]),
    );
    expect(orphanRes.payload.data.created).toBe(0);
    expect(orphanRes.payload.data.failed.length).toBe(2);
  });

  it('fails_dry_run_preflight_on_invalid_calendar_date_and_returns_fresh_version_after_cross_scope_update', async () => {
    // 1. Invalid calendar date must fail in --dry-run preflight
    const badDateDry = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--dry-run',
      ],
      JSON.stringify([{ title: '非法日历日期任务', dueDate: '2026-02-30' }]),
    );
    expect(badDateDry.code).toBe(1);
    expect(badDateDry.payload.error.code).toBe('INVALID_INPUT');

    // 2. Cross-scope update must return fresh DB version
    const iter = await invokeTb([
      'settings',
      'iterations',
      'save',
      '--project',
      projectCode,
      '--name',
      'Version-Check-Iter',
      '--start-date',
      '2026-12-01',
      '--end-date',
      '2026-12-14',
    ]);
    expect(iter.code).toBe(0);

    const created = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '跨迭代版本检查',
    ]);
    expect(created.code).toBe(0);
    const key = created.payload.data.key as string;

    const updated = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([{ key, title: '跨迭代版本检查-已改', scope: 'Version-Check-Iter' }]),
    );
    expect(updated.code).toBe(0);
    const returnedVersion = updated.payload.data.results[0].item.version as number;

    const dbState = await invokeTb(['items', 'get', '--project', projectCode, '--item', key]);
    expect(dbState.code).toBe(0);
    expect(returnedVersion).toBe(dbState.payload.data.item.version);
  });

  it('keeps_single_row_edit_and_move_atomic_under_continue_on_error', async () => {
    const iter = await invokeTb([
      'settings',
      'iterations',
      'save',
      '--project',
      projectCode,
      '--name',
      'Atomic-Move-Target',
      '--start-date',
      '2026-12-15',
      '--end-date',
      '2026-12-28',
    ]);
    expect(iter.code).toBe(0);

    const itemA = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '同批成功行',
    ]);
    const itemB = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '原子回滚原始标题',
    ]);
    expect(itemA.code).toBe(0);
    expect(itemB.code).toBe(0);
    const keyA = itemA.payload.data.key as string;
    const keyB = itemB.payload.data.key as string;

    let pendingImport!: ReturnType<typeof invokeTb>;
    await transaction(async (lockClient) => {
      await lockClient.query('select id from projects where id=$1 for update', [projectId]);
      await lockClient.query(
        `update iterations set archived_at=clock_timestamp() where project_id=$1 and name='Atomic-Move-Target'`,
        [projectId],
      );
      pendingImport = invokeTb(
        [
          'items',
          'import',
          '--project',
          projectCode,
          '--scope',
          'backlog',
          '--file',
          '-',
          '--format',
          'json',
          '--continue-on-error',
        ],
        JSON.stringify([
          { key: keyA, title: '同批成功行-已更新' },
          { key: keyB, title: '不应残留的半提交标题', scope: 'Atomic-Move-Target' },
        ]),
      );
      await new Promise((r) => setTimeout(r, 80));
    });

    const res = await pendingImport;
    expect(res.code).toBe(0);
    expect(res.payload.data.updated).toBe(1);
    expect(res.payload.data.failed).toHaveLength(1);

    const checkB = await invokeTb(['items', 'get', '--project', projectCode, '--item', keyB]);
    expect(checkB.code).toBe(0);
    expect(checkB.payload.data.item.title).toBe('原子回滚原始标题');
    expect(checkB.payload.data.item.scope).toEqual({ kind: 'backlog' });
  });

  it('validates_project_required_builtin_and_custom_fields_during_dry_run_preflight', async () => {
    const reqField = await saveCustomField(actor, projectId, {
      name: '必填业务线',
      fieldType: 'single_select',
      showInTable: true,
      required: true,
      options: [{ label: '平台' }, { label: '增长' }],
    });
    await saveRequiredBuiltinFields(actor, projectId, ['dueDate']);

    try {
      // 1. Missing required builtin & custom field fails in --dry-run
      const missingDry = await invokeTb(
        [
          'items',
          'import',
          '--project',
          projectCode,
          '--scope',
          'backlog',
          '--file',
          '-',
          '--format',
          'json',
          '--dry-run',
        ],
        JSON.stringify([{ title: '缺少必填项任务' }]),
      );
      expect(missingDry.code).toBe(1);
      expect(missingDry.payload.error.code).toBe('INVALID_INPUT');
      expect(JSON.stringify(missingDry.payload.error.details)).toContain('截止日期');
      expect(JSON.stringify(missingDry.payload.error.details)).toContain('必填业务线');

      // 2. Child row via parentRef inherits parent's required custom field and passes dry-run & real import
      const inheritedPayload = JSON.stringify([
        { ref: 'req-parent', title: '带必填父任务', dueDate: '2026-12-20', fields: { 必填业务线: '平台' } },
        { ref: 'req-child', parentRef: 'req-parent', title: '继承必填子任务', dueDate: '2026-12-18' },
      ]);
      const inheritDry = await invokeTb(
        [
          'items',
          'import',
          '--project',
          projectCode,
          '--scope',
          'backlog',
          '--file',
          '-',
          '--format',
          'json',
          '--dry-run',
        ],
        inheritedPayload,
      );
      expect(inheritDry.code).toBe(0);
      expect(inheritDry.payload.data.toCreate).toBe(2);

      const inheritReal = await invokeTb(
        ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
        inheritedPayload,
      );
      expect(inheritReal.code).toBe(0);
      expect(inheritReal.payload.data.created).toBe(2);
      const createdKey = inheritReal.payload.data.results[0].key as string;

      // 3. Clearing a required builtin or custom field on update fails in --dry-run
      const clearDry = await invokeTb(
        [
          'items',
          'import',
          '--project',
          projectCode,
          '--scope',
          'backlog',
          '--file',
          '-',
          '--format',
          'json',
          '--dry-run',
        ],
        JSON.stringify([{ key: createdKey, dueDate: null }]),
      );
      expect(clearDry.code).toBe(1);
      expect(JSON.stringify(clearDry.payload.error.details)).toContain('截止日期');
    } finally {
      await saveRequiredBuiltinFields(actor, projectId, []);
      await saveCustomField(actor, projectId, { id: reqField.id, name: reqField.name, required: false });
    }
  });

  it('roundtrips_json_export_for_parent_with_rolled_up_child_estimates', async () => {
    const parentRes = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      'JSON回环父任务',
    ]);
    expect(parentRes.code).toBe(0);
    const parentKey = parentRes.payload.data.key as string;
    const parentId = parentRes.payload.data.item.id as string;

    const childRes = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      'JSON回环子任务',
      '--parent',
      parentKey,
      '--estimate-days',
      '2',
    ]);
    expect(childRes.code).toBe(0);

    const exported = await invokeTb([
      'items',
      'export',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--format',
      'json',
    ]);
    expect(exported.code).toBe(0);
    const exportedItems = exported.payload.data.items as Array<{
      id: string;
      estimateDays: number | null;
      estimateRolledUp: boolean;
    }>;
    const exportedParent = exportedItems.find((item) => item.id === parentId);
    expect(exportedParent?.estimateRolledUp).toBe(true);
    expect(exportedParent?.estimateDays).toBe(2);

    const editedExport = exportedItems.map((item) =>
      item.id === parentId ? { ...item, title: 'JSON回环父任务-已更新' } : item,
    );
    const reimported = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify(editedExport),
    );
    expect(reimported.code).toBe(0);
    expect(reimported.payload.data.failed).toEqual([]);

    const parentRow = await getItem(actor, projectId, parentId);
    expect(parentRow.title).toBe('JSON回环父任务-已更新');
    expect(parentRow.estimateDays).toBeNull();

    // Direct manual JSON edit of a parent's estimateDays (without estimateRolledUp) must still fail
    const manualDirectEdit = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([{ key: parentKey, estimateDays: 5 }]),
    );
    expect(manualDirectEdit.code).toBe(1);
  });

  it('rejects_single_date_update_conflicting_with_saved_date_during_dry_run', async () => {
    const created = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '单边日期预检任务',
      '--start-date',
      '2026-12-10',
      '--due-date',
      '2026-12-20',
    ]);
    expect(created.code).toBe(0);
    const key = created.payload.data.key as string;

    const badDueOnly = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--dry-run',
      ],
      JSON.stringify([{ key, dueDate: '2026-12-01' }]),
    );
    expect(badDueOnly.code).toBe(1);
    expect(badDueOnly.payload.error.code).toBe('INVALID_INPUT');
    expect(JSON.stringify(badDueOnly.payload.error.details)).toContain('开始日期不能晚于截止日期');

    const badStartOnly = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--dry-run',
      ],
      JSON.stringify([{ key, startDate: '2026-12-25' }]),
    );
    expect(badStartOnly.code).toBe(1);
    expect(badStartOnly.payload.error.code).toBe('INVALID_INPUT');
    expect(JSON.stringify(badStartOnly.payload.error.details)).toContain('开始日期不能晚于截止日期');

    const clearStartAndMoveDue = await invokeTb(
      [
        'items',
        'import',
        '--project',
        projectCode,
        '--scope',
        'backlog',
        '--file',
        '-',
        '--format',
        'json',
        '--dry-run',
      ],
      JSON.stringify([{ key, startDate: null, dueDate: '2026-12-01' }]),
    );
    expect(clearStartAndMoveDue.code).toBe(0);
  });
});
