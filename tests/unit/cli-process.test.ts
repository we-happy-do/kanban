import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanStaleDevLock,
  findConflictingWorkspaceServers,
  formatExternalPortConflictLine,
  formatServerInstanceSummary,
  formatWorkspaceServerStatusLine,
  hasActiveNextDevLock,
  inspectWorkspaceServers,
  stopWorkspaceServers,
  type ProcessProbeDeps,
} from '../../scripts/cli/process';

const tempDirs: string[] = [];
const children: ChildProcess[] = [];

function makeTempDir(prefix = 'cli-process-test-'): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitForFile(filePath: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`等待文件生成超时: ${filePath}`);
}

function makeSpawnResult(stdout: string, status = 0, error?: Error) {
  return {
    status,
    stdout,
    stderr: '',
    error,
  };
}

function createMockDeps(config: {
  psLines: string[];
  lockExists?: boolean;
  lsofLockPids?: number[];
  fuserLockPids?: number[];
  lsofListenOutput?: string;
  ssListenOutput?: string;
  procCwds?: Record<number, string>;
  procArgvs?: Record<number, string[]>;
  existingPaths?: string[];
  lsofCwdOutput?: string;
  platform?: NodeJS.Platform;
  selfPid?: number;
  kill?: ProcessProbeDeps['kill'];
  rmSync?: ProcessProbeDeps['rmSync'];
}): Partial<ProcessProbeDeps> {
  const lockExists = config.lockExists ?? false;
  const procCwds = config.procCwds ?? {};
  const procArgvs = config.procArgvs ?? {};
  const existingPaths = new Set(config.existingPaths ?? []);
  return {
    platform: config.platform ?? 'linux',
    selfPid: config.selfPid ?? 99999,
    realpathSync: (p: string) => p,
    existsSync: (p: string) => (p.endsWith(path.join('.next', 'dev', 'lock')) ? lockExists : existingPaths.has(p)),
    rmSync: config.rmSync ?? vi.fn(),
    readProcCwd: (pid: number) => (config.platform === 'darwin' ? '' : (procCwds[pid] ?? '')),
    readProcArgv: (pid: number) => (config.platform === 'darwin' ? null : (procArgvs[pid] ?? null)),
    readProcCmdline: () => '',
    readProcStat: () => '',
    readProcFdTargets: () => null,
    readProcTable: () => null,
    kill: config.kill ?? vi.fn(),
    delay: async () => undefined,
    spawnSync: (cmd: string, args: readonly string[]) => {
      if (cmd === 'ps') {
        return makeSpawnResult(config.psLines.join('\n'));
      }
      if (cmd === 'lsof' && args[0] === '-t') {
        if (config.lsofLockPids === undefined) {
          return makeSpawnResult('', 1);
        }
        return makeSpawnResult(config.lsofLockPids.join('\n'), config.lsofLockPids.length > 0 ? 0 : 1);
      }
      if (cmd === 'fuser') {
        if (config.fuserLockPids === undefined) {
          return makeSpawnResult('', 1);
        }
        return makeSpawnResult(config.fuserLockPids.join(' '), config.fuserLockPids.length > 0 ? 0 : 1);
      }
      if (cmd === 'lsof' && args.includes('-iTCP')) {
        if (config.lsofListenOutput === undefined && config.ssListenOutput !== undefined) {
          return makeSpawnResult('', 1, new Error('ENOENT'));
        }
        const out = config.lsofListenOutput ?? '';
        return makeSpawnResult(out, out ? 0 : 1);
      }
      if (cmd === 'ss') {
        const out = config.ssListenOutput ?? '';
        return makeSpawnResult(out, out ? 0 : 1);
      }
      if (cmd === 'lsof' && args.includes('cwd')) {
        const out = config.lsofCwdOutput ?? '';
        return makeSpawnResult(out, out ? 0 : 1);
      }
      return makeSpawnResult('', 1);
    },
  };
}

afterEach(() => {
  while (children.length > 0) {
    const child = children.pop();
    if (child && !child.killed && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('cli-process: workspace dev/prod inspection & grouping', () => {
  it('merges next dev parent with next-server child and detects orphan next-server independently', () => {
    const repoRoot = '/srv/kanban';
    const deps = createMockDeps({
      lockExists: true,
      lsofLockPids: [2002],
      psLines: [
        '2001 1000 node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3000',
        '2002 2001 next-server (v16.4.6)',
      ],
      procCwds: { 2001: repoRoot, 2002: repoRoot },
      lsofListenOutput: ['p2002', 'n127.0.0.1:3000'].join('\n'),
    });

    const status = inspectWorkspaceServers(repoRoot, { port: 3000, deps });
    expect(status.running).toBe(true);
    expect(status.devLock).toMatchObject({
      exists: true,
      active: true,
      stale: false,
      holderPids: [2002],
    });
    expect(status.portConflict).toBeNull();
    expect(status.instances).toHaveLength(1);
    expect(status.instances[0]).toMatchObject({
      mode: 'dev',
      kind: 'next-dev',
      pid: 2001,
      childPids: [2002],
      ports: [3000],
      holdsDevLock: true,
    });
    expect(hasActiveNextDevLock(repoRoot, deps)).toBe(true);

    const orphanDeps = createMockDeps({
      lockExists: true,
      lsofLockPids: [2002],
      psLines: ['2002 1 next-server (v16.4.6)'],
      procCwds: { 2002: repoRoot },
      lsofListenOutput: ['p2002', 'n*:3000'].join('\n'),
    });
    const orphanStatus = inspectWorkspaceServers(repoRoot, { port: 3000, deps: orphanDeps });
    expect(orphanStatus.running).toBe(true);
    expect(orphanStatus.instances).toHaveLength(1);
    expect(orphanStatus.instances[0]).toMatchObject({
      mode: 'dev',
      kind: 'next-dev',
      pid: 2002,
      childPids: [],
      ports: [3000],
      holdsDevLock: true,
    });
  });

  it('detects prod standalone and next start instances on macOS without /proc via lsof cwd fallback', () => {
    const repoRoot = '/Users/dev/kanban';
    const deps = createMockDeps({
      platform: 'darwin',
      psLines: [
        `3001 1 node ${repoRoot}/.next/standalone/server.js`,
        '3002 1 node node_modules/next/dist/bin/next start --port 3100',
        '3003 3002 next-server (v16.4.6)',
      ],
      lsofCwdOutput: [`p3001`, `n${repoRoot}/.next/standalone`, `p3002`, `n${repoRoot}`, `p3003`, `n${repoRoot}`].join(
        '\n',
      ),
      lsofListenOutput: ['p3001', 'n*:3000', 'p3003', 'n127.0.0.1:3100'].join('\n'),
    });

    const status = inspectWorkspaceServers(repoRoot, { port: 3000, deps });
    expect(status.running).toBe(true);
    expect(status.portConflict).toBeNull();
    expect(status.instances).toHaveLength(2);
    expect(status.instances.find((i) => i.pid === 3001)).toMatchObject({
      mode: 'prod',
      kind: 'standalone',
      pid: 3001,
      childPids: [],
      ports: [3000],
      holdsDevLock: false,
    });
    expect(status.instances.find((i) => i.pid === 3002)).toMatchObject({
      mode: 'prod',
      kind: 'next-start',
      pid: 3002,
      childPids: [3003],
      ports: [3100],
      holdsDevLock: false,
    });
  });

  it('detects Next.js 16 standalone prod server when process.title is rewritten to next-server (v...)', () => {
    const repoRoot = '/srv/kanban';
    const deps = createMockDeps({
      lockExists: false,
      psLines: ['3501 1 next-server (v16.4.6)'],
      procCwds: { 3501: repoRoot },
      lsofListenOutput: ['p3501', 'n127.0.0.1:3200'].join('\n'),
    });

    const status = inspectWorkspaceServers(repoRoot, { port: 3200, deps });
    expect(status.running).toBe(true);
    expect(status.portConflict).toBeNull();
    expect(status.instances).toEqual([
      expect.objectContaining({
        mode: 'prod',
        kind: 'standalone',
        pid: 3501,
        childPids: [],
        ports: [3200],
        holdsDevLock: false,
      }),
    ]);
  });

  it('isolates .worktrees/* sub-worktrees and test runners, marking unheld lock as stale', () => {
    const repoRoot = '/srv/kanban';
    const wtRoot = `${repoRoot}/.worktrees/feat-x`;
    const deps = createMockDeps({
      lockExists: true,
      lsofLockPids: [],
      fuserLockPids: [],
      psLines: [
        `4001 1 node ${wtRoot}/node_modules/next/dist/bin/next dev --port 3001`,
        `4002 1 node ${wtRoot}/.next/standalone/server.js`,
        `4003 1 node ${repoRoot}/node_modules/.bin/vitest run next dev`,
      ],
      procCwds: { 4001: wtRoot, 4002: wtRoot, 4003: repoRoot },
      lsofListenOutput: ['p4001', 'n127.0.0.1:3001', 'p4002', 'n127.0.0.1:3002'].join('\n'),
    });

    const status = inspectWorkspaceServers(repoRoot, { port: 3000, deps });
    expect(status.running).toBe(false);
    expect(status.instances).toEqual([]);
    expect(status.devLock).toMatchObject({
      exists: true,
      active: false,
      stale: true,
      holderPids: [],
    });
    expect(hasActiveNextDevLock(repoRoot, deps)).toBe(false);
  });

  it('never matches or signals self PID or any ancestor PID', async () => {
    const repoRoot = '/srv/kanban';
    const killMock = vi.fn();
    const deps = createMockDeps({
      selfPid: 101,
      lockExists: false,
      psLines: ['100 1 bash -c node node_modules/next/dist/bin/next dev', '101 100 tsx scripts/cli.ts server stop'],
      procCwds: { 100: repoRoot, 101: repoRoot },
      kill: killMock,
    });

    const status = inspectWorkspaceServers(repoRoot, { deps });
    expect(status.running).toBe(false);
    expect(status.instances).toEqual([]);

    const stopped = await stopWorkspaceServers(repoRoot, { mode: 'all', deps });
    expect(stopped.stopped).toEqual([]);
    expect(killMock).not.toHaveBeenCalled();
  });

  it('reports external port conflict as read-only and computes mode/port conflict matrix', async () => {
    const repoRoot = '/srv/kanban';
    const killMock = vi.fn();
    const deps = createMockDeps({
      psLines: [
        '5001 1 node node_modules/next/dist/bin/next dev --port 3000',
        `5002 1 node ${repoRoot}/.next/standalone/server.js`,
        '9001 1 python3 -m http.server 3200',
      ],
      procCwds: { 5001: repoRoot, 5002: repoRoot, 9001: '/tmp/other' },
      lsofListenOutput: ['p5001', 'n127.0.0.1:3000', 'p5002', 'n127.0.0.1:3100', 'p9001', 'n*:3200'].join('\n'),
      kill: killMock,
    });

    const status = inspectWorkspaceServers(repoRoot, { port: 3200, deps });
    expect(status.portConflict).toEqual({
      port: 3200,
      pid: 9001,
      command: 'python3 -m http.server 3200',
    });

    // Launching dev on 3100 conflicts with both dev(3000) and prod(3100)
    expect(
      findConflictingWorkspaceServers(status, 'dev', 3100)
        .map((i) => i.pid)
        .sort(),
    ).toEqual([5001, 5002]);
    // Launching prod on 3100 conflicts ONLY with prod(3100)
    expect(findConflictingWorkspaceServers(status, 'prod', 3100).map((i) => i.pid)).toEqual([5002]);
    // Launching prod on free port 4000 has NO workspace conflict
    expect(findConflictingWorkspaceServers(status, 'prod', 4000)).toEqual([]);

    // Stopping port 3200 must NEVER signal external PID 9001
    const stopRes = await stopWorkspaceServers(repoRoot, { mode: 'all', port: 3200, deps });
    expect(stopRes.stopped).toEqual([]);
    expect(killMock).not.toHaveBeenCalledWith(9001, expect.anything());
  });

  it('detects root/Docker unowned port listeners via Linux ss -tlnp even when lsof returns no match', () => {
    const repoRoot = '/srv/kanban';
    const deps = createMockDeps({
      platform: 'linux',
      psLines: [],
      lsofListenOutput: '',
      ssListenOutput: [
        'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
        'LISTEN 0      4096   127.0.0.1:55432    0.0.0.0:*',
      ].join('\n'),
    });

    const status = inspectWorkspaceServers(repoRoot, { port: 55432, deps });
    expect(status.running).toBe(false);
    expect(status.portConflict).toEqual({
      port: 55432,
      pid: null,
      command: '其他用户或系统服务',
    });

    // Also verifies ss -tlnp pid fallback when lsof is unavailable (ENOENT)
    const ssFallbackDeps = createMockDeps({
      platform: 'linux',
      psLines: ['8888 1 caddy run'],
      lsofListenOutput: undefined,
      ssListenOutput: [
        'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
        'LISTEN 0      4096   0.0.0.0:3000       0.0.0.0:*         users:(("caddy",pid=8888,fd=7))',
      ].join('\n'),
    });
    expect(inspectWorkspaceServers(repoRoot, { port: 3000, deps: ssFallbackDeps }).portConflict).toEqual({
      port: 3000,
      pid: 8888,
      command: 'caddy run',
    });
  });

  it('rejects .worktrees/* and external repo paths even when launched with cwd === repoRoot', async () => {
    const repoRoot = '/srv/kanban';
    const killMock = vi.fn();
    const deps = createMockDeps({
      psLines: [
        '6001 1 node .worktrees/feat-x/node_modules/next/dist/bin/next dev --port 3001',
        `6002 1 node ${repoRoot}/.worktrees/feat-x/.next/standalone/server.js`,
        '6003 1 node /other/repo/.next/standalone/server.js',
        '6004 1 node /other/repo/node_modules/next/dist/bin/next dev --port 3004',
        '6005 6001 next-server (v16.4.6)',
      ],
      procCwds: { 6001: repoRoot, 6002: repoRoot, 6003: repoRoot, 6004: repoRoot, 6005: repoRoot },
      kill: killMock,
    });

    const status = inspectWorkspaceServers(repoRoot, { deps });
    expect(status.running).toBe(false);
    expect(status.instances).toEqual([]);

    const stopped = await stopWorkspaceServers(repoRoot, { mode: 'all', deps });
    expect(stopped.stopped).toEqual([]);
    expect(killMock).not.toHaveBeenCalled();

    // When repoRoot itself is a worktree, its own server must still be detected while sibling worktrees are excluded
    const selfWt = `${repoRoot}/.worktrees/feat-self`;
    const selfWtDeps = createMockDeps({
      psLines: [
        `7001 1 tsx ${selfWt}/scripts/cli.ts server start --mode prod`,
        '7002 7001 next-server (v16.4.6)',
        `7003 1 node ${repoRoot}/.worktrees/feat-other/.next/standalone/server.js`,
      ],
      procCwds: { 7001: selfWt, 7002: selfWt, 7003: `${repoRoot}/.worktrees/feat-other` },
      lsofListenOutput: ['p7002', 'n127.0.0.1:3300'].join('\n'),
    });
    const selfWtStatus = inspectWorkspaceServers(selfWt, { port: 3300, deps: selfWtDeps });
    expect(selfWtStatus.running).toBe(true);
    expect(selfWtStatus.instances.map((i) => i.pid)).toEqual([7002]);
  });

  it('ignores non-runtime commands (rg, grep, vim, cat, sh -c) and validates ps -ww flag', () => {
    const repoRoot = '/srv/kanban';
    const psCalls: Array<readonly string[]> = [];
    const baseDeps = createMockDeps({
      psLines: [
        '8001 1 rg next-server scripts/',
        '8002 1 grep next-server docs/notes.md',
        '8003 1 vim .next/standalone/server.js',
        '8004 1 cat .next/standalone/server.js',
        '8005 1 sh -c "node node_modules/next/dist/bin/next dev"',
        '8006 1 bash -c "next start --port 3000"',
        '8007 1 node --max-old-space-size=4096 .next/standalone/server.js',
        '8008 1 env node node_modules/.bin/next dev --port 3001',
      ],
      procCwds: {
        8001: repoRoot,
        8002: repoRoot,
        8003: repoRoot,
        8004: repoRoot,
        8005: repoRoot,
        8006: repoRoot,
        8007: repoRoot,
        8008: repoRoot,
      },
      lsofListenOutput: ['p8007', 'n127.0.0.1:3000', 'p8008', 'n127.0.0.1:3001'].join('\n'),
    });
    const origSpawn = baseDeps.spawnSync!;
    const deps: Partial<ProcessProbeDeps> = {
      ...baseDeps,
      spawnSync: (cmd, args) => {
        if (cmd === 'ps') psCalls.push(args);
        return origSpawn(cmd, args);
      },
    };

    const status = inspectWorkspaceServers(repoRoot, { deps });
    expect(psCalls[0]).toEqual(['-ww', '-eo', 'pid=,ppid=,args=']);
    expect(status.instances.map((i) => ({ pid: i.pid, mode: i.mode, kind: i.kind }))).toEqual([
      { pid: 8007, mode: 'prod', kind: 'standalone' },
      { pid: 8008, mode: 'dev', kind: 'next-dev' },
    ]);
  });

  it('handles spaces in workspace/execPath, symlinked cwd, sibling worktree prefix overlap, and shared node_modules', () => {
    const spaceRoot = '/Users/Alice Smith/my kanban';
    const spaceDeps = createMockDeps({
      psLines: [
        `8101 1 /Users/Alice Smith/fnm/bin/node ${spaceRoot}/.next/standalone/server.js`,
        `8102 1 /Users/Alice Smith/fnm/bin/node ${spaceRoot}/node_modules/.bin/next dev --port 3001`,
      ],
      procCwds: { 8101: spaceRoot, 8102: spaceRoot },
      existingPaths: ['/Users/Alice Smith/fnm/bin/node'],
    });
    expect(inspectWorkspaceServers(spaceRoot, { deps: spaceDeps }).instances.map((i) => i.pid)).toEqual([8101, 8102]);

    // Symlinked cwd (/var/folders -> /private/var/folders)
    const linkRoot = '/var/folders/x/kanban';
    const realRoot = '/private/var/folders/x/kanban';
    const symDeps = createMockDeps({
      psLines: [`8201 1 node ${linkRoot}/.next/standalone/server.js`],
      procCwds: { 8201: realRoot },
    });
    symDeps.realpathSync = (p: string) => p.replace(/^\/var\/folders/, '/private/var/folders');
    expect(inspectWorkspaceServers(linkRoot, { deps: symDeps }).instances.map((i) => i.pid)).toEqual([8201]);

    // Sibling worktree prefix overlap (.worktrees/feat-a vs .worktrees/feat-a-2)
    const wtA = '/srv/kanban/.worktrees/feat-a';
    const wtA2 = '/srv/kanban/.worktrees/feat-a-2';
    const siblingDeps = createMockDeps({
      psLines: [`8301 1 tsx ${wtA2}/scripts/cli.ts server start --mode prod`, '8302 8301 next-server (v16.4.6)'],
      procCwds: { 8301: wtA, 8302: wtA },
    });
    expect(inspectWorkspaceServers(wtA, { deps: siblingDeps }).instances).toEqual([]);

    // Known non-workspace procCwd with shared symlinked node_modules
    const sharedDeps = createMockDeps({
      psLines: ['8401 1 node /srv/kanban/node_modules/next/dist/bin/next dev --port 3000'],
      procCwds: { 8401: '/srv/other-app' },
    });
    expect(inspectWorkspaceServers('/srv/kanban', { deps: sharedDeps }).instances).toEqual([]);
  });

  it('cleanStaleDevLock deletes only confirmed stale lock without signaling, and supports fuser fallback & child SIGTERM', async () => {
    const repoRoot = '/srv/kanban';
    const killMock = vi.fn();
    const rmMock = vi.fn();

    // Active holder via fuser fallback with trailing access letters -> cleanStaleDevLock returns false & never kills
    const activeDeps = createMockDeps({
      lockExists: true,
      lsofLockPids: undefined,
      fuserLockPids: undefined,
      psLines: ['8501 1 next-server (v16.4.6)'],
      procCwds: { 8501: repoRoot },
      kill: killMock,
      rmSync: rmMock,
    });
    const origSpawn = activeDeps.spawnSync!;
    activeDeps.spawnSync = (cmd, args) => {
      if (cmd === 'fuser') return makeSpawnResult('8501e', 0);
      return origSpawn(cmd, args);
    };
    expect(inspectWorkspaceServers(repoRoot, { deps: activeDeps }).devLock.holderPids).toEqual([8501]);
    expect(cleanStaleDevLock(repoRoot, activeDeps)).toBe(false);
    expect(killMock).not.toHaveBeenCalled();
    expect(rmMock).not.toHaveBeenCalled();

    // Stale lock -> cleanStaleDevLock deletes lock without signaling
    const staleDeps = createMockDeps({ lockExists: true, psLines: [], kill: killMock, rmSync: rmMock });
    expect(cleanStaleDevLock(repoRoot, staleDeps)).toBe(true);
    expect(killMock).not.toHaveBeenCalled();
    expect(rmMock).toHaveBeenCalledWith(path.join(repoRoot, '.next', 'dev', 'lock'), { force: true });

    // Parent exits on SIGTERM while child survives -> immediately forwards SIGTERM to child; EPERM leaves remaining
    const alive = new Set<number>([8601, 8602]);
    const signals: Array<[number, string | number | undefined]> = [];
    const childKill: ProcessProbeDeps['kill'] = (pid, sig) => {
      signals.push([pid, sig]);
      if (sig === 0) {
        if (!alive.has(pid)) {
          const err = new Error('ESRCH') as NodeJS.ErrnoException;
          err.code = 'ESRCH';
          throw err;
        }
        return;
      }
      if (pid === 8601 && sig === 'SIGTERM') alive.delete(8601);
      if (pid === 8602 && sig === 'SIGTERM') alive.delete(8602);
    };
    const treeDeps = createMockDeps({
      psLines: ['8601 1 node node_modules/next/dist/bin/next dev --port 3000', '8602 8601 next-server (v16.4.6)'],
      procCwds: { 8601: repoRoot, 8602: repoRoot },
      kill: childKill,
    });
    const res = await stopWorkspaceServers(repoRoot, { mode: 'dev', timeoutMs: 2_000, deps: treeDeps });
    expect(res.stopped.map((i) => i.pid)).toEqual([8601]);
    expect(res.forcedKillPids).toEqual([]);
    expect(signals).toContainEqual([8602, 'SIGTERM']);

    // EPERM on kill leaves process in remaining
    const epermKill: ProcessProbeDeps['kill'] = (_pid, sig) => {
      const err = new Error('EPERM') as NodeJS.ErrnoException;
      err.code = 'EPERM';
      if (sig === 0 || sig === 'SIGTERM' || sig === 'SIGKILL') throw err;
    };
    const epermDeps = createMockDeps({
      psLines: ['8701 1 node .next/standalone/server.js'],
      procCwds: { 8701: repoRoot },
      kill: epermKill,
    });
    const epermRes = await stopWorkspaceServers(repoRoot, { mode: 'prod', timeoutMs: 50, deps: epermDeps });
    expect(epermRes.remaining.map((i) => i.pid)).toEqual([8701]);

    // Ancestor PID listening on target port is STILL reported as read-only portConflict (never killed)
    const ancDeps = createMockDeps({
      selfPid: 101,
      psLines: ['100 1 node host-wrapper.js', '101 100 tsx scripts/cli.ts server status'],
      lsofListenOutput: ['p100', 'n127.0.0.1:3000'].join('\n'),
    });
    expect(inspectWorkspaceServers(repoRoot, { port: 3000, deps: ancDeps }).portConflict).toEqual({
      port: 3000,
      pid: 100,
      command: 'node host-wrapper.js',
    });

    // External port conflict formatter
    expect(formatExternalPortConflictLine({ port: 3000, pid: 100, command: 'caddy' })).toBe(
      '端口冲突：端口 3000 已被外部进程占用（PID 100, caddy）',
    );
    expect(formatExternalPortConflictLine({ port: 55432, pid: null, command: '其他用户或系统服务' })).toBe(
      '端口冲突：端口 55432 已被外部进程占用（其他用户或系统服务）',
    );
  });

  it('rejects relative scriptRoot without procCwd, non-runtime /node /next args, suffix-without-slash, and supports Linux procArgv', () => {
    const repoRoot = '/srv/kanban';

    // #1: relative scriptRoot with unreadable procCwd must NEVER fall back to resolvedCwd
    const relNoCwdDeps = createMockDeps({
      psLines: [
        '8801 1 node ./node_modules/next/dist/bin/next dev --port 3000',
        '8802 1 node ./.next/standalone/server.js',
      ],
      procCwds: {},
    });
    const relRes = inspectWorkspaceServers(repoRoot, { deps: relNoCwdDeps });
    expect(relRes.running).toBe(false);
    expect(relRes.instances).toEqual([]);

    // #2: non-runtime commands with /next or /node in args, or sibling dir suffix without leading slash
    const falsePosDeps = createMockDeps({
      psLines: [
        '8811 1 /usr/bin/git diff origin/next dev',
        '8812 1 /usr/bin/vim docs/node .next/standalone/server.js',
        '8813 1 node /srv/kanban.next/standalone/server.js',
      ],
      procCwds: { 8811: repoRoot, 8812: repoRoot },
      existingPaths: ['/usr/bin/git', '/usr/bin/vim'],
    });
    expect(inspectWorkspaceServers(repoRoot, { deps: falsePosDeps }).instances).toEqual([]);

    // #2: Linux /proc/<pid>/cmdline NUL-delimited argv handles arbitrary spaces cleanly
    const spaceRoot = '/Users/Alice Smith/my kanban';
    const argvDeps = createMockDeps({
      psLines: [`8901 1 /Users/Alice Smith/fnm/bin/node ${spaceRoot}/.next/standalone/server.js`],
      procCwds: { 8901: spaceRoot },
      procArgvs: { 8901: ['/Users/Alice Smith/fnm/bin/node', `${spaceRoot}/.next/standalone/server.js`] },
    });
    expect(inspectWorkspaceServers(spaceRoot, { deps: argvDeps }).instances.map((i) => i.pid)).toEqual([8901]);
  });

  it('enforces left path boundary and symlink exemption in worktree checks, two-pass worker merge, and excludes test runners holding dev lock', () => {
    const wtRoot = '/srv/kanban/.worktrees/feat-a';

    // #3: left boundary prevents stripping /srv/kanban/.worktrees/feat-a from /backup/srv/kanban/.worktrees/feat-a/...
    const leftBoundDeps = createMockDeps({
      psLines: [
        `9001 1 tsx /backup${wtRoot}/scripts/cli.ts server start --mode prod`,
        '9002 9001 next-server (v16.4.6)',
      ],
      procCwds: { 9001: wtRoot, 9002: wtRoot },
    });
    expect(inspectWorkspaceServers(wtRoot, { deps: leftBoundDeps }).instances).toEqual([]);

    // #3: symlink alias pointing to current worktree is allowed
    const symAliasDeps = createMockDeps({
      psLines: [
        '9011 1 tsx /tmp/link-to-wt/scripts/cli.ts server start --mode prod',
        '9012 9011 next-server (v16.4.6)',
      ],
      procCwds: { 9011: wtRoot, 9012: wtRoot },
    });
    symAliasDeps.realpathSync = (p: string) => p.replace(/^\/tmp\/link-to-wt/, wtRoot);
    expect(inspectWorkspaceServers(wtRoot, { deps: symAliasDeps }).instances.map((i) => i.pid)).toEqual([9012]);

    // #4: reversed ps order (child before lock-holding parent) merges into 1 dev instance
    const repoRoot = '/srv/kanban';
    const revOrderDeps = createMockDeps({
      lockExists: true,
      lsofLockPids: [9101],
      psLines: ['9102 9101 next-server (v16.4.6)', '9101 1 next-server (v16.4.6)'],
      procCwds: { 9101: repoRoot, 9102: repoRoot },
      lsofListenOutput: ['p9102', 'n127.0.0.1:3000'].join('\n'),
    });
    const revStatus = inspectWorkspaceServers(repoRoot, { deps: revOrderDeps });
    expect(revStatus.instances).toHaveLength(1);
    expect(revStatus.instances[0]).toMatchObject({
      mode: 'dev',
      pid: 9101,
      childPids: [9102],
      ports: [3000],
      holdsDevLock: true,
    });

    // #4: test runner holding .next/dev/lock is tracked in devLock but NEVER added to killable instances
    const testLockDeps = createMockDeps({
      lockExists: true,
      lsofLockPids: [9201],
      psLines: [`9201 1 node ${repoRoot}/node_modules/.bin/vitest run tests/unit/cli-process.test.ts`],
      procCwds: { 9201: repoRoot },
    });
    const testLockStatus = inspectWorkspaceServers(repoRoot, { deps: testLockDeps });
    expect(testLockStatus.devLock.active).toBe(true);
    expect(testLockStatus.devLock.holderPids).toEqual([9201]);
    expect(testLockStatus.instances).toEqual([]);
  });
});

describe('cli-process: real child lock cleanup, SIGTERM graceful stop & SIGKILL fallback', () => {
  it('cleans stale lock, gracefully stops SIGTERM-aware holder, and SIGKILLs stubborn holder', async () => {
    const dir = makeTempDir();
    const lockDir = path.join(dir, '.next', 'dev');
    mkdirSync(lockDir, { recursive: true });
    const lockPath = path.join(lockDir, 'lock');

    // 1. Stale lock file (no active holder)
    writeFileSync(lockPath, 'stale', 'utf8');
    const staleStatus = inspectWorkspaceServers(dir);
    expect(staleStatus.devLock).toMatchObject({ exists: true, active: false, stale: true, holderPids: [] });
    const staleRes = await stopWorkspaceServers(dir, { mode: 'dev' });
    expect(staleRes.cleanedStaleLock).toBe(true);
    expect(existsSync(lockPath)).toBe(false);

    // 2. Graceful SIGTERM holder
    writeFileSync(lockPath, 'live', 'utf8');
    const ready1 = path.join(dir, 'graceful.ready');
    const graceful = nodeSpawn(
      process.execPath,
      [
        '-e',
        `const fs=require('node:fs');fs.openSync(${JSON.stringify(lockPath)},'r+');process.on('SIGTERM',()=>process.exit(0));fs.writeFileSync(${JSON.stringify(ready1)},'1');setInterval(()=>{},1000);`,
      ],
      { stdio: 'ignore' },
    );
    children.push(graceful);
    await waitForFile(ready1);

    const liveStatus = inspectWorkspaceServers(dir);
    expect(liveStatus.running).toBe(true);
    expect(liveStatus.devLock.active).toBe(true);
    expect(liveStatus.instances.some((i) => i.pid === graceful.pid)).toBe(true);

    const stopGraceful = await stopWorkspaceServers(dir, { mode: 'dev', timeoutMs: 3_000 });
    expect(stopGraceful.stopped.some((i) => i.pid === graceful.pid)).toBe(true);
    expect(stopGraceful.forcedKillPids).toEqual([]);
    expect(stopGraceful.remaining).toEqual([]);
    expect(stopGraceful.cleanedStaleLock).toBe(true);
    expect(existsSync(lockPath)).toBe(false);

    // 3. Stubborn SIGTERM-ignoring holder -> SIGKILL fallback
    writeFileSync(lockPath, 'stubborn', 'utf8');
    const ready2 = path.join(dir, 'stubborn.ready');
    const stubborn = nodeSpawn(
      process.execPath,
      [
        '-e',
        `const fs=require('node:fs');fs.openSync(${JSON.stringify(lockPath)},'r+');process.on('SIGTERM',()=>{});fs.writeFileSync(${JSON.stringify(ready2)},'1');setInterval(()=>{},1000);`,
      ],
      { stdio: 'ignore' },
    );
    children.push(stubborn);
    await waitForFile(ready2);

    const stopStubborn = await stopWorkspaceServers(dir, { mode: 'dev', timeoutMs: 300 });
    expect(stopStubborn.stopped.some((i) => i.pid === stubborn.pid)).toBe(true);
    expect(stopStubborn.forcedKillPids).toContain(stubborn.pid);
    expect(stopStubborn.remaining).toEqual([]);
    expect(stopStubborn.cleanedStaleLock).toBe(true);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('formats concise Chinese status summaries for idle, stale lock, and running instances', () => {
    const idle = formatWorkspaceServerStatusLine({
      running: false,
      instances: [],
      devLock: { path: '/repo/.next/dev/lock', exists: false, active: false, stale: false, holderPids: [] },
      portConflict: null,
    });
    expect(idle).toBe('应用服务：未运行');

    const stale = formatWorkspaceServerStatusLine({
      running: false,
      instances: [],
      devLock: { path: '/repo/.next/dev/lock', exists: true, active: false, stale: true, holderPids: [] },
      portConflict: null,
    });
    expect(stale).toContain('未运行');
    expect(stale).toContain('.next/dev/lock');

    const summary = formatServerInstanceSummary({
      mode: 'dev',
      kind: 'next-dev',
      pid: 41820,
      childPids: [41821],
      ports: [3000],
      holdsDevLock: true,
      command: 'node next dev',
    });
    expect(summary).toContain('dev');
    expect(summary).toContain('PID 41820');
    expect(summary).toContain(':3000');
    expect(summary).toContain('dev 锁');
  });

  it('recognizes file:// tsx --import paths belonging to the same worktree while still isolating other worktrees', () => {
    const thisWt = '/repo/.worktrees/feat-a';
    const otherWt = '/repo/.worktrees/feat-b';
    const deps = createMockDeps({
      psLines: [
        `50100 1 node --require ${thisWt}/node_modules/tsx/dist/preflight.cjs --import file://${thisWt}/node_modules/tsx/dist/loader.mjs ${thisWt}/scripts/dev-server.ts start`,
        `50101 50100 next-server (v16.4.6)`,
        `50200 1 node --require ${otherWt}/node_modules/tsx/dist/preflight.cjs --import file://${otherWt}/node_modules/tsx/dist/loader.mjs ${otherWt}/scripts/dev-server.ts start`,
        `50201 50200 next-server (v16.4.6)`,
      ],
      procCwds: {
        50100: thisWt,
        50101: `${thisWt}/.next/standalone`,
        50200: otherWt,
        50201: `${otherWt}/.next/standalone`,
      },
      lsofListenOutput: 'p50101\nn*:43101\np50201\nn*:43102\n',
    });

    const status = inspectWorkspaceServers(thisWt, { deps });
    expect(status.running).toBe(true);
    expect(status.instances.map((i) => i.pid)).toEqual([50101]);
  });
});
