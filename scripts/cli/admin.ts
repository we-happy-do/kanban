import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Client } from 'pg';
import { displayNameSchema, loginSchema, passwordSchema } from '../../src/server/accounts/passwords';
import { assertDbMutationAllowed, resolveTargetDatabase } from './db';
import {
  CliError,
  type AdminInitResult,
  type AdminResetPasswordResult,
  type AdminStatusResult,
  type DbTarget,
} from './types';

function isUndefinedTableError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '42P01';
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

function sanitizeChildStderr(error: unknown, secrets: string[]): string {
  if (typeof error !== 'object' || error === null) return '';
  const stderr = (error as { stderr?: unknown }).stderr;
  let text = typeof stderr === 'string' ? stderr : Buffer.isBuffer(stderr) ? stderr.toString('utf8') : '';
  text = text.trim();
  if (!text) return '';
  for (const secret of secrets) {
    if (secret && text.includes(secret)) {
      text = text.split(secret).join('***');
    }
  }
  return text.split(/\r?\n/).at(-1) ?? '';
}

/**
 * 查询目标数据库连通性、accounts 表是否已有账户及默认工作区管理员 `admin` 是否活跃。
 */
export async function adminStatus(repoRoot: string, target: DbTarget): Promise<AdminStatusResult> {
  const spec = resolveTargetDatabase(target, repoRoot);
  const client = new Client({ connectionString: spec.databaseUrl, connectionTimeoutMillis: 2_500 });
  client.on('error', () => {});

  try {
    await client.connect();
    const res = await client.query<{ hasAccounts: boolean; hasDefaultAdmin: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM accounts) AS "hasAccounts",
         EXISTS (
           SELECT 1
           FROM accounts
           WHERE login = 'admin' AND workspace_admin = true AND disabled_at IS NULL
         ) AS "hasDefaultAdmin"`,
    );
    const row = res.rows[0];
    return {
      target,
      reachable: true,
      hasAccounts: Boolean(row?.hasAccounts),
      hasDefaultAdmin: Boolean(row?.hasDefaultAdmin),
    };
  } catch (error) {
    if (isUndefinedTableError(error)) {
      return {
        target,
        reachable: true,
        hasAccounts: false,
        hasDefaultAdmin: false,
      };
    }
    return {
      target,
      reachable: false,
      hasAccounts: false,
      hasDefaultAdmin: false,
    };
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * 通过隔离的 `tsx scripts/bootstrap-admin.ts` 子进程初始化目标库首位工作区管理员（密码仅经 stdin 传入）。
 */
export async function adminInit(
  repoRoot: string,
  target: DbTarget,
  input: {
    login: string;
    displayName: string;
    password: string;
    allowDevDb?: boolean;
    env?: Record<string, string | undefined>;
  },
): Promise<AdminInitResult> {
  assertDbMutationAllowed(target, { allowDevDb: input.allowDevDb, env: input.env });
  const spec = resolveTargetDatabase(target, repoRoot);

  const loginResult = loginSchema.safeParse(input.login);
  if (!loginResult.success) {
    throw new CliError(2, 'invalid_admin_input', '管理员登录名不合法（需 2–120 位小写字母/数字及 . _ @ + -）。');
  }
  const displayNameResult = displayNameSchema.safeParse(input.displayName);
  if (!displayNameResult.success) {
    throw new CliError(2, 'invalid_admin_input', '管理员显示名不能为空且长度不能超过 120 个字符。');
  }
  const passwordResult = passwordSchema.safeParse(input.password);
  if (!passwordResult.success) {
    throw new CliError(2, 'invalid_admin_input', '管理员密码长度必须为 6–256 个字符。');
  }

  const tsxBin = path.join(repoRoot, 'node_modules', '.bin', 'tsx');
  const scriptPath = path.join(repoRoot, 'scripts', 'bootstrap-admin.ts');

  try {
    execFileSync(tsxBin, [scriptPath, loginResult.data, displayNameResult.data], {
      cwd: repoRoot,
      env: buildChildEnv(spec.databaseUrl, input.env),
      input: `${passwordResult.data}\n`,
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
  } catch (error) {
    const dbPassword = new URL(spec.databaseUrl).password;
    const detail = sanitizeChildStderr(error, [passwordResult.data, spec.databaseUrl, dbPassword]);
    throw new CliError(
      1,
      'admin_init_failed',
      `在 ${spec.target} 库初始化管理员 "${loginResult.data}" 失败${detail ? `：${detail}` : '（请检查数据库连接、迁移状态或是否已初始化）'}`,
    );
  }

  return {
    target: spec.target,
    login: loginResult.data,
    displayName: displayNameResult.data,
  };
}

/**
 * 通过隔离的 `tsx scripts/reset-admin-password.ts` 子进程重置目标库活跃管理员密码并清理旧会话。
 */
export async function adminResetPassword(
  repoRoot: string,
  target: DbTarget,
  input: {
    login: string;
    password: string;
    allowDevDb?: boolean;
    env?: Record<string, string | undefined>;
  },
): Promise<AdminResetPasswordResult> {
  assertDbMutationAllowed(target, { allowDevDb: input.allowDevDb, env: input.env });
  const spec = resolveTargetDatabase(target, repoRoot);

  const loginResult = loginSchema.safeParse(input.login);
  if (!loginResult.success) {
    throw new CliError(2, 'invalid_admin_input', '管理员登录名不合法（需 2–120 位小写字母/数字及 . _ @ + -）。');
  }
  const passwordResult = passwordSchema.safeParse(input.password);
  if (!passwordResult.success) {
    throw new CliError(2, 'invalid_admin_input', '管理员密码长度必须为 6–256 个字符。');
  }

  const tsxBin = path.join(repoRoot, 'node_modules', '.bin', 'tsx');
  const scriptPath = path.join(repoRoot, 'scripts', 'reset-admin-password.ts');

  try {
    execFileSync(tsxBin, [scriptPath, loginResult.data], {
      cwd: repoRoot,
      env: buildChildEnv(spec.databaseUrl, input.env),
      input: `${passwordResult.data}\n`,
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
  } catch (error) {
    const dbPassword = new URL(spec.databaseUrl).password;
    const detail = sanitizeChildStderr(error, [passwordResult.data, spec.databaseUrl, dbPassword]);
    throw new CliError(
      1,
      'admin_reset_password_failed',
      `在 ${spec.target} 库重置管理员 "${loginResult.data}" 密码失败${detail ? `：${detail}` : ''}`,
    );
  }

  return {
    target: spec.target,
    login: loginResult.data,
  };
}
