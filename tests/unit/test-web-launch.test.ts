import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ensureStandaloneAssetsSynced, prepareTestWebLaunch, resolveTestWebMode } from '../support/fixtures';

describe('test web launch planning', () => {
  const cwd = '/tmp/team-kanban-fixture-test';
  const port = 41234;
  const url = `http://127.0.0.1:${port}`;
  const databaseUrl = 'postgres://kanban_test:local_test_only@127.0.0.1:55433/kanban_test';

  it('defaults_to_dev_mode_when_env_is_unset_or_blank', () => {
    expect(resolveTestWebMode(undefined)).toBe('dev');
    expect(resolveTestWebMode('')).toBe('dev');
    expect(resolveTestWebMode('   ')).toBe('dev');
    expect(resolveTestWebMode('dev')).toBe('dev');
    expect(resolveTestWebMode('prod')).toBe('prod');
    expect(resolveTestWebMode(' PROD ')).toBe('prod');
  });

  it('rejects_unknown_test_web_mode', () => {
    expect(() => resolveTestWebMode('production')).toThrow(/TEST_WEB_MODE.*dev.*prod/i);
    expect(() => resolveTestWebMode('staging')).toThrow(/TEST_WEB_MODE.*dev.*prod/i);
  });

  it('prepares_next_dev_launch_plan_in_dev_mode', () => {
    const plan = prepareTestWebLaunch({
      mode: 'dev',
      cwd,
      port,
      url,
      databaseUrl,
      baseEnv: { PATH: '/usr/bin' },
    });

    expect(plan.mode).toBe('dev');
    expect(plan.command).toBe(process.execPath);
    expect(plan.args).toEqual(['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '41234']);
    expect(plan.cwd).toBe(cwd);
    expect(plan.env.NODE_ENV).toBe('development');
    expect(plan.env.DATABASE_URL).toBe(databaseUrl);
    expect(plan.env.APP_BASE_URL).toBe(url);
    expect(plan.env.NEXT_TELEMETRY_DISABLED).toBe('1');
  });

  it('prepares_standalone_prod_launch_plan_and_cleans_dev_only_env', () => {
    const plan = prepareTestWebLaunch({
      mode: 'prod',
      cwd,
      port,
      url,
      databaseUrl,
      baseEnv: {
        PATH: '/usr/bin',
        ALLOW_INSECURE_DEV_ORIGIN: '1',
        ALLOWED_DEV_ORIGINS: 'http://192.168.1.10:3000',
      },
      hasBuild: () => true,
    });

    expect(plan.mode).toBe('prod');
    expect(plan.command).toBe(process.execPath);
    expect(plan.args).toEqual([path.join(cwd, '.next', 'standalone', 'server.js')]);
    expect(plan.cwd).toBe(cwd);
    expect(plan.env.NODE_ENV).toBe('production');
    expect(plan.env.HOSTNAME).toBe('127.0.0.1');
    expect(plan.env.PORT).toBe('41234');
    expect(plan.env.ALLOW_INSECURE_LAN_HTTP).toBe('1');
    expect(plan.env.DATABASE_URL).toBe(databaseUrl);
    expect(plan.env.APP_BASE_URL).toBe(url);
    expect(plan.env.NEXT_TELEMETRY_DISABLED).toBe('1');
    expect(plan.env.ALLOW_INSECURE_DEV_ORIGIN).toBeUndefined();
    expect(plan.env.ALLOWED_DEV_ORIGINS).toBeUndefined();
  });

  it('overrides_database_url_for_unavailable_probe_in_prod_mode', () => {
    const plan = prepareTestWebLaunch({
      mode: 'prod',
      cwd,
      port,
      url,
      databaseUrl,
      unavailable: true,
      baseEnv: { PATH: '/usr/bin' },
      hasBuild: () => true,
    });

    expect(new URL(plan.env.DATABASE_URL!).pathname).toBe('/kanban_unavailable_bootstrap_probe');
    expect(plan.env.NODE_ENV).toBe('production');
    expect(plan.env.ALLOW_INSECURE_LAN_HTTP).toBe('1');
    expect(plan.env.HOSTNAME).toBe('127.0.0.1');
    expect(plan.env.PORT).toBe('41234');
  });

  it('fails_fast_in_prod_mode_when_standalone_build_is_missing', () => {
    expect(() =>
      prepareTestWebLaunch({
        mode: 'prod',
        cwd,
        port,
        url,
        databaseUrl,
        baseEnv: { PATH: '/usr/bin' },
        hasBuild: () => false,
      }),
    ).toThrow(/npm run build/);
  });

  it('syncs_standalone_assets_once_per_build_id_and_resyncs_when_build_id_changes', () => {
    const syncedBuildIds = new Set<string>();
    const sync = vi.fn();
    let currentBuildId = 'build-001';
    const readBuildId = () => currentBuildId;

    expect(ensureStandaloneAssetsSynced(cwd, { syncedBuildIds, readBuildId, sync })).toBe(true);
    expect(ensureStandaloneAssetsSynced(cwd, { syncedBuildIds, readBuildId, sync })).toBe(false);
    expect(sync).toHaveBeenCalledTimes(1);

    currentBuildId = 'build-002';
    expect(ensureStandaloneAssetsSynced(cwd, { syncedBuildIds, readBuildId, sync })).toBe(true);
    expect(sync).toHaveBeenCalledTimes(2);
  });
});
