import { spawnSync as nodeSpawnSync } from 'node:child_process';
import {
  existsSync as nodeExistsSync,
  readFileSync,
  realpathSync as nodeRealpathSync,
  rmSync as nodeRmSync,
} from 'node:fs';
import path from 'node:path';
import { setTimeout as nodeDelay } from 'node:timers/promises';
import type { ServerRunMode } from '../../src/lib/dev-config';
import type {
  DevLockStatus,
  ExternalPortConflict,
  ServerModeSelector,
  StopWorkspaceServersResult,
  WorkspaceServerInstance,
  WorkspaceServerKind,
  WorkspaceServerStatus,
} from './types';

type SpawnSyncLikeResult = { status: number | null; stdout?: string | null; stderr?: string | null; error?: Error };

export type ProcessProbeDeps = {
  spawnSync: (cmd: string, args: readonly string[]) => SpawnSyncLikeResult;
  readProcCwd: (pid: number) => string;
  readProcCmdline: (pid: number) => string;
  readProcStat: (pid: number) => string;
  existsSync: (targetPath: string) => boolean;
  rmSync: (targetPath: string, options?: { force?: boolean }) => void;
  realpathSync: (targetPath: string) => string;
  kill: (pid: number, signal?: NodeJS.Signals | 0) => void;
  delay: (ms: number) => Promise<void>;
  selfPid: number;
  platform: NodeJS.Platform;
};

type ProcEntry = { pid: number; ppid: number; args: string };

const DEFAULT_STOP_TIMEOUT_MS = 5_000;
const STOP_POLL_INTERVAL_MS = 100;
const STANDALONE_REL = path.join('.next', 'standalone', 'server.js');
const NEXT_REL = path.join('node_modules', 'next');
const TEST_RUNNER_RE = /(?:^|[\s/\\])(?:vitest|playwright|jest|mocha)\b|\.test\.(?:ts|js|mjs|cjs)\b/i;

const safeRealpath = (p: string, fn: (x: string) => string) => {
  try {
    return fn(p);
  } catch {
    return path.resolve(p);
  }
};

const safeReadFile = (p: string) => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
};

function mergeDeps(overrides?: Partial<ProcessProbeDeps>): ProcessProbeDeps {
  return {
    spawnSync: (cmd, args) => {
      const res = nodeSpawnSync(cmd, [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { status: res.status, stdout: res.stdout, stderr: res.stderr, error: res.error };
    },
    readProcCwd: (pid) => {
      try {
        return nodeRealpathSync(`/proc/${pid}/cwd`);
      } catch {
        return '';
      }
    },
    readProcCmdline: (pid) => safeReadFile(`/proc/${pid}/cmdline`).replace(/\0+/g, ' ').trim(),
    readProcStat: (pid) => safeReadFile(`/proc/${pid}/stat`),
    existsSync: nodeExistsSync,
    rmSync: (targetPath, options) => nodeRmSync(targetPath, options),
    realpathSync: nodeRealpathSync,
    kill: (pid, signal) => void process.kill(pid, signal),
    delay: async (ms) => void (await nodeDelay(ms)),
    selfPid: process.pid,
    platform: process.platform,
    ...overrides,
  };
}

const sanitizeCommand = (raw: string) => {
  const s = raw.replace(/\s+/g, ' ').trim();
  return s.length > 96 ? `${s.slice(0, 93)}...` : s;
};

function parsePsOutput(stdout: string): Map<number, ProcEntry> {
  const map = new Map<number, ProcEntry>();
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (m && Number(m[1]) > 0 && m[3].trim()) {
      map.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), args: m[3].trim() });
    }
  }
  return map;
}

function collectAncestorPids(selfPid: number, procMap: Map<number, ProcEntry>): Set<number> {
  const excluded = new Set<number>([selfPid]);
  let cur = procMap.get(selfPid);
  while (cur && cur.ppid > 1 && !excluded.has(cur.ppid)) {
    excluded.add(cur.ppid);
    cur = procMap.get(cur.ppid);
  }
  return excluded;
}

const isUnderWorktree = (p: string, realCwd: string) => {
  const wt = path.join(realCwd, '.worktrees');
  return p === wt || p.startsWith(`${wt}${path.sep}`);
};

const isExactWorkspaceCwd = (procCwd: string, realCwd: string, allowStandalone: boolean) =>
  Boolean(procCwd) &&
  !isUnderWorktree(procCwd, realCwd) &&
  (procCwd === realCwd || (allowStandalone && procCwd === path.join(realCwd, '.next', 'standalone')));

const hasWorktreeRef = (args: string, realCwd: string) => {
  const wt = path.join(realCwd, '.worktrees');
  return args.includes(`${wt}${path.sep}`) || args.includes(wt) || /(?:^|[\s"'=/\\])\.worktrees(?:[/\\]|$)/.test(args);
};

const hasExternalTargetPath = (args: string, realCwd: string) => {
  for (const m of args.matchAll(/(\/[^\s"'=]+?)(?:\/\.next\/standalone\/server\.js|\/node_modules\/next(?:\/|$))/g)) {
    if (m[1] !== realCwd) return true;
  }
  return false;
};

const refsWorkspacePath = (args: string, realCwd: string, rel: string) =>
  !hasWorktreeRef(args, realCwd) && !hasExternalTargetPath(args, realCwd) && args.includes(path.join(realCwd, rel));

function readLockHolderPids(lockPath: string, excluded: Set<number>, deps: ProcessProbeDeps): number[] {
  if (!deps.existsSync(lockPath)) return [];
  const pids = new Set<number>();
  const addTokens = (text: string, stripAlpha: boolean) => {
    for (const tok of text.split(/\s+/)) {
      const num = stripAlpha ? tok.replace(/[a-zA-Z]+$/, '') : tok;
      if (/^\d+$/.test(num) && Number(num) > 0 && !excluded.has(Number(num))) pids.add(Number(num));
    }
  };
  const lsof = deps.spawnSync('lsof', ['-t', lockPath]);
  if (!lsof.error && lsof.status === 0 && lsof.stdout) addTokens(lsof.stdout, false);
  if (pids.size === 0) {
    const fuser = deps.spawnSync('fuser', [lockPath]);
    if (!fuser.error && fuser.status === 0 && fuser.stdout) addTokens(fuser.stdout, true);
  }
  return [...pids].sort((a, b) => a - b);
}

function addPort(map: Map<number, Set<number>>, pid: number, port: number) {
  if (pid <= 0 || port < 1 || port > 65535) return;
  let set = map.get(pid);
  if (!set) map.set(pid, (set = new Set<number>()));
  set.add(port);
}

function toSortedPortMap(raw: Map<number, Set<number>>): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const [pid, ports] of raw)
    out.set(
      pid,
      [...ports].sort((a, b) => a - b),
    );
  return out;
}

function readListeningPorts(deps: ProcessProbeDeps): { byPid: Map<number, number[]>; unownedPorts: Set<number> } {
  const raw = new Map<number, Set<number>>();
  const unownedPorts = new Set<number>();
  const lsof = deps.spawnSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']);
  if (!lsof.error) {
    let curPid: number | null = null;
    for (const line of (lsof.stdout ?? '').split(/\r?\n/)) {
      if (line.startsWith('p')) curPid = Number(line.slice(1)) || null;
      else if (line.startsWith('n') && curPid !== null) {
        const m = /:(\d+)(?:\s|$)/.exec(line.slice(1));
        if (m) addPort(raw, curPid, Number(m[1]));
      }
    }
  }
  if (lsof.error || deps.platform === 'linux') {
    const ss = deps.spawnSync('ss', ['-tlnp']);
    if (!ss.error && ss.stdout) {
      for (const line of ss.stdout.split(/\r?\n/)) {
        if (!line.includes('LISTEN')) continue;
        const pm = /:(\d+)$/.exec(line.trim().split(/\s+/)[3] ?? '');
        if (!pm) continue;
        const port = Number(pm[1]);
        const pids = [...line.matchAll(/pid=(\d+)/g)].map((m) => Number(m[1])).filter((p) => p > 0);
        if (pids.length > 0) for (const pid of pids) addPort(raw, pid, port);
        else if (port >= 1 && port <= 65535) unownedPorts.add(port);
      }
    }
  }
  return { byPid: toSortedPortMap(raw), unownedPorts };
}

function resolveProcCwds(pids: number[], deps: ProcessProbeDeps): Map<number, string> {
  const cwds = new Map<number, string>();
  const unresolved: number[] = [];
  for (const pid of pids) {
    const dir = deps.platform === 'linux' ? deps.readProcCwd(pid) : '';
    if (dir) cwds.set(pid, safeRealpath(dir, deps.realpathSync));
    else unresolved.push(pid);
  }
  if (unresolved.length > 0) {
    const res = deps.spawnSync('lsof', ['-a', '-d', 'cwd', '-Fn', '-p', unresolved.join(',')]);
    if (!res.error && res.stdout) {
      let curPid: number | null = null;
      for (const line of res.stdout.split(/\r?\n/)) {
        if (line.startsWith('p')) curPid = Number(line.slice(1)) || null;
        else if (line.startsWith('n') && curPid !== null && line.slice(1).trim()) {
          cwds.set(curPid, safeRealpath(line.slice(1).trim(), deps.realpathSync));
        }
      }
    }
  }
  return cwds;
}

const isNextDevCmd = (a: string) =>
  /(?:^|[\s/\\])next(?:\.js)?\s+dev(?:\s|$)/.test(a) || (a.includes('next/dist/bin/next') && /\sdev(?:\s|$)/.test(a));
const isNextStartCmd = (a: string) =>
  /(?:^|[\s/\\])next(?:\.js)?\s+start(?:\s|$)/.test(a) ||
  (a.includes('next/dist/bin/next') && /\sstart(?:\s|$)/.test(a));
const isStandaloneCmd = (a: string) => a.includes(STANDALONE_REL) || a.includes('.next/standalone/server.js');
const isNextWorker = (a: string) => /\bnext-server\b/.test(a);
const mergeNums = (a: number[], b: number[]) => [...new Set([...a, ...b])].sort((x, y) => x - y);

function classifyTopLevel(
  args: string,
  procCwd: string,
  realCwd: string,
): { mode: ServerRunMode; kind: WorkspaceServerKind } | null {
  if (hasWorktreeRef(args, realCwd) || hasExternalTargetPath(args, realCwd)) return null;
  if (
    isStandaloneCmd(args) &&
    (refsWorkspacePath(args, realCwd, STANDALONE_REL) || isExactWorkspaceCwd(procCwd, realCwd, true))
  ) {
    return { mode: 'prod', kind: 'standalone' };
  }
  if (
    isNextDevCmd(args) &&
    (isExactWorkspaceCwd(procCwd, realCwd, false) || refsWorkspacePath(args, realCwd, NEXT_REL))
  ) {
    return { mode: 'dev', kind: 'next-dev' };
  }
  if (
    isNextStartCmd(args) &&
    (isExactWorkspaceCwd(procCwd, realCwd, false) || refsWorkspacePath(args, realCwd, NEXT_REL))
  ) {
    return { mode: 'prod', kind: 'next-start' };
  }
  return null;
}

/**
 * 实时探测当前工作区运行中的 dev/prod 服务、.next/dev/lock 状态与目标端口外部冲突。
 */
export function inspectWorkspaceServers(
  cwd: string,
  options: { port?: number; mode?: ServerModeSelector; deps?: Partial<ProcessProbeDeps> } = {},
): WorkspaceServerStatus {
  const deps = mergeDeps(options.deps);
  const realCwd = safeRealpath(path.resolve(cwd), deps.realpathSync);
  const lockPath = path.join(realCwd, '.next', 'dev', 'lock');
  const lockExists = deps.existsSync(lockPath);

  const psRes = deps.spawnSync('ps', ['-eo', 'pid=,ppid=,args=']);
  const procMap = !psRes.error && psRes.stdout ? parsePsOutput(psRes.stdout) : new Map<number, ProcEntry>();
  const excluded = collectAncestorPids(deps.selfPid, procMap);
  const lockHolderPids = readLockHolderPids(lockPath, excluded, deps);
  const lockHolderSet = new Set<number>(lockHolderPids);
  const { byPid: listeningByPid, unownedPorts } = readListeningPorts(deps);

  const candidates = [...procMap.values()].filter(
    (e) =>
      !excluded.has(e.pid) &&
      !TEST_RUNNER_RE.test(e.args) &&
      (lockHolderSet.has(e.pid) ||
        isNextDevCmd(e.args) ||
        isNextStartCmd(e.args) ||
        isStandaloneCmd(e.args) ||
        isNextWorker(e.args)),
  );
  const cwds = resolveProcCwds(
    candidates.map((c) => c.pid),
    deps,
  );

  const makeInst = (
    mode: ServerRunMode,
    kind: WorkspaceServerKind,
    pid: number,
    ports: number[],
    holdsDevLock: boolean,
    cmd: string,
  ): WorkspaceServerInstance => ({
    mode,
    kind,
    pid,
    childPids: [],
    ports,
    holdsDevLock,
    command: sanitizeCommand(cmd),
  });

  const topLevel = new Map<number, WorkspaceServerInstance>();
  const workers: ProcEntry[] = [];
  for (const entry of candidates) {
    const classified = classifyTopLevel(entry.args, cwds.get(entry.pid) ?? '', realCwd);
    if (classified) {
      topLevel.set(
        entry.pid,
        makeInst(
          classified.mode,
          classified.kind,
          entry.pid,
          listeningByPid.get(entry.pid) ?? [],
          lockHolderSet.has(entry.pid),
          entry.args,
        ),
      );
    } else if (isNextWorker(entry.args) || lockHolderSet.has(entry.pid)) {
      workers.push(entry);
    }
  }

  for (const w of workers) {
    const parent = topLevel.get(w.ppid);
    const wPorts = listeningByPid.get(w.pid) ?? [];
    if (parent) {
      parent.childPids = mergeNums(parent.childPids, [w.pid]);
      parent.ports = mergeNums(parent.ports, wPorts);
      if (lockHolderSet.has(w.pid)) parent.holdsDevLock = true;
    } else if (lockHolderSet.has(w.pid)) {
      topLevel.set(w.pid, makeInst('dev', 'next-dev', w.pid, wPorts, true, w.args));
    } else if (isNextWorker(w.args) && isExactWorkspaceCwd(cwds.get(w.pid) ?? '', realCwd, true)) {
      const parentEntry = procMap.get(w.ppid);
      if (
        parentEntry &&
        (hasWorktreeRef(parentEntry.args, realCwd) || hasExternalTargetPath(parentEntry.args, realCwd))
      )
        continue;
      topLevel.set(w.pid, makeInst('prod', 'standalone', w.pid, wPorts, false, w.args));
    }
  }

  for (const holderPid of lockHolderPids) {
    if (![...topLevel.values()].some((i) => i.pid === holderPid || i.childPids.includes(holderPid))) {
      const cmd = procMap.get(holderPid)?.args || deps.readProcCmdline(holderPid) || `PID ${holderPid}`;
      topLevel.set(holderPid, makeInst('dev', 'next-dev', holderPid, listeningByPid.get(holderPid) ?? [], true, cmd));
    }
  }

  const allInstances = [...topLevel.values()].sort((a, b) => a.pid - b.pid);
  const workspacePids = new Set<number>(allInstances.flatMap((i) => [i.pid, ...i.childPids]));
  const modeFilter = options.mode ?? 'all';
  const instances = modeFilter === 'all' ? allInstances : allInstances.filter((i) => i.mode === modeFilter);
  const hasDev = allInstances.some((i) => i.mode === 'dev');
  const devLock: DevLockStatus = {
    path: lockPath,
    exists: lockExists,
    active: lockExists && (lockHolderPids.length > 0 || hasDev),
    stale: lockExists && lockHolderPids.length === 0 && !hasDev,
    holderPids: lockHolderPids,
  };

  let portConflict: ExternalPortConflict | null = null;
  if (options.port !== undefined) {
    for (const [pid, ports] of listeningByPid) {
      if (!workspacePids.has(pid) && !excluded.has(pid) && ports.includes(options.port)) {
        const cmd = procMap.get(pid)?.args || deps.readProcCmdline(pid) || '外部进程';
        portConflict = { port: options.port, pid, command: sanitizeCommand(cmd) };
        break;
      }
    }
    const ownedByKnown = [...listeningByPid.entries()].some(
      ([pid, ports]) => (workspacePids.has(pid) || excluded.has(pid)) && ports.includes(options.port!),
    );
    if (!portConflict && !ownedByKnown && unownedPorts.has(options.port)) {
      portConflict = { port: options.port, pid: null, command: '外部进程（其他用户或系统服务）' };
    }
  }

  return { running: instances.length > 0, instances, devLock, portConflict };
}

/**
 * 兼容辅助：检测当前工作区是否存在活跃的 .next/dev/lock 占用。
 */
export function hasActiveNextDevLock(cwd: string, deps?: Partial<ProcessProbeDeps>): boolean {
  return inspectWorkspaceServers(cwd, { mode: 'dev', deps }).devLock.active;
}

/**
 * 根据目标启动模式与端口筛选当前工作区中会产生冲突的运行中服务实例。
 */
export function findConflictingWorkspaceServers(
  status: WorkspaceServerStatus,
  targetMode: ServerRunMode,
  targetPort: number,
): WorkspaceServerInstance[] {
  return status.instances.filter((i) => (targetMode === 'dev' && i.mode === 'dev') || i.ports.includes(targetPort));
}

function isProcessAlive(pid: number, deps: ProcessProbeDeps): boolean {
  try {
    deps.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code === 'EPERM';
  }
  if (deps.platform === 'linux') {
    const stat = deps.readProcStat(pid);
    const idx = stat.lastIndexOf(')');
    if (
      idx !== -1 &&
      stat
        .slice(idx + 1)
        .trim()
        .startsWith('Z')
    )
      return false;
  }
  return true;
}

function trySignal(pid: number, signal: NodeJS.Signals, deps: ProcessProbeDeps): void {
  try {
    deps.kill(pid, signal);
  } catch {
    /* ESRCH/EPERM handled by subsequent liveness check */
  }
}

/**
 * 安全停止当前工作区匹配 mode/port 的运行中服务（SIGTERM -> 超时 SIGKILL -> 清理无主残留锁）。
 */
export async function stopWorkspaceServers(
  cwd: string,
  options: { mode?: ServerModeSelector; port?: number; timeoutMs?: number; deps?: Partial<ProcessProbeDeps> } = {},
): Promise<StopWorkspaceServersResult> {
  const deps = mergeDeps(options.deps);
  const mode = options.mode ?? 'all';
  const timeoutMs = options.timeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
  const initial = inspectWorkspaceServers(cwd, { mode, deps });
  const targets =
    options.port !== undefined ? initial.instances.filter((i) => i.ports.includes(options.port!)) : initial.instances;
  const targetPids = [...new Set(targets.flatMap((i) => [i.pid, ...i.childPids]))].sort((a, b) => a - b);

  for (const inst of targets) trySignal(inst.pid, 'SIGTERM', deps);

  const deadline = Date.now() + timeoutMs;
  while (targetPids.length > 0 && Date.now() < deadline && targetPids.some((p) => isProcessAlive(p, deps))) {
    await deps.delay(Math.min(STOP_POLL_INTERVAL_MS, Math.max(1, deadline - Date.now())));
  }

  const forcedKillPids: number[] = [];
  for (const pid of targetPids) {
    if (isProcessAlive(pid, deps)) {
      trySignal(pid, 'SIGKILL', deps);
      forcedKillPids.push(pid);
    }
  }
  if (forcedKillPids.length > 0) {
    const killEnd = Date.now() + 1_000;
    while (Date.now() < killEnd && forcedKillPids.some((p) => isProcessAlive(p, deps))) await deps.delay(50);
  }

  const stopped = targets.filter((i) => ![i.pid, ...i.childPids].some((p) => isProcessAlive(p, deps)));
  const remaining = targets.filter((i) => [i.pid, ...i.childPids].some((p) => isProcessAlive(p, deps)));

  let cleanedStaleLock = false;
  if (
    mode !== 'prod' &&
    (options.port === undefined || stopped.some((i) => i.mode === 'dev')) &&
    !remaining.some((i) => i.mode === 'dev')
  ) {
    const after = inspectWorkspaceServers(cwd, { mode: 'dev', deps });
    if (after.devLock.exists && !after.devLock.active && after.devLock.holderPids.length === 0) {
      try {
        deps.rmSync(after.devLock.path, { force: true });
        cleanedStaleLock = true;
      } catch {
        /* ignore cleanup errors */
      }
    }
  }

  return { mode, stopped, forcedKillPids, remaining, cleanedStaleLock };
}

/**
 * 将单个工作区服务实例格式化为简洁中文摘要。
 */
export function formatServerInstanceSummary(instance: WorkspaceServerInstance): string {
  const details: string[] = [`PID ${instance.pid}`];
  if (instance.ports.length > 0) details.push(instance.ports.map((p) => `:${p}`).join(', '));
  if (instance.holdsDevLock) details.push('占用 dev 锁');
  return `${instance.mode} (${details.join(', ')})`;
}

/**
 * 将工作区服务状态格式化为状态面板 / CLI 文本单行摘要。
 */
export function formatWorkspaceServerStatusLine(status: WorkspaceServerStatus): string {
  if (status.instances.length > 0) {
    return `应用服务：运行中 · ${status.instances.map(formatServerInstanceSummary).join('；')}`;
  }
  if (status.devLock.stale) {
    return '应用服务：未运行（检测到残留 .next/dev/lock，启动或清理时可移除）';
  }
  return '应用服务：未运行';
}
