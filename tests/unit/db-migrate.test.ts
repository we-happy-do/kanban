import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Migration, type RunnerOption } from 'node-pg-migrate';
import { createMigrationLogger, isMainModule, runDbMigrate, runDbMigrateCli } from '../../scripts/db-migrate';

describe('db-migrate 日志过滤与执行入口', () => {
  it('suppresses_only_three_digit_prefix_timestamp_errors', () => {
    const debug = vi.fn();
    const info = vi.fn();
    const warn = vi.fn();
    const error = vi.fn();
    const logger = createMigrationLogger({ debug, info, warn, error });

    logger.debug?.('SELECT 1');
    logger.error("Can't determine timestamp for 001");
    logger.error("Can't determine timestamp for 012");
    logger.error("Can't determine timestamp for 12");
    logger.error("Can't determine timestamp for 1234");
    logger.error("Can't determine timestamp for invalid");
    logger.error('Error executing: CREATE TABLE broken');
    logger.info('No migrations to run!');
    logger.warn('> Rolling back attempted migration ...');

    expect(debug).toHaveBeenCalledWith('SELECT 1');
    expect(error).toHaveBeenCalledTimes(4);
    expect(error).toHaveBeenNthCalledWith(1, "Can't determine timestamp for 12");
    expect(error).toHaveBeenNthCalledWith(2, "Can't determine timestamp for 1234");
    expect(error).toHaveBeenNthCalledWith(3, "Can't determine timestamp for invalid");
    expect(error).toHaveBeenNthCalledWith(4, 'Error executing: CREATE TABLE broken');
    expect(info).toHaveBeenCalledWith('No migrations to run!');
    expect(warn).toHaveBeenCalledWith('> Rolling back attempted migration ...');
  });

  it('filters_real_node_pg_migrate_timestamp_error_for_sequential_sql_files', () => {
    const info = vi.fn();
    const warn = vi.fn();
    const error = vi.fn();
    const logger = createMigrationLogger({ info, warn, error });
    const fakeDb = {} as ConstructorParameters<typeof Migration>[0];
    const baseOptions: RunnerOption = {
      databaseUrl: 'postgres://kanban_test:pw@127.0.0.1:55433/kanban_test',
      direction: 'up',
      dir: path.resolve('db/migrations'),
      migrationsTable: 'pgmigrations',
    };

    const sequential = new Migration(
      fakeDb,
      path.resolve('db/migrations/001_initial.sql'),
      {},
      baseOptions,
      undefined,
      logger,
    );
    const malformed = new Migration(
      fakeDb,
      path.resolve('db/migrations/bad_name.sql'),
      {},
      baseOptions,
      undefined,
      logger,
    );

    expect(sequential.timestamp).toBe(1);
    expect(malformed.timestamp).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith("Can't determine timestamp for bad");
  });

  it('rejects_missing_or_blank_database_url', async () => {
    const run = vi.fn();

    await expect(runDbMigrate({ databaseUrl: '   ', run })).rejects.toThrow(/DATABASE_URL/);
    expect(run).not.toHaveBeenCalled();
  });

  it('falls_back_to_process_env_database_url_when_option_omitted', async () => {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgres://kanban_test:pw@127.0.0.1:55433/kanban_test';
    let capturedOptions: RunnerOption | undefined;
    const run = vi.fn(async (options: RunnerOption) => {
      capturedOptions = options;
      return [];
    });

    try {
      await runDbMigrate({ run });
      expect(run).toHaveBeenCalledTimes(1);
      expect(capturedOptions).toMatchObject({
        databaseUrl: 'postgres://kanban_test:pw@127.0.0.1:55433/kanban_test',
      });
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });

  it('runs_up_migrations_in_single_transaction_with_public_schema_and_filtered_logger', async () => {
    let capturedOptions: RunnerOption | undefined;
    const run = vi.fn(async (options: RunnerOption) => {
      capturedOptions = options;
      options.logger?.error("Can't determine timestamp for 007");
      options.logger?.error('real migration failure');
      options.logger?.info('No migrations to run!');
      return [];
    });

    const info = vi.fn();
    const warn = vi.fn();
    const error = vi.fn();

    await runDbMigrate({
      databaseUrl: 'postgres://kanban_test:pw@127.0.0.1:55433/kanban_test',
      cwd: '/tmp/kanban-repo',
      loggerTarget: { info, warn, error },
      run,
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(capturedOptions).toMatchObject({
      databaseUrl: 'postgres://kanban_test:pw@127.0.0.1:55433/kanban_test',
      direction: 'up',
      dir: path.resolve('/tmp/kanban-repo', 'db/migrations'),
      schema: 'public',
      migrationsTable: 'pgmigrations',
      singleTransaction: true,
      checkOrder: true,
      verbose: false,
    });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('real migration failure');
    expect(info).toHaveBeenCalledWith('No migrations to run!');
  });

  it('recognizes_main_module_through_symlinked_entrypoint_path', () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'kanban-db-migrate-'));
    try {
      const targetScript = path.resolve('scripts/db-migrate.ts');
      const symlinkScript = path.join(tempDir, 'db-migrate-link.ts');
      symlinkSync(targetScript, symlinkScript);

      expect(isMainModule(symlinkScript, pathToFileURL(targetScript).href)).toBe(true);
      expect(isMainModule(undefined, pathToFileURL(targetScript).href)).toBe(false);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('prints_help_and_rejects_unsupported_cli_arguments_without_running_migrations', async () => {
    const migrate = vi.fn(async () => []);
    const stdout: string[] = [];
    const stderr: string[] = [];

    const helpCode = await runDbMigrateCli(['--help'], {
      migrate,
      writeStdout: (line) => stdout.push(line),
      writeStderr: (line) => stderr.push(line),
    });
    expect(helpCode).toBe(0);
    expect(migrate).not.toHaveBeenCalled();
    expect(stdout.join('\n')).toContain('npm run db:migrate');
    expect(stderr).toEqual([]);

    const badArgCode = await runDbMigrateCli(['--dry-run'], {
      migrate,
      writeStdout: (line) => stdout.push(line),
      writeStderr: (line) => stderr.push(line),
    });
    expect(badArgCode).toBe(2);
    expect(migrate).not.toHaveBeenCalled();
    expect(stderr.join('\n')).toContain('--dry-run');

    const okCode = await runDbMigrateCli([], {
      migrate,
      writeStdout: (line) => stdout.push(line),
      writeStderr: (line) => stderr.push(line),
    });
    expect(okCode).toBe(0);
    expect(migrate).toHaveBeenCalledTimes(1);
    expect(stdout).toContain('Migrations complete!');

    const failStderr: string[] = [];
    const failCode = await runDbMigrateCli([], {
      migrate: async () => {
        throw new Error('connection refused');
      },
      writeStdout: (line) => stdout.push(line),
      writeStderr: (line) => failStderr.push(line),
    });
    expect(failCode).toBe(1);
    expect(failStderr.join('\n')).toContain('connection refused');
  });
});
