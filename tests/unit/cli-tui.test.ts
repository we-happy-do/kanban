import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StopWorkspaceServersResult, WorkspaceServerStatus } from '../../scripts/cli/types';

const originalIsTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
const tempDirs: string[] = [];

function makeDir(config?: Record<string, unknown>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'cli-tui-test-'));
  tempDirs.push(dir);
  if (config) {
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config), 'utf8');
  }
  return dir;
}

function setTTY(value: boolean) {
  Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
}

function makeIdleStatus(repoRoot: string, overrides: Partial<WorkspaceServerStatus> = {}): WorkspaceServerStatus {
  return {
    running: false,
    instances: [],
    devLock: {
      path: path.join(repoRoot, '.next', 'dev', 'lock'),
      exists: false,
      active: false,
      stale: false,
      holderPids: [],
    },
    portConflict: null,
    ...overrides,
  };
}

async function setupTuiHarness(options: {
  selectQueue: unknown[];
  confirmQueue?: unknown[];
  serverStatuses: WorkspaceServerStatus[];
  stopResult?: StopWorkspaceServersResult;
  stopError?: Error;
  cleanStaleResult?: boolean;
}) {
  setTTY(true);
  const notes: Array<{ message: string; title?: string }> = [];
  const selectCalls: Array<{ message: string; options: Array<{ value: string; label: string; hint?: string }> }> = [];
  const confirmCalls: Array<{ message: string }> = [];
  const logErrors: string[] = [];
  const logSuccesses: string[] = [];
  const logWarns: string[] = [];
  const spinnerStops: string[] = [];
  const dbStartMock = vi.fn();
  const dbMigrateMock = vi.fn();
  const startCliServerMock = vi.fn(async () => 0);

  let statusIdx = 0;
  const inspectMock = vi.fn(() => {
    const s = options.serverStatuses[Math.min(statusIdx, options.serverStatuses.length - 1)];
    statusIdx += 1;
    return s;
  });
  const stopMock = vi.fn(async (): Promise<StopWorkspaceServersResult> => {
    if (options.stopError) throw options.stopError;
    return (
      options.stopResult ?? {
        mode: 'dev',
        stopped: [],
        forcedKillPids: [],
        remaining: [],
        cleanedStaleLock: false,
      }
    );
  });
  const cleanStaleMock = vi.fn(() => options.cleanStaleResult ?? true);

  const selectQueue = [...options.selectQueue];
  const confirmQueue = [...(options.confirmQueue ?? [])];

  vi.resetModules();
  vi.doMock('@clack/prompts', () => ({
    intro: vi.fn(),
    outro: vi.fn(),
    cancel: vi.fn(),
    isCancel: (v: unknown) => v === Symbol.for('cancel'),
    note: vi.fn((message: string, title?: string) => notes.push({ message, title })),
    select: vi.fn(
      async (opts: { message: string; options: Array<{ value: string; label: string; hint?: string }> }) => {
        selectCalls.push(opts);
        return selectQueue.shift() ?? 'exit';
      },
    ),
    confirm: vi.fn(async (opts: { message: string }) => {
      confirmCalls.push(opts);
      return confirmQueue.shift() ?? false;
    }),
    text: vi.fn(async () => ''),
    password: vi.fn(async () => ''),
    spinner: () => ({ start: vi.fn(), stop: vi.fn((msg?: string) => spinnerStops.push(msg ?? '')) }),
    log: {
      step: vi.fn(),
      info: vi.fn(),
      success: vi.fn((msg: string) => logSuccesses.push(msg)),
      error: vi.fn((msg: string) => logErrors.push(msg)),
      warn: vi.fn((msg: string) => logWarns.push(msg)),
    },
  }));
  vi.doMock('../../scripts/cli/db', async (importOriginal) => {
    const orig = await importOriginal<typeof import('../../scripts/cli/db')>();
    return {
      ...orig,
      dbStatus: () => [],
      dbStart: dbStartMock,
      dbMigrate: dbMigrateMock,
    };
  });
  vi.doMock('../../scripts/cli/admin', async (importOriginal) => {
    const orig = await importOriginal<typeof import('../../scripts/cli/admin')>();
    return {
      ...orig,
      adminStatus: async () => ({ target: 'dev', reachable: true, hasAccounts: true, hasDefaultAdmin: true }),
    };
  });
  vi.doMock('../../scripts/cli/server', async (importOriginal) => {
    const orig = await importOriginal<typeof import('../../scripts/cli/server')>();
    return {
      ...orig,
      hasStandaloneBuild: () => true,
      startCliServer: startCliServerMock,
    };
  });
  vi.doMock('../../scripts/cli/process', async (importOriginal) => {
    const orig = await importOriginal<typeof import('../../scripts/cli/process')>();
    return {
      ...orig,
      inspectWorkspaceServers: inspectMock,
      stopWorkspaceServers: stopMock,
      cleanStaleDevLock: cleanStaleMock,
    };
  });

  const { runTui } = await import('../../scripts/cli/tui');
  return {
    runTui,
    notes,
    selectCalls,
    confirmCalls,
    logErrors,
    logSuccesses,
    logWarns,
    spinnerStops,
    dbStartMock,
    dbMigrateMock,
    startCliServerMock,
    inspectMock,
    stopMock,
    cleanStaleMock,
  };
}

afterEach(() => {
  if (originalIsTTY) {
    Object.defineProperty(process.stdin, 'isTTY', originalIsTTY);
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.doUnmock('@clack/prompts');
  vi.doUnmock('../../scripts/cli/db');
  vi.doUnmock('../../scripts/cli/admin');
  vi.doUnmock('../../scripts/cli/server');
  vi.doUnmock('../../scripts/cli/process');
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('cli-tui: workspace server status, dynamic stop menu & launch conflict self-healing', () => {
  it('hides stop_server menu item and renders idle status when no server or stale lock exists', async () => {
    const dir = makeDir();
    const h = await setupTuiHarness({
      selectQueue: ['exit'],
      serverStatuses: [makeIdleStatus(dir)],
    });

    expect(await h.runTui({ repoRoot: dir })).toBe(0);
    expect(h.notes[0]?.message).toContain('应用服务：未运行');
    expect(h.selectCalls[0]?.options.some((o) => o.value === 'stop_server')).toBe(false);
  });

  it('shows running dev server in status panel and stops it after confirmation via stop_server menu', async () => {
    const dir = makeDir();
    const runningDev = makeIdleStatus(dir, {
      running: true,
      instances: [
        {
          mode: 'dev',
          kind: 'next-dev',
          pid: 41820,
          childPids: [41821],
          ports: [3000],
          holdsDevLock: true,
          command: 'node next dev',
        },
      ],
      devLock: {
        path: path.join(dir, '.next', 'dev', 'lock'),
        exists: true,
        active: true,
        stale: false,
        holderPids: [41821],
      },
    });
    const h = await setupTuiHarness({
      selectQueue: ['stop_server', 'exit'],
      confirmQueue: [true],
      serverStatuses: [runningDev, makeIdleStatus(dir)],
      stopResult: {
        mode: 'dev',
        stopped: runningDev.instances,
        forcedKillPids: [],
        remaining: [],
        cleanedStaleLock: true,
      },
    });

    expect(await h.runTui({ repoRoot: dir })).toBe(0);
    expect(h.notes[0]?.message).toContain('41820');
    expect(h.selectCalls[0]?.options[1]?.value).toBe('stop_server');
    expect(h.stopMock).toHaveBeenCalledWith(dir, { mode: 'dev' });
    expect(h.logSuccesses.join('\n')).toContain('已停止');
  });

  it('prompts mode selector when both dev and prod servers are running', async () => {
    const dir = makeDir();
    const bothRunning = makeIdleStatus(dir, {
      running: true,
      instances: [
        {
          mode: 'dev',
          kind: 'next-dev',
          pid: 1001,
          childPids: [],
          ports: [3000],
          holdsDevLock: true,
          command: 'node next dev',
        },
        {
          mode: 'prod',
          kind: 'standalone',
          pid: 1002,
          childPids: [],
          ports: [3100],
          holdsDevLock: false,
          command: 'node .next/standalone/server.js',
        },
      ],
    });
    const h = await setupTuiHarness({
      selectQueue: ['stop_server', 'prod', 'exit'],
      serverStatuses: [bothRunning, makeIdleStatus(dir)],
      stopResult: {
        mode: 'prod',
        stopped: [bothRunning.instances[1]],
        forcedKillPids: [],
        remaining: [],
        cleanedStaleLock: false,
      },
    });

    expect(await h.runTui({ repoRoot: dir })).toBe(0);
    expect(h.selectCalls[1]?.options.map((o) => o.value)).toEqual(['all', 'dev', 'prod', 'back']);
    expect(h.stopMock).toHaveBeenCalledWith(dir, { mode: 'prod' });
  });

  it('offers stale lock cleanup via cleanStaleDevLock without signaling and warns when cleanup fails', async () => {
    const dir = makeDir();
    const staleStatus = makeIdleStatus(dir, {
      devLock: {
        path: path.join(dir, '.next', 'dev', 'lock'),
        exists: true,
        active: false,
        stale: true,
        holderPids: [],
      },
    });
    const h = await setupTuiHarness({
      selectQueue: ['stop_server', 'exit'],
      serverStatuses: [staleStatus, makeIdleStatus(dir)],
      cleanStaleResult: true,
    });

    expect(await h.runTui({ repoRoot: dir })).toBe(0);
    expect(h.selectCalls[0]?.options[1]?.label).toContain('.next/dev/lock');
    expect(h.cleanStaleMock).toHaveBeenCalledWith(dir);
    expect(h.stopMock).not.toHaveBeenCalled();

    const hFail = await setupTuiHarness({
      selectQueue: ['stop_server', 'exit'],
      serverStatuses: [staleStatus, staleStatus],
      cleanStaleResult: false,
    });
    expect(await hFail.runTui({ repoRoot: dir })).toBe(0);
    expect(hFail.logWarns.join('\n')).toContain('.next/dev/lock');
  });

  it('prompts to stop conflicting workspace server on launch (confirm stops & launches; decline returns without touching DB)', async () => {
    const dir = makeDir({ mode: 'prod', port: 3100, allowInsecureLanHttp: true });
    const conflictStatus = makeIdleStatus(dir, {
      running: true,
      instances: [
        {
          mode: 'prod',
          kind: 'standalone',
          pid: 7001,
          childPids: [],
          ports: [3100],
          holdsDevLock: false,
          command: 'node .next/standalone/server.js',
        },
      ],
    });

    // Decline first -> returns to menu without calling dbStart/startCliServer; then confirm -> stops port 3100 & starts
    const h = await setupTuiHarness({
      selectQueue: ['start', 'start', 'direct'],
      confirmQueue: [false, true],
      serverStatuses: [conflictStatus, conflictStatus, conflictStatus, conflictStatus],
      stopResult: {
        mode: 'all',
        stopped: conflictStatus.instances,
        forcedKillPids: [],
        remaining: [],
        cleanedStaleLock: false,
      },
    });

    expect(await h.runTui({ repoRoot: dir })).toBe(0);
    expect(h.confirmCalls).toHaveLength(2);
    expect(h.stopMock).toHaveBeenCalledTimes(1);
    expect(h.stopMock).toHaveBeenCalledWith(dir, { mode: 'all', port: 3100 });
    expect(h.dbStartMock).toHaveBeenCalledTimes(1);
    expect(h.startCliServerMock).toHaveBeenCalledTimes(1);
  });

  it('reports external port conflict and aborts launch without calling stopWorkspaceServers or startCliServer', async () => {
    const dir = makeDir();
    const extStatus = makeIdleStatus(dir, {
      portConflict: { port: 3000, pid: 9001, command: 'python3 -m http.server 3000' },
    });
    const h = await setupTuiHarness({
      selectQueue: ['start', 'exit'],
      serverStatuses: [extStatus, extStatus, extStatus],
    });

    expect(await h.runTui({ repoRoot: dir })).toBe(0);
    expect(h.notes[0]?.message).toContain('端口冲突');
    expect(h.logErrors.join('\n')).toContain('9001');
    expect(h.stopMock).not.toHaveBeenCalled();
    expect(h.startCliServerMock).not.toHaveBeenCalled();
  });

  it('handles dev launch conflicting with both dev and same-port prod, remaining failures, and spinner exception cleanup', async () => {
    const dir = makeDir({ mode: 'dev', port: 3000 });
    const bothConflict = makeIdleStatus(dir, {
      running: true,
      instances: [
        {
          mode: 'dev',
          kind: 'next-dev',
          pid: 1101,
          childPids: [],
          ports: [3005],
          holdsDevLock: true,
          command: 'node next dev',
        },
        {
          mode: 'prod',
          kind: 'standalone',
          pid: 1102,
          childPids: [],
          ports: [3000],
          holdsDevLock: false,
          command: 'node .next/standalone/server.js',
        },
      ],
    });

    const hDev = await setupTuiHarness({
      selectQueue: ['start'],
      confirmQueue: [true],
      serverStatuses: [bothConflict, bothConflict],
      stopResult: { mode: 'dev', stopped: [], forcedKillPids: [], remaining: [], cleanedStaleLock: true },
    });
    expect(await hDev.runTui({ repoRoot: dir })).toBe(0);
    expect(hDev.stopMock).toHaveBeenCalledWith(dir, { mode: 'dev' });
    expect(hDev.stopMock).toHaveBeenCalledWith(dir, { mode: 'prod', port: 3000 });
    expect(hDev.startCliServerMock).toHaveBeenCalledTimes(1);

    // Remaining non-empty aborts launch and reports error
    const hRem = await setupTuiHarness({
      selectQueue: ['start', 'exit'],
      confirmQueue: [true],
      serverStatuses: [bothConflict, bothConflict, bothConflict],
      stopResult: {
        mode: 'dev',
        stopped: [],
        forcedKillPids: [1101],
        remaining: [bothConflict.instances[0]],
        cleanedStaleLock: false,
      },
    });
    expect(await hRem.runTui({ repoRoot: dir })).toBe(0);
    expect(hRem.logErrors.join('\n')).toContain('1101');
    expect(hRem.startCliServerMock).not.toHaveBeenCalled();

    // Exception during stopWorkspaceServers still closes spinner cleanly
    const hErr = await setupTuiHarness({
      selectQueue: ['stop_server', 'dev', 'exit'],
      serverStatuses: [bothConflict, bothConflict],
      stopError: new Error('unexpected stop boom'),
    });
    expect(await hErr.runTui({ repoRoot: dir })).toBe(0);
    expect(hErr.spinnerStops.length).toBeGreaterThan(0);
    expect(hErr.logErrors.join('\n')).toContain('unexpected stop boom');
  });

  it('aborts launch immediately on corrupt config.json without stopping running server or starting DB', async () => {
    const dir = makeDir();
    writeFileSync(path.join(dir, 'config.json'), '{broken', 'utf8');
    const runningDev = makeIdleStatus(dir, {
      running: true,
      instances: [
        {
          mode: 'dev',
          kind: 'next-dev',
          pid: 1201,
          childPids: [],
          ports: [3000],
          holdsDevLock: true,
          command: 'node next dev',
        },
      ],
    });
    const h = await setupTuiHarness({
      selectQueue: ['start', 'exit'],
      serverStatuses: [runningDev, runningDev],
    });

    expect(await h.runTui({ repoRoot: dir })).toBe(0);
    expect(h.logErrors.join('\n')).toContain('config.json');
    expect(h.stopMock).not.toHaveBeenCalled();
    expect(h.dbStartMock).not.toHaveBeenCalled();
    expect(h.startCliServerMock).not.toHaveBeenCalled();
  });
});
