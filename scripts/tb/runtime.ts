import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Actor, Id } from '@/shared/contracts';
import { configuredAppUrl } from '@/server/accounts/auth';
import { db } from '@/server/db';
import { LOCAL_ADMIN_LOGIN } from '@/server/projects/access';
import { TbError, type TbDbTarget } from '@/server/tb/types';

const DEFAULT_TEST_DATABASE_URL = 'postgresql://kanban_test:kanban_test@127.0.0.1:55433/kanban_test';

function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {};
  const result: Record<string, string> = {};
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

const FORBIDDEN_TEST_QUERY_KEYS = new Set(['host', 'hostaddr', 'port', 'dbname', 'user', 'service', 'passfile']);

function assertTestDatabaseWhitelist(urlString: string): string {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new TbError('INVALID_INPUT', `TEST_DATABASE_URL 不是合法的数据库连接串：${urlString}`);
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new TbError(
      'INVALID_INPUT',
      `--target test 仅允许 postgres/postgresql 连接串，当前协议为 ${parsed.protocol}`,
    );
  }
  const dbName = parsed.pathname.replace(/^\/+/, '');
  const isLocalHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  const port = parsed.port || '5432';
  const username = decodeURIComponent(parsed.username);
  if (!isLocalHost || port !== '55433' || dbName !== 'kanban_test' || username !== 'kanban_test') {
    throw new TbError(
      'INVALID_INPUT',
      `--target test 仅允许以 kanban_test 角色连接 127.0.0.1:55433/kanban_test，当前解析到 ${username || '(空)'}@${parsed.hostname}:${port}/${dbName}`,
    );
  }
  for (const key of parsed.searchParams.keys()) {
    if (FORBIDDEN_TEST_QUERY_KEYS.has(key.toLowerCase())) {
      throw new TbError('INVALID_INPUT', `--target test 禁止在连接串中通过查询参数覆盖连接目标：${key}`);
    }
  }
  return urlString;
}

export function resolveDatabaseUrl(
  target: TbDbTarget,
  options?: { repoRoot?: string; env?: Record<string, string | undefined> },
): string {
  const repoRoot = options?.repoRoot ?? process.cwd();
  const env = options?.env ?? process.env;

  if (target === 'test') {
    const fromEnv = env.TEST_DATABASE_URL?.trim();
    if (fromEnv) return assertTestDatabaseWhitelist(fromEnv);
    const fromDotEnv = parseDotEnvFile(path.join(repoRoot, '.env')).TEST_DATABASE_URL?.trim();
    if (fromDotEnv) return assertTestDatabaseWhitelist(fromDotEnv);
    const fromExample = parseDotEnvFile(path.join(repoRoot, '.env.example')).TEST_DATABASE_URL?.trim();
    return assertTestDatabaseWhitelist(fromExample || DEFAULT_TEST_DATABASE_URL);
  }

  const fromEnv = env.DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;
  const fromDotEnv = parseDotEnvFile(path.join(repoRoot, '.env')).DATABASE_URL?.trim();
  if (fromDotEnv) return fromDotEnv;
  const fromExample = parseDotEnvFile(path.join(repoRoot, '.env.example')).DATABASE_URL?.trim();
  if (fromExample) return fromExample;
  throw new TbError('INVALID_INPUT', '未找到 DATABASE_URL，请设置环境变量或在项目根目录配置 .env');
}

export function resolveLocalAppBaseUrl(options?: {
  repoRoot?: string;
  env?: Record<string, string | undefined>;
}): string | undefined {
  const repoRoot = options?.repoRoot ?? process.cwd();
  const env = options?.env ?? process.env;
  const dotEnv = parseDotEnvFile(path.join(repoRoot, '.env'));
  const rawUrl = env.APP_BASE_URL?.trim() || dotEnv.APP_BASE_URL?.trim();
  if (!rawUrl) return undefined;
  const allowInsecureLan = (env.ALLOW_INSECURE_LAN_HTTP ?? dotEnv.ALLOW_INSECURE_LAN_HTTP) === '1';
  const allowInsecureDev = (env.ALLOW_INSECURE_DEV_ORIGIN ?? dotEnv.ALLOW_INSECURE_DEV_ORIGIN) === '1';
  const rawEnv = env.NODE_ENV;
  const envName: 'development' | 'production' | 'test' =
    rawEnv === 'production' || rawEnv === 'test' || rawEnv === 'development'
      ? rawEnv
      : allowInsecureLan
        ? 'production'
        : 'development';
  try {
    return configuredAppUrl(rawUrl, envName, allowInsecureDev, allowInsecureLan).origin;
  } catch {
    return undefined;
  }
}

type AccountLookupRow = {
  id: Id;
  login: string;
  displayName: string;
  workspaceAdmin: boolean;
  disabledAt: Date | null;
};

export async function resolveActor(
  asLogin?: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ actor: Extract<Actor, { kind: 'user' }>; login: string; displayName: string }> {
  const explicitLogin = (asLogin ?? env.TB_ACTOR)?.trim();
  if (explicitLogin) {
    const {
      rows: [row],
    } = await db.query<AccountLookupRow>(
      `select id, login, display_name as "displayName", workspace_admin as "workspaceAdmin", disabled_at as "disabledAt"
       from accounts where lower(login) = lower($1)`,
      [explicitLogin],
    );
    if (!row) {
      throw new TbError('AUTH_ERROR', `指定的执行账号不存在：${explicitLogin}`);
    }
    if (row.disabledAt) {
      throw new TbError('AUTH_ERROR', `指定的执行账号已停用：${row.login}`);
    }
    return { actor: { kind: 'user', userId: row.id }, login: row.login, displayName: row.displayName };
  }

  const { rows } = await db.query<AccountLookupRow>(
    `select id, login, display_name as "displayName", workspace_admin as "workspaceAdmin", disabled_at as "disabledAt"
     from accounts
     where workspace_admin = true and disabled_at is null
     order by case when login = $1 then 0 else 1 end, login asc`,
    [LOCAL_ADMIN_LOGIN],
  );
  if (rows.length === 0) {
    throw new TbError('AUTH_ERROR', '未找到活跃的工作区管理员账号，请先初始化管理员或通过 --as <login> 指定账号');
  }
  const localAdmin = rows.find((row) => row.login === LOCAL_ADMIN_LOGIN);
  if (localAdmin) {
    return {
      actor: { kind: 'user', userId: localAdmin.id },
      login: localAdmin.login,
      displayName: localAdmin.displayName,
    };
  }
  if (rows.length === 1) {
    const only = rows[0]!;
    return { actor: { kind: 'user', userId: only.id }, login: only.login, displayName: only.displayName };
  }
  throw new TbError('AUTH_ERROR', '存在多个活跃工作区管理员且无默认 admin 账号，请通过 --as <login> 或 TB_ACTOR 指定', {
    candidates: rows.map((row) => ({ id: row.id, login: row.login, displayName: row.displayName })),
  });
}

export async function readTextInput(source: string, stdinText: () => Promise<string>): Promise<string> {
  if (source === '-') {
    return stdinText();
  }
  if (!existsSync(source)) {
    throw new TbError('NOT_FOUND', `找不到输入文件：${source}`);
  }
  return readFileSync(source, 'utf8');
}

export async function readJsonInput<T = unknown>(source: string, stdinText: () => Promise<string>): Promise<T> {
  const trimmed = source.trim();
  let rawText: string;
  if (trimmed === '-') {
    rawText = await stdinText();
  } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    rawText = trimmed;
  } else {
    rawText = await readTextInput(source, stdinText);
  }
  try {
    return JSON.parse(rawText) as T;
  } catch (error) {
    throw new TbError('INVALID_INPUT', `JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
