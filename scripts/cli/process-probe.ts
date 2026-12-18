import { spawnSync as nodeSpawnSync } from 'node:child_process';
import {
  existsSync as nodeExistsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync as nodeRealpathSync,
  rmSync as nodeRmSync,
} from 'node:fs';
import path from 'node:path';
import { setTimeout as nodeDelay } from 'node:timers/promises';
import type { ServerRunMode } from '../../src/lib/dev-config';
import type {
  ExternalPortConflict,
  WorkspaceServerInstance,
  WorkspaceServerKind,
  WorkspaceServerStatus,
} from './types';

export type SpawnSyncLikeResult = {
  status: number | null;
  stdout?: string | null;
  stderr?: string | null;
  error?: Error;
};

export type ProcessProbeDeps = {
  spawnSync: (cmd: string, args: readonly string[]) => SpawnSyncLikeResult;
  readProcCwd: (pid: number) => string;
  readProcArgv: (pid: number) => string[] | null;
  readProcCmdline: (pid: number) => string;
  readProcStat: (pid: number) => string;
  /** Linux：读取进程已打开文件的真实路径；无法判定（如 /proc 不可用）时返回 null 以回退到 lsof/fuser。 */
  readProcFdTargets: (pid: number) => string[] | null;
  /** Linux：直接读 /proc 构建进程表（跳过无 cmdline 的内核线程/僵尸）；不可用时返回 null 以回退到 ps。 */
  readProcTable: () => Map<number, ProcEntry> | null;
  existsSync: (targetPath: string) => boolean;
  rmSync: (targetPath: string, options?: { force?: boolean }) => void;
  realpathSync: (targetPath: string) => string;
  kill: (pid: number, signal?: NodeJS.Signals | 0) => void;
  delay: (ms: number) => Promise<void>;
  selfPid: number;
  platform: NodeJS.Platform;
};

export type ProcEntry = { pid: number; ppid: number; args: string };

export type ParsedRuntimeServer = {
  mode: ServerRunMode;
  kind: WorkspaceServerKind;
  scriptRoot: string;
};

const SPAWN_MAX_BUFFER = 16 * 1024 * 1024;
const NODE_BIN_NAMES = new Set(['node', 'nodejs', 'bun']);
const NEXT_BIN_NAMES = new Set(['next', 'next.js']);
const NODE_FLAG_TAKES_VALUE = new Set(['-r', '--require', '--import', '--loader', '--conditions', '-C']);

export const TEST_RUNNER_RE = /(?:^|[\s/\\])(?:vitest|playwright|jest|mocha)\b|\.test\.(?:ts|js|mjs|cjs)\b/i;

export function safeRealpath(p: string, fn: (x: string) => string): string {
  try {
    return fn(p);
  } catch {
    return path.resolve(p);
  }
}

function safeReadFile(p: string): string {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

export function mergeDeps(overrides?: Partial<ProcessProbeDeps>): ProcessProbeDeps {
  return {
    spawnSync: (cmd, args) => {
      const r = nodeSpawnSync(cmd, [...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: SPAWN_MAX_BUFFER,
      });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error };
    },
    readProcCwd: (pid) => {
      try {
        return nodeRealpathSync(`/proc/${pid}/cwd`);
      } catch {
        return '';
      }
    },
    readProcArgv: (pid) => {
      const raw = safeReadFile(`/proc/${pid}/cmdline`);
      if (!raw) return null;
      const parts = raw.split('\0');
      if (parts[parts.length - 1] === '') parts.pop();
      return parts.length > 0 ? parts : null;
    },
    readProcCmdline: (pid) => safeReadFile(`/proc/${pid}/cmdline`).replace(/\0+/g, ' ').trim(),
    readProcStat: (pid) => safeReadFile(`/proc/${pid}/stat`),
    readProcFdTargets: (pid) => {
      const dir = `/proc/${pid}/fd`;
      let fds: string[];
      try {
        fds = readdirSync(dir);
      } catch (error) {
        // 进程已退出或属于其他用户：lsof/fuser 同样不可见，视为无持有
        const code = (error as NodeJS.ErrnoException | undefined)?.code;
        return code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'ESRCH' ? [] : null;
      }
      const targets: string[] = [];
      for (const fd of fds) {
        try {
          targets.push(readlinkSync(`${dir}/${fd}`));
        } catch {
          /* fd 已关闭 */
        }
      }
      return targets;
    },
    readProcTable: () => {
      let entries: string[];
      try {
        entries = readdirSync('/proc');
      } catch {
        return null;
      }
      const map = new Map<number, ProcEntry>();
      for (const name of entries) {
        if (!/^\d+$/.test(name)) continue;
        const args = safeReadFile(`/proc/${name}/cmdline`).replace(/\0+/g, ' ').trim();
        if (!args) continue;
        const stat = safeReadFile(`/proc/${name}/stat`);
        const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
        if (Number.isInteger(ppid) && ppid >= 0) map.set(Number(name), { pid: Number(name), ppid, args });
      }
      return map.size > 0 ? map : null;
    },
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

export function sanitizeCommand(raw: string): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  return s.length > 96 ? `${s.slice(0, 93)}...` : s;
}

export function parsePsOutput(stdout: string): Map<number, ProcEntry> {
  const map = new Map<number, ProcEntry>();
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (m && Number(m[1]) > 0 && m[3].trim()) {
      map.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), args: m[3].trim() });
    }
  }
  return map;
}

export function collectAncestorPids(selfPid: number, procMap: Map<number, ProcEntry>): Set<number> {
  const excluded = new Set<number>([selfPid]);
  let cur = procMap.get(selfPid);
  while (cur && cur.ppid > 1 && !excluded.has(cur.ppid)) {
    excluded.add(cur.ppid);
    cur = procMap.get(cur.ppid);
  }
  return excluded;
}

export function isUnderWorktree(p: string, realCwd: string): boolean {
  const wt = path.join(realCwd, '.worktrees');
  return p === wt || p.startsWith(`${wt}${path.sep}`);
}

export function isExactWorkspaceCwd(procCwd: string, realCwd: string, allowStandalone: boolean): boolean {
  return (
    Boolean(procCwd) &&
    !isUnderWorktree(procCwd, realCwd) &&
    (procCwd === realCwd || (allowStandalone && procCwd === path.join(realCwd, '.next', 'standalone')))
  );
}

function stripPathAtBoundary(text: string, target: string): string {
  if (!target) return text;
  let out = text;
  let idx = out.indexOf(target);
  while (idx !== -1) {
    const before = idx > 0 ? out[idx - 1] : undefined;
    const after = out[idx + target.length];
    if ((before === undefined || /[\s"'=]/.test(before)) && (after === undefined || /[/\\\s"']/.test(after))) {
      out = out.slice(0, idx) + out.slice(idx + target.length);
      idx = out.indexOf(target, idx);
    } else {
      idx = out.indexOf(target, idx + 1);
    }
  }
  return out;
}

export function hasOtherWorktreeRef(
  args: string,
  realCwd: string,
  resolvedCwd: string,
  realpathFn: (p: string) => string,
): boolean {
  const normalizedArgs = args.replace(/(^|[\s"'=])file:\/\/(\/[^\s"'=]+)/g, (_full, sep: string, rawPath: string) => {
    try {
      return `${sep}${decodeURIComponent(rawPath)}`;
    } catch {
      return `${sep}${rawPath}`;
    }
  });
  let stripped = normalizedArgs;
  for (const m of normalizedArgs.matchAll(/(?:^|[\s"'=])(\/[^\s"'=]*\/\.worktrees\/[^/\s"'=]+)/g)) {
    const wtPath = safeRealpath(m[1], realpathFn);
    if (wtPath !== realCwd && wtPath !== resolvedCwd) return true;
    stripped = stripPathAtBoundary(stripped, m[1]);
  }
  stripped = stripPathAtBoundary(stripped, realCwd);
  if (resolvedCwd !== realCwd) stripped = stripPathAtBoundary(stripped, resolvedCwd);
  return /(?:^|[\s"'=/\\])\.worktrees(?:[/\\]|$)/.test(stripped);
}

export function isNextWorker(args: string): boolean {
  return /^next-server(?:\s|$)/.test(args.trim());
}

function extractRuntimeHead(
  raw: string,
  existsFn: (p: string) => boolean,
): { kind: 'node' | 'next'; rest: string; binPath: string } | null {
  const stripped = raw.trim().replace(/^(?:(?:\/usr\/bin\/|\/bin\/)?env\s+(?:-\S+\s+)*)/, '');
  if (!stripped) return null;

  const quoted = /^["']([^"']+)["'](?:\s+(.*))?$/.exec(stripped);
  if (quoted) {
    const base = path.basename(quoted[1]).toLowerCase();
    if (NODE_BIN_NAMES.has(base)) return { kind: 'node', rest: (quoted[2] ?? '').trim(), binPath: quoted[1] };
    if (NEXT_BIN_NAMES.has(base)) return { kind: 'next', rest: (quoted[2] ?? '').trim(), binPath: quoted[1] };
    return null;
  }

  const firstSp = stripped.search(/\s/);
  const firstTok = firstSp === -1 ? stripped : stripped.slice(0, firstSp);
  const firstBase = path.basename(firstTok).toLowerCase();
  if (NODE_BIN_NAMES.has(firstBase)) {
    return { kind: 'node', rest: firstSp === -1 ? '' : stripped.slice(firstSp + 1).trim(), binPath: firstTok };
  }
  if (NEXT_BIN_NAMES.has(firstBase)) {
    return { kind: 'next', rest: firstSp === -1 ? '' : stripped.slice(firstSp + 1).trim(), binPath: firstTok };
  }

  if (stripped.startsWith('/') || stripped.startsWith('./') || stripped.startsWith('../')) {
    const spacedBin = /^((?:\/|\.\.?\/)[^\n]*?\/(?:node|nodejs|bun|next(?:\.js)?))(?:\s+(.*))?$/i.exec(stripped);
    const isNextBinPath =
      spacedBin !== null && /(?:^|[/\\])node_modules[/\\](?:next[/\\]dist[/\\]bin|\.bin)[/\\]next$/i.test(spacedBin[1]);
    if (
      spacedBin &&
      !/\s(?:-|\/|"|')/.test(spacedBin[1]) &&
      !existsFn(firstTok) &&
      (existsFn(spacedBin[1]) || isNextBinPath)
    ) {
      const base = path.basename(spacedBin[1]).toLowerCase();
      return {
        kind: NODE_BIN_NAMES.has(base) ? 'node' : 'next',
        rest: (spacedBin[2] ?? '').trim(),
        binPath: spacedBin[1],
      };
    }
  }
  return null;
}

function skipLeadingNodeFlags(rest: string): string | null {
  let cur = rest.trim();
  while (cur.startsWith('-')) {
    const sp = cur.search(/\s/);
    const tok = sp === -1 ? cur : cur.slice(0, sp);
    if (tok === '-e' || tok === '--eval' || tok === '-p' || tok === '--print') return null;
    cur = sp === -1 ? '' : cur.slice(sp + 1).trim();
    if (NODE_FLAG_TAKES_VALUE.has(tok)) {
      const valSp = cur.search(/\s/);
      cur = valSp === -1 ? '' : cur.slice(valSp + 1).trim();
    }
  }
  return cur;
}

function extractRootBeforeSuffix(
  scriptText: string,
  suffixes: readonly string[],
): { root: string; after: string } | null {
  const unquoted = scriptText.startsWith('"') || scriptText.startsWith("'") ? scriptText.slice(1) : scriptText;
  for (const suffix of suffixes) {
    let idx = unquoted.indexOf(suffix);
    while (idx !== -1) {
      const before = idx > 0 ? unquoted[idx - 1] : undefined;
      const prefix = unquoted.slice(0, idx);
      const afterIdx = idx + suffix.length;
      const nextChar = unquoted[afterIdx];
      if (
        (before === undefined || before === '/' || before === '\\') &&
        !/\s(?:-|\/|"|')/.test(prefix) &&
        (nextChar === undefined || nextChar === ' ' || nextChar === '\t' || nextChar === '"' || nextChar === "'")
      ) {
        return { root: prefix.replace(/[/\\]+$/, ''), after: unquoted.slice(afterIdx).replace(/^["']/, '').trim() };
      }
      idx = unquoted.indexOf(suffix, idx + 1);
    }
  }
  return null;
}

function matchArgvSuffix(token: string, suffixes: readonly string[]): string | null {
  const norm = token.replace(/\\/g, '/');
  for (const suffix of suffixes) {
    if (norm === suffix) return '';
    if (norm.endsWith(`/${suffix}`)) return norm.slice(0, -(suffix.length + 1));
  }
  return null;
}

export function parseRuntimeServerArgv(argv: readonly string[]): ParsedRuntimeServer | null {
  let i = 0;
  while (i < argv.length && (argv[i] === 'env' || argv[i] === '/usr/bin/env' || argv[i] === '/bin/env')) {
    i += 1;
    while (i < argv.length && (argv[i].startsWith('-') || argv[i].includes('='))) i += 1;
  }
  const bin = argv[i];
  if (!bin) return null;
  const base = path.basename(bin).toLowerCase();
  if (NEXT_BIN_NAMES.has(base)) {
    const sub = argv[i + 1];
    if (sub !== 'dev' && sub !== 'start') return null;
    const root = matchArgvSuffix(bin, ['node_modules/next/dist/bin/next', 'node_modules/.bin/next']) ?? '';
    return { mode: sub === 'dev' ? 'dev' : 'prod', kind: sub === 'dev' ? 'next-dev' : 'next-start', scriptRoot: root };
  }
  if (!NODE_BIN_NAMES.has(base)) return null;
  i += 1;
  while (i < argv.length && argv[i].startsWith('-')) {
    const tok = argv[i];
    if (tok === '-e' || tok === '--eval' || tok === '-p' || tok === '--print') return null;
    i += NODE_FLAG_TAKES_VALUE.has(tok) ? 2 : 1;
  }
  const script = argv[i];
  if (!script) return null;
  const standaloneRoot = matchArgvSuffix(script, ['.next/standalone/server.js']);
  if (standaloneRoot !== null) return { mode: 'prod', kind: 'standalone', scriptRoot: standaloneRoot };
  const nextRoot = matchArgvSuffix(script, ['node_modules/next/dist/bin/next', 'node_modules/.bin/next']);
  const sub = argv[i + 1];
  if (nextRoot !== null && (sub === 'dev' || sub === 'start')) {
    return {
      mode: sub === 'dev' ? 'dev' : 'prod',
      kind: sub === 'dev' ? 'next-dev' : 'next-start',
      scriptRoot: nextRoot,
    };
  }
  return null;
}

export function parseRuntimeServerCommand(
  args: string,
  existsFn: (p: string) => boolean = () => false,
): ParsedRuntimeServer | null {
  const head = extractRuntimeHead(args, existsFn);
  if (!head) return null;

  if (head.kind === 'next') {
    const sub = /^(dev|start)(?:\s|$)/.exec(head.rest)?.[1];
    if (!sub) return null;
    const rootMatch = extractRootBeforeSuffix(head.binPath, [
      'node_modules/next/dist/bin/next',
      'node_modules/.bin/next',
    ]);
    return {
      mode: sub === 'dev' ? 'dev' : 'prod',
      kind: sub === 'dev' ? 'next-dev' : 'next-start',
      scriptRoot: rootMatch?.root ?? '',
    };
  }

  const scriptPart = skipLeadingNodeFlags(head.rest);
  if (!scriptPart) return null;

  const standalone = extractRootBeforeSuffix(scriptPart, ['.next/standalone/server.js']);
  if (standalone) {
    return { mode: 'prod', kind: 'standalone', scriptRoot: standalone.root };
  }

  const nextBin = extractRootBeforeSuffix(scriptPart, ['node_modules/next/dist/bin/next', 'node_modules/.bin/next']);
  if (nextBin) {
    const sub = /^(dev|start)(?:\s|$)/.exec(nextBin.after)?.[1];
    if (sub) {
      return {
        mode: sub === 'dev' ? 'dev' : 'prod',
        kind: sub === 'dev' ? 'next-dev' : 'next-start',
        scriptRoot: nextBin.root,
      };
    }
  }
  return null;
}

export function classifyTopLevel(
  args: string,
  procCwd: string,
  realCwd: string,
  resolvedCwd: string,
  realpathFn: (p: string) => string,
  procArgv: readonly string[] | null = null,
  existsFn: (p: string) => boolean = () => false,
): { mode: ServerRunMode; kind: WorkspaceServerKind } | null {
  const parsed = procArgv ? parseRuntimeServerArgv(procArgv) : parseRuntimeServerCommand(args, existsFn);
  if (!parsed) return null;

  const allowStandalone = parsed.kind === 'standalone';
  if (parsed.scriptRoot) {
    if (!path.isAbsolute(parsed.scriptRoot) && !procCwd) return null;
    const absRoot = path.isAbsolute(parsed.scriptRoot) ? parsed.scriptRoot : path.resolve(procCwd, parsed.scriptRoot);
    const normRoot = safeRealpath(absRoot, realpathFn);
    if (normRoot !== realCwd) return null;
    if (procCwd && !isExactWorkspaceCwd(procCwd, realCwd, allowStandalone)) return null;
    return { mode: parsed.mode, kind: parsed.kind };
  }

  if (hasOtherWorktreeRef(args, realCwd, resolvedCwd, realpathFn)) return null;
  if (!isExactWorkspaceCwd(procCwd, realCwd, allowStandalone)) return null;
  return { mode: parsed.mode, kind: parsed.kind };
}

/**
 * 查找持有锁文件的进程。Linux 下优先在进程内遍历 candidatePids 的 /proc/<pid>/fd（毫秒级），
 * 仅对无法判定的进程回退到 lsof/fuser，避免全机扫描耗时随宿主进程数线性增长。
 */
export function readLockHolderPids(
  lockPath: string,
  excluded: Set<number>,
  deps: ProcessProbeDeps,
  candidatePids?: readonly number[],
): number[] {
  if (!deps.existsSync(lockPath)) return [];
  const pids = new Set<number>();
  let scopedPids: number[] | null = null;
  if (deps.platform === 'linux' && candidatePids) {
    scopedPids = [];
    for (const pid of candidatePids) {
      if (excluded.has(pid)) continue;
      const targets = deps.readProcFdTargets(pid);
      if (targets === null) scopedPids.push(pid);
      else if (targets.includes(lockPath)) pids.add(pid);
    }
    if (scopedPids.length === 0) return [...pids].sort((a, b) => a - b);
  }
  const scope = scopedPids ? new Set(scopedPids) : null;
  const addTokens = (text: string, stripAlpha: boolean) => {
    for (const tok of text.split(/\s+/)) {
      const num = stripAlpha ? tok.replace(/[a-zA-Z]+$/, '') : tok;
      const pid = Number(num);
      if (/^\d+$/.test(num) && pid > 0 && !excluded.has(pid) && (!scope || scope.has(pid))) pids.add(pid);
    }
  };
  const lsof = deps.spawnSync(
    'lsof',
    scopedPids ? ['-t', '-a', '-p', scopedPids.join(','), lockPath] : ['-t', lockPath],
  );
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

export function readListeningPorts(deps: ProcessProbeDeps): {
  byPid: Map<number, number[]>;
  unownedPorts: Set<number>;
} {
  const raw = new Map<number, Set<number>>();
  const unownedPorts = new Set<number>();
  const readSs = (): boolean => {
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
    return !ss.error && ss.status === 0;
  };
  // Linux：ss 成功即足够（lsof 非 root 同样只见本用户 socket），省去一次全机 lsof 扫描
  if (deps.platform === 'linux' && readSs()) return finalizePorts(raw, unownedPorts);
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
  if (lsof.error && deps.platform !== 'linux') readSs();
  return finalizePorts(raw, unownedPorts);
}

function finalizePorts(
  raw: Map<number, Set<number>>,
  unownedPorts: Set<number>,
): { byPid: Map<number, number[]>; unownedPorts: Set<number> } {
  return {
    byPid: new Map([...raw].map(([pid, ports]) => [pid, [...ports].sort((a, b) => a - b)])),
    unownedPorts,
  };
}

export function resolveProcCwds(pids: number[], deps: ProcessProbeDeps): Map<number, string> {
  const cwds = new Map<number, string>();
  const unresolved: number[] = [];
  for (const pid of pids) {
    const dir = deps.platform === 'linux' ? deps.readProcCwd(pid) : '';
    if (dir) cwds.set(pid, safeRealpath(dir, deps.realpathSync));
    else unresolved.push(pid);
  }
  // Linux 下 /proc/<pid>/cwd 不可读意味着进程已退出或属于其他用户，lsof 同样不可见，无需再做一次全机扫描
  if (unresolved.length > 0 && deps.platform !== 'linux') {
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

/** 将单个工作区服务实例格式化为简洁中文摘要。 */
export function formatServerInstanceSummary(instance: WorkspaceServerInstance): string {
  const details: string[] = [`PID ${instance.pid}`];
  if (instance.ports.length > 0) details.push(instance.ports.map((p) => `:${p}`).join(', '));
  if (instance.holdsDevLock) details.push('占用 dev 锁');
  return `${instance.mode} (${details.join(', ')})`;
}

/** 将工作区服务状态格式化为状态面板 / CLI 文本单行摘要。 */
export function formatWorkspaceServerStatusLine(status: WorkspaceServerStatus): string {
  if (status.instances.length > 0) {
    return `应用服务：运行中 · ${status.instances.map(formatServerInstanceSummary).join('；')}`;
  }
  if (status.devLock.stale) {
    return '应用服务：未运行（检测到残留 .next/dev/lock，启动或清理时可移除）';
  }
  return '应用服务：未运行';
}

/** 将外部端口冲突格式化为统一中文告警行。 */
export function formatExternalPortConflictLine(conflict: ExternalPortConflict): string {
  return `端口冲突：端口 ${conflict.port} 已被外部进程占用（${conflict.pid ? `PID ${conflict.pid}, ` : ''}${conflict.command}）`;
}
