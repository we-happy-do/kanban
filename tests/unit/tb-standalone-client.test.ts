import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import type { TbRunContext } from '../../src/server/tb/types';
import { REPO_ROOT } from '../support/ts-ast';

const STANDALONE_PATH = path.join(REPO_ROOT, 'skills/traceboard-cli/tb.mjs');

type TbJsonResponse =
  | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

type StandaloneTbRunner = (argv: readonly string[], ctx?: TbRunContext) => Promise<number>;

async function loadStandaloneRunner(): Promise<StandaloneTbRunner> {
  if (!existsSync(STANDALONE_PATH)) {
    throw new Error(`找不到独立客户端文件：${STANDALONE_PATH}`);
  }
  const mod = (await import(pathToFileURL(STANDALONE_PATH).href)) as {
    runStandaloneTb?: StandaloneTbRunner;
  };
  if (typeof mod.runStandaloneTb !== 'function') {
    throw new Error(`独立客户端缺少 runStandaloneTb 导出：${STANDALONE_PATH}`);
  }
  return mod.runStandaloneTb;
}

function collectModuleSpecifiers(fileName: string, content: string): string[] {
  const sourceFile = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const specifiers: string[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const arg = node.arguments[0];
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((isDynamicImport || isRequire) && ts.isStringLiteral(arg)) {
        specifiers.push(arg.text);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return specifiers;
}

async function allocateClosedPort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return port;
}

async function withMockHttpServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

describe('standalone tb.mjs client', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterAll(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('has_zero_external_or_repo_imports', () => {
    expect(existsSync(STANDALONE_PATH), `缺少 ${STANDALONE_PATH}`).toBe(true);
    const content = readFileSync(STANDALONE_PATH, 'utf8');
    expect(content.startsWith('#!/usr/bin/env node\n')).toBe(true);

    const mode = statSync(STANDALONE_PATH).mode;
    expect(mode & 0o111, 'tb.mjs 必须具备可执行权限').not.toBe(0);

    const specifiers = collectModuleSpecifiers('tb.mjs', content);
    expect(specifiers.length).toBeGreaterThan(0);
    const allowedBuiltins = new Set(['node:fs', 'node:os', 'node:path', 'node:stream/consumers', 'node:url']);
    for (const spec of specifiers) {
      expect(spec.startsWith('node:'), `禁止非 node:* 依赖：${spec}`).toBe(true);
      expect(allowedBuiltins.has(spec), `超出预期内置模块白名单：${spec}`).toBe(true);
    }
    expect(content).not.toMatch(/\bcreateRequire\b/);
    expect(content).not.toMatch(/['"](?:\.\.?\/|@\/|src\/|scripts\/)/);
  });

  it('runs_from_isolated_temp_dir_without_node_modules', () => {
    expect(existsSync(STANDALONE_PATH), `缺少 ${STANDALONE_PATH}`).toBe(true);
    const isolatedDir = makeTempDir('tb-isolated-client-');
    const isolatedPath = path.join(isolatedDir, 'tb.mjs');
    copyFileSync(STANDALONE_PATH, isolatedPath);

    const symlinkPath = path.join(isolatedDir, 'tb');
    symlinkSync(isolatedPath, symlinkPath);

    const xdgHome = path.join(isolatedDir, 'xdg-config');
    const expectedConfigPath = path.join(xdgHome, 'traceboard', 'tb.json');
    const cleanEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'test',
      PATH: process.env.PATH,
      HOME: isolatedDir,
      XDG_CONFIG_HOME: xdgHome,
    };

    const runIsolated = (execPath: string, args: string[]) => {
      const stdout = execFileSync(execPath, args, {
        cwd: isolatedDir,
        env: cleanEnv,
        encoding: 'utf8',
      });
      return JSON.parse(stdout) as TbJsonResponse;
    };

    const helpRes = runIsolated(process.execPath, [isolatedPath, '--help', '--json']);
    expect(helpRes.ok).toBe(true);
    if (helpRes.ok) {
      expect(helpRes.command).toBe('help');
    }

    const setRes1 = runIsolated(process.execPath, [
      isolatedPath,
      'config',
      'set',
      '--profile',
      'DEV',
      '--host',
      '192.168.10.20',
      '--port',
      '3000',
      '--token',
      'tok_dev_secret_1234',
      '--default',
      '--json',
    ]);
    expect(setRes1.ok).toBe(true);
    if (setRes1.ok) {
      expect(setRes1.command).toBe('config set');
      expect(setRes1.data.configPath).toBe(expectedConfigPath);
      expect(setRes1.data.url).toBe('http://192.168.10.20:3000');
      expect(setRes1.data.token).toBe('***1234');
      expect(setRes1.data.isDefault).toBe(true);
    }

    expect(existsSync(expectedConfigPath)).toBe(true);
    expect(statSync(expectedConfigPath).mode & 0o777).toBe(0o600);

    const setRes2 = runIsolated(symlinkPath, [
      'config',
      'set',
      '--profile',
      'PROD',
      '--url',
      'https://tb.lan/ignored-path',
      '--token',
      'tok_prod_secret_9876',
      '--json',
    ]);
    expect(setRes2.ok).toBe(true);
    if (setRes2.ok) {
      expect(setRes2.data.url).toBe('https://tb.lan');
      expect(setRes2.data.token).toBe('***9876');
      expect(setRes2.data.isDefault).toBe(false);
    }

    const showRes = runIsolated(process.execPath, [isolatedPath, 'config', 'show', '--json']);
    expect(showRes.ok).toBe(true);
    if (showRes.ok) {
      expect(showRes.data.defaultProfile).toBe('DEV');
      const profiles = showRes.data.profiles as Array<{ name: string; token: string; isDefault: boolean }>;
      expect(profiles).toHaveLength(2);
      expect(profiles.every((p) => p.token.startsWith('***'))).toBe(true);
    }

    const useRes = runIsolated(process.execPath, [isolatedPath, 'config', 'use', '--profile', 'PROD', '--json']);
    expect(useRes.ok).toBe(true);
    if (useRes.ok) {
      expect(useRes.data.defaultProfile).toBe('PROD');
    }

    const removeRes = runIsolated(process.execPath, [isolatedPath, 'config', 'remove', '--profile', 'PROD', '--json']);
    expect(removeRes.ok).toBe(true);
    if (removeRes.ok) {
      expect(removeRes.data.removed).toBe('PROD');
      expect(removeRes.data.defaultProfile).toBe('DEV');
    }
  });

  it('rejects_local_flags_and_returns_structured_json_on_network_failure', async () => {
    const runStandaloneTb = await loadStandaloneRunner();
    const emptyCfgPath = path.join(makeTempDir('tb-empty-cfg-'), 'missing-tb.json');

    for (const argv of [
      ['items', 'list', '--local', '--json'],
      ['--local', '--json'],
      ['items', 'list', '--target', 'test', '--json'],
      ['items', 'list', '--as', 'admin', '--json'],
    ]) {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runStandaloneTb(argv, {
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
        env: { TB_CONFIG: emptyCfgPath },
      });
      expect(code, `expected exit 1 for ${argv.join(' ')}`).toBe(1);
      expect(stderr).toEqual([]);
      const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
      expect(payload.ok).toBe(false);
      if (!payload.ok) {
        expect(payload.error.code).toBe('INVALID_INPUT');
        expect(payload.error.message).toContain('npm run tb');
      }
    }

    // Missing config and no --url / TB_URL returns structured NOT_FOUND JSON
    {
      const stdout: string[] = [];
      const code = await runStandaloneTb(['items', 'list', '--json'], {
        stdout: (line) => stdout.push(line),
        stderr: () => {},
        env: { TB_CONFIG: emptyCfgPath },
      });
      expect(code).toBe(1);
      const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
      expect(payload.ok).toBe(false);
      if (!payload.ok) {
        expect(payload.error.code).toBe('NOT_FOUND');
      }
    }

    // Unreachable port returns exit 1 + structured INTERNAL JSON error via real subprocess
    const closedPort = await allocateClosedPort();
    const netResult = spawnSync(
      process.execPath,
      [STANDALONE_PATH, '--url', `http://127.0.0.1:${closedPort}`, '--token', 'tok_x', 'items', 'list', '--json'],
      {
        env: { NODE_ENV: 'test', PATH: process.env.PATH, TB_CONFIG: emptyCfgPath },
        encoding: 'utf8',
      },
    );
    expect(netResult.status).toBe(1);
    expect(netResult.stderr).toBe('');
    const netPayload = JSON.parse(netResult.stdout) as TbJsonResponse;
    expect(netPayload.ok).toBe(false);
    if (!netPayload.ok) {
      expect(netPayload.error.code).toBe('INTERNAL');
      expect(netPayload.error.message).toContain(`127.0.0.1:${closedPort}`);
      expect(netPayload.error.message).not.toContain('    at ');
    }

    // Non-JSON upstream HTTP response (e.g. 502 HTML from proxy) returns structured INTERNAL JSON error
    await withMockHttpServer(
      (_req, res) => {
        res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body>502 Bad Gateway</body></html>');
      },
      async (baseUrl) => {
        const stdout: string[] = [];
        const stderr: string[] = [];
        const code = await runStandaloneTb(['--url', baseUrl, '--token', 'tok_x', 'items', 'list', '--json'], {
          stdout: (line) => stdout.push(line),
          stderr: (line) => stderr.push(line),
          env: { TB_CONFIG: emptyCfgPath },
        });
        expect(code).toBe(1);
        expect(stderr).toEqual([]);
        const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
        expect(payload.ok).toBe(false);
        if (!payload.ok) {
          expect(payload.error.code).toBe('INTERNAL');
          expect(payload.error.message).toContain('502');
        }
      },
    );
  });

  it('rejects_invalid_out_and_json_flag_values_with_structured_errors', async () => {
    const runStandaloneTb = await loadStandaloneRunner();
    const emptyCfgPath = path.join(makeTempDir('tb-out-cfg-'), 'missing-tb.json');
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
      const code = await runStandaloneTb(argv, {
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
        env: { TB_CONFIG: emptyCfgPath },
        fetchImpl: countingFetch,
      });
      expect(code, `expected exit 1 for ${argv.join(' ')}`).toBe(1);
      expect(stderr).toEqual([]);
      const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
      expect(payload.ok).toBe(false);
      if (!payload.ok) {
        expect(payload.error.code).toBe('INVALID_INPUT');
      }
    }

    {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runStandaloneTb(
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'items', 'export', '--out'],
        {
          stdout: (line) => stdout.push(line),
          stderr: (line) => stderr.push(line),
          env: { TB_CONFIG: emptyCfgPath },
          fetchImpl: countingFetch,
        },
      );
      expect(code).toBe(1);
      expect(stdout).toEqual([]);
      expect(stderr.join('\n')).toContain('[INVALID_INPUT]');
    }

    {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runStandaloneTb(['items', 'list', '--json=bad'], {
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
        env: { TB_CONFIG: emptyCfgPath },
        fetchImpl: countingFetch,
      });
      expect(code).toBe(1);
      expect(stdout).toEqual([]);
      expect(stderr.join('\n')).toContain('[INVALID_INPUT]');
    }

    expect(fetchCalls).toBe(0);
  });

  it('hardens_remote_redirect_flag_forwarding_profile_names_and_local_io', async () => {
    const runStandaloneTb = await loadStandaloneRunner();
    const tmpDir = makeTempDir('tb-harden-');
    const cfgPath = path.join(tmpDir, 'tb.json');
    const env = { TB_CONFIG: cfgPath };

    // 1. Forbidden prototype profile name rejected
    {
      const stdout: string[] = [];
      const code = await runStandaloneTb(
        ['config', 'set', '--profile', '__proto__', '--url', 'http://127.0.0.1:3000', '--token', 'tok_x', '--json'],
        { stdout: (l) => stdout.push(l), stderr: () => {}, env },
      );
      expect(code).toBe(1);
      const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
      expect(payload.ok).toBe(false);
      if (!payload.ok) expect(payload.error.code).toBe('INVALID_INPUT');
    }

    // 2. Missing value before next flag on --file / --input fails with INVALID_INPUT (not NOT_FOUND)
    for (const argv of [
      ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'items', 'import', '--project', 'P', '--file', '--json'],
      ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'items', 'create', '--project', 'P', '--input', '--json'],
    ]) {
      const stdout: string[] = [];
      const code = await runStandaloneTb(argv, {
        stdout: (l) => stdout.push(l),
        stderr: () => {},
        env,
        fetchImpl: async () => {
          throw new Error('should not fetch');
        },
      });
      expect(code).toBe(1);
      const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
      expect(payload.ok).toBe(false);
      if (!payload.ok) expect(payload.error.code).toBe('INVALID_INPUT');
    }

    // 3. --out on non-export command passes --out through to server instead of silently swallowing
    {
      let capturedArgv: string[] = [];
      let capturedRedirect: RequestRedirect | undefined;
      const stdout: string[] = [];
      await runStandaloneTb(
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'items', 'list', '--out', '/tmp/ignored.json', '--json'],
        {
          stdout: (l) => stdout.push(l),
          stderr: () => {},
          env,
          fetchImpl: async (_url, init) => {
            capturedRedirect = init?.redirect;
            capturedArgv = (JSON.parse(String(init?.body)) as { argv: string[] }).argv;
            return new Response(
              JSON.stringify({ ok: false, error: { code: 'INVALID_INPUT', message: '不支持的参数 --out' } }),
              { status: 400 },
            );
          },
        },
      );
      expect(capturedRedirect).toBe('manual');
      expect(capturedArgv).toContain('--out');
    }

    // 4. --file *.csv auto-appends --format csv when --format is omitted
    {
      const csvFile = path.join(tmpDir, 'bracket-header.csv');
      execFileSync(process.execPath, [
        '-e',
        `require('node:fs').writeFileSync(process.argv[1], '[ID],title\\n1,hello\\n')`,
        csvFile,
      ]);
      let capturedArgv: string[] = [];
      await runStandaloneTb(
        [
          '--url',
          'http://127.0.0.1:3000',
          '--token',
          'tok_x',
          'items',
          'import',
          '--project',
          'P',
          '--file',
          csvFile,
          '--json',
        ],
        {
          stdout: () => {},
          stderr: () => {},
          env,
          fetchImpl: async (_url, init) => {
            capturedArgv = (JSON.parse(String(init?.body)) as { argv: string[] }).argv;
            return new Response(JSON.stringify({ ok: true, command: 'items import', dryRun: false, data: {} }));
          },
        },
      );
      expect(capturedArgv).toContain('--format');
      expect(capturedArgv).toContain('csv');
    }

    // 5. HTTP 3xx redirect fails with INVALID_INPUT and surfaces Location hint
    {
      const stdout: string[] = [];
      const code = await runStandaloneTb(
        ['--url', 'http://127.0.0.1:3000', '--token', 'tok_x', 'projects', 'list', '--json'],
        {
          stdout: (l) => stdout.push(l),
          stderr: () => {},
          env,
          fetchImpl: async () =>
            new Response(null, { status: 302, headers: { location: 'https://tb.internal/api/tb' } }),
        },
      );
      expect(code).toBe(1);
      const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
      expect(payload.ok).toBe(false);
      if (!payload.ok) {
        expect(payload.error.code).toBe('INVALID_INPUT');
        expect(payload.error.message).toContain('https://tb.internal/api/tb');
      }
    }

    // 6. Passing a directory to --file fails cleanly with INVALID_INPUT
    {
      const stdout: string[] = [];
      const code = await runStandaloneTb(
        [
          '--url',
          'http://127.0.0.1:3000',
          '--token',
          'tok_x',
          'items',
          'import',
          '--project',
          'P',
          '--file',
          tmpDir,
          '--json',
        ],
        {
          stdout: (l) => stdout.push(l),
          stderr: () => {},
          env,
          fetchImpl: async () => {
            throw new Error('should not fetch');
          },
        },
      );
      expect(code).toBe(1);
      const payload = JSON.parse(stdout.join('\n')) as TbJsonResponse;
      expect(payload.ok).toBe(false);
      if (!payload.ok) expect(payload.error.code).toBe('INVALID_INPUT');
    }
  });
});
