import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { cancel, confirm, intro, isCancel, log, note, outro, password, select, spinner, text } from '@clack/prompts';
import {
  loadServerConfigFile,
  resolveServerConfig,
  saveServerConfigFile,
  updateServerConfigPatch,
  type ResolvedServerConfig,
  type ServerConfigFile,
} from '../../src/lib/dev-config';
import { isPrivateLanOrLoopbackHost } from '../../src/server/accounts/auth';
import { adminInit, adminResetPassword, adminStatus } from './admin';
import { dbMigrate, dbStart, dbStatus, dbStop, resolveDefaultDbTarget } from './db';
import { detectLanIpv4Addresses } from './network';
import {
  formatExternalPortConflictLine,
  formatServerInstanceSummary,
  formatWorkspaceServerStatusLine,
  inspectWorkspaceServers,
} from './process';
import { hasStandaloneBuild, startCliServer } from './server';
import { handleStopServer, resolveLaunchConflicts } from './tui-server';
import type { DbStatusEntry, DbTarget } from './types';

type TuiMainAction = 'start' | 'stop_server' | 'toggle_mode' | 'network' | 'db' | 'admin' | 'deps' | 'exit';

const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '[::]']);

async function promptPasswordPair(title: string): Promise<string | null> {
  const first = await password({
    message: title,
    mask: '•',
    validate(value) {
      if (!value || value.length < 6) return '密码至少需要 6 位字符或数字';
      if (value.length > 256) return '密码长度不能超过 256 个字符';
      return undefined;
    },
  });
  if (isCancel(first)) {
    cancel('已取消管理员密码配置。');
    return null;
  }

  const second = await password({
    message: '请再次输入管理员密码以确认',
    mask: '•',
    validate(value) {
      if (value !== first) return '两次输入的密码不一致';
      return undefined;
    },
  });
  if (isCancel(second)) {
    cancel('已取消管理员密码配置。');
    return null;
  }

  return first;
}

/**
 * 交互式初始化默认工作区管理员账户 (`admin`)，密码经掩码输入后通过隔离核心层写入目标库。
 */
export async function runInteractiveAdminInit(
  repoRoot: string,
  target: DbTarget = resolveDefaultDbTarget(undefined),
): Promise<boolean> {
  const secret = await promptPasswordPair('设置管理员密码（至少 6 位，支持 6 位数字）');
  if (!secret) return false;

  const s = spinner();
  s.start('正在创建管理员账户 admin...');
  try {
    await adminInit(repoRoot, target, {
      login: 'admin',
      displayName: '本地管理员',
      password: secret,
    });
    s.stop('管理员账户 admin 已创建');
    return true;
  } catch (error) {
    s.stop('管理员账户创建失败');
    log.error(error instanceof Error ? error.message : '请检查数据库连接或确认工作区尚未初始化。');
    return false;
  }
}

/**
 * 交互式重设工作区管理员账户 (`admin`) 密码并清理旧会话。
 */
export async function runInteractiveAdminReset(
  repoRoot: string,
  target: DbTarget = resolveDefaultDbTarget(undefined),
): Promise<boolean> {
  const secret = await promptPasswordPair('输入新的管理员 (admin) 密码（至少 6 位，支持 6 位数字）');
  if (!secret) return false;

  const s = spinner();
  s.start('正在更新管理员密码并清理旧会话...');
  try {
    await adminResetPassword(repoRoot, target, {
      login: 'admin',
      password: secret,
    });
    s.stop('管理员账户 admin 密码已更新，旧会话已清理');
    return true;
  } catch (error) {
    s.stop('密码更新失败');
    log.error(error instanceof Error ? error.message : '请检查数据库连接后重试。');
    return false;
  }
}

function loadConfigSnapshot(configPath: string): {
  file: ServerConfigFile;
  resolved: ResolvedServerConfig;
  error?: string;
} {
  try {
    const raw = existsSync(configPath) ? loadServerConfigFile(configPath) : undefined;
    const resolved = resolveServerConfig({ file: raw, env: process.env });
    const file = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as ServerConfigFile) : {};
    return { file, resolved };
  } catch (error) {
    return {
      file: {},
      resolved: resolveServerConfig({ env: process.env }),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function formatDbLine(label: string, entry: DbStatusEntry | undefined, port: number): string {
  if (!entry) return `${label} (127.0.0.1:${port})：状态未知`;
  const stateLabel = entry.healthy ? '运行中（健康）' : entry.running ? '运行中（未就绪）' : '已停止';
  return `${label} (127.0.0.1:${port})：${stateLabel}`;
}

async function renderStatusPanel(repoRoot: string, configPath: string) {
  let dbEntries: DbStatusEntry[] = [];
  let dbError: string | undefined;
  try {
    dbEntries = dbStatus(repoRoot, 'all');
  } catch (error) {
    dbError = error instanceof Error ? error.message : String(error);
  }

  const devDb = dbEntries.find((entry) => entry.target === 'dev');
  const testDb = dbEntries.find((entry) => entry.target === 'test');
  let adminSummary = '需先启动业务库';
  if (devDb?.healthy) {
    const status = await adminStatus(repoRoot, 'dev');
    adminSummary = status.hasDefaultAdmin
      ? '已初始化 (admin)'
      : status.hasAccounts
        ? '已初始化（其他账户）'
        : '未初始化';
  }

  const { file, resolved, error: configError } = loadConfigSnapshot(configPath);
  const built = hasStandaloneBuild(repoRoot);
  const serverStatus = inspectWorkspaceServers(repoRoot, { port: resolved.port });
  const lines = [
    dbError ? `数据库状态获取失败：${dbError}` : formatDbLine('业务库 postgres', devDb, 55432),
    ...(dbError ? [] : [formatDbLine('测试库 postgres-test', testDb, 55433)]),
    formatWorkspaceServerStatusLine(serverStatus),
    ...(serverStatus.portConflict ? [formatExternalPortConflictLine(serverStatus.portConflict)] : []),
    `管理员账户：${adminSummary}`,
    `当前配置：mode=${resolved.mode} · 监听 ${resolved.hostname}:${resolved.port} · 访问 ${resolved.appBaseUrl}`,
    `生产构建产物：${built ? '已构建 (.next/standalone)' : '需构建'}`,
  ];
  if (configError) {
    lines.push(`配置文件异常 (${path.basename(configPath)})：${configError}`);
  }
  note(lines.join('\n'), '当前状态');
  return { file, resolved, built, serverStatus, configError };
}

async function handleLaunch(
  repoRoot: string,
  configPath: string,
  resolved: ResolvedServerConfig,
  built: boolean,
  configError?: string,
): Promise<number | null> {
  if (configError) {
    log.error(`配置文件 ${path.basename(configPath)} 异常，已中止启动：${configError}`);
    return null;
  }
  if (!(await resolveLaunchConflicts(repoRoot, resolved))) return null;
  log.step('正在启动并迁移持久化业务库 (postgres:55432)...');
  dbStart(repoRoot, 'dev');
  dbMigrate(repoRoot, 'dev');

  const admin = await adminStatus(repoRoot, 'dev');
  if (!admin.hasAccounts) {
    note('首次初始化本地业务库，将创建工作区管理员账户：admin（本地管理员）。', '首次配置');
    const created = await runInteractiveAdminInit(repoRoot, 'dev');
    if (!created) return null;
  }

  let forceBuild = false;
  if (resolved.mode === 'prod') {
    if (built) {
      const choice = await select<'direct' | 'rebuild' | 'back'>({
        message: '检测到已有生产构建产物，请选择启动方式',
        options: [
          { value: 'direct', label: '直接启动（复用已有构建）', hint: '推荐' },
          { value: 'rebuild', label: '重新构建后启动（npm run build）' },
          { value: 'back', label: '返回主菜单' },
        ],
      });
      if (isCancel(choice) || choice === 'back') return null;
      forceBuild = choice === 'rebuild';
    } else {
      log.step('当前尚无生产构建产物，将自动执行 npm run build...');
      forceBuild = true;
    }
  }

  outro(`即将启动 ${resolved.mode} 服务：${resolved.appBaseUrl}`);
  return startCliServer({
    cwd: repoRoot,
    configPath: existsSync(configPath) ? configPath : undefined,
    target: 'dev',
    build: forceBuild,
    noDb: true,
    noMigrate: true,
  });
}

async function handleToggleMode(configPath: string, file: ServerConfigFile, resolved: ResolvedServerConfig) {
  const nextMode = resolved.mode === 'dev' ? 'prod' : 'dev';
  let nextConfig = updateServerConfigPatch(file, { mode: nextMode });
  const nextResolved = resolveServerConfig({ file: nextConfig, env: process.env });
  if (nextMode === 'prod' && nextResolved.appBaseUrl.startsWith('http://')) {
    const host = new URL(nextResolved.appBaseUrl).hostname;
    if (isPrivateLanOrLoopbackHost(host)) {
      nextConfig = updateServerConfigPatch(nextConfig, { allowInsecureLanHttp: true });
    }
  }
  const saved = saveServerConfigFile(configPath, nextConfig);
  log.success(`运行模式已切换为 ${saved.mode} 并写入 ${path.basename(configPath)}。`);
}

function validatePortInput(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim() ?? '';
  if (!/^\d+$/.test(trimmed)) return '端口必须是 1-65535 之间的整数';
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 65535) return '端口必须是 1-65535 之间的整数';
  return undefined;
}

function validateLanHostInput(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || /\s/.test(trimmed)) return '请输入有效的内网 IP 或主机名';
  if (WILDCARD_HOSTS.has(trimmed.toLowerCase())) return '访问地址不能为通配地址 (0.0.0.0 / ::)';
  try {
    const hostPart = trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed;
    const parsed = new URL(`http://${hostPart}:3000`);
    if (!parsed.hostname) return '请输入有效的内网 IP 或主机名';
  } catch {
    return '请输入有效的内网 IP 或主机名';
  }
  return undefined;
}

async function handleNetworkUpdate(configPath: string, file: ServerConfigFile, resolved: ResolvedServerConfig) {
  const portInput = await text({
    message: '输入服务监听端口（1-65535）',
    defaultValue: String(resolved.port),
    placeholder: String(resolved.port),
    validate: validatePortInput,
  });
  if (isCancel(portInput)) return;
  const port = Number(portInput.trim());

  const scope = await select<'local' | 'lan'>({
    message: '选择网络访问方式',
    initialValue: WILDCARD_HOSTS.has(resolved.hostname) ? 'lan' : 'local',
    options: [
      { value: 'local', label: '仅本机访问（127.0.0.1）' },
      { value: 'lan', label: '局域网访问（0.0.0.0）' },
    ],
  });
  if (isCancel(scope)) return;

  if (scope === 'local') {
    const saved = saveServerConfigFile(configPath, updateServerConfigPatch(file, { port, lan: false }));
    log.success(`已切换为仅本机访问：http://127.0.0.1:${saved.port ?? port}`);
    return;
  }

  const detectedIps = detectLanIpv4Addresses();
  let lanIp: string | undefined;
  if (detectedIps.length > 0) {
    const chosen = await select<string>({
      message: '选择局域网访问 IP（用于生成 APP_BASE_URL 与同源白名单）',
      options: [
        ...detectedIps.map((ip) => ({ value: ip, label: ip })),
        { value: '__manual__', label: '手动输入其他内网 IP / 主机名' },
      ],
    });
    if (isCancel(chosen)) return;
    if (chosen !== '__manual__') lanIp = chosen;
  }

  if (!lanIp) {
    const manual = await text({
      message: '输入局域网访问 IP 或 .local 主机名',
      placeholder: '192.168.1.100',
      validate: validateLanHostInput,
    });
    if (isCancel(manual)) return;
    lanIp = manual.trim();
  }

  const saved = saveServerConfigFile(configPath, updateServerConfigPatch(file, { port, lan: true, lanIp }));
  log.success(`已切换为局域网访问：${saved.appBaseUrl}（监听 ${saved.hostname}:${saved.port}）`);
}

async function handleDbManagement(repoRoot: string) {
  const action = await select<'dev_start' | 'dev_stop' | 'dev_migrate' | 'test_start' | 'test_stop' | 'back'>({
    message: '数据库管理（业务库 55432 与测试库 55433 物理隔离）',
    options: [
      { value: 'dev_start', label: '启动持久化业务库 (postgres:55432)' },
      { value: 'dev_stop', label: '停止持久化业务库 (postgres:55432)' },
      { value: 'dev_migrate', label: '执行业务库迁移 (db:migrate -> 55432)' },
      { value: 'test_start', label: '启动内存测试库 (postgres-test:55433)' },
      { value: 'test_stop', label: '停止内存测试库 (postgres-test:55433)' },
      { value: 'back', label: '返回主菜单' },
    ],
  });
  if (isCancel(action) || action === 'back') return;

  if (action === 'dev_start') {
    dbStart(repoRoot, 'dev');
    log.success('业务库 postgres (55432) 已启动并就绪。');
  } else if (action === 'dev_stop') {
    dbStop(repoRoot, 'dev');
    log.success('业务库 postgres (55432) 已停止（持久化卷已保留）。');
  } else if (action === 'dev_migrate') {
    dbMigrate(repoRoot, 'dev');
    log.success('业务库迁移完成。');
  } else if (action === 'test_start') {
    dbStart(repoRoot, 'test');
    log.success('测试库 postgres-test (55433) 已启动并就绪。');
  } else if (action === 'test_stop') {
    dbStop(repoRoot, 'test');
    log.success('测试库 postgres-test (55433) 已停止。');
  }
}

async function handleAdminManagement(repoRoot: string) {
  let status = await adminStatus(repoRoot, 'dev');
  if (!status.reachable) {
    const shouldStart = await confirm({
      message: '业务库尚未就绪，是否立即启动并执行数据库迁移？',
      active: '是，启动并迁移',
      inactive: '否，返回',
      initialValue: true,
    });
    if (isCancel(shouldStart) || !shouldStart) return;
    dbStart(repoRoot, 'dev');
    dbMigrate(repoRoot, 'dev');
    status = await adminStatus(repoRoot, 'dev');
  }

  if (!status.hasAccounts) {
    note('当前业务库尚无账户，将初始化工作区管理员 admin。', '首次配置');
    await runInteractiveAdminInit(repoRoot, 'dev');
    return;
  }

  const shouldReset = await confirm({
    message: '业务库已存在管理员账户 (admin)，是否重设密码？',
    active: '是，重设密码',
    inactive: '否，返回',
    initialValue: false,
  });
  if (isCancel(shouldReset) || !shouldReset) return;
  await runInteractiveAdminReset(repoRoot, 'dev');
}

function handleDepsInstall(repoRoot: string) {
  log.step('正在执行 npm ci 安装 / 更新依赖...');
  const res = spawnSync('npm', ['ci'], { cwd: repoRoot, stdio: 'inherit' });
  if (res.error || res.status !== 0) {
    log.error('依赖安装失败（npm ci 返回非零状态）。');
    return;
  }
  log.success('依赖安装 / 更新完成。');
}

/**
 * 运行交互式 TUI 主控制台（基于 `@clack/prompts`）。
 */
export async function runTui(options: { repoRoot: string; configPath?: string }): Promise<number> {
  if (!process.stdin.isTTY) {
    process.stderr.write('交互式控制台需要在 TTY 终端中运行。\n');
    return 2;
  }

  const repoRoot = path.resolve(options.repoRoot);
  const configPath = options.configPath
    ? path.resolve(repoRoot, options.configPath)
    : path.join(repoRoot, 'config.json');

  intro(' TraceBoard · 运维控制台 ');

  while (true) {
    const { file, resolved, built, serverStatus, configError } = await renderStatusPanel(repoRoot, configPath);
    const stopOption = serverStatus.running
      ? [
          {
            value: 'stop_server' as const,
            label: '停止运行中的服务',
            hint: serverStatus.instances.map(formatServerInstanceSummary).join('；'),
          },
        ]
      : serverStatus.devLock.stale
        ? [{ value: 'stop_server' as const, label: '清理残留 .next/dev/lock 锁文件', hint: '无活跃进程' }]
        : [];
    const action = await select<TuiMainAction>({
      message: '请选择操作',
      options: [
        { value: 'start', label: `立即启动服务（${resolved.mode} · ${resolved.appBaseUrl}）`, hint: '回车直达' },
        ...stopOption,
        {
          value: 'toggle_mode',
          label: `切换运行模式（当前：${resolved.mode}）`,
          hint: resolved.mode === 'dev' ? '切换至轻量 prod' : '切换至 dev',
        },
        { value: 'network', label: '修改端口与访问方式', hint: `${resolved.hostname}:${resolved.port}` },
        { value: 'db', label: '数据库管理', hint: '业务库 55432 / 测试库 55433' },
        { value: 'admin', label: '管理员密码管理', hint: '初始化或重设 admin' },
        { value: 'deps', label: '安装 / 更新依赖（npm ci）' },
        { value: 'exit', label: '退出' },
      ],
    });

    if (isCancel(action)) {
      cancel('已取消操作。');
      return 130;
    }
    if (action === 'exit') {
      outro('已退出控制台。');
      return 0;
    }

    try {
      if (action === 'start') {
        const exitCode = await handleLaunch(repoRoot, configPath, resolved, built, configError);
        if (exitCode !== null) return exitCode;
      } else if (action === 'stop_server') {
        await handleStopServer(repoRoot, serverStatus);
      } else if (action === 'toggle_mode') {
        await handleToggleMode(configPath, file, resolved);
      } else if (action === 'network') {
        await handleNetworkUpdate(configPath, file, resolved);
      } else if (action === 'db') {
        await handleDbManagement(repoRoot);
      } else if (action === 'admin') {
        await handleAdminManagement(repoRoot);
      } else if (action === 'deps') {
        handleDepsInstall(repoRoot);
      }
    } catch (error) {
      log.error(error instanceof Error ? error.message : String(error));
    }
  }
}
