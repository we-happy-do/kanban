import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  CliError,
  type DbMigrateResult,
  type DbStatusEntry,
  type DbTarget,
  type DbTargetSelector,
  type TargetDatabaseSpec,
} from './types';

export type { DbStatusEntry } from './types';

export type DbMutationOptions = {
  allowDevDb?: boolean;
  env?: Record<string, string | undefined>;
};

export type DbCommandOptions = DbMutationOptions & {
  quiet?: boolean;
};

type ExpectedTargetDefinition = Omit<TargetDatabaseSpec, 'databaseUrl'> & {
  envKey: 'DATABASE_URL' | 'TEST_DATABASE_URL';
};

type ComposeContainerStatus = {
  service: string;
  state: string;
  health: string;
};

const EXPECTED_TARGETS: Record<DbTarget, ExpectedTargetDefinition> = {
  dev: {
    target: 'dev',
    service: 'postgres',
    envKey: 'DATABASE_URL',
    host: '127.0.0.1',
    port: 55432,
    database: 'kanban_dev',
    user: 'kanban_dev',
    persistent: true,
  },
  test: {
    target: 'test',
    service: 'postgres-test',
    envKey: 'TEST_DATABASE_URL',
    host: '127.0.0.1',
    port: 55433,
    database: 'kanban_test',
    user: 'kanban_test',
    persistent: false,
  },
};

function isTruthyEnvFlag(value: string | undefined): boolean {
  if (value === undefined) return false;
  const normalized = value.trim().toLowerCase();
  return normalized !== '' && normalized !== '0' && normalized !== 'false';
}

/**
 * 判断传入环境变量是否处于自动化测试进程上下文。
 */
export function isTestProcessEnv(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === 'test' || isTruthyEnvFlag(env.VITEST) || isTruthyEnvFlag(env.PLAYWRIGHT_TEST);
}

/**
 * 根据显式目标与运行环境推导默认数据库目标（测试环境默认隔离测试库 test）。
 */
export function resolveDefaultDbTarget(
  explicitTarget: DbTarget | undefined,
  env: Record<string, string | undefined> = process.env,
): DbTarget {
  if (explicitTarget !== undefined) {
    return explicitTarget;
  }
  return isTestProcessEnv(env) ? 'test' : 'dev';
}

/**
 * 阻止测试环境在未显式授权 `--allow-dev-db` 时对持久化业务库执行写/启停/迁移操作。
 */
export function assertDbMutationAllowed(target: DbTarget, options: DbMutationOptions = {}): void {
  if (target === 'test') {
    return;
  }
  const env = options.env ?? process.env;
  if (isTestProcessEnv(env) && !options.allowDevDb) {
    throw new CliError(
      2,
      'dev_db_blocked_in_test',
      '检测到当前处于测试环境，已禁止操作持久化业务库 (dev: 127.0.0.1:55432/kanban_dev)。请使用 --target test，或显式传入 --allow-dev-db。',
    );
  }
}

function parseEnvExampleFile(envExamplePath: string): Map<string, string> {
  let content: string;
  try {
    content = readFileSync(envExamplePath, 'utf8');
  } catch {
    throw new CliError(
      2,
      'invalid_target_db_config',
      `无法读取 .env.example（${envExamplePath}），无法校验目标数据库连接。`,
    );
  }

  const values = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const line = trimmed.startsWith('export ') ? trimmed.slice('export '.length).trim() : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }
  return values;
}

/**
 * 仅从仓库 `.env.example` 解析并严格校验 dev/test 数据库连接串，绝不采信外部环境 `DATABASE_URL`。
 */
export function resolveTargetDatabase(target: DbTarget, repoRoot: string): TargetDatabaseSpec {
  const expected = EXPECTED_TARGETS[target];
  if (!expected) {
    throw new CliError(2, 'invalid_db_target', `无效的数据库目标: ${String(target)}，仅支持 dev 或 test。`);
  }

  const envMap = parseEnvExampleFile(path.join(repoRoot, '.env.example'));
  const rawUrl = envMap.get(expected.envKey);
  if (!rawUrl) {
    throw new CliError(
      2,
      'invalid_target_db_config',
      `.env.example 缺少 ${expected.envKey}（预期 ${expected.host}:${expected.port}/${expected.database}，用户 ${expected.user}）。`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new CliError(
      2,
      'invalid_target_db_config',
      `.env.example 中的 ${expected.envKey} 不是合法连接串（预期 ${expected.host}:${expected.port}/${expected.database}）。`,
    );
  }

  const actualDatabase = decodeURIComponent(parsed.pathname).replace(/^\//, '');
  const actualUser = decodeURIComponent(parsed.username);
  const valid =
    (parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:') &&
    parsed.hostname === expected.host &&
    parsed.port === String(expected.port) &&
    actualDatabase === expected.database &&
    actualUser === expected.user &&
    parsed.search === '' &&
    parsed.hash === '';

  if (!valid) {
    throw new CliError(
      2,
      'invalid_target_db_config',
      `.env.example 中的 ${expected.envKey} 与隔离白名单不匹配：必须指向 ${expected.host}:${expected.port}/${expected.database}（用户 ${expected.user}）。`,
    );
  }

  return {
    target: expected.target,
    service: expected.service,
    databaseUrl: rawUrl,
    host: expected.host,
    port: expected.port,
    database: expected.database,
    user: expected.user,
    persistent: expected.persistent,
  };
}

function normalizeComposeRecord(record: unknown): ComposeContainerStatus | null {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const obj = record as Record<string, unknown>;
  const rawService = obj.Service ?? obj.service;
  if (typeof rawService !== 'string' || !rawService.trim()) return null;

  const rawState = obj.State ?? obj.state;
  const rawHealth = obj.Health ?? obj.health;
  return {
    service: rawService.trim(),
    state: typeof rawState === 'string' ? rawState.trim().toLowerCase() : '',
    health: typeof rawHealth === 'string' ? rawHealth.trim().toLowerCase() : '',
  };
}

/**
 * 解析 `docker compose ps --format json` 输出（兼容空输出、JSON 数组、单对象及多行 NDJSON）。
 */
export function parseComposePsJson(stdout: string): ComposeContainerStatus[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeComposeRecord).filter((entry): entry is ComposeContainerStatus => entry !== null);
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const items: ComposeContainerStatus[] = [];

  for (const line of lines) {
    try {
      const normalized = normalizeComposeRecord(JSON.parse(line));
      if (normalized) items.push(normalized);
    } catch {
      const parsedWhole = normalizeComposeRecord(JSON.parse(trimmed));
      return parsedWhole ? [parsedWhole] : [];
    }
  }
  return items;
}

function expandSelector(selector: DbTargetSelector = 'all'): DbTarget[] {
  if (selector === 'all') return ['dev', 'test'];
  if (selector === 'dev' || selector === 'test') return [selector];
  throw new CliError(2, 'invalid_db_target', `无效的数据库目标选择器: ${String(selector)}，仅支持 dev、test 或 all。`);
}

function writeQuietStreams(stdout: string | undefined, stderr: string | undefined): void {
  if (stdout) process.stderr.write(stdout);
  if (stderr) process.stderr.write(stderr);
}

function buildChildEnv(databaseUrl: string, overrides?: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { ...process.env };
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  }
  env.DATABASE_URL = databaseUrl;
  return env as NodeJS.ProcessEnv;
}

function runSubprocess(
  command: string,
  args: string[],
  options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    quiet?: boolean;
    errorCode: string;
    errorMessage: string;
  },
): void {
  const res = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: options.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });

  if (options.quiet) {
    writeQuietStreams(res.stdout, res.stderr);
  }

  if (res.error || res.status !== 0) {
    const detail = res.error?.message || res.stderr?.trim().split(/\r?\n/).at(-1) || '';
    const suffix = detail ? `：${detail}` : '';
    throw new CliError(1, options.errorCode, `${options.errorMessage}${suffix}`);
  }
}

function probeContainerPgReady(repoRoot: string, spec: TargetDatabaseSpec): boolean {
  const res = spawnSync(
    'docker',
    [
      'compose',
      '-f',
      'compose.dev.yaml',
      'exec',
      '-T',
      spec.service,
      'pg_isready',
      '-h',
      '127.0.0.1',
      '-U',
      spec.user,
      '-d',
      spec.database,
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    },
  );
  return !res.error && res.status === 0;
}

/**
 * 查询业务库 (`dev`) 与/或测试库 (`test`) 的容器运行与 `pg_isready` 就绪状态。
 */
export function dbStatus(repoRoot: string, selector: DbTargetSelector = 'all'): DbStatusEntry[] {
  const targets = expandSelector(selector);
  const specs = targets.map((target) => resolveTargetDatabase(target, repoRoot));

  const psRes = spawnSync('docker', ['compose', '-f', 'compose.dev.yaml', 'ps', '--format', 'json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (psRes.error || psRes.status !== 0) {
    const detail = psRes.error?.message || psRes.stderr?.trim().split(/\r?\n/).at(-1) || '';
    throw new CliError(1, 'docker_compose_failed', `查询 Docker Compose 数据库状态失败${detail ? `：${detail}` : ''}`);
  }

  let containers: ComposeContainerStatus[];
  try {
    containers = parseComposePsJson(psRes.stdout ?? '');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CliError(1, 'docker_compose_failed', `解析 Docker Compose 状态 JSON 失败：${detail}`);
  }

  const byService = new Map(containers.map((item) => [item.service, item]));

  return specs.map((spec) => {
    const container = byService.get(spec.service);
    const running = container?.state === 'running';
    const healthy = running ? probeContainerPgReady(repoRoot, spec) : false;

    return {
      target: spec.target,
      service: spec.service,
      host: spec.host,
      port: spec.port,
      database: spec.database,
      user: spec.user,
      persistent: spec.persistent,
      running,
      healthy,
      state: container?.state || 'stopped',
    };
  });
}

/**
 * 启动指定目标数据库并等待健康检查就绪。
 */
export function dbStart(repoRoot: string, target: DbTarget, options: DbCommandOptions = {}): DbStatusEntry {
  assertDbMutationAllowed(target, options);
  const spec = resolveTargetDatabase(target, repoRoot);

  runSubprocess(
    'docker',
    ['compose', '-f', 'compose.dev.yaml', 'up', '-d', '--wait', '--wait-timeout', '60', spec.service],
    {
      cwd: repoRoot,
      quiet: options.quiet,
      errorCode: 'docker_compose_failed',
      errorMessage: `启动数据库服务 ${spec.service}（${spec.host}:${spec.port}/${spec.database}）失败`,
    },
  );

  return dbStatus(repoRoot, target)[0];
}

/**
 * 停止指定目标数据库容器（绝不执行 down -v 或删除持久化卷）。
 */
export function dbStop(repoRoot: string, selector: DbTargetSelector, options: DbCommandOptions = {}): DbStatusEntry[] {
  const targets = expandSelector(selector);
  for (const target of targets) {
    assertDbMutationAllowed(target, options);
  }
  const specs = targets.map((target) => resolveTargetDatabase(target, repoRoot));

  runSubprocess('docker', ['compose', '-f', 'compose.dev.yaml', 'stop', ...specs.map((s) => s.service)], {
    cwd: repoRoot,
    quiet: options.quiet,
    errorCode: 'docker_compose_failed',
    errorMessage: `停止数据库服务 ${specs.map((s) => s.service).join('、')} 失败`,
  });

  return dbStatus(repoRoot, selector);
}

/**
 * 仅对目标数据库执行 `npm run db:migrate`（精确覆盖子进程 `DATABASE_URL`）。
 */
export function dbMigrate(repoRoot: string, target: DbTarget, options: DbCommandOptions = {}): DbMigrateResult {
  assertDbMutationAllowed(target, options);
  const spec = resolveTargetDatabase(target, repoRoot);

  runSubprocess('npm', ['run', 'db:migrate'], {
    cwd: repoRoot,
    env: buildChildEnv(spec.databaseUrl, options.env),
    quiet: options.quiet,
    errorCode: 'db_migrate_failed',
    errorMessage: `执行数据库 ${spec.target}（${spec.host}:${spec.port}/${spec.database}）迁移失败`,
  });

  return {
    target: spec.target,
    database: spec.database,
    port: spec.port,
  };
}
