import { Client, type QueryResult, type QueryResultRow } from 'pg';
import { checkDatabaseInvariants, type InvariantViolation } from '../../tests/support/db-invariants';
import {
  isSeedScenarioName,
  seedScenario,
  type SeededScenarioHandle,
  type SeedScenarioName,
} from '../../tests/support/seed-scenarios';
import { testDatabaseUrl, withTestDatabase } from '../../tests/support/setup-db';
import { CliError, type DbTargetSelector } from './types';

export type TestProbeOptions = {
  target?: DbTargetSelector;
  allowDevDb?: boolean;
  env?: Record<string, string | undefined>;
};

const TEST_ADVISORY_LOCK_ID = 821445;

/**
 * 在执行层硬拦截任何试图将 `cli test` 指向持久化业务库或跳过隔离守卫的参数。
 */
export function assertTestProbeIsolation(options: TestProbeOptions = {}): void {
  if (options.allowDevDb) {
    throw new CliError(
      2,
      'test_probe_dev_db_forbidden',
      '测试探针（cli test）严格隔离于测试库 kanban_test，禁止传入 --allow-dev-db 触碰业务库。',
    );
  }
  if (options.target !== undefined && options.target !== 'test') {
    throw new CliError(
      2,
      'test_probe_dev_db_forbidden',
      `测试探针（cli test）仅允许操作隔离测试库 kanban_test，已拒绝 --target ${options.target}。`,
    );
  }
}

async function withEnvOverrides<T>(
  envOverrides: Record<string, string | undefined> | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (!envOverrides || envOverrides === process.env) {
    return run();
  }
  const prevTestUrl = process.env.TEST_DATABASE_URL;
  const prevDbUrl = process.env.DATABASE_URL;

  if (envOverrides.TEST_DATABASE_URL === undefined) delete process.env.TEST_DATABASE_URL;
  else process.env.TEST_DATABASE_URL = envOverrides.TEST_DATABASE_URL;

  if (envOverrides.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = envOverrides.DATABASE_URL;

  try {
    return await run();
  } finally {
    if (prevTestUrl === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = prevTestUrl;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  }
}

const TEST_DB_URL_ERROR_MESSAGES: Record<string, string> = {
  'TEST_DATABASE_URL is required':
    '缺少 TEST_DATABASE_URL 环境变量，无法连接隔离测试库 kanban_test（请配置指向本地 127.0.0.1:55433/kanban_test）。',
  'TEST_DATABASE_URL must target the dedicated local kanban_test database and role':
    'TEST_DATABASE_URL 未通过隔离校验：必须指向本地（127.0.0.1 / localhost / [::1]）的 kanban_test 数据库与 kanban_test 角色，且不得附带额外查询参数。',
  'DATABASE_URL and TEST_DATABASE_URL must use distinct database names':
    '安全隔离校验失败：DATABASE_URL 与 TEST_DATABASE_URL 禁止指向同名数据库（kanban_test），请保持业务库与测试库严格分离。',
};

function isParseableUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function translateTestDatabaseUrlError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message in TEST_DB_URL_ERROR_MESSAGES) {
    return TEST_DB_URL_ERROR_MESSAGES[message];
  }
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === 'ERR_INVALID_URL' || /invalid url/i.test(message)) {
    if (!isParseableUrl(process.env.TEST_DATABASE_URL)) {
      return 'TEST_DATABASE_URL 格式不合法：请提供有效的本地 kanban_test PostgreSQL 连接串。';
    }
    return '安全隔离校验失败：当前环境中的 DATABASE_URL 格式不合法，无法比对业务库与测试库边界。';
  }
  return `测试库环境变量 TEST_DATABASE_URL 隔离校验失败：${message}`;
}

function resolveValidatedTestDatabaseUrl(): string {
  try {
    return testDatabaseUrl();
  } catch (error) {
    throw new CliError(2, 'invalid_test_database_url', translateTestDatabaseUrlError(error));
  }
}

/**
 * 在强制隔离的 `kanban_test` 测试库（校验 `TEST_DATABASE_URL` + `pg_advisory_lock(821445)`）中重置迁移并写入指定造数场景。
 */
export async function runTestSeedProbe(
  scenario: SeedScenarioName,
  options: TestProbeOptions = {},
): Promise<SeededScenarioHandle> {
  assertTestProbeIsolation(options);
  if (!isSeedScenarioName(scenario)) {
    throw new CliError(
      2,
      'invalid_arguments',
      `无效的造数场景：${String(scenario)}，仅支持 default / complex-workspace / archived-project。`,
    );
  }

  return withEnvOverrides(options.env, async () => {
    resolveValidatedTestDatabaseUrl();
    try {
      const cleanup = await withTestDatabase();
      try {
        return await seedScenario(scenario);
      } finally {
        await cleanup();
      }
    } catch (error) {
      if (error instanceof CliError) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : String(error);
      if (detail === 'Not an isolated test connection') {
        throw new CliError(
          2,
          'invalid_test_database_url',
          '测试探针身份校验失败：连接必须指向 kanban_test 数据库与 kanban_test 角色。',
        );
      }
      if (detail in TEST_DB_URL_ERROR_MESSAGES) {
        throw new CliError(2, 'invalid_test_database_url', translateTestDatabaseUrlError(error));
      }
      throw new CliError(1, 'test_seed_probe_failed', `测试库场景造数执行失败：${detail}`);
    }
  });
}

function createSerializedQueryer(client: Client) {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
      const next = queue.then(() => client.query<T>(sql, params));
      queue = next.catch(() => {});
      return next;
    },
  };
}

/**
 * 在强制隔离的 `kanban_test` 测试库（校验 `TEST_DATABASE_URL` + `pg_advisory_lock(821445)`）上执行全库不变量只读体检。
 */
export async function runTestInvariantsProbe(
  options: TestProbeOptions = {},
): Promise<{ ok: boolean; violations: InvariantViolation[] }> {
  assertTestProbeIsolation(options);

  return withEnvOverrides(options.env, async () => {
    const url = resolveValidatedTestDatabaseUrl();
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 3_000 });
    client.on('error', () => {});

    try {
      await client.connect();
      const identity = (
        await client.query<{ db: string; role: string }>('select current_database() as db, current_user as role')
      ).rows[0];
      if (identity?.db !== 'kanban_test' || identity?.role !== 'kanban_test') {
        throw new CliError(
          2,
          'invalid_test_database_url',
          '测试探针身份校验失败：连接必须指向 kanban_test 数据库与 kanban_test 角色。',
        );
      }

      await client.query(`select pg_advisory_lock(${TEST_ADVISORY_LOCK_ID});`);
      const violations = await checkDatabaseInvariants(createSerializedQueryer(client));
      return {
        ok: violations.length === 0,
        violations,
      };
    } catch (error) {
      if (error instanceof CliError) {
        throw error;
      }
      if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '42P01') {
        throw new CliError(
          1,
          'test_db_not_migrated',
          '测试库 kanban_test 尚未初始化表结构，请先执行 npm run cli -- test seed 或 npm run cli -- db migrate --target test。',
        );
      }
      throw new CliError(
        1,
        'test_invariants_probe_failed',
        `测试库不变量体检执行失败：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await client.end().catch(() => {});
    }
  });
}
