import type { ServerRunMode } from '../../src/lib/dev-config';

export type DbTarget = 'dev' | 'test';

export type DbTargetSelector = DbTarget | 'all';

export type ServerModeSelector = ServerRunMode | 'all';

export type WorkspaceServerKind = 'next-dev' | 'standalone' | 'next-start';

export type WorkspaceServerInstance = {
  mode: ServerRunMode;
  kind: WorkspaceServerKind;
  pid: number;
  childPids: number[];
  ports: number[];
  holdsDevLock: boolean;
  command: string;
};

export type DevLockStatus = {
  path: string;
  exists: boolean;
  active: boolean;
  stale: boolean;
  holderPids: number[];
};

export type ExternalPortConflict = {
  port: number;
  pid: number | null;
  command: string;
};

export type WorkspaceServerStatus = {
  running: boolean;
  instances: WorkspaceServerInstance[];
  devLock: DevLockStatus;
  portConflict: ExternalPortConflict | null;
};

export type StopWorkspaceServersResult = {
  mode: ServerModeSelector;
  stopped: WorkspaceServerInstance[];
  forcedKillPids: number[];
  remaining: WorkspaceServerInstance[];
  cleanedStaleLock: boolean;
};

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
