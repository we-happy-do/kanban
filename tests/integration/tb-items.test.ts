import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { seedReadProjects } from '../support/fixtures';
import { saveCustomField } from '../../src/server/work-items/custom-fields';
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

describe('tb items, links, and views commands', () => {
  let clean: () => Promise<void>;
  let projectCode: string;
  let projectId: string;
  let iterName: string;

  beforeAll(async () => {
    clean = await withTestDatabase();
    const seeded = await seedReadProjects();
    projectCode = seeded.one.project.code;
    projectId = seeded.one.project.id;
    iterName = seeded.one.iteration.name;
    await saveCustomField(seeded.actor, projectId, {
      name: '模块',
      fieldType: 'single_select',
      required: false,
      options: [{ label: '核心' }, { label: '边缘' }],
    });
  });

  afterAll(async () => {
    await clean?.();
  });

  it('supports_full_table_items_links_views_crud_and_export', async () => {
    const createdParent = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '父需求',
      '--type',
      'requirement',
      '--priority',
      'high',
      '--fields',
      '{"模块":"核心"}',
    ]);
    expect(createdParent.code).toBe(0);
    const parentNum = createdParent.payload.data.item.number;
    const parentKey = `${projectCode}-${parentNum}`;

    const createdChild = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '子任务A',
      '--type',
      'task',
      '--parent',
      parentKey,
      '--estimate-days',
      '2',
    ]);
    expect(createdChild.code).toBe(0);
    const childKey = `${projectCode}-${createdChild.payload.data.item.number}`;

    const listed = await invokeTb([
      'items',
      'list',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--search',
      '子任务A',
    ]);
    expect(listed.code).toBe(0);
    expect(listed.payload.data.items.some((i: { title: string }) => i.title === '子任务A')).toBe(true);

    const detail = await invokeTb(['items', 'get', '--project', projectCode, '--item', parentKey]);
    expect(detail.code).toBe(0);
    expect(detail.payload.data.item.title).toBe('父需求');

    const updated = await invokeTb([
      'items',
      'update',
      '--project',
      projectCode,
      '--item',
      childKey,
      '--title',
      '子任务A-改',
      '--priority',
      'urgent',
      '--assignee',
      'none',
    ]);
    expect(updated.code).toBe(0);
    expect(updated.payload.data.item.title).toBe('子任务A-改');
    expect(updated.payload.data.item.priority).toBe('urgent');

    const bulkDry = await invokeTb([
      'items',
      'bulk-update',
      '--project',
      projectCode,
      '--items',
      `${parentKey},${childKey}`,
      '--op',
      '{"kind":"priority","priority":"low"}',
      '--dry-run',
    ]);
    expect(bulkDry.code).toBe(0);
    expect(bulkDry.payload.dryRun).toBe(true);
    expect(bulkDry.payload.data.count).toBe(2);

    const bulkReal = await invokeTb([
      'items',
      'bulk-update',
      '--project',
      projectCode,
      '--items',
      `${parentKey},${childKey}`,
      '--op',
      '{"kind":"priority","priority":"low"}',
    ]);
    expect(bulkReal.code).toBe(0);
    expect(bulkReal.payload.data.updated).toBe(2);

    const moved = await invokeTb(['items', 'move', '--project', projectCode, '--items', childKey, '--to', iterName]);
    expect(moved.code).toBe(0);
    expect(moved.payload.data.moved).toBe(1);

    const reparented = await invokeTb([
      'items',
      'reparent',
      '--project',
      projectCode,
      '--items',
      childKey,
      '--parent',
      'none',
    ]);
    expect(reparented.code).toBe(0);
    expect(reparented.payload.data.updated).toBe(1);

    const linkCreated = await invokeTb([
      'links',
      'create',
      '--project',
      projectCode,
      '--from',
      parentKey,
      '--to',
      childKey,
      '--type',
      'blocks',
    ]);
    expect(linkCreated.code).toBe(0);
    const linkId = linkCreated.payload.data.link.id;

    const linksList = await invokeTb(['links', 'list', '--project', projectCode, '--item', parentKey]);
    expect(linksList.code).toBe(0);
    expect(linksList.payload.data.links.some((l: { id: string }) => l.id === linkId)).toBe(true);

    const linkDeleted = await invokeTb([
      'links',
      'delete',
      '--project',
      projectCode,
      '--item',
      parentKey,
      '--link-id',
      linkId,
    ]);
    expect(linkDeleted.code).toBe(0);

    const archived = await invokeTb(['items', 'archive', '--project', projectCode, '--item', childKey]);
    expect(archived.code).toBe(0);
    expect(archived.payload.data.item.archivedAt).not.toBeNull();

    const restored = await invokeTb(['items', 'restore', '--project', projectCode, '--item', childKey]);
    expect(restored.code).toBe(0);
    expect(restored.payload.data.item.archivedAt).toBeNull();

    const viewSaved = await invokeTb([
      'views',
      'save',
      '--project',
      projectCode,
      '--input',
      JSON.stringify({
        name: 'CLI 视图',
        kind: 'team',
        config: {
          columns: ['number', 'title', 'status', 'priority'],
          sort: [{ key: 'number', direction: 'asc' }],
          filters: {},
        },
      }),
    ]);
    expect(viewSaved.code).toBe(0);
    const viewId = viewSaved.payload.data.view.id;

    const viewsList = await invokeTb(['views', 'list', '--project', projectCode]);
    expect(viewsList.code).toBe(0);
    expect(viewsList.payload.data.views.some((v: { id: string }) => v.id === viewId)).toBe(true);

    const viewDeleted = await invokeTb(['views', 'delete', '--project', projectCode, '--view-id', viewId]);
    expect(viewDeleted.code).toBe(0);

    const exportedCsv = await invokeTb([
      'items',
      'export',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--format',
      'csv',
    ]);
    expect(exportedCsv.code).toBe(0);
    expect(exportedCsv.payload.data.csv).toContain('标题');
    expect(exportedCsv.payload.data.csv).toContain('父需求');

    const exportedJson = await invokeTb([
      'items',
      'export',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--format',
      'json',
    ]);
    expect(exportedJson.code).toBe(0);
    expect(Array.isArray(exportedJson.payload.data.items)).toBe(true);
  });

  it('rejects_dry_run_on_unsupported_write_command_without_writing', async () => {
    const res = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '不应被dry-run创建',
      '--dry-run',
    ]);
    expect(res.code).toBe(1);
    expect(res.payload.error.code).toBe('INVALID_INPUT');

    const check = await invokeTb([
      'items',
      'list',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--search',
      '不应被dry-run创建',
    ]);
    expect(check.code).toBe(0);
    expect(check.payload.data.items).toHaveLength(0);
  });

  it('rolls_back_all_groups_when_multi_source_move_fails_atomically', async () => {
    const backlogItem = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      'backlog',
      '--title',
      '批量移动原子探针-Backlog',
    ]);
    const iterItem = await invokeTb([
      'items',
      'create',
      '--project',
      projectCode,
      '--scope',
      iterName,
      '--title',
      '批量移动原子探针-Iter',
    ]);
    expect(backlogItem.code).toBe(0);
    expect(iterItem.code).toBe(0);
    const backlogKey = backlogItem.payload.data.key as string;
    const iterKey = iterItem.payload.data.key as string;

    // Moving [backlogKey, iterKey] -> iterName fails on iterKey (already in target) and MUST roll back backlogKey
    const failedMove = await invokeTb([
      'items',
      'move',
      '--project',
      projectCode,
      '--items',
      `${backlogKey},${iterKey}`,
      '--to',
      iterName,
    ]);
    expect(failedMove.code).toBe(1);

    const after = await invokeTb(['items', 'get', '--project', projectCode, '--item', backlogKey]);
    expect(after.code).toBe(0);
    expect(after.payload.data.item.scope).toEqual({ kind: 'backlog' });
  });
});
