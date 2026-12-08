import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { note } from '@clack/prompts';
import {
  loadServerConfigFile,
  resolveServerConfig,
  saveServerConfigFile,
  updateServerConfigPatch,
  type ConfigSetPatch,
  type ServerConfigFile,
  type ServerRunMode,
} from '../src/lib/dev-config';
import { adminInit, adminResetPassword, adminStatus } from './cli/admin';
import {
  assertDbMutationAllowed,
  dbMigrate,
  dbStart,
  dbStatus,
  dbStop,
  resolveDefaultDbTarget,
  resolveTargetDatabase,
} from './cli/db';
import { detectLanIpv4Addresses } from './cli/network';
import {
  formatServerInstanceSummary,
  formatWorkspaceServerStatusLine,
  inspectWorkspaceServers,
  stopWorkspaceServers,
} from './cli/process';
import { hasStandaloneBuild, prepareCliServerLaunch, startCliServer, type CliServerStartOptions } from './cli/server';
import { runTestInvariantsProbe, runTestSeedProbe } from './cli/test-probe';
import { runInteractiveAdminInit, runInteractiveAdminReset, runTui } from './cli/tui';
import {
  CliError,
  type AdminStatusResult,
  type DbTarget,
  type DbTargetSelector,
  type ServerModeSelector,
} from './cli/types';

export type CliContext = {
  repoRoot?: string;
  env?: Record<string, string | undefined>;
  isTTY?: boolean;
  stdinText?: () => Promise<string>;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
};

type ParsedCliOptions = {
  help?: boolean;
  json?: boolean;
  mode?: ServerModeSelector;
  port?: number;
  hostname?: string;
  appBaseUrl?: string;
  lan?: boolean;
  lanIp?: string;
  allowLanHttp?: boolean;
  configPath?: string;
  target?: DbTargetSelector;
  allowDevDb?: boolean;
  login?: string;
  name?: string;
  build?: boolean;
  noMigrate?: boolean;
  noDb?: boolean;
  readyFile?: string;
  resetPassword?: boolean;
  scenario?: 'default' | 'complex-workspace' | 'archived-project';
};

type RuntimeCtx = {
  repoRoot: string;
  env: Record<string, string | undefined>;
  isTTY: boolean;
  readStdinText: () => Promise<string>;
  out: (line: string) => void;
  err: (line: string) => void;
  options: ParsedCliOptions;
};

const USAGE_TEXT = [
  '用法：npm run cli -- [command] [options]',
  '  （无参数，仅 TTY）               进入交互式 TUI 控制台',
  '  launch [--mode dev|prod] [--port <n>] [--hostname <h>] [--reset-password] [--config <path>]',
  '  status [--target dev|test|all] [--config <path>] [--json]',
  '  config show|set [--mode dev|prod] [--port <n>] [--hostname <h>] [--app-base-url <url>] [--lan <true|false>] [--lan-ip <ip>] [--allow-lan-http <true|false>] [--config <path>] [--json]',
  '  db status|start|stop|migrate [--target dev|test|all] [--allow-dev-db] [--json]',
  '  admin status|init|reset-password [--login <l>] [--name <n>] [--target dev|test] [--allow-dev-db] [--json]',
  '  server start [--mode dev|prod] [--port <n>] [--hostname <h>] [--app-base-url <url>] [--allow-lan-http <true|false>] [--target dev|test] [--allow-dev-db] [--config <path>] [--build] [--no-migrate] [--no-db] [--ready-file <path>] [--json]',
  '  server status [--mode dev|prod|all] [--port <n>] [--config <path>] [--json]',
  '  server stop [--mode dev|prod|all] [--port <n>] [--json]',
  '  test seed [--scenario default|complex-workspace|archived-project] [--json]',
  '  test check-invariants [--json]',
  '  deps install [--json]',
].join('\n');

const BOOL_FLAGS = {
  '-h': 'help',
  '--help': 'help',
  '--json': 'json',
  '--allow-dev-db': 'allowDevDb',
  '--build': 'build',
  '--no-migrate': 'noMigrate',
  '--no-db': 'noDb',
  '--reset-password': 'resetPassword',
} as const;

const STRING_FLAGS = {
  '-H': 'hostname',
  '--hostname': 'hostname',
  '--app-base-url': 'appBaseUrl',
  '--lan-ip': 'lanIp',
  '--config': 'configPath',
  '--login': 'login',
  '--name': 'name',
  '--ready-file': 'readyFile',
} as const;

function parsePortValue(raw: string, flag: string): number {
  const num = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (Number.isInteger(num) && num >= 1 && num <= 65535) return num;
  throw new CliError(2, 'invalid_arguments', `参数 ${flag} 需要 1-65535 的整数端口：${raw}`);
}

function parseBoolValue(raw: string, flag: string): boolean {
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === '1') return true;
  if (norm === 'false' || norm === '0') return false;
  throw new CliError(2, 'invalid_arguments', `参数 ${flag} 需要 true/false（或 1/0），收到：${raw}`);
}

function parseEnumValue<T extends string>(raw: string, flag: string, allowed: readonly T[]): T {
  const norm = raw.trim().toLowerCase() as T;
  if (allowed.includes(norm)) return norm;
  throw new CliError(2, 'invalid_arguments', `参数 ${flag} 仅支持 ${allowed.join(' / ')}，收到：${raw}`);
}

function parseNonEmptyValue(raw: string, flag: string): string {
  const trimmed = raw.trim();
  if (trimmed) return trimmed;
  throw new CliError(2, 'invalid_arguments', `参数 ${flag} 不能为空。`);
}

function parseCliArgs(argv: readonly string[]): { positionals: string[]; options: ParsedCliOptions } {
  const positionals: string[] = [];
  const options: ParsedCliOptions = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('-') || token === '-') {
      positionals.push(token);
      continue;
    }
    const eqIdx = token.indexOf('=');
    const flag = eqIdx < 0 ? token : token.slice(0, eqIdx);
    const inlineValue = eqIdx < 0 ? undefined : token.slice(eqIdx + 1);
    if (flag in BOOL_FLAGS) {
      if (inlineValue !== undefined) throw new CliError(2, 'invalid_arguments', `布尔开关 ${flag} 不接受等号参数值。`);
      options[BOOL_FLAGS[flag as keyof typeof BOOL_FLAGS]] = true;
      continue;
    }
    const val = inlineValue !== undefined ? inlineValue : i + 1 < argv.length ? argv[++i] : undefined;
    if (val === undefined) throw new CliError(2, 'invalid_arguments', `参数 ${flag} 缺少参数值。`);
    if (flag in STRING_FLAGS) options[STRING_FLAGS[flag as keyof typeof STRING_FLAGS]] = parseNonEmptyValue(val, flag);
    else if (flag === '--mode') options.mode = parseEnumValue(val, flag, ['dev', 'prod', 'all'] as const);
    else if (flag === '-p' || flag === '--port') options.port = parsePortValue(val, flag);
    else if (flag === '--lan') options.lan = parseBoolValue(val, flag);
    else if (flag === '--allow-lan-http') options.allowLanHttp = parseBoolValue(val, flag);
    else if (flag === '--target') options.target = parseEnumValue(val, flag, ['dev', 'test', 'all'] as const);
    else if (flag === '--scenario')
      options.scenario = parseEnumValue(val, flag, ['default', 'complex-workspace', 'archived-project'] as const);
    else throw new CliError(2, 'invalid_arguments', `未知参数：${flag}`);
  }
  return { positionals, options };
}

const emitResult = (ctx: RuntimeCtx, payload: Record<string, unknown>, text: string) =>
  ctx.out(ctx.options.json ? JSON.stringify({ ok: true, ...payload }) : text);

const unknownSub = (group: string, sub: string | undefined, allowed: string): never => {
  throw new CliError(2, 'unknown_command', `未知 ${group} 子命令：${sub ?? '(空)'}，仅支持 ${allowed}。`);
};

function resolveSingleTarget(ctx: RuntimeCtx, label: string): DbTarget {
  if (ctx.options.target === 'all')
    throw new CliError(2, 'invalid_db_target', `${label} 仅支持 --target dev 或 test，不支持 all。`);
  return resolveDefaultDbTarget(ctx.options.target, ctx.env);
}

function resolveSingleMode(mode: ServerModeSelector | undefined, label: string): ServerRunMode | undefined {
  if (mode === 'all') {
    throw new CliError(2, 'invalid_arguments', `${label} 仅支持 --mode dev 或 prod，不支持 all。`);
  }
  return mode;
}

function loadConfigState(ctx: RuntimeCtx) {
  const configPath = ctx.options.configPath
    ? path.resolve(ctx.repoRoot, ctx.options.configPath)
    : path.join(ctx.repoRoot, 'config.json');
  const exists = existsSync(configPath);
  try {
    const file = exists ? (loadServerConfigFile(configPath) as ServerConfigFile) : null;
    if (file !== null && (typeof file !== 'object' || Array.isArray(file)))
      throw new Error('config.json 顶层必须是 JSON 对象');
    return { configPath, exists, file, resolved: resolveServerConfig({ file: file ?? undefined, env: ctx.env }) };
  } catch (error) {
    throw new CliError(2, 'invalid_server_config', error instanceof Error ? error.message : String(error));
  }
}

function toServerOptions(
  ctx: RuntimeCtx,
  target: DbTarget,
  overrides: Partial<CliServerStartOptions> = {},
  label = 'server start',
): CliServerStartOptions {
  const o = ctx.options;
  return {
    mode: resolveSingleMode(o.mode, label),
    port: o.port,
    hostname: o.hostname,
    appBaseUrl: o.appBaseUrl,
    allowInsecureLanHttp: o.allowLanHttp,
    target,
    allowDevDb: o.allowDevDb,
    configPath: o.configPath,
    build: o.build,
    noMigrate: o.noMigrate,
    noDb: o.noDb,
    readyFile: o.readyFile,
    cwd: ctx.repoRoot,
    env: ctx.env,
    ...overrides,
  };
}

async function handleStatus(ctx: RuntimeCtx): Promise<number> {
  const databases = dbStatus(ctx.repoRoot, ctx.options.target ?? 'all');
  const admins: Partial<Record<DbTarget, AdminStatusResult>> = {};
  for (const entry of databases) {
    admins[entry.target] = entry.running
      ? await adminStatus(ctx.repoRoot, entry.target)
      : { target: entry.target, reachable: false, hasAccounts: false, hasDefaultAdmin: false };
  }
  const { configPath, exists, resolved } = loadConfigState(ctx);
  const built = hasStandaloneBuild(ctx.repoRoot);
  const server = inspectWorkspaceServers(ctx.repoRoot, { port: resolved.port });
  const detectedLanIps = detectLanIpv4Addresses();
  const payload = {
    databases,
    admins,
    config: { configPath, exists, resolved },
    build: { hasStandaloneBuild: built },
    server,
    detectedLanIps,
  };
  const conflictLine = server.portConflict
    ? `端口冲突：端口 ${server.portConflict.port} 已被外部进程占用（${server.portConflict.pid ? `PID ${server.portConflict.pid}, ` : ''}${server.portConflict.command}）`
    : null;
  const text = [
    ...databases.map(
      (d) =>
        `数据库 ${d.target} (${d.host}:${d.port}/${d.database}): ${d.healthy ? '运行中（健康）' : d.running ? '运行中（未就绪）' : '已停止'}`,
    ),
    formatWorkspaceServerStatusLine(server),
    ...(conflictLine ? [conflictLine] : []),
    `配置 (${configPath}): mode=${resolved.mode}, listen=${resolved.hostname}:${resolved.port}, url=${resolved.appBaseUrl}`,
    `生产构建产物 (.next/standalone): ${built ? '已就绪' : '未构建'}`,
  ].join('\n');
  emitResult(ctx, payload, text);
  return 0;
}

function handleConfig(sub: string | undefined, ctx: RuntimeCtx): number {
  const { configPath, exists, file, resolved } = loadConfigState(ctx);
  if (sub === 'show') {
    const detectedLanIps = detectLanIpv4Addresses();
    const text = `配置=${configPath}${exists ? '' : '（默认）'} mode=${resolved.mode} ${resolved.hostname}:${resolved.port} -> ${resolved.appBaseUrl}`;
    emitResult(ctx, { configPath, exists, file, resolved, detectedLanIps }, text);
    return 0;
  }
  if (sub !== 'set') unknownSub('config', sub, 'show 或 set');
  const o = ctx.options;
  const singleMode = resolveSingleMode(o.mode, 'config set');
  const patch: ConfigSetPatch = {
    ...(singleMode !== undefined ? { mode: singleMode } : {}),
    ...(o.port !== undefined ? { port: o.port } : {}),
    ...(o.hostname !== undefined ? { hostname: o.hostname } : {}),
    ...(o.appBaseUrl !== undefined ? { appBaseUrl: o.appBaseUrl } : {}),
    ...(o.lan !== undefined ? { lan: o.lan } : {}),
    ...(o.lanIp !== undefined ? { lanIp: o.lanIp } : {}),
    ...(o.allowLanHttp !== undefined ? { allowInsecureLanHttp: o.allowLanHttp } : {}),
  };
  if (Object.keys(patch).length === 0)
    throw new CliError(2, 'invalid_arguments', 'config set 请至少指定一个配置项（如 --mode、--port、--lan 等）。');
  if (patch.lanIp !== undefined && patch.lan !== true)
    throw new CliError(2, 'invalid_arguments', '--lan-ip 需与 --lan true 配合使用。');
  if (patch.lan === true && patch.lanIp === undefined) {
    const detected = detectLanIpv4Addresses()[0];
    if (detected) patch.lanIp = detected;
  }
  try {
    const config = saveServerConfigFile(configPath, updateServerConfigPatch(file ?? {}, patch));
    emitResult(ctx, { config }, `配置已写入 ${configPath}`);
    return 0;
  } catch (error) {
    throw new CliError(2, 'invalid_server_config', error instanceof Error ? error.message : String(error));
  }
}

function handleDb(sub: string | undefined, ctx: RuntimeCtx): number {
  const dbOpts = { allowDevDb: ctx.options.allowDevDb, env: ctx.env, quiet: ctx.options.json };
  if (sub === 'status') {
    const databases = dbStatus(ctx.repoRoot, ctx.options.target ?? 'all');
    const summary = databases
      .map((d) => `${d.target}(${d.port}): ${d.healthy ? '健康' : d.running ? '未就绪' : '已停止'}`)
      .join('\n');
    emitResult(ctx, { databases }, summary);
    return 0;
  }
  if (sub === 'start') {
    const database = dbStart(ctx.repoRoot, resolveSingleTarget(ctx, 'db start'), dbOpts);
    emitResult(ctx, { database }, `数据库 ${database.target} 已启动并就绪。`);
    return 0;
  }
  if (sub === 'stop') {
    const databases = dbStop(ctx.repoRoot, ctx.options.target ?? resolveDefaultDbTarget(undefined, ctx.env), dbOpts);
    emitResult(ctx, { databases }, `已停止数据库：${databases.map((d) => d.target).join(', ')}`);
    return 0;
  }
  if (sub === 'migrate') {
    const result = dbMigrate(ctx.repoRoot, resolveSingleTarget(ctx, 'db migrate'), dbOpts);
    emitResult(ctx, result, `数据库 ${result.target} 迁移完成。`);
    return 0;
  }
  return unknownSub('db', sub, 'status、start、stop 或 migrate');
}

async function handleAdmin(sub: string | undefined, ctx: RuntimeCtx): Promise<number> {
  const target = resolveSingleTarget(ctx, `admin ${sub ?? ''}`.trim());
  if (sub === 'status') {
    const result = await adminStatus(ctx.repoRoot, target);
    emitResult(
      ctx,
      result,
      `admin(${result.target}): reachable=${result.reachable}, hasAccounts=${result.hasAccounts}`,
    );
    return 0;
  }
  if (sub !== 'init' && sub !== 'reset-password') return unknownSub('admin', sub, 'status、init 或 reset-password');
  const { login, name, allowDevDb } = ctx.options;
  if (!login || (sub === 'init' && !name))
    throw new CliError(2, 'invalid_arguments', `admin ${sub} 缺少必填参数（密码经 stdin 传入）。`);
  if (ctx.isTTY)
    throw new CliError(2, 'tty_not_allowed', `admin ${sub} 禁止在交互终端 TTY 下读取密码，请经 stdin 传入。`);
  assertDbMutationAllowed(target, { allowDevDb, env: ctx.env });
  const password = (await ctx.readStdinText()).replace(/\r?\n$/, '');
  const shared = { login, password, allowDevDb, env: ctx.env };
  const result =
    sub === 'init'
      ? await adminInit(ctx.repoRoot, target, { ...shared, displayName: name! })
      : await adminResetPassword(ctx.repoRoot, target, shared);
  emitResult(ctx, result, `已在 ${result.target} 库完成管理员 ${result.login} 操作。`);
  return 0;
}

async function handleLaunch(ctx: RuntimeCtx): Promise<number> {
  if (ctx.options.resetPassword && !ctx.isTTY) {
    throw new CliError(
      2,
      'tty_required',
      'launch --reset-password 需要在交互终端中运行；非交互环境请使用：npm run cli -- admin reset-password --login admin',
    );
  }
  const target = resolveSingleTarget(ctx, 'launch');
  assertDbMutationAllowed(target, { allowDevDb: ctx.options.allowDevDb, env: ctx.env });
  const serverOpts = toServerOptions(ctx, target, { noDb: true, noMigrate: true });
  prepareCliServerLaunch(serverOpts);
  dbStart(ctx.repoRoot, target, { allowDevDb: ctx.options.allowDevDb, env: ctx.env });
  dbMigrate(ctx.repoRoot, target, { allowDevDb: ctx.options.allowDevDb, env: ctx.env });

  const admin = await adminStatus(ctx.repoRoot, target);
  if (!admin.hasAccounts) {
    if (!ctx.isTTY) {
      throw new CliError(
        2,
        'admin_init_required',
        '当前数据库尚未初始化管理员账户，非交互终端请先执行：npm run cli -- admin init --login admin --name 本地管理员 < <密码文件>',
      );
    }
    note('首次初始化本地开发库，将创建工作区管理员账户：admin（本地管理员）。', '首次配置');
    if (!(await runInteractiveAdminInit(ctx.repoRoot, target))) return 1;
  } else if (ctx.options.resetPassword && !(await runInteractiveAdminReset(ctx.repoRoot, target))) {
    return 1;
  }
  return startCliServer(serverOpts);
}

function handleDepsInstall(ctx: RuntimeCtx): number {
  const res = spawnSync('npm', ['ci'], {
    cwd: ctx.repoRoot,
    env: ctx.env as NodeJS.ProcessEnv,
    encoding: 'utf8',
    stdio: ctx.options.json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (ctx.options.json) {
    if (res.stdout?.trimEnd()) ctx.err(res.stdout.trimEnd());
    if (res.stderr?.trimEnd()) ctx.err(res.stderr.trimEnd());
  }
  if (res.error || res.status !== 0) {
    const detail = res.error?.message || res.stderr?.trim().split(/\r?\n/).at(-1) || '';
    throw new CliError(1, 'deps_install_failed', `执行 npm ci 失败${detail ? `：${detail}` : ''}`);
  }
  emitResult(ctx, {}, '依赖安装完成。');
  return 0;
}

function buildTestProbeEnv(ctx: RuntimeCtx): Record<string, string | undefined> {
  if (ctx.env.TEST_DATABASE_URL !== undefined) {
    return ctx.env;
  }
  const spec = resolveTargetDatabase('test', ctx.repoRoot);
  return { ...ctx.env, TEST_DATABASE_URL: spec.databaseUrl };
}

async function handleTest(sub: string | undefined, ctx: RuntimeCtx): Promise<number> {
  if (ctx.options.allowDevDb) {
    throw new CliError(
      2,
      'test_probe_dev_db_forbidden',
      '测试探针（cli test）严格隔离于测试库 kanban_test，禁止传入 --allow-dev-db。',
    );
  }
  if (ctx.options.target !== undefined && ctx.options.target !== 'test') {
    throw new CliError(
      2,
      'test_probe_dev_db_forbidden',
      `测试探针（cli test）仅允许操作隔离测试库 kanban_test，已拒绝 --target ${ctx.options.target}。`,
    );
  }
  if (sub === 'seed') {
    const scenario = ctx.options.scenario ?? 'default';
    const handle = await runTestSeedProbe(scenario, {
      target: ctx.options.target,
      allowDevDb: ctx.options.allowDevDb,
      env: buildTestProbeEnv(ctx),
    });
    emitResult(
      ctx,
      handle,
      `已在测试库 kanban_test 初始化场景 ${handle.scenario}（projectId=${handle.projectId}，iterationId=${handle.activeIterationId}）。`,
    );
    return 0;
  }
  if (sub === 'check-invariants') {
    if (ctx.options.scenario !== undefined) {
      throw new CliError(2, 'invalid_arguments', 'test check-invariants 不接受 --scenario 参数。');
    }
    const result = await runTestInvariantsProbe({
      target: ctx.options.target,
      allowDevDb: ctx.options.allowDevDb,
      env: buildTestProbeEnv(ctx),
    });
    if (result.ok) {
      emitResult(ctx, { violations: result.violations }, '测试库 kanban_test 全局不变量检查通过（0 项违规）。');
      return 0;
    }
    const details = result.violations.map((v, idx) => `${idx + 1}. [${v.rule}] ${v.detail}`).join('\n');
    const message = `测试库 kanban_test 检测到 ${result.violations.length} 项全局不变量违规：\n${details}`;
    if (ctx.options.json) {
      ctx.out(JSON.stringify({ ok: false, code: 'invariants_violated', message, violations: result.violations }));
    } else {
      ctx.err(message);
    }
    return 1;
  }
  return unknownSub('test', sub, 'seed 或 check-invariants');
}

async function handleServer(sub: string | undefined, ctx: RuntimeCtx): Promise<number> {
  if (sub === 'start') {
    const code = await startCliServer(
      toServerOptions(ctx, resolveSingleTarget(ctx, 'server start'), { quiet: ctx.options.json }, 'server start'),
    );
    if (ctx.options.json) ctx.out(JSON.stringify({ ok: code === 0, exitCode: code }));
    return code;
  }
  if (sub === 'status') {
    const port = ctx.options.port ?? loadConfigState(ctx).resolved.port;
    const server = inspectWorkspaceServers(ctx.repoRoot, { mode: ctx.options.mode ?? 'all', port });
    const lines = [formatWorkspaceServerStatusLine(server)];
    if (server.portConflict) {
      lines.push(
        `端口冲突：端口 ${server.portConflict.port} 已被外部进程占用（${server.portConflict.pid ? `PID ${server.portConflict.pid}, ` : ''}${server.portConflict.command}）`,
      );
    }
    emitResult(ctx, { server }, lines.join('\n'));
    return 0;
  }
  if (sub === 'stop') {
    const result = await stopWorkspaceServers(ctx.repoRoot, {
      mode: ctx.options.mode ?? 'all',
      port: ctx.options.port,
    });
    if (result.remaining.length > 0) {
      throw new CliError(
        1,
        'server_stop_failed',
        `以下工作区服务未能停止：${result.remaining.map(formatServerInstanceSummary).join('；')}`,
      );
    }
    const text =
      result.stopped.length > 0
        ? `已停止工作区服务：${result.stopped.map(formatServerInstanceSummary).join('；')}${result.cleanedStaleLock ? '（已清理 .next/dev/lock）' : ''}`
        : result.cleanedStaleLock
          ? '已清理残留的 .next/dev/lock 锁文件。'
          : '当前工作区没有运行中的服务。';
    emitResult(ctx, { ...result }, text);
    return 0;
  }
  return unknownSub('server', sub, 'start、status 或 stop');
}

/**
 * 统一 CLI 主入口，支持全量非交互 `--json` 子命令及 TTY 下自动进入 TUI 控制台。
 */
export async function runCli(argv: readonly string[], context: CliContext = {}): Promise<number> {
  const repoRoot = path.resolve(context.repoRoot ?? path.resolve(import.meta.dirname, '..'));
  const env = context.env ?? process.env;
  const isTTY = context.isTTY ?? Boolean(process.stdin.isTTY);
  const readStdinText = context.stdinText ?? (() => text(process.stdin));
  const out = context.stdout ?? ((line: string) => void process.stdout.write(`${line}\n`));
  const err = context.stderr ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const jsonMode = argv.includes('--json');

  try {
    const { positionals, options } = parseCliArgs(argv);
    if (options.help) return (out(USAGE_TEXT), 0);
    const [command, subcommand, ...rest] = positionals;
    if (!command) {
      if (isTTY) return await runTui({ repoRoot, configPath: options.configPath });
      if (jsonMode) throw new CliError(2, 'missing_command', '非交互终端需要提供子命令（可执行 --help 查看用法）。');
      return (err(USAGE_TEXT), 2);
    }
    if (rest.length > 0 || (['status', 'launch'].includes(command) && subcommand)) {
      throw new CliError(2, 'invalid_arguments', `多余的位置参数：${rest[0] ?? subcommand}`);
    }

    const ctx: RuntimeCtx = { repoRoot, env, isTTY, readStdinText, out, err, options };
    if (command === 'status') return await handleStatus(ctx);
    if (command === 'config') return handleConfig(subcommand, ctx);
    if (command === 'db') return handleDb(subcommand, ctx);
    if (command === 'admin') return await handleAdmin(subcommand, ctx);
    if (command === 'test') return await handleTest(subcommand, ctx);
    if (command === 'deps')
      return subcommand === 'install' ? handleDepsInstall(ctx) : unknownSub('deps', subcommand, 'install');
    if (command === 'launch') return await handleLaunch(ctx);
    if (command === 'server') return await handleServer(subcommand, ctx);
    throw new CliError(2, 'unknown_command', `未知子命令：${command}（可执行 --help 查看用法）。`);
  } catch (error) {
    const cliError =
      error instanceof CliError
        ? error
        : new CliError(1, 'internal_error', error instanceof Error ? error.message : String(error));
    if (jsonMode) out(JSON.stringify({ ok: false, code: cliError.code, message: cliError.message }));
    else err(cliError.message);
    return cliError.exitCode;
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url;
  }
}

if (isMainModule()) process.exit(await runCli(process.argv.slice(2)));
