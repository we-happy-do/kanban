import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArgs, TbError } from '../../src/server/tb/types';
import { enforceRemotePolicy, resolveCanonicalCommandKey } from '../../src/server/tb/remote-policy';
import { resolveProfileFromConfig, resolveTbConnection, runConfigCommand } from '../../scripts/tb/config';
import { resolveDatabaseUrl } from '../../scripts/tb/runtime';
import { runTb } from '../../scripts/tb';
import { resolveFromCandidates } from '../../src/server/tb/resolve';
import { normalizeCsvRecord } from '../../src/server/tb/csv';

describe('tb runtime, arg parser, and disambiguation', () => {
  it('forces_kanban_test_when_target_is_test_even_when_DATABASE_URL_is_set', () => {
    const url = resolveDatabaseUrl('test', {
      env: {
        DATABASE_URL: 'postgresql://prod:pw@10.0.0.5:5432/prod',
        TEST_DATABASE_URL: 'postgresql://kanban_test:kanban_test@127.0.0.1:55433/kanban_test',
      },
    });
    expect(url).toBe('postgresql://kanban_test:kanban_test@127.0.0.1:55433/kanban_test');
  });

  it('rejects_non_whitelisted_TEST_DATABASE_URL_for_target_test', () => {
    expect(() =>
      resolveDatabaseUrl('test', {
        env: {
          TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1:55432/kanban_dev',
        },
      }),
    ).toThrow(TbError);
  });

  it('rejects_pg_query_override_or_wrong_role_in_TEST_DATABASE_URL', () => {
    // Query param host/port/user override
    expect(() =>
      resolveDatabaseUrl('test', {
        env: {
          TEST_DATABASE_URL:
            'postgresql://kanban_test:kanban_test@127.0.0.1:55433/kanban_test?host=10.0.0.5&port=55432',
        },
      }),
    ).toThrow(TbError);
    // Non-kanban_test role
    expect(() =>
      resolveDatabaseUrl('test', {
        env: {
          TEST_DATABASE_URL: 'postgresql://postgres:secret@127.0.0.1:55433/kanban_test',
        },
      }),
    ).toThrow(TbError);
  });

  it('reads_custom_private_deployment_DATABASE_URL_from_dotenv_in_dev_mode', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tb-dotenv-'));
    try {
      writeFileSync(
        path.join(dir, '.env'),
        'APP_BASE_URL=https://board.lan\nDATABASE_URL="postgresql://team:secret@db.lan:5432/traceboard"\n',
        'utf8',
      );
      const url = resolveDatabaseUrl('dev', { repoRoot: dir, env: {} });
      expect(url).toBe('postgresql://team:secret@db.lan:5432/traceboard');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses_positionals_flags_equals_and_repeatable_options', () => {
    const parsed = parseArgs([
      'items',
      'list',
      '--project',
      'PROJ',
      '--json',
      '--dry-run',
      '--limit=20',
      '--tag',
      'a',
      '--tag',
      'b',
    ]);
    expect(parsed.positionals).toEqual(['items', 'list']);
    expect(parsed.flags.project).toBe('PROJ');
    expect(parsed.flags.json).toBe(true);
    expect(parsed.flags['dry-run']).toBe(true);
    expect(parsed.flags.limit).toBe('20');
    expect(parsed.multiFlags.tag).toEqual(['a', 'b']);
  });

  it('throws_AMBIGUOUS_with_candidates_when_readable_name_matches_multiple', () => {
    let caught: unknown;
    try {
      resolveFromCandidates('状态', '评审中', [
        { id: '11111111-1111-4111-8111-111111111111', label: '评审中', aliases: ['评审中'] },
        { id: '22222222-2222-4222-8222-222222222222', label: '评审中', aliases: ['评审中'] },
      ]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TbError);
    expect((caught as TbError).code).toBe('AMBIGUOUS');
    expect((caught as TbError).details).toEqual({
      candidates: [
        { id: '11111111-1111-4111-8111-111111111111', label: '评审中' },
        { id: '22222222-2222-4222-8222-222222222222', label: '评审中' },
      ],
    });
  });

  it('enforces_remote_policy_read_only_vs_read_write_and_blocks_server_file_access', () => {
    const ro = {
      kind: 'project' as const,
      tokenId: 't1',
      projectId: 'p1',
      scope: 'read_only' as const,
      allowComments: false,
    };
    const rw = {
      kind: 'project' as const,
      tokenId: 't2',
      projectId: 'p1',
      scope: 'read_write' as const,
      allowComments: false,
    };
    const wsRo = {
      kind: 'workspace' as const,
      tokenId: 'wt1',
      scope: 'read_only' as const,
      allowComments: false,
    };
    const wsRw = {
      kind: 'workspace' as const,
      tokenId: 'wt2',
      scope: 'read_write' as const,
      allowComments: false,
    };

    expect(resolveCanonicalCommandKey(['items', 'comments', 'list'])).toBe('items comments list');
    expect(resolveCanonicalCommandKey(['reports', 'workload'])).toBe('reports workload');
    expect(resolveCanonicalCommandKey(['tokens', 'create'])).toBe('tokens create');

    expect(() => enforceRemotePolicy(parseArgs(['items', 'list']), ro)).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['items', 'comments', 'list']), ro)).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['reports', 'changes']), ro)).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['reports', 'analytics']), ro)).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['reports', 'workload']), rw)).toThrow(/不允许执行/);
    expect(() => enforceRemotePolicy(parseArgs(['items', 'create', '--title', 'a']), ro)).toThrow(/仅读权限/);
    expect(() => enforceRemotePolicy(parseArgs(['items', 'create', '--title', 'a']), rw)).not.toThrow();
    expect(() =>
      enforceRemotePolicy(parseArgs(['items', 'create', '--title', 'a', '--fields', '/etc/passwd']), rw),
    ).toThrow(/禁止通过 --fields 读取本地文件/);
    expect(() =>
      enforceRemotePolicy(
        parseArgs(['settings', 'fields', 'set-required-builtins', '--fields', 'assignee,dueDate']),
        rw,
      ),
    ).not.toThrow();
    expect(() =>
      enforceRemotePolicy(parseArgs(['settings', 'fields', 'set-required-builtins', '--fields', '']), rw),
    ).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['accounts', 'list']), rw)).toThrow(/不允许执行/);
    expect(() => enforceRemotePolicy(parseArgs(['settings', 'tokens', 'create', '--name', 'x']), rw)).toThrow(
      /不允许执行/,
    );
    expect(() =>
      enforceRemotePolicy(parseArgs(['settings', 'workflow', 'templates', 'create', '--name', 'x', '--shared']), rw),
    ).toThrow(/共享/);
    expect(() => enforceRemotePolicy(parseArgs(['items', 'import', '--file', '/etc/passwd']), rw)).toThrow(
      /禁止读取本地路径/,
    );
    expect(() => enforceRemotePolicy(parseArgs(['items', 'list', '--target', 'test']), rw)).toThrow(/不支持参数/);

    expect(() => enforceRemotePolicy(parseArgs(['accounts', 'list']), wsRo)).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['reports', 'workload']), wsRo)).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['projects', 'create', '--code', 'P', '--name', 'P']), wsRo)).toThrow(
      /仅读权限/,
    );
    expect(() =>
      enforceRemotePolicy(parseArgs(['projects', 'create', '--code', 'P', '--name', 'P']), wsRw),
    ).not.toThrow();
    expect(() =>
      enforceRemotePolicy(parseArgs(['settings', 'workflow', 'templates', 'create', '--name', 'x', '--shared']), wsRw),
    ).not.toThrow();
    expect(() => enforceRemotePolicy(parseArgs(['tokens', 'list']), wsRw)).toThrow(/不允许执行/);
    expect(() => enforceRemotePolicy(parseArgs(['accounts', 'create']), wsRw)).toThrow(/不允许执行/);
    expect(() => enforceRemotePolicy(parseArgs(['projects', 'delete']), wsRw)).toThrow(/不允许执行/);
  });

  it('prevents_env_vars_from_overriding_explicit_profile_or_local_flags', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tb-conn-test-'));
    try {
      const cfgPath = path.join(dir, 'tb.json');
      const baseEnv = { TB_CONFIG: cfgPath };
      runConfigCommand(
        'set',
        { profile: 'PROJA', url: 'https://a.lan', token: 'token-project-a', default: true },
        baseEnv,
      );
      runConfigCommand('set', { profile: 'PROJB', url: 'https://b.lan', token: 'token-project-b' }, baseEnv);

      // Explicit --profile must beat TB_URL and TB_TOKEN
      expect(
        resolveTbConnection(
          { profile: 'PROJB' },
          { ...baseEnv, TB_URL: 'https://env.lan', TB_TOKEN: 'token-from-env' },
        ),
      ).toEqual({ mode: 'remote', url: 'https://b.lan', token: 'token-project-b' });

      // Explicit TB_PROFILE must beat TB_URL and TB_TOKEN
      expect(
        resolveTbConnection(
          {},
          { ...baseEnv, TB_PROFILE: 'PROJB', TB_URL: 'https://env.lan', TB_TOKEN: 'token-from-env' },
        ),
      ).toEqual({ mode: 'remote', url: 'https://b.lan', token: 'token-project-b' });

      // Default profile must not be hijacked by a stray TB_TOKEN without TB_URL
      expect(resolveTbConnection({}, { ...baseEnv, TB_TOKEN: 'stray-token' })).toEqual({
        mode: 'remote',
        url: 'https://a.lan',
        token: 'token-project-a',
      });

      // Explicit --local / --target must force local even when TB_URL and defaultProfile exist
      expect(resolveTbConnection({ local: true }, { ...baseEnv, TB_URL: 'https://env.lan' })).toEqual({
        mode: 'local',
      });
      expect(resolveTbConnection({ target: 'test' }, { ...baseEnv, TB_URL: 'https://env.lan' })).toEqual({
        mode: 'local',
      });

      // Mixing explicit CLI local flag with explicit CLI remote flag throws
      expect(() => resolveTbConnection({ local: true, profile: 'PROJB' }, baseEnv)).toThrow(TbError);
      expect(() => resolveTbConnection({ target: 'test', url: 'https://a.lan' }, baseEnv)).toThrow(TbError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists_and_switches_remote_profiles_in_local_config_file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tb-cfg-test-'));
    try {
      const cfgPath = path.join(dir, 'tb.json');
      const env = { TB_CONFIG: cfgPath };

      const setRes = runConfigCommand(
        'set',
        { profile: 'PROJ', host: '192.168.1.20', port: '3000', token: 'secret-token-1234', default: true },
        env,
      );
      expect(setRes.command).toBe('config set');
      expect((setRes.data as { url: string; token: string }).url).toBe('http://192.168.1.20:3000');
      expect((setRes.data as { token: string }).token).toBe('***1234');

      runConfigCommand(
        'set',
        { profile: 'PROJ2', url: 'https://tb.lan/ignored-path', token: 'secret-token-9999' },
        env,
      );

      const loadedDefault = resolveProfileFromConfig(undefined, env);
      expect(loadedDefault?.name).toBe('PROJ');
      expect(loadedDefault?.profile.url).toBe('http://192.168.1.20:3000');

      runConfigCommand('use', { profile: 'PROJ2' }, env);
      const switched = resolveProfileFromConfig(undefined, env);
      expect(switched?.name).toBe('PROJ2');
      expect(switched?.profile.url).toBe('https://tb.lan');

      const showRes = runConfigCommand('show', {}, env);
      const profiles = (showRes.data as { profiles: Array<{ name: string; token: string }> }).profiles;
      expect(profiles).toHaveLength(2);
      expect(profiles.every((p) => p.token.startsWith('***'))).toBe(true);

      runConfigCommand('remove', { profile: 'PROJ2' }, env);
      expect(resolveProfileFromConfig(undefined, env)?.name).toBe('PROJ');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects_invalid_out_and_json_flag_in_runTb_without_throwing', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tb-run-flags-'));
    try {
      const cfgPath = path.join(dir, 'missing-tb.json');
      let fetchCalls = 0;
      const countingFetch: typeof fetch = async () => {
        fetchCalls += 1;
        throw new Error('fetch should not be called');
      };

      for (const argv of [
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'items', 'export', '--out', '--json'],
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'items', 'export', '--out', '', '--json'],
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'items', 'export', '--out=   ', '--json'],
      ]) {
        const stdout: string[] = [];
        const stderr: string[] = [];
        const code = await runTb(argv, {
          stdout: (line) => stdout.push(line),
          stderr: (line) => stderr.push(line),
          env: { TB_CONFIG: cfgPath },
          fetchImpl: countingFetch,
          closeDbOnExit: false,
        });
        expect(code, `expected exit 1 for ${argv.join(' ')}`).toBe(1);
        expect(stderr).toEqual([]);
        const payload = JSON.parse(stdout.join('\n')) as { ok: boolean; error?: { code: string } };
        expect(payload.ok).toBe(false);
        expect(payload.error?.code).toBe('INVALID_INPUT');
      }

      const badJsonStderr: string[] = [];
      const badJsonStdout: string[] = [];
      const badJsonCode = await runTb(['items', 'list', '--json=bad'], {
        stdout: (line) => badJsonStdout.push(line),
        stderr: (line) => badJsonStderr.push(line),
        env: { TB_CONFIG: cfgPath },
        fetchImpl: countingFetch,
        closeDbOnExit: false,
      });
      expect(badJsonCode).toBe(1);
      expect(badJsonStdout).toEqual([]);
      expect(badJsonStderr.join('\n')).toContain('[INVALID_INPUT]');
      expect(fetchCalls).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('guards_config_prototype_keys_csv_headers_and_remote_redirects_in_runTb', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tb-proto-'));
    try {
      const env = { TB_CONFIG: path.join(dir, 'tb.json') };
      runConfigCommand('set', { profile: 'ok', url: 'https://tb.lan', token: 'tok_secret_1234' }, env);

      expect(() =>
        runConfigCommand('set', { profile: '__proto__', url: 'https://tb.lan', token: 'tok_secret_1234' }, env),
      ).toThrow(TbError);
      expect(() => runConfigCommand('use', { profile: 'toString' }, env)).toThrow(TbError);
      expect(() => runConfigCommand('remove', { profile: 'constructor' }, env)).toThrow(TbError);

      // CSV header matching Object.prototype property should remain a custom field, not collide with prototype method
      const normalized = normalizeCsvRecord({ title: 'Demo', toString: 'custom-val' });
      expect(normalized.title).toBe('Demo');
      expect((normalized.fields as Record<string, unknown>).toString).toBe('custom-val');

      // Remote 302 redirect and non-JSON 502 HTML are handled gracefully by runTb
      const redirectOut: string[] = [];
      const redirectCode = await runTb(
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'projects', 'list', '--json'],
        {
          stdout: (l) => redirectOut.push(l),
          stderr: () => {},
          env,
          closeDbOnExit: false,
          fetchImpl: async () => new Response(null, { status: 301, headers: { location: 'https://tb.lan/api/tb' } }),
        },
      );
      expect(redirectCode).toBe(1);
      expect(JSON.parse(redirectOut.join('\n'))).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });

      const htmlOut: string[] = [];
      const htmlCode = await runTb(
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'projects', 'list', '--json'],
        {
          stdout: (l) => htmlOut.push(l),
          stderr: () => {},
          env,
          closeDbOnExit: false,
          fetchImpl: async () => new Response('<html>502 Bad Gateway</html>', { status: 502 }),
        },
      );
      expect(htmlCode).toBe(1);
      expect(JSON.parse(htmlOut.join('\n'))).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
