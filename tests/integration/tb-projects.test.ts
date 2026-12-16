import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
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

describe('tb accounts and projects commands', () => {
  let clean: () => Promise<void>;

  beforeAll(async () => {
    clean = await withTestDatabase();
    await bootstrapAdmin({ login: 'admin', displayName: '本地管理员', password: 'AdminPassword123!' });
  });

  afterAll(async () => {
    await clean?.();
  });

  it('manages_workspace_accounts_and_full_project_lifecycle', async () => {
    const accList1 = await invokeTb(['accounts', 'list']);
    expect(accList1.code).toBe(0);
    expect(accList1.payload.ok).toBe(true);
    expect(accList1.payload.data.accounts.some((a: { login: string }) => a.login === 'admin')).toBe(true);

    const accCreate = await invokeTb(['accounts', 'create', '--login', 'cli_member', '--name', 'CLI 成员']);
    expect(accCreate.code).toBe(0);
    expect(accCreate.payload.data.account.login).toBe('cli_member');
    expect(typeof accCreate.payload.data.credential).toBe('string');

    const projCreate = await invokeTb([
      'projects',
      'create',
      '--code',
      'CLIT',
      '--name',
      'CLI 项目',
      '--description',
      '初始简介',
    ]);
    expect(projCreate.code).toBe(0);
    expect(projCreate.payload.data.project.code).toBe('CLIT');

    const projList = await invokeTb(['projects', 'list']);
    expect(projList.code).toBe(0);
    expect(projList.payload.data.projects.some((p: { code: string }) => p.code === 'CLIT')).toBe(true);

    const projGet = await invokeTb(['projects', 'get', '--project', 'CLIT']);
    expect(projGet.code).toBe(0);
    expect(projGet.payload.data.project.name).toBe('CLI 项目');

    const projUpdate = await invokeTb([
      'projects',
      'update',
      '--project',
      'CLIT',
      '--name',
      'CLI 项目新名',
      '--description',
      '更新后的简介',
    ]);
    expect(projUpdate.code).toBe(0);
    expect(projUpdate.payload.data.project.name).toBe('CLI 项目新名');

    const rejectCodeChange = await invokeTb(['projects', 'update', '--project', 'CLIT', '--code', 'NEWCODE']);
    expect(rejectCodeChange.code).toBe(1);
    expect(rejectCodeChange.payload.ok).toBe(false);
    expect(rejectCodeChange.payload.error.code).toBe('INVALID_INPUT');

    const cloned = await invokeTb([
      'projects',
      'create',
      '--code',
      'CLIT2',
      '--name',
      '克隆项目',
      '--clone-from',
      'CLIT',
    ]);
    expect(cloned.code).toBe(0);
    expect(cloned.payload.data.project.code).toBe('CLIT2');

    const archived = await invokeTb(['projects', 'archive', '--project', 'CLIT2']);
    expect(archived.code).toBe(0);
    expect(archived.payload.data.project.archivedAt).not.toBeNull();

    const unarchived = await invokeTb(['projects', 'unarchive', '--project', 'CLIT2']);
    expect(unarchived.code).toBe(0);
    expect(unarchived.payload.data.project.archivedAt).toBeNull();

    const deleteDryRun = await invokeTb(['projects', 'delete', '--project', 'CLIT2', '--dry-run']);
    expect(deleteDryRun.code).toBe(0);
    expect(deleteDryRun.payload.dryRun).toBe(true);
    expect(deleteDryRun.payload.data.project.code).toBe('CLIT2');

    const stillThere = await invokeTb(['projects', 'get', '--project', 'CLIT2']);
    expect(stillThere.code).toBe(0);

    const deleted = await invokeTb(['projects', 'delete', '--project', 'CLIT2', '--confirm-code', 'CLIT2']);
    expect(deleted.code).toBe(0);
    expect(deleted.payload.data.deleted.code).toBe('CLIT2');

    const afterDelete = await invokeTb(['projects', 'get', '--project', 'CLIT2']);
    expect(afterDelete.code).toBe(1);
    expect(afterDelete.payload.error.code).toBe('NOT_FOUND');
  });
});
