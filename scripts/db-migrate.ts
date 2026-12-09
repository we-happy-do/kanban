import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runner, type RunnerOption } from 'node-pg-migrate';

export type MigrationLogger = NonNullable<RunnerOption['logger']>;

const SEQUENTIAL_PREFIX_TIMESTAMP_WARNING = /^Can't determine timestamp for \d{3}$/;

const USAGE_TEXT = [
  '用法：',
  '  DATABASE_URL=postgres://... npm run db:migrate',
  '说明：',
  '  以单事务按序执行 db/migrations/*.sql 的向前迁移（up），目标 schema 为 public。',
  '选项：',
  '  -h, --help   显示此帮助信息',
].join('\n');

export function createMigrationLogger(target: MigrationLogger = console): MigrationLogger {
  return {
    debug: target.debug ? (msg: string) => target.debug?.(msg) : undefined,
    info: (msg: string) => target.info(msg),
    warn: (msg: string) => target.warn(msg),
    error: (msg: string) => {
      if (SEQUENTIAL_PREFIX_TIMESTAMP_WARNING.test(msg)) {
        return;
      }
      target.error(msg);
    },
  };
}

export type RunDbMigrateOptions = {
  databaseUrl?: string;
  cwd?: string;
  loggerTarget?: MigrationLogger;
  run?: typeof runner;
};

export async function runDbMigrate(options: RunDbMigrateOptions = {}) {
  const databaseUrl = (options.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  if (!databaseUrl) {
    throw new Error('The DATABASE_URL environment variable is not set.');
  }

  const run = options.run ?? runner;
  const logger = createMigrationLogger(options.loggerTarget ?? console);

  return run({
    databaseUrl,
    direction: 'up',
    dir: resolve(options.cwd ?? process.cwd(), 'db/migrations'),
    schema: 'public',
    migrationsTable: 'pgmigrations',
    singleTransaction: true,
    checkOrder: true,
    verbose: false,
    logger,
  });
}

export type RunDbMigrateCliOptions = {
  migrate?: () => Promise<unknown>;
  writeStdout?: (line: string) => void;
  writeStderr?: (line: string) => void;
};

export async function runDbMigrateCli(
  args: string[] = process.argv.slice(2),
  options: RunDbMigrateCliOptions = {},
): Promise<number> {
  const writeStdout = options.writeStdout ?? ((line: string) => console.log(line));
  const writeStderr = options.writeStderr ?? ((line: string) => console.error(line));

  if (args.length === 1 && (args[0] === '-h' || args[0] === '--help')) {
    writeStdout(USAGE_TEXT);
    return 0;
  }

  if (args.length > 0) {
    writeStderr(`不支持的迁移参数：${args.join(' ')}。请使用 --help 查看用法。`);
    return 2;
  }

  try {
    await (options.migrate ?? runDbMigrate)();
    writeStdout('Migrations complete!');
    return 0;
  } catch (error) {
    writeStderr(error instanceof Error ? error.stack || error.message : String(error));
    return 1;
  }
}

export function isMainModule(
  entry: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url,
): boolean {
  if (!entry) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === moduleUrl;
  } catch {
    return pathToFileURL(resolve(entry)).href === moduleUrl;
  }
}

if (isMainModule()) {
  process.exit(await runDbMigrateCli());
}
