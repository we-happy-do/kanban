import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
export const TSX_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
export const CLI_ENTRY = path.join(REPO_ROOT, 'scripts', 'cli.ts');

export type CliExecResult = {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
};

export async function runCliCommand(
  args: string[],
  options: { stdin?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<CliExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX_BIN, [CLI_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.once('error', reject);
    child.once('close', (exitCode, signal) => {
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
    if (options.stdin !== undefined) child.stdin.write(options.stdin);
    child.stdin.end();
  });
}

export async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('无法分配本地空闲端口')));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function latestMtimeMs(targetPath: string): number {
  if (!existsSync(targetPath)) return 0;
  const stats = statSync(targetPath);
  if (!stats.isDirectory()) return stats.mtimeMs;
  let latest = stats.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    latest = Math.max(latest, latestMtimeMs(path.join(targetPath, entry.name)));
  }
  return latest;
}

export function needsStandaloneRebuild(repoRoot: string): boolean {
  const standaloneEntry = path.join(repoRoot, '.next', 'standalone', 'server.js');
  const buildIdPath = path.join(repoRoot, '.next', 'BUILD_ID');
  if (!existsSync(standaloneEntry) || !existsSync(buildIdPath)) return true;

  const buildMtimeMs = Math.min(statSync(standaloneEntry).mtimeMs, statSync(buildIdPath).mtimeMs);
  const inputs = [
    'src',
    'public',
    'next.config.ts',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'postcss.config.mjs',
  ];
  return inputs.some((relPath) => latestMtimeMs(path.join(repoRoot, relPath)) > buildMtimeMs);
}

export function buildIsolatedServerCliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    'APP_BASE_URL',
    'APP_MODE',
    'HOSTNAME',
    'PORT',
    'ALLOW_INSECURE_LAN_HTTP',
    'ALLOW_INSECURE_DEV_ORIGIN',
    'ALLOWED_DEV_ORIGINS',
    'DATABASE_URL',
    'VITEST',
    'VITEST_POOL_ID',
    'VITEST_WORKER_ID',
  ]) {
    delete env[key];
  }
  return env;
}

export async function waitForReadyFile(
  readyFile: string,
  state: { exited: boolean; code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string },
  timeoutMs = 90_000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(readyFile)) {
      return JSON.parse(readFileSync(readyFile, 'utf8')) as Record<string, unknown>;
    }
    if (state.exited) {
      throw new Error(
        `CLI server 在写入 readyFile 前提前退出 (code=${state.code}, signal=${state.signal})\nstdout:\n${state.stdout}\nstderr:\n${state.stderr}`,
      );
    }
    await delay(150);
  }
  throw new Error(`等待 CLI server readyFile 超时 (${readyFile})\nstdout:\n${state.stdout}\nstderr:\n${state.stderr}`);
}

export function makeTrackedTempDir(tracker: string[], prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tracker.push(dir);
  return dir;
}

export function cleanupTrackedTempDirs(tracker: string[]): void {
  while (tracker.length > 0) {
    rmSync(tracker.pop()!, { recursive: true, force: true });
  }
}

export function captureError(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

export async function captureAsyncError(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

export async function waitForFile(filePath: string, timeoutMs = 10_000, pollMs = 40): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return readFileSync(filePath, 'utf8');
    await delay(pollMs);
  }
  throw new Error(`等待文件生成超时: ${filePath}`);
}
