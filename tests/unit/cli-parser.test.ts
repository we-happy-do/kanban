import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../scripts/cli';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

function createTempDir(prefix = 'cli-parser-test-'): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createCollector(extra: Partial<Parameters<typeof runCli>[1]> = {}) {
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  return {
    stdoutLines,
    stderrLines,
    context: {
      repoRoot: REPO_ROOT,
      env: {},
      isTTY: false,
      stdout: (line: string) => stdoutLines.push(line),
      stderr: (line: string) => stderrLines.push(line),
      ...extra,
    },
  };
}

function parseSingleJsonLine(lines: string[]): Record<string, unknown> {
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]) as Record<string, unknown>;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.doUnmock('../../scripts/cli/db');
  vi.doUnmock('../../scripts/cli/admin');
  vi.doUnmock('../../scripts/cli/network');
  vi.doUnmock('../../scripts/cli/server');
  vi.doUnmock('../../scripts/cli/test-probe');
  vi.doUnmock('node:child_process');
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('cli-parser: help, non-TTY guards & argument validation', () => {
  it('returns exit 2 with usage on stderr when invoked with no args in non-TTY', async () => {
    const { stdoutLines, stderrLines, context } = createCollector({ isTTY: false });
    const code = await runCli([], context);
    expect(code).toBe(2);
    expect(stdoutLines).toEqual([]);
    expect(stderrLines.join('\n')).toContain('npm run cli');
  });

  it('returns exit 2 immediately on launch --reset-password in non-TTY without touching DB', async () => {
    const dbStartMock = vi.fn();
    vi.resetModules();
    vi.doMock('../../scripts/cli/db', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../scripts/cli/db')>();
      return { ...orig, dbStart: dbStartMock };
    });

    const { runCli: freshRunCli } = await import('../../scripts/cli');
    const { stdoutLines, stderrLines, context } = createCollector({ isTTY: false });
    const code = await freshRunCli(['launch', '--reset-password'], context);

    expect(code).toBe(2);
    expect(stdoutLines).toEqual([]);
    expect(stderrLines.join('\n')).toContain('交互终端');
    expect(dbStartMock).not.toHaveBeenCalled();
  });

  it('returns exit 2 on launch in non-TTY when DB has no initialized accounts', async () => {
    const dir = createTempDir();
    writeFileSync(path.join(dir, '.env.example'), readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8'), 'utf8');
    const startServerMock = vi.fn();

    vi.resetModules();
    vi.doMock('../../scripts/cli/db', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../scripts/cli/db')>();
      return {
        ...orig,
        dbStart: () => ({ target: 'dev', healthy: true }),
        dbMigrate: () => ({ target: 'dev', database: 'kanban_dev', port: 55432 }),
      };
    });
    vi.doMock('../../scripts/cli/admin', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../scripts/cli/admin')>();
      return {
        ...orig,
        adminStatus: async () => ({ target: 'dev', reachable: true, hasAccounts: false, hasDefaultAdmin: false }),
      };
    });
    vi.doMock('../../scripts/cli/server', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../scripts/cli/server')>();
      return { ...orig, startCliServer: startServerMock };
    });

    const { runCli: freshRunCli } = await import('../../scripts/cli');
    const { stderrLines, context } = createCollector({ repoRoot: dir, isTTY: false, env: {} });
    const code = await freshRunCli(['launch'], context);

    expect(code).toBe(2);
    expect(stderrLines.join('\n')).toContain('admin init');
    expect(startServerMock).not.toHaveBeenCalled();
  });

  it('returns exit 0 for --help and exit 2 (with single-line error JSON under --json) for invalid inputs', async () => {
    const helpCol = createCollector();
    expect(await runCli(['--help'], helpCol.context)).toBe(0);
    expect(helpCol.stdoutLines.join('\n')).toContain('npm run cli');

    const unknownText = createCollector();
    expect(await runCli(['unknown-cmd'], unknownText.context)).toBe(2);
    expect(unknownText.stdoutLines).toEqual([]);
    expect(unknownText.stderrLines.join('\n')).toContain('unknown-cmd');

    const unknownJson = createCollector();
    expect(await runCli(['unknown-cmd', '--json'], unknownJson.context)).toBe(2);
    expect(unknownJson.stderrLines).toEqual([]);
    expect(parseSingleJsonLine(unknownJson.stdoutLines)).toMatchObject({
      ok: false,
      code: expect.any(String),
      message: expect.any(String),
    });

    const dir = createTempDir();
    const badPortJson = createCollector();
    expect(
      await runCli(
        ['config', 'set', '--port', 'abc', '--config', path.join(dir, 'config.json'), '--json'],
        badPortJson.context,
      ),
    ).toBe(2);
    expect(badPortJson.stderrLines).toEqual([]);
    expect(parseSingleJsonLine(badPortJson.stdoutLines)).toMatchObject({
      ok: false,
      code: expect.any(String),
      message: expect.any(String),
    });
  });
});

describe('cli-parser: config set & config show', () => {
  it('writes atomic config on config set --json and reports resolved config + detectedLanIps on config show --json', async () => {
    const dir = createTempDir();
    const tmpPath = path.join(dir, 'nested', 'config.json');

    const setCol = createCollector();
    const setCode = await runCli(
      [
        'config',
        'set',
        '--mode',
        'prod',
        '--port',
        '3100',
        '--lan',
        'true',
        '--lan-ip',
        '10.65.77.123',
        '--config',
        tmpPath,
        '--json',
      ],
      setCol.context,
    );

    expect(setCode).toBe(0);
    expect(setCol.stderrLines).toEqual([]);
    expect(parseSingleJsonLine(setCol.stdoutLines)).toEqual({
      ok: true,
      config: {
        mode: 'prod',
        hostname: '0.0.0.0',
        port: 3100,
        appBaseUrl: 'http://10.65.77.123:3100',
        allowInsecureDevOrigin: true,
        allowInsecureLanHttp: true,
        allowedDevOrigins: ['10.65.77.123'],
      },
    });
    expect(JSON.parse(readFileSync(tmpPath, 'utf8'))).toEqual({
      mode: 'prod',
      hostname: '0.0.0.0',
      port: 3100,
      appBaseUrl: 'http://10.65.77.123:3100',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: true,
      allowedDevOrigins: ['10.65.77.123'],
    });

    const showCol = createCollector();
    const showCode = await runCli(['config', 'show', '--config', tmpPath, '--json'], showCol.context);
    expect(showCode).toBe(0);
    expect(showCol.stderrLines).toEqual([]);
    const shown = parseSingleJsonLine(showCol.stdoutLines);
    expect(shown).toMatchObject({
      ok: true,
      configPath: tmpPath,
      exists: true,
      file: {
        mode: 'prod',
        hostname: '0.0.0.0',
        port: 3100,
        appBaseUrl: 'http://10.65.77.123:3100',
        allowInsecureDevOrigin: true,
        allowInsecureLanHttp: true,
        allowedDevOrigins: ['10.65.77.123'],
      },
      resolved: {
        mode: 'prod',
        hostname: '0.0.0.0',
        port: 3100,
        appBaseUrl: 'http://10.65.77.123:3100',
        allowInsecureDevOrigin: true,
        allowInsecureLanHttp: true,
        allowedDevOrigins: ['10.65.77.123'],
        hasExplicitAppBaseUrl: true,
      },
    });
    expect(Array.isArray(shown.detectedLanIps)).toBe(true);
  });

  it('supports --flag=value syntax and auto-detects LAN IP when --lan true is passed without --lan-ip', async () => {
    const dir = createTempDir();
    const tmpPath = path.join(dir, 'config.json');

    vi.resetModules();
    vi.doMock('../../scripts/cli/network', () => ({
      detectLanIpv4Addresses: () => ['192.168.50.88', '10.0.0.5'],
    }));

    const { runCli: freshRunCli } = await import('../../scripts/cli');
    const col = createCollector();
    const code = await freshRunCli(
      ['config', 'set', '--mode=dev', '--port=3200', '--lan=true', `--config=${tmpPath}`, '--json'],
      col.context,
    );

    expect(code).toBe(0);
    expect(parseSingleJsonLine(col.stdoutLines)).toEqual({
      ok: true,
      config: {
        mode: 'dev',
        hostname: '0.0.0.0',
        port: 3200,
        appBaseUrl: 'http://192.168.50.88:3200',
        allowInsecureDevOrigin: true,
        allowInsecureLanHttp: true,
        allowedDevOrigins: ['192.168.50.88'],
      },
    });
  });

  it('rejects config set --lan-ip without --lan true and does not write config file', async () => {
    const dir = createTempDir();
    const tmpPath = path.join(dir, 'config.json');
    const col = createCollector();

    const code = await runCli(
      ['config', 'set', '--lan-ip', '192.168.1.50', '--config', tmpPath, '--json'],
      col.context,
    );

    expect(code).toBe(2);
    expect(col.stderrLines).toEqual([]);
    expect(parseSingleJsonLine(col.stdoutLines)).toMatchObject({
      ok: false,
      code: 'invalid_arguments',
      message: expect.stringContaining('--lan true'),
    });
    expect(existsSync(tmpPath)).toBe(false);
  });

  it('rejects config set --lan false with --lan-ip and does not write config file', async () => {
    const dir = createTempDir();
    const tmpPath = path.join(dir, 'config.json');
    const col = createCollector();

    const code = await runCli(
      ['config', 'set', '--lan', 'false', '--lan-ip', '192.168.1.50', '--config', tmpPath, '--json'],
      col.context,
    );

    expect(code).toBe(2);
    expect(col.stderrLines).toEqual([]);
    expect(parseSingleJsonLine(col.stdoutLines)).toMatchObject({
      ok: false,
      code: 'invalid_arguments',
      message: expect.stringContaining('--lan true'),
    });
    expect(existsSync(tmpPath)).toBe(false);
  });
});

describe('cli-parser: admin stdin/TTY guard, db isolation & deps install', () => {
  it('rejects admin init / reset-password in TTY and strips trailing newline from stdin in non-TTY', async () => {
    const initCalls: unknown[] = [];
    const resetCalls: unknown[] = [];
    vi.resetModules();
    vi.doMock('../../scripts/cli/admin', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../scripts/cli/admin')>();
      return {
        ...orig,
        adminInit: async (repoRoot: string, target: string, input: unknown) => {
          initCalls.push({ repoRoot, target, input });
          return { target, login: 'admin', displayName: '本地管理员' };
        },
        adminResetPassword: async (repoRoot: string, target: string, input: unknown) => {
          resetCalls.push({ repoRoot, target, input });
          return { target, login: 'admin' };
        },
      };
    });

    const { runCli: freshRunCli } = await import('../../scripts/cli');

    const ttyInit = createCollector({ isTTY: true });
    expect(
      await freshRunCli(
        ['admin', 'init', '--login', 'admin', '--name', '本地管理员', '--target', 'test'],
        ttyInit.context,
      ),
    ).toBe(2);
    expect(initCalls).toEqual([]);

    const ttyReset = createCollector({ isTTY: true });
    expect(
      await freshRunCli(['admin', 'reset-password', '--login', 'admin', '--target', 'test'], ttyReset.context),
    ).toBe(2);
    expect(resetCalls).toEqual([]);

    const nonTtyInit = createCollector({
      isTTY: false,
      stdinText: async () => 'secret-pass-1\r\n',
    });
    expect(
      await freshRunCli(
        ['admin', 'init', '--login', 'admin', '--name', '本地管理员', '--target', 'test', '--json'],
        nonTtyInit.context,
      ),
    ).toBe(0);
    expect(parseSingleJsonLine(nonTtyInit.stdoutLines)).toEqual({
      ok: true,
      target: 'test',
      login: 'admin',
      displayName: '本地管理员',
    });
    expect(initCalls).toHaveLength(1);
    expect((initCalls[0] as { input: { password: string } }).input.password).toBe('secret-pass-1');

    const nonTtyReset = createCollector({
      isTTY: false,
      stdinText: async () => 'secret-pass-2\n',
    });
    expect(
      await freshRunCli(
        ['admin', 'reset-password', '--login', 'admin', '--target', 'test', '--json'],
        nonTtyReset.context,
      ),
    ).toBe(0);
    expect(parseSingleJsonLine(nonTtyReset.stdoutLines)).toEqual({
      ok: true,
      target: 'test',
      login: 'admin',
    });
    expect(resetCalls).toHaveLength(1);
    expect((resetCalls[0] as { input: { password: string } }).input.password).toBe('secret-pass-2');
  });

  it('routes deps install child stdout to stderr under --json', async () => {
    vi.resetModules();
    vi.doMock('node:child_process', async (importOriginal) => {
      const orig = await importOriginal<typeof import('node:child_process')>();
      return {
        ...orig,
        spawnSync: () => ({ status: 0, stdout: 'added 10 packages\n', stderr: 'npm warn\n' }),
      };
    });

    const { runCli: freshRunCli } = await import('../../scripts/cli');
    const col = createCollector();
    const code = await freshRunCli(['deps', 'install', '--json'], col.context);

    expect(code).toBe(0);
    expect(parseSingleJsonLine(col.stdoutLines)).toEqual({ ok: true });
    expect(col.stderrLines.join('\n')).toContain('added 10 packages');
    expect(col.stderrLines.join('\n')).toContain('npm warn');
  });

  it('blocks db stop --target dev in test env with JSON error code dev_db_blocked_in_test', async () => {
    const col = createCollector({ env: { VITEST: 'true' } });
    const code = await runCli(['db', 'stop', '--target', 'dev', '--json'], col.context);
    expect(code).toBe(2);
    expect(col.stderrLines).toEqual([]);
    expect(parseSingleJsonLine(col.stdoutLines)).toMatchObject({
      ok: false,
      code: 'dev_db_blocked_in_test',
    });
  });
});

describe('cli-parser: setup.sh & setup.fish thin wrappers', () => {
  it('handles --help with exit 0 and zero npm ci invocation in both bash and fish', () => {
    const dir = createTempDir();
    const binDir = path.join(dir, 'bin');
    const markerFile = path.join(dir, 'npm-called');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(path.join(binDir, 'npm'), `#!/usr/bin/env bash\ntouch "${markerFile}"\nexit 99\n`, 'utf8');
    chmodSync(path.join(binDir, 'npm'), 0o755);

    const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` };

    const bashRes = spawnSync('bash', ['setup.sh', '--help'], { cwd: REPO_ROOT, env, encoding: 'utf8' });
    expect(bashRes.status).toBe(0);
    expect(bashRes.stdout).toContain('setup.sh');
    expect(existsSync(markerFile)).toBe(false);

    const fishCheck = spawnSync('which', ['fish'], { encoding: 'utf8' });
    if (fishCheck.status === 0) {
      const fishRes = spawnSync('fish', ['setup.fish', '--help'], { cwd: REPO_ROOT, env, encoding: 'utf8' });
      expect(fishRes.status).toBe(0);
      expect(fishRes.stdout).toContain('setup.fish');
      expect(existsSync(markerFile)).toBe(false);
    }
  });

  it('routes no-args, known subcommands, and legacy flags cleanly without calling npm ci when tsx exists', () => {
    const dir = createTempDir();
    const binDir = path.join(dir, 'bin');
    const tsxBinDir = path.join(dir, 'node_modules', '.bin');
    const npmMarker = path.join(dir, 'npm-called');
    const tsxLog = path.join(dir, 'tsx-calls.log');

    mkdirSync(binDir, { recursive: true });
    mkdirSync(tsxBinDir, { recursive: true });
    writeFileSync(path.join(binDir, 'node'), '#!/usr/bin/env bash\necho "v24.22.3"\n', 'utf8');
    writeFileSync(path.join(binDir, 'npm'), `#!/usr/bin/env bash\ntouch "${npmMarker}"\nexit 99\n`, 'utf8');
    writeFileSync(
      path.join(tsxBinDir, 'tsx'),
      `#!/usr/bin/env bash\nprintf '%s\n' "$*" >> "${tsxLog}"\nexit 0\n`,
      'utf8',
    );
    chmodSync(path.join(binDir, 'node'), 0o755);
    chmodSync(path.join(binDir, 'npm'), 0o755);
    chmodSync(path.join(tsxBinDir, 'tsx'), 0o755);

    writeFileSync(path.join(dir, 'setup.sh'), readFileSync(path.join(REPO_ROOT, 'setup.sh'), 'utf8'), 'utf8');
    writeFileSync(path.join(dir, 'setup.fish'), readFileSync(path.join(REPO_ROOT, 'setup.fish'), 'utf8'), 'utf8');
    chmodSync(path.join(dir, 'setup.sh'), 0o755);
    chmodSync(path.join(dir, 'setup.fish'), 0o755);

    const env = { ...process.env, NODE24_BIN: binDir, PATH: `${binDir}:${process.env.PATH ?? ''}` };

    expect(spawnSync('bash', ['setup.sh'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
    expect(spawnSync('bash', ['setup.sh', 'status', '--json'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
    expect(
      spawnSync('bash', ['setup.sh', '-p', '3100', '--reset-password'], { cwd: dir, env, encoding: 'utf8' }).status,
    ).toBe(0);

    const fishCheck = spawnSync('which', ['fish'], { encoding: 'utf8' });
    if (fishCheck.status === 0) {
      expect(spawnSync('fish', ['setup.fish'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
      expect(
        spawnSync('fish', ['setup.fish', 'db', 'status', '--json'], { cwd: dir, env, encoding: 'utf8' }).status,
      ).toBe(0);
      expect(
        spawnSync('fish', ['setup.fish', '--hostname=0.0.0.0', '-p', '3200'], { cwd: dir, env, encoding: 'utf8' })
          .status,
      ).toBe(0);
    }

    expect(existsSync(npmMarker)).toBe(false);
    const recorded = readFileSync(tsxLog, 'utf8').trim().split('\n');
    expect(recorded.slice(0, 3)).toEqual([
      'scripts/cli.ts',
      'scripts/cli.ts status --json',
      'scripts/cli.ts launch -p 3100 --reset-password',
    ]);
    if (fishCheck.status === 0) {
      expect(recorded.slice(3, 6)).toEqual([
        'scripts/cli.ts',
        'scripts/cli.ts db status --json',
        'scripts/cli.ts launch --hostname=0.0.0.0 -p 3200',
      ]);
    }
  });
});

describe('cli-parser: test seed & check-invariants isolation & validation', () => {
  it('blocks --target dev, --target all, and --allow-dev-db on test subcommands without invoking probes', async () => {
    const seedMock = vi.fn();
    const invariantsMock = vi.fn();
    vi.resetModules();
    vi.doMock('../../scripts/cli/test-probe', () => ({
      runTestSeedProbe: seedMock,
      runTestInvariantsProbe: invariantsMock,
    }));

    const { runCli: freshRunCli } = await import('../../scripts/cli');

    const blockedCommands: string[][] = [
      ['test', 'seed', '--target', 'dev', '--json'],
      ['test', 'seed', '--target', 'all', '--json'],
      ['test', 'seed', '--allow-dev-db', '--json'],
      ['test', 'seed', '--target', 'test', '--allow-dev-db', '--json'],
      ['test', 'check-invariants', '--target', 'dev', '--json'],
      ['test', 'check-invariants', '--target', 'all', '--json'],
      ['test', 'check-invariants', '--allow-dev-db', '--json'],
    ];

    for (const argv of blockedCommands) {
      const col = createCollector();
      const code = await freshRunCli(argv, col.context);
      expect(code, `命令 ${argv.join(' ')} 必须被隔离拦截`).toBe(2);
      expect(col.stderrLines).toEqual([]);
      const json = parseSingleJsonLine(col.stdoutLines);
      expect(json).toMatchObject({
        ok: false,
        code: 'test_probe_dev_db_forbidden',
        message: expect.stringMatching(/kanban_test|隔离|禁止/),
      });
    }

    const textCol = createCollector();
    const textCode = await freshRunCli(['test', 'seed', '--target', 'dev'], textCol.context);
    expect(textCode).toBe(2);
    expect(textCol.stdoutLines).toEqual([]);
    expect(textCol.stderrLines.join('\n')).toMatch(/kanban_test|隔离|禁止/);

    expect(seedMock).not.toHaveBeenCalled();
    expect(invariantsMock).not.toHaveBeenCalled();
  });

  it('validates --scenario enum and test subcommand arguments', async () => {
    const seedMock = vi.fn();
    const invariantsMock = vi.fn();
    vi.resetModules();
    vi.doMock('../../scripts/cli/test-probe', () => ({
      runTestSeedProbe: seedMock,
      runTestInvariantsProbe: invariantsMock,
    }));

    const { runCli: freshRunCli } = await import('../../scripts/cli');

    const invalidCases: Array<{ argv: string[]; expectedCode: string }> = [
      { argv: ['test', 'seed', '--scenario', 'invalid-case', '--json'], expectedCode: 'invalid_arguments' },
      { argv: ['test', 'seed', '--scenario=', '--json'], expectedCode: 'invalid_arguments' },
      { argv: ['test', 'seed', '--scenario'], expectedCode: 'invalid_arguments' },
      { argv: ['test', 'check-invariants', '--scenario', 'default', '--json'], expectedCode: 'invalid_arguments' },
      { argv: ['test', 'unknown-sub', '--json'], expectedCode: 'unknown_command' },
    ];

    for (const testCase of invalidCases) {
      const col = createCollector();
      const code = await freshRunCli(testCase.argv, col.context);
      expect(code, `命令 ${testCase.argv.join(' ')} 应返回参数/子命令错误`).toBe(2);
      if (testCase.argv.includes('--json')) {
        expect(parseSingleJsonLine(col.stdoutLines)).toMatchObject({
          ok: false,
          code: testCase.expectedCode,
        });
      } else {
        expect(col.stderrLines.join('\n')).toContain('--scenario');
      }
    }

    expect(seedMock).not.toHaveBeenCalled();
    expect(invariantsMock).not.toHaveBeenCalled();
  });

  it('dispatches test seed and test check-invariants and returns exit 1 on violations', async () => {
    const fakeHandle = {
      scenario: 'complex-workspace' as const,
      adminLogin: 'seed_admin',
      adminPassword: 'SeedAdminPass2026!',
      memberLogin: 'seed_member',
      projectId: '11111111-1111-4111-8111-111111111111',
      activeIterationId: '22222222-2222-4222-8222-222222222222',
      parentItemId: '33333333-3333-4333-8333-333333333333',
      childItemId: '44444444-4444-4444-8444-444444444444',
    };
    let violationsResult = {
      ok: true,
      violations: [] as Array<{ rule: string; detail: string }>,
    };

    const seedMock = vi.fn(async () => fakeHandle);
    const invariantsMock = vi.fn(async () => violationsResult);

    vi.resetModules();
    vi.doMock('../../scripts/cli/test-probe', () => ({
      runTestSeedProbe: seedMock,
      runTestInvariantsProbe: invariantsMock,
    }));

    const { runCli: freshRunCli } = await import('../../scripts/cli');

    const seedCol = createCollector();
    const seedCode = await freshRunCli(['test', 'seed', '--scenario', 'complex-workspace', '--json'], seedCol.context);
    expect(seedCode).toBe(0);
    expect(parseSingleJsonLine(seedCol.stdoutLines)).toEqual({
      ok: true,
      ...fakeHandle,
    });
    expect(seedMock).toHaveBeenCalledWith(
      'complex-workspace',
      expect.objectContaining({ target: undefined, allowDevDb: undefined }),
    );

    const okInvCol = createCollector();
    const okInvCode = await freshRunCli(['test', 'check-invariants', '--target', 'test', '--json'], okInvCol.context);
    expect(okInvCode).toBe(0);
    expect(parseSingleJsonLine(okInvCol.stdoutLines)).toEqual({ ok: true, violations: [] });

    violationsResult = {
      ok: false,
      violations: [{ rule: 'workspace_admin_floor', detail: '缺少有效工作区管理员' }],
    };
    const badInvCol = createCollector();
    const badInvCode = await freshRunCli(['test', 'check-invariants', '--json'], badInvCol.context);
    expect(badInvCode).toBe(1);
    expect(parseSingleJsonLine(badInvCol.stdoutLines)).toMatchObject({
      ok: false,
      code: 'invariants_violated',
      violations: violationsResult.violations,
    });
  });
});
