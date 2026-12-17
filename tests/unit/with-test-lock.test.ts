import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const LOCK_SCRIPT = path.join(REPO_ROOT, 'scripts', 'with-test-lock.sh');
const BASH_BIN = execFileSync('which', ['bash'], { encoding: 'utf8' }).trim();

function hasFlockBinary(): boolean {
  try {
    execFileSync('which', ['flock'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const HAS_FLOCK = hasFlockBinary();

type RunResult = {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
};

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function cleanEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.TEAM_KANBAN_TEST_LOCK_HELD;
  delete env.TEAM_KANBAN_TEST_LOCK_FILE;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

function spawnLock(args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; detached?: boolean } = {}) {
  const child = spawn(BASH_BIN, [LOCK_SCRIPT, ...args], {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? cleanEnv(),
    detached: options.detached ?? false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
  const done = new Promise<RunResult>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (exitCode, signal) => {
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
  return { child, done };
}

async function waitForFile(filePath: string, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return;
    await delay(25);
  }
  throw new Error(`等待文件超时：${filePath}`);
}

async function assertFallbackWithoutFlock(cwd?: string): Promise<void> {
  const { done } = spawnLock([process.execPath, '-e', 'process.stdout.write("fallback-ok")'], { cwd });
  const result = await done;
  expect(result.exitCode, result.stderr).toBe(0);
  expect(result.stdout).toBe('fallback-ok');
  expect(result.stderr).toMatch(/未找到 flock/);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('scripts/with-test-lock.sh', () => {
  it('rejects_missing_command_with_usage_error', async () => {
    const { done } = spawnLock([]);
    const result = await done;
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/用法/);
  });

  it('preserves_arguments_with_spaces_and_exit_code', async () => {
    const dir = createTempDir('with-test-lock-args-');
    const lockFile = path.join(dir, 'test.lock');
    const { done } = spawnLock(
      [
        process.execPath,
        '-e',
        'process.stdout.write(JSON.stringify(process.argv.slice(1))); process.exit(7);',
        'hello world',
        'a   b',
      ],
      { env: cleanEnv({ TEAM_KANBAN_TEST_LOCK_FILE: lockFile }) },
    );
    const result = await done;
    expect(result.exitCode).toBe(7);
    expect(result.stdout).toBe(JSON.stringify(['hello world', 'a   b']));
  });

  it('serializes_concurrent_processes_and_prints_holder_hint', async () => {
    if (!HAS_FLOCK) {
      await assertFallbackWithoutFlock();
      return;
    }
    const dir = createTempDir('with-test-lock-serial-');
    const lockFile = path.join(dir, 'test.lock');
    const eventsFile = path.join(dir, 'events.log');
    const readyFile = path.join(dir, 'ready.flag');
    const env = cleanEnv({ TEAM_KANBAN_TEST_LOCK_FILE: lockFile });

    const first = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         const done = () => fs.appendFileSync(${JSON.stringify(eventsFile)}, 'A:end\\n');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'A:start\\n');
         fs.writeFileSync(${JSON.stringify(readyFile)}, '1');
         setTimeout(done, 350);`,
      ],
      { cwd: dir, env },
    );

    await waitForFile(readyFile);

    const second = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'B:start\\n');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'B:end\\n');`,
      ],
      { cwd: dir, env },
    );

    const [firstRes, secondRes] = await Promise.all([first.done, second.done]);
    expect(firstRes.exitCode, firstRes.stderr).toBe(0);
    expect(secondRes.exitCode, secondRes.stderr).toBe(0);

    const events = readFileSync(eventsFile, 'utf8').trim().split('\n');
    expect(events).toEqual(['A:start', 'A:end', 'B:start', 'B:end']);
    expect(secondRes.stderr).toMatch(/等待.*队列锁/);
    expect(secondRes.stderr).toContain(`worktree=${dir}`);
  });

  it('allows_reentrant_nested_invocation_without_deadlock', async () => {
    if (!HAS_FLOCK) {
      await assertFallbackWithoutFlock();
      return;
    }
    const dir = createTempDir('with-test-lock-reentrant-');
    const lockFile = path.join(dir, 'test.lock');
    const env = cleanEnv({ TEAM_KANBAN_TEST_LOCK_FILE: lockFile });

    const { done } = spawnLock(
      [
        BASH_BIN,
        '-c',
        'bash "$1" "$2" -e "process.stdout.write(process.env.TEAM_KANBAN_TEST_LOCK_HELD ?? \\"\\")"',
        '_',
        LOCK_SCRIPT,
        process.execPath,
      ],
      { env },
    );

    const result = await done;
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe('1');
  });

  it('releases_lock_immediately_after_sigkill', async () => {
    if (!HAS_FLOCK) {
      await assertFallbackWithoutFlock();
      return;
    }
    const dir = createTempDir('with-test-lock-kill-');
    const lockFile = path.join(dir, 'test.lock');
    const readyFile = path.join(dir, 'ready.flag');
    const env = cleanEnv({ TEAM_KANBAN_TEST_LOCK_FILE: lockFile });

    const holder = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         const keepAlive = () => {};
         fs.writeFileSync(${JSON.stringify(readyFile)}, String(process.pid));
         setTimeout(keepAlive, 30000);`,
      ],
      { env, detached: true },
    );

    await waitForFile(readyFile);
    const childPid = Number(readFileSync(readyFile, 'utf8').trim());

    try {
      const waiter = spawnLock([process.execPath, '-e', 'process.stdout.write("acquired")'], { env });
      await delay(150);

      if (holder.child.pid) {
        process.kill(-holder.child.pid, 'SIGKILL');
      }

      const waiterRes = await waiter.done;
      expect(waiterRes.exitCode, waiterRes.stderr).toBe(0);
      expect(waiterRes.stdout).toBe('acquired');
    } finally {
      if (Number.isInteger(childPid) && childPid > 0) {
        try {
          process.kill(-childPid, 'SIGKILL');
        } catch {
          try {
            process.kill(childPid, 'SIGKILL');
          } catch {
            // already exited
          }
        }
      }
      await holder.done;
    }
  });

  it('shares_lock_across_git_main_repo_and_linked_worktree', async () => {
    if (!HAS_FLOCK) {
      await assertFallbackWithoutFlock();
      return;
    }
    const baseDir = createTempDir('with-test-lock-worktree-');
    const mainRepo = path.join(baseDir, 'main-repo');
    const linkedWorktree = path.join(baseDir, 'linked-wt');
    const eventsFile = path.join(baseDir, 'events.log');
    const readyFile = path.join(baseDir, 'ready.flag');

    execFileSync('git', ['init', mainRepo], { stdio: 'ignore' });
    execFileSync('git', ['-C', mainRepo, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
    execFileSync('git', ['-C', mainRepo, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });
    execFileSync('git', ['-C', mainRepo, 'commit', '--allow-empty', '-m', 'init'], { stdio: 'ignore' });
    execFileSync('git', ['-C', mainRepo, 'worktree', 'add', '-b', 'wt-branch', linkedWorktree], { stdio: 'ignore' });

    const env = cleanEnv();

    const mainRun = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         const done = () => fs.appendFileSync(${JSON.stringify(eventsFile)}, 'MAIN:end\\n');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'MAIN:start\\n');
         fs.writeFileSync(${JSON.stringify(readyFile)}, '1');
         setTimeout(done, 350);`,
      ],
      { cwd: mainRepo, env },
    );

    await waitForFile(readyFile);

    const wtRun = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'WT:start\\n');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'WT:end\\n');`,
      ],
      { cwd: linkedWorktree, env },
    );

    const [mainRes, wtRes] = await Promise.all([mainRun.done, wtRun.done]);
    expect(mainRes.exitCode, mainRes.stderr).toBe(0);
    expect(wtRes.exitCode, wtRes.stderr).toBe(0);

    const events = readFileSync(eventsFile, 'utf8').trim().split('\n');
    expect(events).toEqual(['MAIN:start', 'MAIN:end', 'WT:start', 'WT:end']);
    expect(existsSync(path.join(mainRepo, '.git', 'test-runtime.lock'))).toBe(true);
  });

  it('falls_back_with_warning_when_flock_is_missing', async () => {
    const emptyBinDir = createTempDir('with-test-lock-no-flock-');
    const env = cleanEnv({ PATH: emptyBinDir });

    const { done } = spawnLock([process.execPath, '-e', 'process.stdout.write("fallback-ok")'], { env });
    const result = await done;
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe('fallback-ok');
    expect(result.stderr).toMatch(/未找到 flock/);
  });

  it('holds_lock_until_child_finishes_graceful_teardown_on_sigterm', async () => {
    if (!HAS_FLOCK) {
      await assertFallbackWithoutFlock();
      return;
    }
    const dir = createTempDir('with-test-lock-sigterm-');
    const lockFile = path.join(dir, 'test.lock');
    const eventsFile = path.join(dir, 'events.log');
    const readyFile = path.join(dir, 'ready.flag');
    const env = cleanEnv({ TEAM_KANBAN_TEST_LOCK_FILE: lockFile });

    const holder = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         const keepAlive = () => {};
         const finishCleanup = () => {
           fs.appendFileSync(${JSON.stringify(eventsFile)}, 'A:cleanup-done\\n');
           process.exit(0);
         };
         process.on('SIGTERM', () => {
           fs.appendFileSync(${JSON.stringify(eventsFile)}, 'A:sigterm-received\\n');
           setTimeout(finishCleanup, 300);
         });
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'A:start\\n');
         fs.writeFileSync(${JSON.stringify(readyFile)}, '1');
         setTimeout(keepAlive, 30000);`,
      ],
      { cwd: dir, env },
    );

    await waitForFile(readyFile);

    const waiter = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'B:start\\n');`,
      ],
      { cwd: dir, env },
    );

    await delay(120);
    holder.child.kill('SIGTERM');

    const [, waiterRes] = await Promise.all([holder.done, waiter.done]);
    expect(waiterRes.exitCode, waiterRes.stderr).toBe(0);

    const events = readFileSync(eventsFile, 'utf8').trim().split('\n');
    expect(events).toEqual(['A:start', 'A:sigterm-received', 'A:cleanup-done', 'B:start']);
  });

  it('holds_lock_until_grandchild_workers_finish_teardown_behind_shell_on_sigterm', async () => {
    if (!HAS_FLOCK) {
      await assertFallbackWithoutFlock();
      return;
    }
    const dir = createTempDir('with-test-lock-grandchild-sigterm-');
    const lockFile = path.join(dir, 'test.lock');
    const eventsFile = path.join(dir, 'events.log');
    const readyFile = path.join(dir, 'ready.flag');
    const env = cleanEnv({ TEAM_KANBAN_TEST_LOCK_FILE: lockFile });

    const workerScript = `
      const fs = require('node:fs');
      const keepAlive = () => {};
      const finishCleanup = () => {
        fs.appendFileSync(${JSON.stringify(eventsFile)}, 'WORKER:cleanup-done\\n');
        process.exit(0);
      };
      process.on('SIGTERM', () => {
        fs.appendFileSync(${JSON.stringify(eventsFile)}, 'WORKER:sigterm-received\\n');
        setTimeout(finishCleanup, 350);
      });
      fs.appendFileSync(${JSON.stringify(eventsFile)}, 'WORKER:start\\n');
      fs.writeFileSync(${JSON.stringify(readyFile)}, '1');
      setTimeout(keepAlive, 30000);
    `;

    const holder = spawnLock(
      [BASH_BIN, '-euo', 'pipefail', '-c', '"$1" -e "$2"; echo "after-worker"', '_', process.execPath, workerScript],
      { cwd: dir, env },
    );

    await waitForFile(readyFile);

    const waiter = spawnLock(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs');
         fs.appendFileSync(${JSON.stringify(eventsFile)}, 'B:start\\n');`,
      ],
      { cwd: dir, env },
    );

    await delay(120);
    holder.child.kill('SIGTERM');

    const [, waiterRes] = await Promise.all([holder.done, waiter.done]);
    expect(waiterRes.exitCode, waiterRes.stderr).toBe(0);

    const events = readFileSync(eventsFile, 'utf8').trim().split('\n');
    expect(events).toEqual(['WORKER:start', 'WORKER:sigterm-received', 'WORKER:cleanup-done', 'B:start']);
  });

  it('formats_multiline_command_as_single_line_holder_hint', async () => {
    if (!HAS_FLOCK) {
      await assertFallbackWithoutFlock();
      return;
    }
    const dir = createTempDir('with-test-lock-multiline-');
    const lockFile = path.join(dir, 'test.lock');
    const readyFile = path.join(dir, 'ready.flag');
    const env = cleanEnv({ TEAM_KANBAN_TEST_LOCK_FILE: lockFile });

    const holder = spawnLock(
      [
        BASH_BIN,
        '-euo',
        'pipefail',
        '-c',
        `touch ${JSON.stringify(readyFile)}
         sleep 0.35
         echo "line3"`,
      ],
      { cwd: dir, env },
    );

    await waitForFile(readyFile);

    const waiter = spawnLock([process.execPath, '-e', 'process.stdout.write("ok")'], { cwd: dir, env });
    const [holderRes, waiterRes] = await Promise.all([holder.done, waiter.done]);
    expect(holderRes.exitCode, holderRes.stderr).toBe(0);
    expect(waiterRes.exitCode, waiterRes.stderr).toBe(0);

    const hintLines = waiterRes.stderr
      .trim()
      .split('\n')
      .filter((line) => line.length > 0);
    expect(hintLines).toHaveLength(1);
    expect(hintLines[0]).toMatch(/等待.*队列锁/);
  });
});
