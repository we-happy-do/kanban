export type DbTarget = 'dev' | 'test';

export type DbTargetSelector = DbTarget | 'all';

export type TargetDatabaseSpec = {
  target: DbTarget;
  service: 'postgres' | 'postgres-test';
  databaseUrl: string;
  host: '127.0.0.1';
  port: 55432 | 55433;
  database: 'kanban_dev' | 'kanban_test';
  user: 'kanban_dev' | 'kanban_test';
  persistent: boolean;
};

export type DbStatusEntry = {
  target: DbTarget;
  service: 'postgres' | 'postgres-test';
  host: '127.0.0.1';
  port: 55432 | 55433;
  database: 'kanban_dev' | 'kanban_test';
  user: 'kanban_dev' | 'kanban_test';
  persistent: boolean;
  running: boolean;
  healthy: boolean;
  state: string;
};

export type DbMigrateResult = {
  target: DbTarget;
  database: string;
  port: number;
};

export type AdminStatusResult = {
  target: DbTarget;
  reachable: boolean;
  hasAccounts: boolean;
  hasDefaultAdmin: boolean;
};

export type AdminInitResult = {
  target: DbTarget;
  login: string;
  displayName: string;
};

export type AdminResetPasswordResult = {
  target: DbTarget;
  login: string;
};

/**
 * CLI 与核心运维层统一错误类型，携带确定退出码与机器可读错误码。
 */
export class CliError extends Error {
  constructor(
    readonly exitCode: 1 | 2 | 130,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CliError';
  }
}
