import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasStandaloneBuild,
  prepareCliServerLaunch,
  startCliServer,
  syncStandaloneAssets,
  type CliServerStartOptions,
} from '../../scripts/cli/server';
import { CliError } from '../../scripts/cli/types';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const REAL_ENV_EXAMPLE = readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8');
const tempDirs: string[] = [];
const children: ChildProcess[] = [];

function makeDir(envExample: string | null = REAL_ENV_EXAMPLE): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'cli-server-test-'));
  tempDirs.push(dir);
  if (envExample !== null) writeFileSync(path.join(dir, '.env.example'), envExample, 'utf8');
  return dir;
}

const prep = (cwd: string, opts: CliServerStartOptions = {}) => prepareCliServerLaunch({ cwd, env: {}, ...opts });
const writeConfig = (dir: string, cfg: Record<string, unknown>) =>
  writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg), 'utf8');

function writeStubStandalone(dir: string, serverScript: string) {
  mkdirSync(path.join(dir, '.next', 'standalone'), { recursive: true });
  mkdirSync(path.join(dir, '.next', 'static', 'css'), { recursive: true });
  writeFileSync(path.join(dir, '.next', 'BUILD_ID'), 'test-build', 'utf8');
  writeFileSync(path.join(dir, '.next', 'static', 'css', 'main.css'), 'body{}', 'utf8');
  writeFileSync(path.join(dir, '.next', 'standalone', 'server.js'), serverScript, 'utf8');
}

function spyQuietStreams() {
  const stderrChunks: string[] = [];
  const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderrChunks.push(String(chunk));
    return true;
  });
  return {
    stdoutSpy,
    stderrChunks,
    restore: () => {
      stderrSpy.mockRestore();
      stdoutSpy.mockRestore();
    },
  };
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('无法分配测试端口')));
        return;
      }
      server.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
  });
}

function captureError(fn: () => unknown): unknown {
  try {
    return (fn(), undefined);
  } catch (error) {
    return error;
  }
}

async function captureAsyncError(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    return (await fn(), undefined);
  } catch (error) {
    return error;
  }
}

async function waitForFile(filePath: string, timeoutMs = 10_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return readFileSync(filePath, 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`等待文件生成超时: ${filePath}`);
}

afterEach(() => {
  while (children.length > 0) {
    const child = children.pop();
    if (child && !child.killed && child.exitCode === null) child.kill('SIGKILL');
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.doUnmock('node:child_process');
  vi.doUnmock('../../scripts/cli/db');
  vi.doUnmock('../../scripts/cli/process');
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('cli-server: prepareCliServerLaunch config isolation, port sync & origin preflight', () => {
  it('ignores root ./config.json for --target test unless --config is explicitly passed', () => {
    const dir = makeDir();
    writeConfig(dir, {
      mode: 'prod',
      hostname: '0.0.0.0',
      port: 3000,
      appBaseUrl: 'http://10.65.77.123:3000',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: true,
    });

    const isolated = prep(dir, { target: 'test', port: 3456 });
    expect(isolated.target).toMatchObject({ target: 'test', port: 55433 });
    expect(isolated.mode).toBe('dev');
    expect(isolated.resolved).toEqual({
      mode: 'dev',
      hostname: '127.0.0.1',
      port: 3456,
      appBaseUrl: 'http://127.0.0.1:3456',
      allowInsecureDevOrigin: false,
      allowInsecureLanHttp: false,
      allowedDevOrigins: [],
      hasExplicitAppBaseUrl: false,
    });
    expect(isolated.env.DATABASE_URL).toBe('postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test');

    const explicit = prep(dir, { target: 'test', configPath: './config.json' });
    expect(explicit.mode).toBe('prod');
    expect(explicit.resolved).toMatchObject({
      hostname: '0.0.0.0',
      appBaseUrl: 'http://10.65.77.123:3000',
      allowInsecureLanHttp: true,
    });
  });

  it('syncs runtime appBaseUrl port on --port override for --target dev unless explicit appBaseUrl or APP_BASE_URL is set', () => {
    const dir = makeDir();
    writeConfig(dir, {
      mode: 'dev',
      hostname: '0.0.0.0',
      port: 3000,
      appBaseUrl: 'http://10.65.77.123:3000',
      allowInsecureDevOrigin: true,
      allowInsecureLanHttp: true,
      allowedDevOrigins: ['10.65.77.123', '10.65.77.124'],
    });

    const synced = prep(dir, { target: 'dev', port: 4200 });
    expect(synced.resolved).toMatchObject({
      port: 4200,
      appBaseUrl: 'http://10.65.77.123:4200',
      allowedDevOrigins: ['10.65.77.123', '10.65.77.124'],
    });
    expect(synced.env).toMatchObject({
      APP_BASE_URL: 'http://10.65.77.123:4200',
      NODE_ENV: 'development',
      ALLOW_INSECURE_DEV_ORIGIN: '1',
      ALLOWED_DEV_ORIGINS: '10.65.77.123,10.65.77.124',
    });
    expect('ALLOW_INSECURE_LAN_HTTP' in synced.env).toBe(false);
    expect(synced.args).toEqual([
      path.join('node_modules', 'next', 'dist', 'bin', 'next'),
      'dev',
      '--hostname',
      '0.0.0.0',
      '--port',
      '4200',
    ]);

    expect(prep(dir, { target: 'dev', port: 4200, appBaseUrl: 'https://kanban.example.com' }).resolved.appBaseUrl).toBe(
      'https://kanban.example.com',
    );
    expect(
      prep(dir, { target: 'dev', port: 4200, env: { APP_BASE_URL: 'https://kanban.example.com' } }).resolved.appBaseUrl,
    ).toBe('https://kanban.example.com');

    writeConfig(dir, { mode: 'dev', hostname: '0.0.0.0', port: 3000, appBaseUrl: 'https://kanban.example.com' });
    expect(prep(dir, { target: 'dev', port: 4200 }).resolved.appBaseUrl).toBe('https://kanban.example.com');
  });

  it('enforces prod/dev origin preflight, builds clean child envs, and rejects missing .env.example', () => {
    const missingEnvDir = makeDir(null);
    expect(captureError(() => prep(missingEnvDir, { target: 'test' }))).toMatchObject({
      exitCode: 2,
      code: 'invalid_target_db_config',
    });

    const dir = makeDir();
    const lanDenied = captureError(() =>
      prep(dir, {
        target: 'dev',
        mode: 'prod',
        hostname: '0.0.0.0',
        port: 3000,
        appBaseUrl: 'http://10.65.77.123:3000',
      }),
    );
    expect(lanDenied).toBeInstanceOf(CliError);
    expect(lanDenied).toMatchObject({ exitCode: 2, code: 'invalid_origin' });
    expect((lanDenied as CliError).message).toMatch(/--allow-lan-http|allowInsecureLanHttp/);

    const lanAllowed = prep(dir, {
      target: 'dev',
      mode: 'prod',
      hostname: '0.0.0.0',
      port: 3100,
      appBaseUrl: 'http://10.65.77.123:3100',
      allowInsecureLanHttp: true,
      env: { ALLOW_INSECURE_DEV_ORIGIN: '1', ALLOWED_DEV_ORIGINS: '10.65.77.123' },
    });
    expect(lanAllowed.mode).toBe('prod');
    expect(lanAllowed.command).toBe(process.execPath);
    expect(lanAllowed.standaloneEntry).toBe(path.join(dir, '.next', 'standalone', 'server.js'));
    expect(lanAllowed.args).toEqual([lanAllowed.standaloneEntry]);
    expect(lanAllowed.needsBuild).toBe(true);
    expect(lanAllowed.env).toMatchObject({
      NODE_ENV: 'production',
      ALLOW_INSECURE_LAN_HTTP: '1',
      HOSTNAME: '0.0.0.0',
      PORT: '3100',
      DATABASE_URL: 'postgresql://kanban_dev:local_dev_only@127.0.0.1:55432/kanban_dev',
      APP_BASE_URL: 'http://10.65.77.123:3100',
      NEXT_TELEMETRY_DISABLED: '1',
    });
    expect('ALLOW_INSECURE_DEV_ORIGIN' in lanAllowed.env).toBe(false);
    expect('ALLOWED_DEV_ORIGINS' in lanAllowed.env).toBe(false);

    expect(
      captureError(() =>
        prep(dir, { target: 'dev', mode: 'prod', appBaseUrl: 'http://kanban.example.com', allowInsecureLanHttp: true }),
      ),
    ).toMatchObject({ exitCode: 2, code: 'invalid_origin' });
    expect(
      captureError(() => prep(dir, { target: 'dev', mode: 'dev', appBaseUrl: 'http://10.65.77.123:3000' })),
    ).toMatchObject({ exitCode: 2, code: 'invalid_origin' });

    const httpsProd = prep(dir, {
      target: 'dev',
      mode: 'prod',
      appBaseUrl: 'https://kanban.example.com',
      env: { ALLOW_INSECURE_LAN_HTTP: '0' },
    });
    expect('ALLOW_INSECURE_LAN_HTTP' in httpsProd.env).toBe(false);
  });
});

describe('cli-server: standalone detection and asset sync', () => {
  it('checks server.js + BUILD_ID, syncs .next/static and optional public/, and cleans stale public/', () => {
    const dir = makeDir();
    expect(hasStandaloneBuild(dir)).toBe(false);
    expect(captureError(() => syncStandaloneAssets(dir))).toMatchObject({
      exitCode: 1,
      code: 'standalone_assets_missing',
    });

    mkdirSync(path.join(dir, '.next', 'standalone'), { recursive: true });
    writeFileSync(path.join(dir, '.next', 'standalone', 'server.js'), '// server', 'utf8');
    expect(hasStandaloneBuild(dir)).toBe(false);

    writeFileSync(path.join(dir, '.next', 'BUILD_ID'), 'build-1', 'utf8');
    expect(hasStandaloneBuild(dir)).toBe(true);

    mkdirSync(path.join(dir, '.next', 'static', 'chunks'), { recursive: true });
    writeFileSync(path.join(dir, '.next', 'static', 'chunks', 'app.js'), 'console.log("app");', 'utf8');
    syncStandaloneAssets(dir);
    expect(readFileSync(path.join(dir, '.next', 'standalone', '.next', 'static', 'chunks', 'app.js'), 'utf8')).toBe(
      'console.log("app");',
    );
    expect(existsSync(path.join(dir, '.next', 'standalone', 'public'))).toBe(false);

    mkdirSync(path.join(dir, 'public', 'images'), { recursive: true });
    writeFileSync(path.join(dir, 'public', 'images', 'logo.txt'), 'logo', 'utf8');
    syncStandaloneAssets(dir);
    expect(readFileSync(path.join(dir, '.next', 'standalone', 'public', 'images', 'logo.txt'), 'utf8')).toBe('logo');

    rmSync(path.join(dir, 'public'), { recursive: true, force: true });
    syncStandaloneAssets(dir);
    expect(existsSync(path.join(dir, '.next', 'standalone', 'public'))).toBe(false);
  });
});

describe('cli-server: startCliServer runtime guards, lock detection, readyFile & build orchestration', () => {
  it('blocks dev DB launch in test env before DB, build, or spawn even with --no-db --no-migrate', async () => {
    const dir = makeDir();
    const caught = await captureAsyncError(() =>
      startCliServer({ cwd: dir, target: 'dev', noDb: true, noMigrate: true, env: { VITEST: 'true' } }),
    );
    expect(caught).toBeInstanceOf(CliError);
    expect(caught).toMatchObject({ exitCode: 2, code: 'dev_db_blocked_in_test' });
  });

  it('detects active .next/dev/lock without false-positiving on stale lock files', async () => {
    const dir = makeDir();
    const lockDir = path.join(dir, '.next', 'dev');
    mkdirSync(lockDir, { recursive: true });
    const lockPath = path.join(lockDir, 'lock');
    writeFileSync(lockPath, 'stale-pid', 'utf8');
    const staleTypesDir = path.join(dir, '.next', 'types');
    mkdirSync(staleTypesDir, { recursive: true });
    writeFileSync(path.join(staleTypesDir, 'validator.ts'), 'export {};\n', 'utf8');

    const nextBinDir = path.join(dir, 'node_modules', 'next', 'dist', 'bin');
    mkdirSync(nextBinDir, { recursive: true });
    writeFileSync(path.join(nextBinDir, 'next'), 'process.exit(1);\n', 'utf8');

    const freePort = await getFreePort();
    const baseOpts: CliServerStartOptions = {
      cwd: dir,
      target: 'test',
      mode: 'dev',
      port: freePort,
      noDb: true,
      noMigrate: true,
      quiet: true,
      env: {},
    };
    expect(await startCliServer(baseOpts)).toBe(1);
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(staleTypesDir)).toBe(false);

    writeFileSync(lockPath, 'active-pid', 'utf8');
    const holderReady = path.join(dir, 'holder.ready');
    const holder = nodeSpawn(
      process.execPath,
      [
        '-e',
        `const fs=require('node:fs');fs.openSync(${JSON.stringify(lockPath)},'r+');fs.writeFileSync(${JSON.stringify(holderReady)},'1');setInterval(()=>{},1000);`,
      ],
      { stdio: 'ignore' },
    );
    children.push(holder);
    await waitForFile(holderReady);

    const err = await captureAsyncError(() => startCliServer(baseOpts));
    expect(err).toMatchObject({
      exitCode: 1,
      code: 'dev_lock_active',
    });
    expect((err as CliError).message).toContain(String(holder.pid));
    expect((err as CliError).message).toContain('npm run cli -- server stop --mode dev');
  });

  it('rejects same-port workspace conflict (server_port_in_use) and external port conflict (port_in_use_external) without killing external process', async () => {
    const dir = makeDir();
    const stopMock = vi.fn();
    let mockStatus = {
      running: true,
      instances: [
        {
          mode: 'prod' as const,
          kind: 'standalone' as const,
          pid: 7701,
          childPids: [],
          ports: [4100],
          holdsDevLock: false,
          command: 'node .next/standalone/server.js',
        },
      ],
      devLock: {
        path: path.join(dir, '.next', 'dev', 'lock'),
        exists: false,
        active: false,
        stale: false,
        holderPids: [],
      },
      portConflict: null as { port: number; pid: number | null; command: string } | null,
    };

    vi.resetModules();
    vi.doMock('../../scripts/cli/process', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../scripts/cli/process')>();
      return {
        ...orig,
        inspectWorkspaceServers: () => mockStatus,
        stopWorkspaceServers: stopMock,
      };
    });

    const serverMod = await import('../../scripts/cli/server');
    const samePortErr = await captureAsyncError(() =>
      serverMod.startCliServer({
        cwd: dir,
        target: 'test',
        mode: 'prod',
        port: 4100,
        allowInsecureLanHttp: true,
        noDb: true,
        noMigrate: true,
        quiet: true,
        env: {},
      }),
    );
    expect(samePortErr).toMatchObject({ exitCode: 1, code: 'server_port_in_use' });
    expect((samePortErr as CliError).message).toContain('7701');
    expect((samePortErr as CliError).message).toContain('server stop --port 4100');

    // Different free port should NOT be blocked by :4100 prod instance (runs stub standalone instead of real npm build)
    writeStubStandalone(dir, 'process.exit(2);\n');
    const otherPortCode = await serverMod.startCliServer({
      cwd: dir,
      target: 'test',
      mode: 'prod',
      port: 4200,
      allowInsecureLanHttp: true,
      noDb: true,
      noMigrate: true,
      quiet: true,
      env: {},
    });
    expect(otherPortCode).toBe(2);

    // External port conflict blocks launch and never calls stopWorkspaceServers
    mockStatus = {
      ...mockStatus,
      running: false,
      instances: [],
      portConflict: { port: 4100, pid: 9001, command: 'python3 -m http.server 4100' },
    };
    const externalErr = await captureAsyncError(() =>
      serverMod.startCliServer({
        cwd: dir,
        target: 'test',
        mode: 'prod',
        port: 4100,
        allowInsecureLanHttp: true,
        noDb: true,
        noMigrate: true,
        quiet: true,
        env: {},
      }),
    );
    expect(externalErr).toMatchObject({ exitCode: 1, code: 'port_in_use_external' });
    expect((externalErr as CliError).message).toContain('9001');
    expect(stopMock).not.toHaveBeenCalled();
  });

  it('forwards SIGHUP to child as SIGTERM for graceful exit and cleans up listener', async () => {
    const dir = makeDir();
    const port = await getFreePort();
    writeStubStandalone(
      dir,
      [
        "const http = require('node:http');",
        'const server = http.createServer((req, res) => {',
        "  if (req.url === '/api/health') { res.writeHead(200); res.end('ok'); return; }",
        '  res.writeHead(404); res.end();',
        '});',
        "server.listen(Number(process.env.PORT), '127.0.0.1');",
        "process.on('SIGTERM', () => server.close(() => process.exit(0)));",
      ].join('\n'),
    );

    const sighupBefore = process.listenerCount('SIGHUP');
    const readyFile = path.join(dir, 'tmp', 'sighup-ready.json');
    const serverPromise = startCliServer({
      cwd: dir,
      target: 'test',
      mode: 'prod',
      port,
      allowInsecureLanHttp: true,
      noDb: true,
      noMigrate: true,
      quiet: true,
      readyFile,
      env: {},
    });

    await waitForFile(readyFile);
    process.emit('SIGHUP', 'SIGHUP');
    expect(await serverPromise).toBe(0);
    expect(process.listenerCount('SIGHUP')).toBe(sighupBefore);

    // Child that does not catch SIGTERM dies from forwarded signal and resolves 129 (SIGHUP)
    const port2 = await getFreePort();
    writeStubStandalone(
      dir,
      [
        "const http = require('node:http');",
        'const server = http.createServer((req, res) => {',
        "  if (req.url === '/api/health') { res.writeHead(200); res.end('ok'); return; }",
        '  res.writeHead(404); res.end();',
        '});',
        "server.listen(Number(process.env.PORT), '127.0.0.1');",
      ].join('\n'),
    );
    const readyFile2 = path.join(dir, 'tmp', 'sighup-raw-ready.json');
    const serverPromise2 = startCliServer({
      cwd: dir,
      target: 'test',
      mode: 'prod',
      port: port2,
      allowInsecureLanHttp: true,
      noDb: true,
      noMigrate: true,
      quiet: true,
      readyFile: readyFile2,
      env: {},
    });
    await waitForFile(readyFile2);
    process.emit('SIGHUP', 'SIGHUP');
    expect(await serverPromise2).toBe(129);
    expect(process.listenerCount('SIGHUP')).toBe(sighupBefore);
  });

  it('spawns standalone server, polls /api/health, writes atomic readyFile, and forwards SIGTERM cleanly', async () => {
    const dir = makeDir();
    const port = await getFreePort();
    writeStubStandalone(
      dir,
      [
        "const http = require('node:http');",
        'const server = http.createServer((req, res) => {',
        "  if (req.url === '/api/health') {",
        "    res.writeHead(200, { 'content-type': 'application/json' });",
        "    res.end(JSON.stringify({ status: 'ok', env: process.env.NODE_ENV, lan: process.env.ALLOW_INSECURE_LAN_HTTP, db: process.env.DATABASE_URL }));",
        '    return;',
        '  }',
        '  res.writeHead(404); res.end();',
        '});',
        "console.log('standalone-stdout-should-go-to-stderr');",
        "server.listen(Number(process.env.PORT), process.env.HOSTNAME || '127.0.0.1');",
        "process.on('SIGTERM', () => server.close(() => process.exit(0)));",
      ].join('\n'),
    );

    const sigtermBefore = process.listenerCount('SIGTERM');
    const readyFile = path.join(dir, 'tmp', 'ready.json');
    const streams = spyQuietStreams();
    try {
      const serverPromise = startCliServer({
        cwd: dir,
        target: 'test',
        mode: 'prod',
        hostname: '0.0.0.0',
        port,
        allowInsecureLanHttp: true,
        noDb: true,
        noMigrate: true,
        quiet: true,
        readyFile,
        env: {},
      });

      expect(JSON.parse(await waitForFile(readyFile))).toEqual({
        ok: true,
        pid: expect.any(Number),
        url: `http://127.0.0.1:${port}`,
        listenUrl: `http://0.0.0.0:${port}`,
        mode: 'prod',
        target: 'test',
      });
      expect(existsSync(path.join(dir, '.next', 'standalone', '.next', 'static', 'css', 'main.css'))).toBe(true);

      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({
        status: 'ok',
        env: 'production',
        lan: '1',
        db: 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test',
      });

      process.emit('SIGTERM', 'SIGTERM');
      expect(await serverPromise).toBe(0);
      expect(process.listenerCount('SIGTERM')).toBe(sigtermBefore);
      expect(streams.stdoutSpy).not.toHaveBeenCalled();
      expect(streams.stderrChunks.join('')).toContain('standalone-stdout-should-go-to-stderr');
    } finally {
      streams.restore();
    }
  });

  it('aborts readyFile polling immediately when child exits before becoming healthy', async () => {
    const dir = makeDir();
    const port = await getFreePort();
    writeStubStandalone(dir, 'process.exit(1);\n');
    const readyFile = path.join(dir, 'never-ready.json');
    const startedAt = Date.now();
    const caught = await captureAsyncError(() =>
      startCliServer({
        cwd: dir,
        target: 'test',
        mode: 'prod',
        port,
        allowInsecureLanHttp: true,
        noDb: true,
        noMigrate: true,
        quiet: true,
        readyFile,
        env: {},
      }),
    );
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(caught).toMatchObject({ exitCode: 1, code: 'server_exited_before_ready' });
    expect(existsSync(readyFile)).toBe(false);
  });

  it('orchestrates dbStart, dbMigrate, npm run build (with quiet stderr routing), and syncStandaloneAssets', async () => {
    const dir = makeDir();
    const calls: Array<{ type: string; args: unknown[] }> = [];
    vi.resetModules();
    vi.doMock('../../scripts/cli/db', async (importOriginal) => {
      const orig = await importOriginal<typeof import('../../scripts/cli/db')>();
      return {
        ...orig,
        dbStart: (...args: unknown[]) => (calls.push({ type: 'dbStart', args }), { target: 'test' }),
        dbMigrate: (...args: unknown[]) => (
          calls.push({ type: 'dbMigrate', args }),
          { target: 'test', database: 'kanban_test', port: 55433 }
        ),
      };
    });
    vi.doMock('node:child_process', () => ({
      spawnSync: () => ({ status: 1, stdout: '', stderr: '' }),
      spawn: (cmd: string, args: string[], opts: { env: Record<string, string | undefined> }) => {
        calls.push({ type: 'spawn', args: [cmd, args, opts.env] });
        const child = new EventEmitter() as ChildProcess;
        Object.assign(child, {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          killed: false,
          exitCode: null,
          signalCode: null,
          kill: () => true,
        });
        queueMicrotask(() => {
          if (cmd === 'npm') {
            writeStubStandalone(dir, '// built');
            child.stdout?.emit('data', Buffer.from('build-stdout-line\n'));
          }
          Object.assign(child, { exitCode: 0 });
          child.emit('exit', 0, null);
        });
        return child;
      },
    }));

    const streams = spyQuietStreams();
    try {
      const serverMod = await import('../../scripts/cli/server');
      expect(
        await serverMod.startCliServer({
          cwd: dir,
          target: 'test',
          mode: 'prod',
          allowInsecureLanHttp: true,
          quiet: true,
          env: {},
        }),
      ).toBe(0);
      expect(calls.map((c) => c.type)).toEqual(['dbStart', 'dbMigrate', 'spawn', 'spawn']);
      const buildSpawn = calls[2].args as [string, string[], Record<string, string | undefined>];
      expect(buildSpawn[0]).toBe('npm');
      expect(buildSpawn[1]).toEqual(['run', 'build']);
      expect(buildSpawn[2].NODE_ENV).toBe('production');
      expect(existsSync(path.join(dir, '.next', 'standalone', '.next', 'static', 'css', 'main.css'))).toBe(true);
      expect(streams.stdoutSpy).not.toHaveBeenCalled();
      expect(streams.stderrChunks.join('')).toContain('build-stdout-line');
    } finally {
      streams.restore();
    }
  });
});
