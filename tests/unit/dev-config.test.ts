import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildServerChildEnv, parseServerMode, prepareServerLaunch } from '../../scripts/dev-server';
import {
  deriveAllowedDevOrigins,
  loadServerConfigFile,
  parseCliServerArgs,
  resolveServerConfig,
  saveServerConfigFile,
  updateServerConfigPatch,
  type ServerConfigFile,
} from '@/lib/dev-config';
import { configuredAppUrl, isPrivateLanOrLoopbackHost, sessionCookieOptions } from '@/server/accounts/auth';

describe('dev-config', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.resetModules();
  });

  it('resolves defaults when no file, env, or cli options are provided', () => {
    expect(resolveServerConfig({})).toEqual({
      mode: 'dev',
      hostname: '127.0.0.1',
      port: 3000,
      appBaseUrl: 'http://127.0.0.1:3000',
      allowInsecureDevOrigin: false,
      allowInsecureLanHttp: false,
      allowedDevOrigins: [],
      hasExplicitAppBaseUrl: false,
    });
  });

  it('applies CLI > env > file > defaults precedence and derives appBaseUrl only when omitted', () => {
    const withExplicitUrl = resolveServerConfig({
      file: {
        hostname: '0.0.0.0',
        port: 3000,
        appBaseUrl: 'http://10.65.77.123:3000',
        allowInsecureDevOrigin: true,
      },
      cli: { port: 4100 },
    });

    expect(withExplicitUrl).toEqual({
      mode: 'dev',
      hostname: '0.0.0.0',
      port: 4100,
      appBaseUrl: 'http://10.65.77.123:3000',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: false,
      allowedDevOrigins: ['10.65.77.123'],
      hasExplicitAppBaseUrl: true,
    });

    const withEnvOverride = resolveServerConfig({
      file: {
        hostname: '0.0.0.0',
        port: 3000,
        appBaseUrl: 'http://10.65.77.123:3000',
        allowInsecureDevOrigin: true,
        allowedDevOrigins: ['10.65.77.124'],
      },
      env: {
        HOSTNAME: '127.0.0.1',
        PORT: '3500',
        APP_BASE_URL: 'https://kanban.example.test',
        ALLOW_INSECURE_DEV_ORIGIN: '0',
        ALLOWED_DEV_ORIGINS: '10.65.77.125:3000',
      },
      cli: {
        hostname: '0.0.0.0',
        port: 4200,
      },
    });

    expect(withEnvOverride).toEqual({
      mode: 'dev',
      hostname: '0.0.0.0',
      port: 4200,
      appBaseUrl: 'https://kanban.example.test',
      allowInsecureDevOrigin: false,
      allowInsecureLanHttp: false,
      allowedDevOrigins: ['kanban.example.test', '10.65.77.125'],
      hasExplicitAppBaseUrl: true,
    });

    const derivedFromPortOnly = resolveServerConfig({
      cli: { port: 4100 },
    });

    expect(derivedFromPortOnly).toEqual({
      mode: 'dev',
      hostname: '127.0.0.1',
      port: 4100,
      appBaseUrl: 'http://127.0.0.1:4100',
      allowInsecureDevOrigin: false,
      allowInsecureLanHttp: false,
      allowedDevOrigins: [],
      hasExplicitAppBaseUrl: false,
    });

    const derivedFromWildcardHost = resolveServerConfig({
      file: { hostname: '0.0.0.0', port: 4100 },
    });
    expect(derivedFromWildcardHost.appBaseUrl).toBe('http://127.0.0.1:4100');
    expect(derivedFromWildcardHost.hasExplicitAppBaseUrl).toBe(false);

    const derivedFromLanHost = resolveServerConfig({
      file: { hostname: '10.65.77.123', port: 4100 },
    });
    expect(derivedFromLanHost.appBaseUrl).toBe('http://10.65.77.123:4100');
    expect(derivedFromLanHost.allowedDevOrigins).toEqual(['10.65.77.123']);
    expect(derivedFromLanHost.hasExplicitAppBaseUrl).toBe(false);
  });

  it('rejects invalid ports, invalid config schemas, and non-pure-origin appBaseUrl', () => {
    expect(() => resolveServerConfig({ file: { port: 0 } })).toThrow(/port|端口/);
    expect(() => resolveServerConfig({ file: { port: 70000 } })).toThrow(/port|端口/);
    expect(() => resolveServerConfig({ env: { PORT: 'abc' } })).toThrow(/PORT|port|端口/);
    expect(() => resolveServerConfig({ cli: { port: 0 } })).toThrow(/port|端口/);
    expect(() => parseCliServerArgs(['--port', 'abc'])).toThrow(/port|端口/);
    expect(() => parseCliServerArgs(['--port=70000'])).toThrow(/port|端口/);
    expect(() => parseCliServerArgs(['--port'])).toThrow(/port|端口/);

    expect(() => resolveServerConfig({ file: { unknownKey: true } })).toThrow();
    expect(() => resolveServerConfig({ file: { port: '3000' } })).toThrow();
    expect(() => resolveServerConfig({ file: null })).toThrow();
    expect(() => resolveServerConfig({ file: { hostname: '   ' } })).toThrow();

    expect(() => resolveServerConfig({ file: { appBaseUrl: 'http://10.65.77.123:3000/sub' } })).toThrow(/origin/);
    expect(() => resolveServerConfig({ env: { APP_BASE_URL: 'http://10.65.77.123:3000?x=1' } })).toThrow(/origin/);
    expect(() => resolveServerConfig({ env: { APP_BASE_URL: 'http://10.65.77.123:3000#hash' } })).toThrow(/origin/);
    expect(() => resolveServerConfig({ env: { APP_BASE_URL: 'http://user:pass@10.65.77.123:3000' } })).toThrow(
      /origin/,
    );
    expect(() => resolveServerConfig({ env: { APP_BASE_URL: 'ftp://10.65.77.123:3000' } })).toThrow();
    expect(
      resolveServerConfig({
        file: { mode: 'prod', allowInsecureLanHttp: true },
        env: { APP_MODE: 'dev', ALLOW_INSECURE_LAN_HTTP: '0' },
        cli: {
          mode: 'prod',
          appBaseUrl: 'http://10.65.77.123:3100',
          allowInsecureLanHttp: true,
          allowInsecureDevOrigin: true,
        },
      }),
    ).toEqual({
      mode: 'prod',
      hostname: '127.0.0.1',
      port: 3000,
      appBaseUrl: 'http://10.65.77.123:3100',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: true,
      allowedDevOrigins: ['10.65.77.123'],
      hasExplicitAppBaseUrl: true,
    });

    expect(
      resolveServerConfig({
        file: { mode: 'prod', allowInsecureLanHttp: true },
      }),
    ).toMatchObject({
      mode: 'prod',
      allowInsecureLanHttp: true,
    });

    expect(
      resolveServerConfig({
        file: { mode: 'prod', allowInsecureLanHttp: true },
        env: { APP_MODE: 'dev', ALLOW_INSECURE_LAN_HTTP: '0' },
      }),
    ).toMatchObject({
      mode: 'dev',
      allowInsecureLanHttp: false,
    });

    expect(() => resolveServerConfig({ file: { mode: 'staging' } })).toThrow(/mode/);
    expect(() => resolveServerConfig({ env: { APP_MODE: 'staging' } })).toThrow(/APP_MODE/);
    expect(() => resolveServerConfig({ env: { ALLOW_INSECURE_LAN_HTTP: 'maybe' } })).toThrow(/ALLOW_INSECURE_LAN_HTTP/);
    expect(() => resolveServerConfig({ env: { ALLOW_INSECURE_DEV_ORIGIN: 'maybe' } })).toThrow(
      /ALLOW_INSECURE_DEV_ORIGIN/,
    );
  });

  it('updates config patches for LAN, port sync, and local loopback modes', () => {
    const lanConfig = updateServerConfigPatch({}, { lan: true, lanIp: '10.65.77.123', port: 3001 });
    expect(lanConfig).toEqual({
      hostname: '0.0.0.0',
      port: 3001,
      appBaseUrl: 'http://10.65.77.123:3001',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: true,
      allowedDevOrigins: ['10.65.77.123'],
    });

    const syncedPort = updateServerConfigPatch(lanConfig, { port: 4000 });
    expect(syncedPort).toEqual({
      hostname: '0.0.0.0',
      port: 4000,
      appBaseUrl: 'http://10.65.77.123:4000',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: true,
      allowedDevOrigins: ['10.65.77.123'],
    });

    const syncedFromDefaultPort = updateServerConfigPatch({ appBaseUrl: 'http://10.65.77.123:3000' }, { port: 4000 });
    expect(syncedFromDefaultPort.appBaseUrl).toBe('http://10.65.77.123:4000');

    const proxyPreserved = updateServerConfigPatch(
      { port: 3000, appBaseUrl: 'https://kanban.example.com' },
      { port: 4000 },
    );
    expect(proxyPreserved.appBaseUrl).toBe('https://kanban.example.com');

    const backToLocal = updateServerConfigPatch(syncedPort, { lan: false });
    expect(backToLocal).toEqual({
      hostname: '127.0.0.1',
      port: 4000,
      allowInsecureDevOrigin: false,
      allowInsecureLanHttp: true,
      allowedDevOrigins: [],
    });
    expect('appBaseUrl' in backToLocal).toBe(false);
  });

  it('atomically saves config.json and rejects invalid schemas or origins', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-config-save-'));
    try {
      const configPath = path.join(dir, 'config.json');
      const input: ServerConfigFile = {
        mode: 'prod',
        hostname: '0.0.0.0',
        port: 3100,
        appBaseUrl: 'http://10.65.77.123:3100',
        allowInsecureDevOrigin: undefined,
        allowInsecureLanHttp: true,
        allowedDevOrigins: ['10.65.77.123'],
      };
      const saved = saveServerConfigFile(configPath, input);
      expect(saved).toEqual({
        mode: 'prod',
        hostname: '0.0.0.0',
        port: 3100,
        appBaseUrl: 'http://10.65.77.123:3100',
        allowInsecureLanHttp: true,
        allowedDevOrigins: ['10.65.77.123'],
      });
      expect('allowInsecureDevOrigin' in saved).toBe(false);

      const rawText = readFileSync(configPath, 'utf8');
      expect(rawText.endsWith('\n')).toBe(true);
      expect(loadServerConfigFile(configPath)).toEqual(saved);
      expect(readdirSync(dir)).toEqual(['config.json']);

      expect(() => saveServerConfigFile(configPath, { appBaseUrl: 'http://10.65.77.123:3100/sub' })).toThrow(/origin/);
      expect(() => saveServerConfigFile(configPath, { port: 70000 })).toThrow();
      expect(() => saveServerConfigFile(configPath, { hostname: '  ' })).toThrow();
      expect(() => saveServerConfigFile(configPath, { unknownKey: true } as unknown as ServerConfigFile)).toThrow();
      expect(readdirSync(dir)).toEqual(['config.json']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses CLI server args and preserves passthrough flags', () => {
    expect(parseCliServerArgs(['--port', '4000', '-H', '0.0.0.0', '--turbopack'])).toEqual({
      port: 4000,
      hostname: '0.0.0.0',
      passthrough: ['--turbopack'],
    });

    expect(parseCliServerArgs(['-p', '4001', '--hostname=127.0.0.1', '--config', './custom.json'])).toEqual({
      port: 4001,
      hostname: '127.0.0.1',
      configPath: './custom.json',
      passthrough: [],
    });

    expect(parseCliServerArgs(['--port=4002', '--config=./c.json', '--', '--port', '9999'])).toEqual({
      port: 4002,
      configPath: './c.json',
      passthrough: ['--', '--port', '9999'],
    });
  });

  it('derives deduplicated lowercase non-loopback hostnames for allowedDevOrigins', () => {
    expect(deriveAllowedDevOrigins('http://10.65.77.123:4000', '10.65.77.124, http://10.65.77.125:3000')).toEqual([
      '10.65.77.123',
      '10.65.77.124',
      '10.65.77.125',
    ]);

    expect(
      deriveAllowedDevOrigins('https://Dev.Example.COM:8443', ['dev.example.com', '10.65.77.124:3000', '10.65.77.124']),
    ).toEqual(['dev.example.com', '10.65.77.124']);

    expect(
      deriveAllowedDevOrigins(
        'http://127.0.0.1:3000',
        'localhost, 127.0.0.1, [::1], ::1, http://localhost:4000, http://[::1]:3000',
      ),
    ).toEqual([]);

    expect(deriveAllowedDevOrigins('http://[fd00::1]:3000', '[fd00::2]:4000')).toEqual(['[fd00::1]', '[fd00::2]']);
  });

  it('loads JSON config files and throws clear errors when missing or malformed', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-config-test-'));
    try {
      const validPath = path.join(dir, 'config.json');
      writeFileSync(validPath, JSON.stringify({ port: 4100, hostname: '0.0.0.0' }), 'utf8');
      expect(loadServerConfigFile(validPath)).toEqual({ port: 4100, hostname: '0.0.0.0' });

      const invalidJsonPath = path.join(dir, 'broken.json');
      writeFileSync(invalidJsonPath, '{broken', 'utf8');
      expect(() => loadServerConfigFile(invalidJsonPath)).toThrow(/broken\.json/);

      expect(() => loadServerConfigFile(path.join(dir, 'missing.json'))).toThrow(/missing\.json/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('configuredAppUrl and sessionCookieOptions LAN dev switch', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...originalEnv };
  });

  it('allows non-loopback http origin only in development when allowInsecureDevOrigin is true', () => {
    const url = configuredAppUrl('http://10.65.77.123:3000', 'development', true);
    expect(url.origin).toBe('http://10.65.77.123:3000');

    expect(sessionCookieOptions('http://10.65.77.123:3000', 'development', true)).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: false,
    });
  });

  it('rejects non-loopback http origin when opt-in is disabled, in production/test, or non-pure origin', () => {
    expect(() => configuredAppUrl('http://10.65.77.123:3000', 'development', false)).toThrow();
    expect(() => configuredAppUrl('http://10.65.77.123:3000', 'production', true)).toThrow();
    expect(() => configuredAppUrl('http://10.65.77.123:3000', 'test', true)).toThrow();
    expect(() => configuredAppUrl('http://10.65.77.123:3000/sub', 'development', true)).toThrow();
  });

  it('reads ALLOW_INSECURE_DEV_ORIGIN=1 from process.env by default', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_BASE_URL', 'http://10.65.77.123:3000');
    vi.stubEnv('ALLOW_INSECURE_DEV_ORIGIN', '1');

    expect(configuredAppUrl().origin).toBe('http://10.65.77.123:3000');
    expect(sessionCookieOptions().secure).toBe(false);
  });

  it('validates private LAN and loopback hosts strictly', () => {
    for (const allowed of [
      'localhost',
      'LOCALHOST',
      'localhost.',
      '127.0.0.1',
      '127.1.2.3',
      '::1',
      '[::1]',
      '0:0:0:0:0:0:0:1',
      '10.0.0.1',
      '10.65.77.123',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.10',
      'fc00::1',
      '[fc00::1]',
      'fd12:3456::1',
      '[fd12:3456::1]',
      'kanban.local',
      'kanban-host.local.',
    ]) {
      expect(isPrivateLanOrLoopbackHost(allowed), `expected ${allowed} to be allowed`).toBe(true);
    }

    for (const rejected of [
      '',
      '   ',
      '8.8.8.8',
      '0.0.0.0',
      '172.15.255.255',
      '172.32.0.1',
      '192.169.0.1',
      '10.0.0.256',
      '010.0.0.1',
      '192.168.1.1.evil.com',
      'evil.local.com',
      '.local',
      'kanban..local',
      'fc::1',
      'fe80::1',
      'fe80::1%eth0',
      '[::ffff:8.8.8.8]',
      '[::ffff:127.0.0.1]',
      '[127.0.0.1]',
      '::',
      'kanban.example.com',
    ]) {
      expect(isPrivateLanOrLoopbackHost(rejected), `expected ${rejected} to be rejected`).toBe(false);
    }
  });

  it('allows private LAN/loopback http in production only when allowInsecureLanHttp is enabled', () => {
    expect(configuredAppUrl('http://10.65.77.123:3000', 'production', false, true).origin).toBe(
      'http://10.65.77.123:3000',
    );
    expect(configuredAppUrl('http://127.0.0.1:3030', 'production', false, true).origin).toBe('http://127.0.0.1:3030');
    expect(configuredAppUrl('http://[fd12:3456::1]:3000', 'production', false, true).origin).toBe(
      'http://[fd12:3456::1]:3000',
    );
    expect(configuredAppUrl('http://kanban.local:3000', 'production', false, true).origin).toBe(
      'http://kanban.local:3000',
    );
    expect(sessionCookieOptions('http://10.65.77.123:3000', 'production', false, true)).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: false,
    });

    expect(() => configuredAppUrl('http://10.65.77.123:3000', 'production', false, false)).toThrow();
    expect(() => configuredAppUrl('http://8.8.8.8:3000', 'production', false, true)).toThrow();
    expect(() => configuredAppUrl('http://kanban.example.com', 'production', false, true)).toThrow();
    expect(() => configuredAppUrl('http://[::ffff:8.8.8.8]:3000', 'production', false, true)).toThrow();

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_BASE_URL', 'http://10.65.77.123:3000');
    vi.stubEnv('ALLOW_INSECURE_LAN_HTTP', '1');
    expect(configuredAppUrl().origin).toBe('http://10.65.77.123:3000');
    expect(sessionCookieOptions().secure).toBe(false);
  });
});

describe('next.config.ts allowedDevOrigins integration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('sets allowedDevOrigins in non-production from env without reading config.json', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_BASE_URL', 'http://10.65.77.123:3000');
    vi.stubEnv('ALLOWED_DEV_ORIGINS', '10.65.77.124');
    vi.resetModules();

    const mod = await import('../../next.config');
    expect(mod.default).toEqual({
      output: 'standalone',
      agentRules: false,
      experimental: {
        staleTimes: { dynamic: 30, static: 180 },
        optimizePackageImports: ['lucide-react', 'date-fns', 'echarts'],
      },
      allowedDevOrigins: ['10.65.77.123', '10.65.77.124'],
    });
  });

  it('omits allowedDevOrigins in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_BASE_URL', 'http://10.65.77.123:3000');
    vi.stubEnv('ALLOWED_DEV_ORIGINS', '10.65.77.124');
    vi.resetModules();

    const mod = await import('../../next.config');
    expect(mod.default).toEqual({
      output: 'standalone',
      agentRules: false,
      experimental: {
        staleTimes: { dynamic: 30, static: 180 },
        optimizePackageImports: ['lucide-react', 'date-fns', 'echarts'],
      },
    });
  });
});

describe('dev-server launcher helpers', () => {
  it('validates server mode and rejects unsupported modes', () => {
    expect(parseServerMode('dev')).toBe('dev');
    expect(parseServerMode('start')).toBe('start');
    expect(() => parseServerMode(undefined)).toThrow(/dev|start/);
    expect(() => parseServerMode('')).toThrow(/dev|start/);
    expect(() => parseServerMode('build')).toThrow(/dev|start/);
  });

  it('normalizes dev child env and strips dev origin overrides in start mode', () => {
    const resolved = {
      mode: 'dev' as const,
      hostname: '0.0.0.0',
      port: 3000,
      appBaseUrl: 'http://10.65.77.123:3000',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: false,
      allowedDevOrigins: ['10.65.77.123', '10.65.77.124'],
      hasExplicitAppBaseUrl: true,
    };

    expect(buildServerChildEnv('dev', resolved, { PATH: '/usr/bin' })).toEqual({
      PATH: '/usr/bin',
      APP_BASE_URL: 'http://10.65.77.123:3000',
      ALLOW_INSECURE_DEV_ORIGIN: '1',
      ALLOWED_DEV_ORIGINS: '10.65.77.123,10.65.77.124',
    });

    expect(
      buildServerChildEnv(
        'dev',
        { ...resolved, allowInsecureDevOrigin: false, allowedDevOrigins: [] },
        { PATH: '/usr/bin' },
      ),
    ).toEqual({
      PATH: '/usr/bin',
      APP_BASE_URL: 'http://10.65.77.123:3000',
      ALLOW_INSECURE_DEV_ORIGIN: '0',
      ALLOWED_DEV_ORIGINS: '',
    });

    expect(
      buildServerChildEnv('start', resolved, {
        PATH: '/usr/bin',
        ALLOW_INSECURE_DEV_ORIGIN: '1',
        ALLOWED_DEV_ORIGINS: '10.65.77.123',
      }),
    ).toEqual({
      PATH: '/usr/bin',
    });

    expect(
      buildServerChildEnv('start', resolved, {
        PATH: '/usr/bin',
        APP_BASE_URL: 'https://kanban.example.com',
        ALLOW_INSECURE_DEV_ORIGIN: '1',
        ALLOWED_DEV_ORIGINS: '10.65.77.123',
        ALLOW_INSECURE_LAN_HTTP: '1',
      }),
    ).toEqual({
      PATH: '/usr/bin',
      APP_BASE_URL: 'https://kanban.example.com',
    });

    expect(
      buildServerChildEnv(
        'start',
        { ...resolved, allowInsecureLanHttp: true },
        {
          PATH: '/usr/bin',
          APP_BASE_URL: 'http://10.65.77.123:3000',
          ALLOW_INSECURE_DEV_ORIGIN: '1',
          ALLOWED_DEV_ORIGINS: '10.65.77.123',
        },
      ),
    ).toEqual({
      PATH: '/usr/bin',
      APP_BASE_URL: 'http://10.65.77.123:3000',
      ALLOW_INSECURE_LAN_HTTP: '1',
    });
  });

  it('treats default config.json as optional and rejects missing explicit --config', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-server-launch-'));
    try {
      const withoutConfig = prepareServerLaunch({
        modeRaw: 'dev',
        argv: ['--port', '4100', '--turbopack'],
        cwd: dir,
        env: {},
      });
      expect(withoutConfig.resolved).toEqual({
        mode: 'dev',
        hostname: '127.0.0.1',
        port: 4100,
        appBaseUrl: 'http://127.0.0.1:4100',
        allowInsecureDevOrigin: false,
        allowInsecureLanHttp: false,
        allowedDevOrigins: [],
        hasExplicitAppBaseUrl: false,
      });
      expect(withoutConfig.nextArgs).toEqual([
        path.join('node_modules', 'next', 'dist', 'bin', 'next'),
        'dev',
        '--hostname',
        '127.0.0.1',
        '--port',
        '4100',
        '--turbopack',
      ]);
      expect(withoutConfig.loginNotice).toBe('打开 http://127.0.0.1:4100/login 登录。');
      expect(withoutConfig.lanHint).toBeUndefined();

      expect(() =>
        prepareServerLaunch({
          modeRaw: 'dev',
          argv: ['--config', './missing.json'],
          cwd: dir,
          env: {},
        }),
      ).toThrow(/missing\.json/);

      writeFileSync(
        path.join(dir, 'config.json'),
        JSON.stringify({
          hostname: '0.0.0.0',
          port: 3000,
          appBaseUrl: 'http://10.65.77.123:3000',
          allowInsecureDevOrigin: true,
          allowedDevOrigins: ['10.65.77.124'],
        }),
        'utf8',
      );

      const withDefaultConfig = prepareServerLaunch({
        modeRaw: 'dev',
        argv: ['--port', '4200'],
        cwd: dir,
        env: {},
      });
      expect(withDefaultConfig.resolved).toEqual({
        mode: 'dev',
        hostname: '0.0.0.0',
        port: 4200,
        appBaseUrl: 'http://10.65.77.123:3000',
        allowInsecureDevOrigin: true,
        allowInsecureLanHttp: false,
        allowedDevOrigins: ['10.65.77.123', '10.65.77.124'],
        hasExplicitAppBaseUrl: true,
      });
      expect(withDefaultConfig.lanHint).toBeUndefined();
      expect(withDefaultConfig.loginNotice).toBe('打开 http://10.65.77.123:3000/login 登录。');

      const startLaunch = prepareServerLaunch({
        modeRaw: 'start',
        argv: [],
        cwd: dir,
        env: {
          ALLOW_INSECURE_DEV_ORIGIN: '1',
          ALLOWED_DEV_ORIGINS: '10.65.77.123',
        },
      });
      expect(startLaunch.env).toEqual({});
      expect(startLaunch.lanHint).toBeUndefined();
      expect(startLaunch.loginNotice).toBeUndefined();
      expect(startLaunch.nextArgs).toEqual([
        path.join('node_modules', 'next', 'dist', 'bin', 'next'),
        'start',
        '--hostname',
        '0.0.0.0',
        '--port',
        '3000',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('emits a LAN hint in dev mode when binding wildcard without explicit appBaseUrl', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-server-wildcard-'));
    try {
      for (const host of ['0.0.0.0', '::', '[::]']) {
        const launch = prepareServerLaunch({
          modeRaw: 'dev',
          argv: ['--hostname', host],
          cwd: dir,
          env: {},
        });
        expect(launch.lanHint).toMatch(/appBaseUrl/);
        expect(launch.lanHint).toMatch(/ALLOW_INSECURE_DEV_ORIGIN=1/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
