import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArgs, TbError } from '../../src/server/tb/types';
import { enforceRemotePolicy } from '../../src/server/tb/remote-policy';
import { resolveProfileFromConfig, resolveTbConnection, runConfigCommand } from '../../scripts/tb/config';
import { resolveDatabaseUrl } from '../../scripts/tb/runtime';
import { resolveFromCandidates } from '../../src/server/tb/resolve';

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
    const ro = { tokenId: 't1', projectId: 'p1', scope: 'read_only' as const, allowComments: false };
    const rw = { tokenId: 't2', projectId: 'p1', scope: 'read_write' as const, allowComments: false };

    expect(() => enforceRemotePolicy(parseArgs(['items', 'list']), ro)).not.toThrow();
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
});
