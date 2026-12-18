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

  it('idempotently_upserts_by_external_key_preserves_untouched_fields_and_blocks_archived_or_duplicate_keys', async () => {
    const statuses = await listStatuses(actor, projectId);
    const started = statuses.find((s) => s.name === '进行中')!;

    // 1. First items import with externalKey + externalUrl creates 1 item
    const firstImport = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([
        {
          externalKey: 'REQ-100',
          externalUrl: 'https://pm.lan/100',
          title: '初版需求',
          priority: 'high',
        },
      ]),
    );
    expect(firstImport.code).toBe(0);
    expect(firstImport.payload.data.created).toBe(1);
    expect(firstImport.payload.data.updated).toBe(0);
    expect(firstImport.payload.data.results[0].externalKey).toBe('REQ-100');
    const createdItem = firstImport.payload.data.results[0].item;
    expect(createdItem.externalKey).toBe('REQ-100');
    expect(createdItem.externalUrl).toBe('https://pm.lan/100');

    // 2. Update board fields via ext:REQ-100
    const boardUpdate = await invokeTb([
      'items',
      'update',
      '--project',
      projectCode,
      '--item',
      'ext:REQ-100',
      '--status',
      '进行中',
      '--due-date',
      '2026-12-25',
      '--assignee',
      'root',
    ]);
    expect(boardUpdate.code).toBe(0);
    expect(boardUpdate.payload.data.item.statusId).toBe(started.id);
    expect(boardUpdate.payload.data.item.dueDate).toBe('2026-12-25');

    // 3. Re-import with only externalKey + title: updates title, preserves status/dueDate/priority/externalUrl/assignee
    const secondImport = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([{ externalKey: 'REQ-100', title: '更新后需求' }]),
    );
    expect(secondImport.code).toBe(0);
    expect(secondImport.payload.data.created).toBe(0);
    expect(secondImport.payload.data.updated).toBe(1);
    expect(secondImport.payload.data.results[0].externalKey).toBe('REQ-100');
    const updatedItem = secondImport.payload.data.results[0].item;
    expect(updatedItem.id).toBe(createdItem.id);
    expect(updatedItem.title).toBe('更新后需求');
    expect(updatedItem.statusId).toBe(started.id);
    expect(updatedItem.dueDate).toBe('2026-12-25');
    expect(updatedItem.priority).toBe('high');
    expect(updatedItem.externalUrl).toBe('https://pm.lan/100');

    // 4. items get --item ext:REQ-100 returns externalKey, shortNumber, assigneeLogin, url
    const got = await invokeTb(['items', 'get', '--project', projectCode, '--item', 'ext:REQ-100']);
    expect(got.code).toBe(0);
    expect(got.payload.data.item.externalKey).toBe('REQ-100');
    expect(got.payload.data.item.externalUrl).toBe('https://pm.lan/100');
    expect(got.payload.data.shortNumber).toBe(`${projectCode}-${createdItem.number}`);
    expect(got.payload.data.assigneeLogin).toBe('root');
    expect(got.payload.data.url).toMatch(new RegExp(`/projects/${projectId}/items/${createdItem.id}$`));
    expect(got.payload.data.item.shortNumber).toBe(`${projectCode}-${createdItem.number}`);
    expect(got.payload.data.item.assigneeLogin).toBe('root');
    expect(got.payload.data.item.url).toBe(got.payload.data.url);

    // 5. Duplicate externalKey within the same batch fails preflight with zero writes
    const dupImport = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([
        { externalKey: 'DUP-1', title: '重复一' },
        { externalKey: 'DUP-1', title: '重复二' },
        { externalKey: 'DUP-CLEAN', title: '同批不应写入' },
      ]),
    );
    expect(dupImport.code).toBe(1);
    expect(dupImport.payload.error.code).toBe('INVALID_INPUT');
    expect(JSON.stringify(dupImport.payload.error)).toContain('DUP-1');
    const probeClean = await invokeTb(['items', 'get', '--project', projectCode, '--item', 'ext:DUP-CLEAN']);
    expect(probeClean.code).toBe(1);
    expect(probeClean.payload.error.code).toBe('NOT_FOUND');

    // 6. Archive ext:REQ-100, then re-importing externalKey REQ-100 fails preflight with CONFLICT and creates no duplicate
    const archived = await invokeTb(['items', 'archive', '--project', projectCode, '--item', 'ext:REQ-100']);
    expect(archived.code).toBe(0);

    const archivedReimport = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([
        { externalKey: 'REQ-100', title: '不应重建已归档外部单' },
        { externalKey: 'REQ-AFTER-ARCHIVED', title: '同批不应写入' },
      ]),
    );
    expect(archivedReimport.code).toBe(1);
    expect(archivedReimport.payload.error.code).toBe('CONFLICT');
    expect(JSON.stringify(archivedReimport.payload.error)).toContain('已归档');

    const checkNoDup = await invokeTb([
      'items',
      'list',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--archived',
      '--search',
      '不应重建已归档外部单',
    ]);
    expect(checkNoDup.code).toBe(0);
    expect(checkNoDup.payload.data.items).toHaveLength(0);

    // 7. CSV import with 外部编号,外部链接,标题 headers works idempotently
    const csvCreate = '外部编号,外部链接,标题\nREQ-CSV-1,https://pm.lan/csv-1,CSV外部需求\n';
    const csvRes1 = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'csv'],
      csvCreate,
    );
    expect(csvRes1.code).toBe(0);
    expect(csvRes1.payload.data.created).toBe(1);
    expect(csvRes1.payload.data.updated).toBe(0);
    expect(csvRes1.payload.data.results[0].externalKey).toBe('REQ-CSV-1');

    const csvUpdate = '外部编号,外部链接,标题\nREQ-CSV-1,,CSV外部需求-更新\n';
    const csvRes2 = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'csv'],
      csvUpdate,
    );
    expect(csvRes2.code).toBe(0);
    expect(csvRes2.payload.data.created).toBe(0);
    expect(csvRes2.payload.data.updated).toBe(1);
    expect(csvRes2.payload.data.results[0].item.title).toBe('CSV外部需求-更新');
    expect(csvRes2.payload.data.results[0].item.externalUrl).toBe('https://pm.lan/csv-1');
  });

  it('supports_external_key_and_url_on_items_create_update_and_import_modes', async () => {
    // 1. CLI create & update with --external-key / --external-url and none clearing
    const cliCreate = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      'CLI外部编号创建',
      '--external-key',
      'CLI-101',
      '--external-url',
      'https://pm.lan/cli-101',
    ]);
    expect(cliCreate.code).toBe(0);
    expect(cliCreate.payload.data.item.externalKey).toBe('CLI-101');
    expect(cliCreate.payload.data.item.externalUrl).toBe('https://pm.lan/cli-101');

    const unassignedGet = await invokeTb(['items', 'get', '--project', projectCode, '--item', 'ext:CLI-101']);
    expect(unassignedGet.code).toBe(0);
    expect(unassignedGet.payload.data.assigneeLogin).toBeNull();

    const clearUrl = await invokeTb([
      'items',
      'update',
      '--project',
      projectCode,
      '--item',
      'ext:CLI-101',
      '--external-url',
      'none',
    ]);
    expect(clearUrl.code).toBe(0);
    expect(clearUrl.payload.data.item.externalKey).toBe('CLI-101');
    expect(clearUrl.payload.data.item.externalUrl).toBeNull();

    const clearKey = await invokeTb([
      'items',
      'update',
      '--project',
      projectCode,
      '--item',
      'ext:CLI-101',
      '--external-key',
      'null',
    ]);
    expect(clearKey.code).toBe(0);
    expect(clearKey.payload.data.item.externalKey).toBeNull();

    // 2. --input JSON support for externalKey / externalUrl
    const inputCreate = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--input',
      JSON.stringify({ title: 'Input外部编号', externalKey: 'CLI-102', externalUrl: 'https://pm.lan/cli-102' }),
    ]);
    expect(inputCreate.code).toBe(0);
    expect(inputCreate.payload.data.item.externalKey).toBe('CLI-102');

    // 3. create-only / update-only mode enforcement + snake_case aliases
    const createOnlyFail = await invokeTb(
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
        '--mode',
        'create-only',
      ],
      JSON.stringify([{ external_key: 'CLI-102', title: '不允许create-only更新' }]),
    );
    expect(createOnlyFail.code).toBe(1);
    expect(createOnlyFail.payload.error.code).toBe('INVALID_INPUT');

    const updateOnlyFail = await invokeTb(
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
        '--mode',
        'update-only',
      ],
      JSON.stringify([{ externalKey: 'CLI-MISSING', title: '不存在的外部编号' }]),
    );
    expect(updateOnlyFail.code).toBe(1);

    const updateOnlyOk = await invokeTb(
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
        '--mode',
        'update-only',
      ],
      JSON.stringify([{ external_key: 'CLI-102', external_url: 'https://pm.lan/cli-102-v2', title: 'Input已更新' }]),
    );
    expect(updateOnlyOk.code).toBe(0);
    expect(updateOnlyOk.payload.data.updated).toBe(1);
    expect(updateOnlyOk.payload.data.results[0].item.externalUrl).toBe('https://pm.lan/cli-102-v2');
  });

  it('catches_archived_key_externalKey_collision_duplicate_target_bom_and_row_limit_in_preflight', async () => {
    // Seed two active items and one archived item
    const seed = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--format', 'json'],
      JSON.stringify([
        { title: '预检样本A', externalKey: 'PF-A' },
        { title: '预检样本B', externalKey: 'PF-B' },
        { title: '预检归档样本C', externalKey: 'PF-C' },
      ]),
    );
    expect(seed.code).toBe(0);
    const keyA = seed.payload.data.results[0].key as string;
    const keyB = seed.payload.data.results[1].key as string;
    const keyC = seed.payload.data.results[2].key as string;

    const archRes = await invokeTb(['items', 'archive', '--project', projectCode, '--item', keyC]);
    expect(archRes.code).toBe(0);

    // 1. Updating archived item by key fails in --dry-run with CONFLICT
    const archivedKeyDry = await invokeTb(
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
      JSON.stringify([{ key: keyC, title: '尝试更新已归档项' }]),
    );
    expect(archivedKeyDry.code).toBe(1);
    expect(archivedKeyDry.payload.error.code).toBe('CONFLICT');

    // 2. Updating keyB while assigning keyA's externalKey fails in --dry-run with CONFLICT
    const collisionDry = await invokeTb(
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
      JSON.stringify([{ key: keyB, externalKey: 'PF-A', title: '撞外部编号' }]),
    );
    expect(collisionDry.code).toBe(1);
    expect(collisionDry.payload.error.code).toBe('CONFLICT');

    // 3. Same batch targeting the same existing item via key + externalKey fails in --dry-run with CONFLICT
    const dupTargetDry = await invokeTb(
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
      JSON.stringify([
        { key: keyA, title: '第一次命中A' },
        { externalKey: 'PF-A', title: '第二次命中A' },
      ]),
    );
    expect(dupTargetDry.code).toBe(1);
    expect(dupTargetDry.payload.error.code).toBe('CONFLICT');

    // 4. UTF-8 BOM prefixed JSON imports cleanly
    const bomDry = await invokeTb(
      ['items', 'import', '--project', projectCode, '--scope', 'backlog', '--file', '-', '--dry-run'],
      `\uFEFF${JSON.stringify([{ title: '带 BOM 的 JSON 行' }])}`,
    );
    expect(bomDry.code).toBe(0);
    expect(bomDry.payload.data.toCreate).toBe(1);

    // 5. Non-object JSON array element rejected cleanly with INVALID_INPUT
    const badElem = await invokeTb(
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
      '[null]',
    );
    expect(badElem.code).toBe(1);
    expect(badElem.payload.error.code).toBe('INVALID_INPUT');

    // 6. Batch exceeding 1000 rows rejected with INVALID_INPUT
    const tooMany = Array.from({ length: 1001 }, (_, idx) => ({ title: `Row ${idx + 1}` }));
    const overLimit = await invokeTb(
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
      JSON.stringify(tooMany),
    );
    expect(overLimit.code).toBe(1);
    expect(overLimit.payload.error.code).toBe('INVALID_INPUT');
  });
});
