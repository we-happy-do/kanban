import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  deriveAllowedDevOrigins,
  loadServerConfigFile,
  resolveServerConfig,
  type ResolvedServerConfig,
  type ServerConfigFile,
  type ServerRunMode,
} from '../../src/lib/dev-config';
import { configuredAppUrl, isPrivateLanOrLoopbackHost } from '../../src/server/accounts/auth';
import { assertDbMutationAllowed, dbMigrate, dbStart, resolveDefaultDbTarget, resolveTargetDatabase } from './db';
import {
  cleanStaleDevLock,
  findConflictingWorkspaceServers,
  formatServerInstanceSummary,
  inspectWorkspaceServers,
} from './process';
import { CliError, type DbTarget, type TargetDatabaseSpec } from './types';

export type CliServerStartOptions = {
  mode?: ServerRunMode;
  port?: number;
  hostname?: string;
  appBaseUrl?: string;
  allowInsecureLanHttp?: boolean;
  target?: DbTarget;
  allowDevDb?: boolean;
  configPath?: string;
  build?: boolean;
  noMigrate?: boolean;
  noDb?: boolean;
  readyFile?: string;
  quiet?: boolean;
  cwd?: string;
  env?: Record<string, string | undefined>;
};

export type PreparedCliServerLaunch = {
  mode: ServerRunMode;
  target: TargetDatabaseSpec;
  resolved: ResolvedServerConfig;
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
  needsBuild: boolean;
  standaloneEntry: string;
};

const DEFAULT_PORT = 3000;
const READY_TIMEOUT_MS = 30_000;
const READY_POLL_INTERVAL_MS = 150;
const HEALTH_REQUEST_TIMEOUT_MS = 2_000;
const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '[::]']);
const NEXT_BIN_PATH = path.join('node_modules', 'next', 'dist', 'bin', 'next');
const STANDALONE_ENTRY_REL = path.join('.next', 'standalone', 'server.js');
const BUILD_ID_REL = path.join('.next', 'BUILD_ID');

const formatOriginHost = (host: string) => (host.includes(':') && !host.startsWith('[') ? `[${host}]` : host);
const getEffectiveOriginPort = (url: URL) => (url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80);

function loadLaunchConfigFile(cwd: string, target: DbTarget, configPath: string | undefined): unknown {
  let targetPath: string | undefined;
  if (configPath !== undefined) {
    const trimmed = configPath.trim();
    if (!trimmed) throw new CliError(2, 'invalid_server_config', '参数 --config 不能为空。');
    targetPath = path.resolve(cwd, trimmed);
  } else if (target === 'dev' && existsSync(path.join(cwd, 'config.json'))) {
    targetPath = path.join(cwd, 'config.json');
  }
  if (!targetPath) return undefined;
  try {
    return loadServerConfigFile(targetPath);
  } catch (error) {
    throw new CliError(2, 'invalid_server_config', error instanceof Error ? error.message : String(error));
  }
}

function syncRuntimePortIfApplicable(
  resolved: ResolvedServerConfig,
  options: CliServerStartOptions,
  baseEnv: Record<string, string | undefined>,
  file: unknown,
): ResolvedServerConfig {
  if (options.port === undefined || options.appBaseUrl !== undefined || Boolean(baseEnv.APP_BASE_URL?.trim())) {
    return resolved;
  }
  const loadedFile = file && typeof file === 'object' && !Array.isArray(file) ? (file as ServerConfigFile) : undefined;
  if (typeof loadedFile?.appBaseUrl !== 'string') return resolved;

  const currentUrl = new URL(resolved.appBaseUrl);
  if (getEffectiveOriginPort(currentUrl) !== (loadedFile.port ?? DEFAULT_PORT)) return resolved;
  currentUrl.port = String(resolved.port);
  const syncedAppBaseUrl = currentUrl.origin;
  const extraOrigins = baseEnv.ALLOWED_DEV_ORIGINS ?? loadedFile.allowedDevOrigins;
  return {
    ...resolved,
    appBaseUrl: syncedAppBaseUrl,
    allowedDevOrigins: deriveAllowedDevOrigins(syncedAppBaseUrl, extraOrigins),
  };
}

function validateLaunchOrigin(resolved: ResolvedServerConfig): void {
  if (resolved.mode === 'prod') {
    try {
      configuredAppUrl(resolved.appBaseUrl, 'production', false, resolved.allowInsecureLanHttp);
      return;
    } catch {
      const parsed = new URL(resolved.appBaseUrl);
      const detail =
        parsed.protocol === 'http:' && isPrivateLanOrLoopbackHost(parsed.hostname)
          ? `当前地址 ${resolved.appBaseUrl} 属于私有内网/环回地址；请传入 --allow-lan-http true 或设置 "allowInsecureLanHttp": true（或改用 https://）。`
          : `公网或非私有地址 ${resolved.appBaseUrl} 必须使用 https://（仅私有内网/环回地址允许 --allow-lan-http true / allowInsecureLanHttp: true）。`;
      throw new CliError(2, 'invalid_origin', `生产模式默认要求 HTTPS origin：${detail}`);
    }
  }
  try {
    configuredAppUrl(resolved.appBaseUrl, 'development', resolved.allowInsecureDevOrigin, false);
  } catch {
    throw new CliError(
      2,
      'invalid_origin',
      `开发模式使用非本机环回 HTTP (${resolved.appBaseUrl}) 需设置 "allowInsecureDevOrigin": true 或 ALLOW_INSECURE_DEV_ORIGIN=1。`,
    );
  }
}

function buildLaunchChildEnv(
  mode: ServerRunMode,
  resolved: ResolvedServerConfig,
  target: TargetDatabaseSpec,
  baseEnv: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const childEnv: Record<string, string | undefined> = {
    ...baseEnv,
    DATABASE_URL: target.databaseUrl,
    APP_BASE_URL: resolved.appBaseUrl,
    NEXT_TELEMETRY_DISABLED: '1',
  };
  if (mode === 'prod') {
    childEnv.NODE_ENV = 'production';
    childEnv.HOSTNAME = resolved.hostname;
    childEnv.PORT = String(resolved.port);
    if (resolved.allowInsecureLanHttp) childEnv.ALLOW_INSECURE_LAN_HTTP = '1';
    else delete childEnv.ALLOW_INSECURE_LAN_HTTP;
    delete childEnv.ALLOW_INSECURE_DEV_ORIGIN;
    delete childEnv.ALLOWED_DEV_ORIGINS;
    return childEnv;
  }
  childEnv.NODE_ENV = 'development';
  childEnv.ALLOW_INSECURE_DEV_ORIGIN = resolved.allowInsecureDevOrigin ? '1' : '0';
  childEnv.ALLOWED_DEV_ORIGINS = resolved.allowedDevOrigins.join(',');
  delete childEnv.ALLOW_INSECURE_LAN_HTTP;
  return childEnv;
}

/**
 * 检查工作目录是否存在完整的 Next.js standalone 生产构建产物（server.js 与 BUILD_ID）。
 */
export function hasStandaloneBuild(cwd: string): boolean {
  const root = path.resolve(cwd);
  return existsSync(path.join(root, STANDALONE_ENTRY_REL)) && existsSync(path.join(root, BUILD_ID_REL));
}

/**
 * 将 `.next/static` 与可选 `public/` 同步至 `.next/standalone` 运行目录。
 */
export function syncStandaloneAssets(cwd: string): void {
  const root = path.resolve(cwd);
  const srcStaticDir = path.join(root, '.next', 'static');
  const destStaticDir = path.join(root, '.next', 'standalone', '.next', 'static');
  if (!existsSync(srcStaticDir)) {
    throw new CliError(1, 'standalone_assets_missing', '找不到 .next/static 构建产物，请先执行 npm run build。');
  }
  mkdirSync(path.dirname(destStaticDir), { recursive: true });
  rmSync(destStaticDir, { recursive: true, force: true });
  cpSync(srcStaticDir, destStaticDir, { recursive: true });

  const srcPublicDir = path.join(root, 'public');
  const destPublicDir = path.join(root, '.next', 'standalone', 'public');
  rmSync(destPublicDir, { recursive: true, force: true });
  if (existsSync(srcPublicDir)) {
    mkdirSync(path.dirname(destPublicDir), { recursive: true });
    cpSync(srcPublicDir, destPublicDir, { recursive: true });
  }
}

/**
 * 解析并预检 dev / prod 服务启动配置、目标库连接与隔离环境变量（纯规划无副作用）。
 */
export function prepareCliServerLaunch(options: CliServerStartOptions = {}): PreparedCliServerLaunch {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const baseEnv = options.env ?? process.env;
  const target = resolveTargetDatabase(resolveDefaultDbTarget(options.target, baseEnv), cwd);
  const file = loadLaunchConfigFile(cwd, target.target, options.configPath);

  let resolved: ResolvedServerConfig;
  try {
    resolved = resolveServerConfig({
      file,
      env: baseEnv,
      cli: {
        ...(options.hostname !== undefined ? { hostname: options.hostname } : {}),
        ...(options.port !== undefined ? { port: options.port } : {}),
        ...(options.mode !== undefined ? { mode: options.mode } : {}),
        ...(options.appBaseUrl !== undefined ? { appBaseUrl: options.appBaseUrl } : {}),
        ...(options.allowInsecureLanHttp !== undefined ? { allowInsecureLanHttp: options.allowInsecureLanHttp } : {}),
      },
    });
  } catch (error) {
    throw new CliError(2, 'invalid_server_config', error instanceof Error ? error.message : String(error));
  }

  resolved = syncRuntimePortIfApplicable(resolved, options, baseEnv, file);
  validateLaunchOrigin(resolved);

  const standaloneEntry = path.join(cwd, STANDALONE_ENTRY_REL);
  const mode = resolved.mode;
  return {
    mode,
    target,
    resolved,
    command: process.execPath,
    args:
      mode === 'prod'
        ? [standaloneEntry]
        : [NEXT_BIN_PATH, 'dev', '--hostname', resolved.hostname, '--port', String(resolved.port)],
    env: buildLaunchChildEnv(mode, resolved, target, baseEnv),
    needsBuild: mode === 'prod' ? !hasStandaloneBuild(cwd) : false,
    standaloneEntry,
  };
}

function startTrackedChild(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  quiet: boolean | undefined,
  errorCode: string,
  errorPrefix: string,
) {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'],
  });
  if (quiet) {
    child.stdout?.on('data', (chunk) => process.stderr.write(chunk));
    child.stderr?.on('data', (chunk) => process.stderr.write(chunk));
  }
  const state = { terminated: false, receivedSignal: null as NodeJS.Signals | null };
  const exitAbort = new AbortController();
  const forward = (received: NodeJS.Signals, childSignal: NodeJS.Signals = received) => {
    state.receivedSignal = received;
    if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill(childSignal);
  };
  const onSigint = () => forward('SIGINT');
  const onSigterm = () => forward('SIGTERM');
  const onSighup = () => forward('SIGHUP', 'SIGTERM');
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  process.on('SIGHUP', onSighup);

  const exitPromise = new Promise<{ code: number; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once('error', (error) => {
      state.terminated = true;
      exitAbort.abort();
      reject(new CliError(1, errorCode, `${errorPrefix}：${error.message}`));
    });
    child.once('exit', (code, signal) => {
      state.terminated = true;
      exitAbort.abort();
      const eff = signal === 'SIGTERM' && state.receivedSignal === 'SIGHUP' ? 'SIGHUP' : signal;
      const sigCode = eff === 'SIGINT' ? 130 : eff === 'SIGTERM' ? 143 : eff === 'SIGHUP' ? 129 : 1;
      resolve({ code: signal ? sigCode : (code ?? 1), signal });
    });
  });
  exitPromise.catch(() => undefined);

  const cleanup = () => {
    exitAbort.abort();
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    process.off('SIGHUP', onSighup);
  };
  return { child, state, exitAbort, exitPromise, cleanup };
}

async function runProductionBuild(cwd: string, options: CliServerStartOptions): Promise<void> {
  const buildEnv: Record<string, string | undefined> = { ...process.env, ...options.env };
  if (options.env && 'PATH' in options.env && options.env.PATH === undefined) buildEnv.PATH = process.env.PATH;
  for (const [k, v] of Object.entries(buildEnv)) if (v === undefined) delete buildEnv[k];
  Object.assign(buildEnv, { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' });
  delete buildEnv.ALLOW_INSECURE_DEV_ORIGIN;
  delete buildEnv.ALLOWED_DEV_ORIGINS;

  const tracked = startTrackedChild(
    'npm',
    ['run', 'build'],
    cwd,
    buildEnv as NodeJS.ProcessEnv,
    options.quiet,
    'build_failed',
    '执行生产构建 (npm run build) 失败',
  );
  try {
    const { code, signal } = await tracked.exitPromise;
    if (signal === 'SIGINT') throw new CliError(130, 'build_cancelled', '生产构建被中断（SIGINT）。');
    if (signal || code !== 0) {
      throw new CliError(
        1,
        'build_failed',
        `执行生产构建 (npm run build) 失败（${signal ? `信号 ${signal}` : `退出码 ${code}`}）。`,
      );
    }
  } finally {
    tracked.cleanup();
  }
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(payload)}\n`, 'utf8');
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      /* ignore */
    }
    throw error;
  }
}

async function pollHealthUntilReady(healthUrl: string, abortSignal: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (!abortSignal.aborted && Date.now() < deadline) {
    const timeoutMs = Math.max(100, Math.min(HEALTH_REQUEST_TIMEOUT_MS, deadline - Date.now()));
    try {
      const response = await fetch(healthUrl, {
        signal: AbortSignal.any([abortSignal, AbortSignal.timeout(timeoutMs)]),
      });
      if (response.status === 200) return true;
    } catch {
      /* retry until timeout or child exit */
    }
    if (abortSignal.aborted || Date.now() >= deadline) break;
    await delay(Math.min(READY_POLL_INTERVAL_MS, Math.max(1, deadline - Date.now())), undefined, {
      signal: abortSignal,
    }).catch(() => undefined);
  }
  return false;
}

async function terminateChild(
  child: ChildProcess,
  state: { terminated: boolean },
  exitPromise: Promise<unknown>,
): Promise<void> {
  if (state.terminated) return;
  if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  const killTimer = setTimeout(() => {
    if (!state.terminated && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }, 2_000).unref();
  const waitAbort = new AbortController();
  try {
    await Promise.race([
      exitPromise.catch(() => undefined),
      delay(2_500, undefined, { signal: waitAbort.signal }).catch(() => undefined),
    ]);
  } finally {
    waitAbort.abort();
    clearTimeout(killTimer);
  }
}

async function spawnServerProcess(
  cwd: string,
  launch: PreparedCliServerLaunch,
  options: CliServerStartOptions,
): Promise<number> {
  const readyFilePath = options.readyFile !== undefined ? path.resolve(cwd, options.readyFile) : undefined;
  const tracked = startTrackedChild(
    launch.command,
    launch.args,
    cwd,
    launch.env as NodeJS.ProcessEnv,
    options.quiet,
    'server_spawn_failed',
    '启动服务进程失败',
  );
  try {
    if (readyFilePath !== undefined) {
      const probeHost = WILDCARD_HOSTS.has(launch.resolved.hostname)
        ? '127.0.0.1'
        : formatOriginHost(launch.resolved.hostname);
      const healthUrl = `http://${probeHost}:${launch.resolved.port}/api/health`;
      if (!(await pollHealthUntilReady(healthUrl, tracked.exitAbort.signal))) {
        if (tracked.state.terminated) {
          const { code } = await tracked.exitPromise;
          if (tracked.state.receivedSignal) return code;
          throw new CliError(1, 'server_exited_before_ready', `服务在就绪前提前退出（退出码 ${code}）。`);
        }
        await terminateChild(tracked.child, tracked.state, tracked.exitPromise);
        throw new CliError(1, 'server_ready_timeout', `服务在 30 秒内未就绪（健康检查 ${healthUrl} 未返回 200）。`);
      }
      try {
        if (!tracked.child.pid) throw new CliError(1, 'server_spawn_failed', '无法获取服务子进程 PID。');
        writeJsonAtomic(readyFilePath, {
          ok: true,
          pid: tracked.child.pid,
          url: launch.resolved.appBaseUrl,
          listenUrl: `http://${formatOriginHost(launch.resolved.hostname)}:${launch.resolved.port}`,
          mode: launch.mode,
          target: launch.target.target,
        });
      } catch (error) {
        await terminateChild(tracked.child, tracked.state, tracked.exitPromise);
        throw error;
      }
    }
    return (await tracked.exitPromise).code;
  } finally {
    tracked.cleanup();
  }
}

/**
 * 执行数据库准备、构建产物校验/同步并启动 dev 或 standalone 生产服务。
 */
export async function startCliServer(options: CliServerStartOptions = {}): Promise<number> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const baseEnv = options.env ?? process.env;
  if (options.readyFile !== undefined && !options.readyFile.trim()) {
    throw new CliError(2, 'invalid_ready_file', '参数 --ready-file 不能为空。');
  }
  if (options.target === undefined || options.target === 'dev') {
    assertDbMutationAllowed(resolveDefaultDbTarget(options.target, baseEnv), {
      allowDevDb: options.allowDevDb,
      env: baseEnv,
    });
  }

  const launch = prepareCliServerLaunch({ ...options, cwd, env: baseEnv });
  const dbOpts = { allowDevDb: options.allowDevDb, env: options.env, quiet: options.quiet };
  if (!options.noDb) dbStart(cwd, launch.target.target, dbOpts);
  if (!options.noMigrate) dbMigrate(cwd, launch.target.target, dbOpts);

  const serverStatus = inspectWorkspaceServers(cwd, { port: launch.resolved.port });
  if (serverStatus.portConflict) {
    const { port, pid, command } = serverStatus.portConflict;
    throw new CliError(
      1,
      'port_in_use_external',
      `目标端口 ${port} 已被非当前工作区的外部进程占用（${pid ? `PID ${pid}, ` : ''}${command}）。请修改端口或手动停止该进程后再启动。`,
    );
  }
  const conflicts = findConflictingWorkspaceServers(serverStatus, launch.mode, launch.resolved.port);
  if (launch.mode === 'dev' && (serverStatus.devLock.active || conflicts.some((c) => c.mode === 'dev'))) {
    const devConflicts = conflicts.filter((c) => c.mode === 'dev');
    const detail =
      devConflicts.length > 0
        ? devConflicts.map(formatServerInstanceSummary).join('；')
        : `PID ${serverStatus.devLock.holderPids.join(', ')}`;
    throw new CliError(
      1,
      'dev_lock_active',
      `检测到当前工作区已有 next dev 正在运行并占用 .next/dev/lock（${detail}）。请先停止现有开发服务（可执行 npm run cli -- server stop --mode dev）后再启动。`,
    );
  }
  if (conflicts.length > 0) {
    throw new CliError(
      1,
      'server_port_in_use',
      `目标端口 ${launch.resolved.port} 已被当前工作区其他服务占用（${conflicts.map(formatServerInstanceSummary).join('；')}）。请先停止旧服务（可执行 npm run cli -- server stop --port ${launch.resolved.port}）后再启动。`,
    );
  }
  if (launch.mode === 'dev' && serverStatus.devLock.stale) cleanStaleDevLock(cwd);
  if (launch.mode === 'dev') rmSync(path.join(cwd, '.next', 'types'), { recursive: true, force: true });

  if (launch.mode === 'prod') {
    if (launch.needsBuild || options.build) await runProductionBuild(cwd, options);
    syncStandaloneAssets(cwd);
    if (!hasStandaloneBuild(cwd)) {
      throw new CliError(
        1,
        'standalone_build_missing',
        '找不到完整的 standalone 生产构建产物，请先执行 npm run build。',
      );
    }
  }

  return spawnServerProcess(cwd, launch, options);
}
