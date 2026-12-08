import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { isPrivateLanOrLoopbackHost } from '@/server/accounts/auth';
import { adminInit, adminResetPassword, adminStatus } from '../../scripts/cli/admin';
import {
  assertDbMutationAllowed,
  dbMigrate,
  dbStart,
  dbStatus,
  dbStop,
  isTestProcessEnv,
  parseComposePsJson,
  resolveDefaultDbTarget,
  resolveTargetDatabase,
} from '../../scripts/cli/db';
import { detectLanIpv4Addresses } from '../../scripts/cli/network';
import { CliError } from '../../scripts/cli/types';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function ipv4Entry(address: string, internal = false) {
  return { address, netmask: '255.255.255.0', family: 'IPv4' as const, mac: '', internal, cidr: `${address}/24` };
}

function createTempEnvDir(envExampleContent?: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'cli-isolation-'));
  if (envExampleContent !== undefined) {
    writeFileSync(path.join(dir, '.env.example'), envExampleContent, 'utf8');
  }
  return dir;
}

function captureError(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

async function captureAsyncError(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('cli-isolation: target database resolution', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('resolves dev and test database specs strictly from .env.example', () => {
    expect(resolveTargetDatabase('dev', REPO_ROOT)).toEqual({
      target: 'dev',
      service: 'postgres',
      databaseUrl: 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev',
      host: '127.0.0.1',
      port: 55432,
      database: 'kanban_dev',
      user: 'kanban_dev',
      persistent: true,
    });

    expect(resolveTargetDatabase('test', REPO_ROOT)).toEqual({
      target: 'test',
      service: 'postgres-test',
      databaseUrl: 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test',
      host: '127.0.0.1',
      port: 55433,
      database: 'kanban_test',
      user: 'kanban_test',
      persistent: false,
    });
  });

  it('ignores ambient DATABASE_URL and TEST_DATABASE_URL from process.env', () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://prod_user:prod_secret@prod.example.com:5432/prod_db');
    vi.stubEnv('TEST_DATABASE_URL', 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev');

    expect(resolveTargetDatabase('dev', REPO_ROOT)).toMatchObject({ port: 55432, database: 'kanban_dev' });
    expect(resolveTargetDatabase('test', REPO_ROOT)).toMatchObject({ port: 55433, database: 'kanban_test' });
  });

  it('throws CliError(exitCode=2) when .env.example is missing or tampered', async () => {
    const missingDir = createTempEnvDir();
    try {
      const missingErr = captureError(() => resolveTargetDatabase('dev', missingDir));
      expect(missingErr).toBeInstanceOf(CliError);
      expect(missingErr).toMatchObject({ exitCode: 2, code: 'invalid_target_db_config' });
      expect(() => dbStatus(missingDir, 'dev')).toThrow(CliError);
      await expect(adminStatus(missingDir, 'dev')).rejects.toMatchObject({
        exitCode: 2,
        code: 'invalid_target_db_config',
      });
    } finally {
      rmSync(missingDir, { recursive: true, force: true });
    }

    const tamperedCases: Array<['dev' | 'test', string]> = [
      ['dev', 'DATABASE_URL=postgresql://kanban_dev:secret@localhost:55432/kanban_dev'],
      ['dev', 'DATABASE_URL=postgresql://kanban_dev:secret@127.0.0.1:55433/kanban_dev'],
      ['dev', 'DATABASE_URL=postgresql://kanban_dev:secret@127.0.0.1:55432/other_db'],
      ['test', 'TEST_DATABASE_URL=postgresql://postgres:secret@127.0.0.1:55433/kanban_test'],
      ['test', 'TEST_DATABASE_URL=postgresql://kanban_test:secret@127.0.0.1:55433/kanban_test?sslmode=disable'],
    ];

    for (const [target, content] of tamperedCases) {
      const dir = createTempEnvDir(content);
      try {
        const caught = captureError(() => resolveTargetDatabase(target, dir));
        expect(caught).toBeInstanceOf(CliError);
        expect(caught).toMatchObject({ exitCode: 2, code: 'invalid_target_db_config' });
        expect((caught as CliError).message).not.toContain('secret');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe('cli-isolation: test process detection & dev DB guard', () => {
  it('detects test environment and resolves default db target safely', () => {
    expect(isTestProcessEnv({ NODE_ENV: 'test' })).toBe(true);
    expect(isTestProcessEnv({ VITEST: 'true' })).toBe(true);
    expect(isTestProcessEnv({ PLAYWRIGHT_TEST: '1' })).toBe(true);
    expect(isTestProcessEnv({})).toBe(false);
    expect(isTestProcessEnv({ NODE_ENV: 'development' })).toBe(false);
    expect(isTestProcessEnv({ NODE_ENV: 'production' })).toBe(false);
    expect(isTestProcessEnv({ VITEST: 'false', PLAYWRIGHT_TEST: '0' })).toBe(false);

    expect(resolveDefaultDbTarget(undefined, { NODE_ENV: 'test' })).toBe('test');
    expect(resolveDefaultDbTarget(undefined, { VITEST: 'true' })).toBe('test');
    expect(resolveDefaultDbTarget(undefined, { PLAYWRIGHT_TEST: '1' })).toBe('test');
    expect(resolveDefaultDbTarget(undefined, {})).toBe('dev');
    expect(resolveDefaultDbTarget('dev', { VITEST: 'true' })).toBe('dev');
    expect(resolveDefaultDbTarget('test', {})).toBe('test');
  });

  it('blocks dev DB mutation in test environments unless allowDevDb is true', () => {
    for (const env of [{ VITEST: 'true' }, { NODE_ENV: 'test' }, { PLAYWRIGHT_TEST: '1' }]) {
      const caught = captureError(() => assertDbMutationAllowed('dev', { env }));
      expect(caught).toBeInstanceOf(CliError);
      expect(caught).toMatchObject({ exitCode: 2, code: 'dev_db_blocked_in_test' });
      expect(() => assertDbMutationAllowed('dev', { allowDevDb: true, env })).not.toThrow();
      expect(() => assertDbMutationAllowed('test', { env })).not.toThrow();
    }
    expect(() => assertDbMutationAllowed('dev', { env: {} })).not.toThrow();
  });

  it('blocks dev DB operations in dbStart, dbStop, dbMigrate, adminInit, adminResetPassword when in test env', async () => {
    const env = { VITEST: 'true' };
    for (const fn of [
      () => dbStart(REPO_ROOT, 'dev', { env, quiet: true }),
      () => dbStop(REPO_ROOT, 'dev', { env, quiet: true }),
      () => dbStop(REPO_ROOT, 'all', { env, quiet: true }),
      () => dbMigrate(REPO_ROOT, 'dev', { env, quiet: true }),
    ]) {
      const caught = captureError(fn);
      expect(caught).toBeInstanceOf(CliError);
      expect(caught).toMatchObject({ exitCode: 2, code: 'dev_db_blocked_in_test' });
    }

    await expect(
      adminInit(REPO_ROOT, 'dev', { login: 'admin', displayName: '管理员', password: 'password123', env }),
    ).rejects.toMatchObject({ exitCode: 2, code: 'dev_db_blocked_in_test' });

    await expect(
      adminResetPassword(REPO_ROOT, 'dev', { login: 'admin', password: 'password123', env }),
    ).rejects.toMatchObject({ exitCode: 2, code: 'dev_db_blocked_in_test' });
  });
});

describe('cli-isolation: LAN IPv4 detection', () => {
  it('returns deduplicated valid private IPv4 addresses from real os.networkInterfaces()', () => {
    const ips = detectLanIpv4Addresses();
    expect(Array.isArray(ips)).toBe(true);
    expect(new Set(ips).size).toBe(ips.length);
    for (const ip of ips) {
      expect(isIPv4(ip)).toBe(true);
      expect(ip.startsWith('127.')).toBe(false);
      expect(isPrivateLanOrLoopbackHost(ip)).toBe(true);
    }
  });

  it('deduplicates, filters non-private/loopback/link-local addresses, and prioritizes RFC 1918', () => {
    const ips = detectLanIpv4Addresses({
      lo: [ipv4Entry('127.0.0.1', true)],
      docker0: [ipv4Entry('172.17.0.1')],
      wan0: [ipv4Entry('8.8.8.8'), ipv4Entry('169.254.10.20')],
      wlan0: [
        ipv4Entry('10.65.77.123'),
        {
          address: 'fd00::1',
          netmask: 'ffff::',
          family: 'IPv6',
          mac: '',
          internal: false,
          scopeid: 0,
          cidr: 'fd00::1/64',
        },
      ],
      eth0: [ipv4Entry('192.168.1.50'), ipv4Entry('10.65.77.123')],
    });
    expect(ips).toEqual(['192.168.1.50', '10.65.77.123', '172.17.0.1']);
  });
});

describe('cli-isolation: compose.dev.yaml decoupling', () => {
  it('removes postgres depends_on and adds healthcheck matching postgres-test', () => {
    const raw = readFileSync(path.join(REPO_ROOT, 'compose.dev.yaml'), 'utf8');
    const parsed = parseYaml(raw) as {
      services: {
        postgres: { ports?: string[]; volumes?: string[]; depends_on?: unknown; healthcheck?: { test?: string[] } };
        'postgres-test': { ports?: string[]; tmpfs?: string[]; healthcheck?: { test?: string[] } };
      };
    };

    expect(parsed.services.postgres.depends_on).toBeUndefined();
    expect(parsed.services.postgres.ports).toEqual(['127.0.0.1:55432:5432']);
    expect(parsed.services.postgres.volumes).toEqual(['development:/var/lib/postgresql/data']);
    expect(parsed.services.postgres.healthcheck).toEqual(parsed.services['postgres-test'].healthcheck);
    expect(parsed.services.postgres.healthcheck?.test).toEqual([
      'CMD-SHELL',
      'pg_isready -h 127.0.0.1 -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"',
    ]);
    expect(parsed.services['postgres-test'].ports).toEqual(['127.0.0.1:55433:5432']);
    expect(parsed.services['postgres-test'].tmpfs).toEqual(['/var/lib/postgresql/data']);
  });
});

describe('cli-isolation: compose ps JSON parser & subprocess isolation', () => {
  afterEach(() => {
    vi.doUnmock('node:child_process');
    vi.doUnmock('pg');
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('parses empty, JSON array, NDJSON, and single-object compose ps outputs', () => {
    expect(parseComposePsJson('')).toEqual([]);
    expect(parseComposePsJson('   \n  ')).toEqual([]);
    expect(
      parseComposePsJson(
        JSON.stringify([
          { Service: 'postgres', State: 'running', Health: 'healthy' },
          { Service: 'postgres-test', State: 'exited', Health: '' },
        ]),
      ),
    ).toEqual([
      { service: 'postgres', state: 'running', health: 'healthy' },
      { service: 'postgres-test', state: 'exited', health: '' },
    ]);
    expect(
      parseComposePsJson(
        [
          '{"Service":"postgres","State":"running","Health":"healthy"}',
          '{"service":"postgres-test","state":"running","health":"starting"}',
        ].join('\n'),
      ),
    ).toEqual([
      { service: 'postgres', state: 'running', health: 'healthy' },
      { service: 'postgres-test', state: 'running', health: 'starting' },
    ]);
    expect(parseComposePsJson('{\n  "Service": "postgres-test",\n  "State": "running"\n}')).toEqual([
      { service: 'postgres-test', state: 'running', health: '' },
    ]);
  });

  it('routes quiet child stdout to stderr in dbStart/dbStop/dbMigrate and never calls down -v', async () => {
    const spawnCalls: Array<{ cmd: string; args: string[]; opts: Record<string, unknown> }> = [];
    vi.resetModules();
    vi.doMock('node:child_process', () => ({
      spawnSync: (cmd: string, args: string[], opts: Record<string, unknown>) => {
        spawnCalls.push({ cmd, args, opts });
        if (args.includes('ps')) {
          return {
            status: 0,
            stdout: '{"Service":"postgres-test","State":"running","Health":"healthy"}\n',
            stderr: '',
          };
        }
        return { status: 0, stdout: 'child-stdout-line\n', stderr: 'child-stderr-line\n' };
      },
      execFileSync: vi.fn(),
    }));

    const stderrChunks: string[] = [];
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });

    const dbMod = await import('../../scripts/cli/db');
    expect(dbMod.dbStart(REPO_ROOT, 'test', { quiet: true })).toMatchObject({
      target: 'test',
      service: 'postgres-test',
      port: 55433,
      database: 'kanban_test',
      running: true,
      healthy: true,
    });
    expect(dbMod.dbMigrate(REPO_ROOT, 'test', { quiet: true })).toEqual({
      target: 'test',
      database: 'kanban_test',
      port: 55433,
    });
    expect(dbMod.dbStop(REPO_ROOT, 'test', { quiet: true })).toHaveLength(1);

    const statusAll = dbMod.dbStatus(REPO_ROOT, 'all');
    expect(statusAll).toHaveLength(2);
    expect(statusAll[0]).toMatchObject({ target: 'dev', running: false });
    expect(statusAll[1]).toMatchObject({ target: 'test', healthy: true });

    expect(stdoutSpy).not.toHaveBeenCalled();
    expect(stderrChunks.join('')).toContain('child-stdout-line');
    expect(stderrChunks.join('')).toContain('child-stderr-line');
    expect(spawnCalls.find((c) => c.args.includes('up'))?.args).toEqual([
      'compose',
      '-f',
      'compose.dev.yaml',
      'up',
      '-d',
      '--wait',
      '--wait-timeout',
      '60',
      'postgres-test',
    ]);
    expect(spawnCalls.find((c) => c.args.includes('stop'))?.args).toEqual([
      'compose',
      '-f',
      'compose.dev.yaml',
      'stop',
      'postgres-test',
    ]);

    const migrateCall = spawnCalls.find((c) => c.args.includes('db:migrate'));
    expect(migrateCall?.cmd).toBe('npm');
    expect(migrateCall?.args).toEqual(['run', 'db:migrate']);
    expect((migrateCall?.opts.env as Record<string, string>).DATABASE_URL).toBe(
      'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test',
    );
    for (const call of spawnCalls) {
      expect(call.args).not.toContain('-v');
      expect(call.args).not.toContain('down');
      expect(call.args).not.toContain('rm');
    }

    stderrSpy.mockRestore();
    stdoutSpy.mockRestore();
  });

  it('handles adminStatus reachable/42P01/unreachable and isolates adminInit/adminResetPassword via tsx stdin', async () => {
    type ClientMode = 'unreachable' | 'unmigrated' | 'empty' | 'initialized';
    const execCalls: Array<{ file: string; args: string[]; opts: Record<string, unknown> }> = [];
    let clientMode: ClientMode = 'unreachable';
    let endCalled = 0;

    vi.resetModules();
    vi.doMock('pg', () => ({
      Client: class MockClient {
        on() {
          return this;
        }
        async connect() {
          if (clientMode === 'unreachable') throw new Error('ECONNREFUSED');
        }
        async query() {
          if (clientMode === 'unmigrated') {
            throw Object.assign(new Error('relation "accounts" does not exist'), { code: '42P01' });
          }
          if (clientMode === 'empty') return { rows: [{ hasAccounts: false, hasDefaultAdmin: false }] };
          return { rows: [{ hasAccounts: true, hasDefaultAdmin: true }] };
        }
        async end() {
          endCalled += 1;
        }
      },
    }));
    vi.doMock('node:child_process', () => ({
      execFileSync: (file: string, args: string[], opts: Record<string, unknown>) => {
        execCalls.push({ file, args, opts });
        return 'ok\n';
      },
      spawnSync: vi.fn(),
    }));

    const adminMod = await import('../../scripts/cli/admin');
    const { CliError: FreshCliError } = await import('../../scripts/cli/types');

    const statusCases: Array<[ClientMode, { reachable: boolean; hasAccounts: boolean; hasDefaultAdmin: boolean }]> = [
      ['unreachable', { reachable: false, hasAccounts: false, hasDefaultAdmin: false }],
      ['unmigrated', { reachable: true, hasAccounts: false, hasDefaultAdmin: false }],
      ['empty', { reachable: true, hasAccounts: false, hasDefaultAdmin: false }],
      ['initialized', { reachable: true, hasAccounts: true, hasDefaultAdmin: true }],
    ];
    for (const [mode, expected] of statusCases) {
      clientMode = mode;
      expect(await adminMod.adminStatus(REPO_ROOT, 'test')).toEqual({ target: 'test', ...expected });
    }
    expect(endCalled).toBe(4);

    expect(
      await adminMod.adminInit(REPO_ROOT, 'test', {
        login: 'Admin_1',
        displayName: '管理员',
        password: 'secret-password-99',
      }),
    ).toEqual({ target: 'test', login: 'admin_1', displayName: '管理员' });
    expect(
      await adminMod.adminResetPassword(REPO_ROOT, 'test', { login: 'Admin_1', password: 'new-password-88' }),
    ).toEqual({ target: 'test', login: 'admin_1' });

    const expectedExecs = [
      {
        args: [path.join(REPO_ROOT, 'scripts', 'bootstrap-admin.ts'), 'admin_1', '管理员'],
        input: 'secret-password-99\n',
      },
      { args: [path.join(REPO_ROOT, 'scripts', 'reset-admin-password.ts'), 'admin_1'], input: 'new-password-88\n' },
    ];
    expect(execCalls).toHaveLength(2);
    for (const [index, expected] of expectedExecs.entries()) {
      expect(execCalls[index].file).toBe(path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx'));
      expect(execCalls[index].args).toEqual(expected.args);
      expect(execCalls[index].opts.input).toBe(expected.input);
      expect(execCalls[index].opts.stdio).toEqual(['pipe', 'pipe', 'pipe']);
      expect((execCalls[index].opts.env as Record<string, string>).DATABASE_URL).toBe(
        'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test',
      );
    }

    const validationError = await captureAsyncError(() =>
      adminMod.adminInit(REPO_ROOT, 'test', { login: 'admin', displayName: '管理员', password: '123' }),
    );
    expect(validationError).toBeInstanceOf(FreshCliError);
    expect((validationError as CliError).exitCode).toBe(2);
    expect((validationError as CliError).message).not.toContain('123');
  });

  it('maps subprocess failures to CliError(exitCode=1) and allows dev DB when allowDevDb is true', async () => {
    const execCalls: Array<{ file: string; args: string[] }> = [];
    vi.resetModules();
    vi.doMock('node:child_process', () => ({
      spawnSync: (cmd: string, args: string[]) => {
        if (args.includes('ps')) {
          return { status: 0, stdout: '{"Service":"postgres","State":"running","Health":"healthy"}\n', stderr: '' };
        }
        if (args.includes('exec')) return { status: 0, stdout: '', stderr: '' };
        if (cmd === 'npm') return { status: 1, stdout: 'migrate-out\n', stderr: 'migrate-fail\n' };
        return { status: 0, stdout: 'dev-ok\n', stderr: '' };
      },
      execFileSync: (file: string, args: string[]) => {
        execCalls.push({ file, args });
        const err = new Error('Command failed') as Error & { stderr: string };
        err.stderr = 'leaked secret-pass-999 and postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test';
        throw err;
      },
    }));

    const stderrChunks: string[] = [];
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });

    const dbMod = await import('../../scripts/cli/db');
    const adminMod = await import('../../scripts/cli/admin');
    const { CliError: FreshCliError } = await import('../../scripts/cli/types');

    const devStart = dbMod.dbStart(REPO_ROOT, 'dev', { allowDevDb: true, env: { VITEST: 'true' }, quiet: true });
    expect(devStart).toMatchObject({ target: 'dev', healthy: true });
    expect(stderrChunks.join('')).toContain('dev-ok');

    const migrateErr = captureError(() => dbMod.dbMigrate(REPO_ROOT, 'test', { quiet: true }));
    expect(migrateErr).toBeInstanceOf(FreshCliError);
    expect(migrateErr).toMatchObject({ exitCode: 1, code: 'db_migrate_failed' });
    expect(stderrChunks.join('')).toContain('migrate-out');
    expect(stderrChunks.join('')).toContain('migrate-fail');

    const resetErr = await captureAsyncError(() =>
      adminMod.adminResetPassword(REPO_ROOT, 'test', { login: 'admin', password: 'secret-pass-999' }),
    );
    expect(resetErr).toBeInstanceOf(FreshCliError);
    expect(resetErr).toMatchObject({ exitCode: 1, code: 'admin_reset_password_failed' });
    expect((resetErr as CliError).message).not.toContain('secret-pass-999');
    expect((resetErr as CliError).message).not.toContain('local_test_only');
    expect(execCalls).toHaveLength(1);

    stderrSpy.mockRestore();
  });
});

describe('cli-isolation: test-probe kanban_test hard isolation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('pg');
    vi.doUnmock('../../tests/support/setup-db');
    vi.doUnmock('../../tests/support/seed-scenarios');
    vi.doUnmock('../../tests/support/db-invariants');
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('rejects dev/all targets and allowDevDb at test-probe execution layer before any DB access', async () => {
    const withTestDbMock = vi.fn();
    vi.resetModules();
    vi.doMock('../../tests/support/setup-db', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../tests/support/setup-db')>();
      return { ...orig, withTestDatabase: withTestDbMock };
    });

    const probeMod = await import('../../scripts/cli/test-probe');
    const { CliError: FreshCliError } = await import('../../scripts/cli/types');

    for (const opts of [{ target: 'dev' as const }, { target: 'all' as const }, { allowDevDb: true }]) {
      const syncErr = captureError(() => probeMod.assertTestProbeIsolation(opts));
      expect(syncErr).toBeInstanceOf(FreshCliError);
      expect(syncErr).toMatchObject({ exitCode: 2, code: 'test_probe_dev_db_forbidden' });
      expect((syncErr as CliError).message).toMatch(/kanban_test|禁止|隔离/);

      const seedErr = await captureAsyncError(() => probeMod.runTestSeedProbe('default', opts));
      expect(seedErr).toBeInstanceOf(FreshCliError);
      expect(seedErr).toMatchObject({ exitCode: 2, code: 'test_probe_dev_db_forbidden' });

      const invErr = await captureAsyncError(() => probeMod.runTestInvariantsProbe(opts));
      expect(invErr).toBeInstanceOf(FreshCliError);
      expect(invErr).toMatchObject({ exitCode: 2, code: 'test_probe_dev_db_forbidden' });
    }

    expect(withTestDbMock).not.toHaveBeenCalled();
  });

  it('rejects missing, malformed, or non-kanban_test TEST_DATABASE_URL with Chinese errors and rejects invalid scenario names', async () => {
    vi.resetModules();
    const probeMod = await import('../../scripts/cli/test-probe');
    const { CliError: FreshCliError } = await import('../../scripts/cli/types');

    const urlErrorCases: Array<{
      testUrl: string;
      dbUrl: string;
      expectedPattern: RegExp;
    }> = [
      {
        testUrl: '',
        dbUrl: 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev',
        expectedPattern: /缺少.*TEST_DATABASE_URL/,
      },
      {
        testUrl: 'not-a-valid-url',
        dbUrl: 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev',
        expectedPattern: /TEST_DATABASE_URL.*格式不合法/,
      },
      {
        testUrl: 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test',
        dbUrl: 'not-a-valid-db-url',
        expectedPattern: /DATABASE_URL.*格式不合法/,
      },
      {
        testUrl: 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev',
        dbUrl: 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev',
        expectedPattern: /kanban_test.*角色|未通过隔离校验/,
      },
      {
        testUrl: 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test',
        dbUrl: 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_test',
        expectedPattern: /禁止指向同名数据库|严格分离/,
      },
    ];

    for (const testCase of urlErrorCases) {
      vi.stubEnv('TEST_DATABASE_URL', testCase.testUrl);
      vi.stubEnv('DATABASE_URL', testCase.dbUrl);

      const seedErr = await captureAsyncError(() => probeMod.runTestSeedProbe('default'));
      expect(seedErr).toBeInstanceOf(FreshCliError);
      expect(seedErr).toMatchObject({ exitCode: 2, code: 'invalid_test_database_url' });
      expect((seedErr as CliError).message).toMatch(/[\u4e00-\u9fff]/);
      expect((seedErr as CliError).message).toMatch(testCase.expectedPattern);

      const invErr = await captureAsyncError(() => probeMod.runTestInvariantsProbe());
      expect(invErr).toBeInstanceOf(FreshCliError);
      expect(invErr).toMatchObject({ exitCode: 2, code: 'invalid_test_database_url' });
      expect((invErr as CliError).message).toMatch(/[\u4e00-\u9fff]/);
      expect((invErr as CliError).message).toMatch(testCase.expectedPattern);
    }

    const badScenarioErr = await captureAsyncError(() =>
      probeMod.runTestSeedProbe('nonexistent' as unknown as 'default'),
    );
    expect(badScenarioErr).toBeInstanceOf(FreshCliError);
    expect(badScenarioErr).toMatchObject({ exitCode: 2, code: 'invalid_arguments' });
    expect((badScenarioErr as CliError).message).toMatch(/无效的造数场景/);
  });

  it('wraps withTestDatabase identity and connection errors in Chinese CliError during runTestSeedProbe', async () => {
    let mode: 'identity' | 'connect' = 'identity';
    vi.resetModules();
    vi.stubEnv('DATABASE_URL', 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev');
    vi.stubEnv('TEST_DATABASE_URL', 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test');

    vi.doMock('../../tests/support/setup-db', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../tests/support/setup-db')>();
      return {
        ...orig,
        withTestDatabase: async () => {
          if (mode === 'identity') {
            throw new Error('Not an isolated test connection');
          }
          throw new Error('connect ECONNREFUSED 127.0.0.1:55433');
        },
      };
    });

    const probeMod = await import('../../scripts/cli/test-probe');
    const { CliError: FreshCliError } = await import('../../scripts/cli/types');

    const identityErr = await captureAsyncError(() => probeMod.runTestSeedProbe('default'));
    expect(identityErr).toBeInstanceOf(FreshCliError);
    expect(identityErr).toMatchObject({ exitCode: 2, code: 'invalid_test_database_url' });
    expect((identityErr as CliError).message).toMatch(/[\u4e00-\u9fff]/);
    expect((identityErr as CliError).message).toMatch(/身份校验失败|kanban_test/);

    mode = 'connect';
    const connectErr = await captureAsyncError(() => probeMod.runTestSeedProbe('default'));
    expect(connectErr).toBeInstanceOf(FreshCliError);
    expect(connectErr).toMatchObject({ exitCode: 1, code: 'test_seed_probe_failed' });
    expect((connectErr as CliError).message).toMatch(/[\u4e00-\u9fff]/);
    expect((connectErr as CliError).message).toMatch(/场景造数执行失败/);
    expect((connectErr as CliError).message).toContain('ECONNREFUSED');
  });

  it('connects strictly to kanban_test with pg_advisory_lock(821445) during invariants probe', async () => {
    const queries: string[] = [];
    const connectedUrls: string[] = [];
    let endCount = 0;

    vi.resetModules();
    vi.stubEnv('DATABASE_URL', 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev');
    vi.stubEnv('TEST_DATABASE_URL', 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test');

    vi.doMock('pg', () => ({
      Client: class MockProbeClient {
        constructor(opts: { connectionString: string }) {
          connectedUrls.push(opts.connectionString);
        }
        on() {
          return this;
        }
        async connect() {}
        async query(sql: string) {
          queries.push(sql);
          if (sql.includes('current_database')) {
            return { rows: [{ db: 'kanban_test', role: 'kanban_test' }] };
          }
          return { rows: [] };
        }
        async end() {
          endCount += 1;
        }
      },
    }));
    vi.doMock('../../tests/support/db-invariants', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../tests/support/db-invariants')>();
      return { ...orig, checkDatabaseInvariants: async () => [] };
    });

    const probeMod = await import('../../scripts/cli/test-probe');
    const result = await probeMod.runTestInvariantsProbe();

    expect(result).toEqual({ ok: true, violations: [] });
    expect(connectedUrls).toEqual(['postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test']);
    expect(queries.some((q) => q.includes('pg_advisory_lock(821445)'))).toBe(true);
    expect(endCount).toBe(1);
  });
});
