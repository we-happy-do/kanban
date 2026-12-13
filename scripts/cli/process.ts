import path from 'node:path';
import type { ServerRunMode } from '../../src/lib/dev-config';
import {
  classifyTopLevel,
  collectAncestorPids,
  formatExternalPortConflictLine,
  formatServerInstanceSummary,
  formatWorkspaceServerStatusLine,
  hasOtherWorktreeRef,
  isExactWorkspaceCwd,
  isNextWorker,
  mergeDeps,
  parsePsOutput,
  parseRuntimeServerArgv,
  parseRuntimeServerCommand,
  readListeningPorts,
  readLockHolderPids,
  resolveProcCwds,
  safeRealpath,
  sanitizeCommand,
  TEST_RUNNER_RE,
  type ProcEntry,
  type ProcessProbeDeps,
} from './process-probe';
import type {
  DevLockStatus,
  ExternalPortConflict,
  ServerModeSelector,
  StopWorkspaceServersResult,
  WorkspaceServerInstance,
  WorkspaceServerKind,
  WorkspaceServerStatus,
} from './types';

export {
  formatExternalPortConflictLine,
  formatServerInstanceSummary,
  formatWorkspaceServerStatusLine,
  type ProcessProbeDeps,
};

const DEFAULT_STOP_TIMEOUT_MS = 5_000;
const STOP_POLL_INTERVAL_MS = 100;
const mergeNums = (a: number[], b: number[]) => [...new Set([...a, ...b])].sort((x, y) => x - y);

function readProcTableViaPs(deps: ProcessProbeDeps): Map<number, ProcEntry> {
  const psRes = deps.spawnSync('ps', ['-ww', '-eo', 'pid=,ppid=,args=']);
  return !psRes.error && psRes.stdout ? parsePsOutput(psRes.stdout) : new Map<number, ProcEntry>();
}

function isParentFromOtherWorkspace(
  parentEntry: ProcEntry | undefined,
  realCwd: string,
  resolvedCwd: string,
  realpathFn: (p: string) => string,
  parentArgv: readonly string[] | null,
  existsFn: (p: string) => boolean,
): boolean {
  if (!parentEntry) return false;
  if (hasOtherWorktreeRef(parentEntry.args, realCwd, resolvedCwd, realpathFn)) return true;
  const parsed = parentArgv
    ? parseRuntimeServerArgv(parentArgv)
    : parseRuntimeServerCommand(parentEntry.args, existsFn);
  if (parsed?.scriptRoot) {
    const abs = path.isAbsolute(parsed.scriptRoot) ? parsed.scriptRoot : path.resolve(resolvedCwd, parsed.scriptRoot);
    if (safeRealpath(abs, realpathFn) !== realCwd) return true;
  }
  return false;
}

/**
 * 实时探测当前工作区运行中的 dev/prod 服务、.next/dev/lock 状态与目标端口外部冲突。
 */
export function inspectWorkspaceServers(
  cwd: string,
  options: {
    port?: number;
    mode?: ServerModeSelector;
    deps?: Partial<ProcessProbeDeps>;
    /** 内部仅关心锁与实例时可跳过端口探测（省一次 ss/lsof）；传入 port 时忽略。 */
    skipPorts?: boolean;
  } = {},
): WorkspaceServerStatus {
  const deps = mergeDeps(options.deps);
  const resolvedCwd = path.resolve(cwd);
  const realCwd = safeRealpath(resolvedCwd, deps.realpathSync);
  const lockPath = path.join(realCwd, '.next', 'dev', 'lock');
  const lockExists = deps.existsSync(lockPath);

  const procMap = (deps.platform === 'linux' ? deps.readProcTable() : null) ?? readProcTableViaPs(deps);
  const excluded = collectAncestorPids(deps.selfPid, procMap);
  const lockHolderPids = readLockHolderPids(
    lockPath,
    excluded,
    deps,
    procMap.size > 0 ? [...procMap.keys()] : undefined,
  );
  const lockHolderSet = new Set<number>(lockHolderPids);
  const { byPid: listeningByPid, unownedPorts } =
    options.skipPorts && options.port === undefined
      ? { byPid: new Map<number, number[]>(), unownedPorts: new Set<number>() }
      : readListeningPorts(deps);

  const argvs = new Map<number, string[] | null>();
  const getArgv = (pid: number): string[] | null => {
    if (deps.platform !== 'linux') return null;
    if (!argvs.has(pid)) argvs.set(pid, deps.readProcArgv(pid));
    return argvs.get(pid) ?? null;
  };

  const candidates = [...procMap.values()].filter((e) => {
    if (excluded.has(e.pid) || TEST_RUNNER_RE.test(e.args)) return false;
    if (lockHolderSet.has(e.pid) || isNextWorker(e.args)) return true;
    if (!/(?:node|nodejs|bun|next|\.next[/\\]standalone[/\\]server\.js)/i.test(e.args)) return false;
    const argv = getArgv(e.pid);
    return argv ? parseRuntimeServerArgv(argv) !== null : parseRuntimeServerCommand(e.args, deps.existsSync) !== null;
  });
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
    const classified = classifyTopLevel(
      entry.args,
      cwds.get(entry.pid) ?? '',
      realCwd,
      resolvedCwd,
      deps.realpathSync,
      getArgv(entry.pid),
      deps.existsSync,
    );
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

  const attachToParent = (w: ProcEntry): boolean => {
    const parent = topLevel.get(w.ppid);
    if (!parent) return false;
    parent.childPids = mergeNums(parent.childPids, [w.pid]);
    parent.ports = mergeNums(parent.ports, listeningByPid.get(w.pid) ?? []);
    if (lockHolderSet.has(w.pid)) parent.holdsDevLock = true;
    return true;
  };

  // Pass 1: lock holders first so reversed ps order (child before lock-holding parent) attaches cleanly
  const remainingWorkers: ProcEntry[] = [];
  for (const w of workers) {
    if (!lockHolderSet.has(w.pid)) {
      remainingWorkers.push(w);
      continue;
    }
    if (!attachToParent(w)) {
      topLevel.set(w.pid, makeInst('dev', 'next-dev', w.pid, listeningByPid.get(w.pid) ?? [], true, w.args));
    }
  }

  // Pass 2: remaining next-server workers
  for (const w of remainingWorkers) {
    if (attachToParent(w)) continue;
    if (isNextWorker(w.args) && isExactWorkspaceCwd(cwds.get(w.pid) ?? '', realCwd, true)) {
      const parentEntry = procMap.get(w.ppid);
      if (
        isParentFromOtherWorkspace(
          parentEntry,
          realCwd,
          resolvedCwd,
          deps.realpathSync,
          parentEntry ? getArgv(parentEntry.pid) : null,
          deps.existsSync,
        )
      ) {
        continue;
      }
      topLevel.set(w.pid, makeInst('prod', 'standalone', w.pid, listeningByPid.get(w.pid) ?? [], false, w.args));
    }
  }

  for (const holderPid of lockHolderPids) {
    if (![...topLevel.values()].some((i) => i.pid === holderPid || i.childPids.includes(holderPid))) {
      const cmd = procMap.get(holderPid)?.args || deps.readProcCmdline(holderPid) || `PID ${holderPid}`;
      if (TEST_RUNNER_RE.test(cmd)) continue;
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
      if (!workspacePids.has(pid) && ports.includes(options.port)) {
        const cmd = procMap.get(pid)?.args || deps.readProcCmdline(pid) || '外部进程';
        portConflict = { port: options.port, pid, command: sanitizeCommand(cmd) };
        break;
      }
    }
    const ownedByWorkspace = [...listeningByPid.entries()].some(
      ([pid, ports]) => workspacePids.has(pid) && ports.includes(options.port!),
    );
    if (!portConflict && !ownedByWorkspace && unownedPorts.has(options.port)) {
      portConflict = { port: options.port, pid: null, command: '其他用户或系统服务' };
    }
  }

  return { running: instances.length > 0, instances, devLock, portConflict };
}

/**
 * 兼容辅助：检测当前工作区是否存在活跃的 .next/dev/lock 占用。
 */
export function hasActiveNextDevLock(cwd: string, deps?: Partial<ProcessProbeDeps>): boolean {
  return inspectWorkspaceServers(cwd, { mode: 'dev', deps, skipPorts: true }).devLock.active;
}

/**
 * 仅清理确认无活跃持有者与活跃 dev 实例的残留 .next/dev/lock，绝不向任何进程发信号。
 */
export function cleanStaleDevLock(cwd: string, deps?: Partial<ProcessProbeDeps>): boolean {
  const merged = mergeDeps(deps);
  const status = inspectWorkspaceServers(cwd, { mode: 'dev', deps: merged, skipPorts: true });
  if (
    !status.devLock.exists ||
    !status.devLock.stale ||
    status.devLock.active ||
    status.devLock.holderPids.length > 0 ||
    status.instances.length > 0
  ) {
    return false;
  }
  try {
    merged.rmSync(status.devLock.path, { force: true });
    return true;
  } catch {
    return false;
  }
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
  if (deps.platform !== 'linux') return true;
  const stat = deps.readProcStat(pid);
  const idx = stat.lastIndexOf(')');
  return !(
    idx !== -1 &&
    stat
      .slice(idx + 1)
      .trim()
      .startsWith('Z')
  );
}

function trySignal(pid: number, signal: NodeJS.Signals, deps: ProcessProbeDeps): void {
  try {
    deps.kill(pid, signal);
  } catch {
    /* ESRCH/EPERM handled by subsequent liveness check */
  }
}

/**
 * 安全停止当前工作区匹配 mode/port 的运行中服务（SIGTERM -> 子进程补发 -> 超时 SIGKILL -> 清理无主残留锁）。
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
  const signaledChildren = new Set<number>();

  for (const inst of targets) trySignal(inst.pid, 'SIGTERM', deps);

  const deadline = Date.now() + timeoutMs;
  while (targetPids.length > 0 && Date.now() < deadline && targetPids.some((p) => isProcessAlive(p, deps))) {
    for (const inst of targets) {
      if (!isProcessAlive(inst.pid, deps)) {
        for (const childPid of inst.childPids) {
          if (!signaledChildren.has(childPid) && isProcessAlive(childPid, deps)) {
            signaledChildren.add(childPid);
            trySignal(childPid, 'SIGTERM', deps);
          }
        }
      }
    }
    if (!targetPids.some((p) => isProcessAlive(p, deps))) break;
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
    const killEnd = Date.now() + Math.min(1_000, Math.max(50, timeoutMs));
    while (Date.now() < killEnd && forcedKillPids.some((p) => isProcessAlive(p, deps))) await deps.delay(50);
  }

  const stopped = targets.filter((i) => ![i.pid, ...i.childPids].some((p) => isProcessAlive(p, deps)));
  const remaining = targets.filter((i) => [i.pid, ...i.childPids].some((p) => isProcessAlive(p, deps)));

  let cleanedStaleLock = false;
  const canClean = mode !== 'prod' && (options.port === undefined || stopped.some((i) => i.mode === 'dev'));
  if (canClean && !remaining.some((i) => i.mode === 'dev')) {
    cleanedStaleLock = cleanStaleDevLock(cwd, deps);
  }

  return { mode, stopped, forcedKillPids, remaining, cleanedStaleLock };
}
