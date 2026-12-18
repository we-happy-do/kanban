import { TbError, getBoolFlag, getStringFlag, type TbParsedArgs, type TbRemoteContext } from './types';

const PROJECT_READ_COMMANDS = new Set([
  'projects list',
  'projects get',
  'items list',
  'items get',
  'items export',
  'items comments list',
  'links list',
  'views list',
  'reports changes',
  'reports analytics',
  'settings show',
  'settings iterations list',
  'settings statuses list',
  'settings members list',
  'settings workflow show',
  'settings workflow templates list',
  'settings fields list',
  'settings templates list',
  'settings tokens list',
]);

const WORKSPACE_READ_COMMANDS = new Set([...PROJECT_READ_COMMANDS, 'accounts list', 'reports workload']);

const PROJECT_WRITE_COMMANDS = new Set([
  'projects update',
  'projects archive',
  'projects unarchive',
  'items create',
  'items update',
  'items bulk-update',
  'items move',
  'items reparent',
  'items archive',
  'items restore',
  'items import',
  'links create',
  'links delete',
  'views save',
  'views delete',
  'settings iterations save',
  'settings iterations archive',
  'settings iterations unarchive',
  'settings iterations rollover',
  'settings statuses save',
  'settings statuses enable',
  'settings statuses disable',
  'settings statuses set-default',
  'settings statuses reorder',
  'settings members add',
  'settings members set-role',
  'settings members remove',
  'settings workflow set-default',
  'settings workflow save-rules',
  'settings workflow templates create',
  'settings workflow templates update',
  'settings workflow templates delete',
  'settings workflow templates apply',
  'settings fields save',
  'settings fields reorder',
  'settings fields set-required-builtins',
  'settings templates set',
]);

const WORKSPACE_WRITE_COMMANDS = new Set([...PROJECT_WRITE_COMMANDS, 'projects create']);

const FORBIDDEN_REMOTE_FLAGS = ['target', 'as', 'url', 'token', 'out'] as const;
const ALWAYS_JSON_OR_FILE_FLAGS = ['input', 'op', 'clone-options'] as const;
const FIELDS_JSON_COMMANDS = new Set(['items create', 'items update']);

export function getJsonOrFileFlagsForCommand(commandKey: string): readonly string[] {
  return FIELDS_JSON_COMMANDS.has(commandKey) ? [...ALWAYS_JSON_OR_FILE_FLAGS, 'fields'] : ALWAYS_JSON_OR_FILE_FLAGS;
}

export function resolveCanonicalCommandKey(positionals: readonly string[]): string {
  const [resource, action, sub1, sub2] = positionals;
  if (!resource) return '';
  if (resource === 'settings') {
    if (action === 'show') return 'settings show';
    if (action === 'workflow' && sub1 === 'templates') {
      return `settings workflow templates ${sub2 ?? ''}`.trim();
    }
    return `settings ${action ?? ''} ${sub1 ?? ''}`.trim();
  }
  if (resource === 'items' && action === 'comments') {
    return `items comments ${sub1 ?? ''}`.trim();
  }
  return `${resource} ${action ?? ''}`.trim();
}

export function enforceRemotePolicy(parsed: TbParsedArgs, remote: TbRemoteContext): void {
  for (const key of FORBIDDEN_REMOTE_FLAGS) {
    if (key in parsed.flags) {
      throw new TbError('INVALID_INPUT', `远程模式不支持参数 --${key}`);
    }
  }

  const commandKey = resolveCanonicalCommandKey(parsed.positionals);
  if (!commandKey) {
    throw new TbError('INVALID_INPUT', '缺少待执行的命令');
  }

  const fileFlag = getStringFlag(parsed.flags, 'file');
  if (fileFlag !== undefined && fileFlag !== '-') {
    throw new TbError('INVALID_INPUT', '远程服务端禁止读取本地路径 --file，请通过 stdin 或客户端 CLI 传入');
  }

  for (const jsonFlag of getJsonOrFileFlagsForCommand(commandKey)) {
    const val = getStringFlag(parsed.flags, jsonFlag);
    if (val !== undefined) {
      const trimmed = val.trim();
      if (trimmed !== '-' && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
        throw new TbError('INVALID_INPUT', `远程服务端禁止通过 --${jsonFlag} 读取本地文件，请传入内联 JSON 或 '-'`);
      }
    }
  }

  const readCommands = remote.kind === 'workspace' ? WORKSPACE_READ_COMMANDS : PROJECT_READ_COMMANDS;
  if (readCommands.has(commandKey)) {
    return;
  }

  const writeCommands = remote.kind === 'workspace' ? WORKSPACE_WRITE_COMMANDS : PROJECT_WRITE_COMMANDS;
  if (writeCommands.has(commandKey)) {
    if (remote.scope !== 'read_write') {
      throw new TbError('FORBIDDEN', `当前令牌为仅读权限（read_only），不允许执行写命令：${commandKey}`);
    }
    if (
      remote.kind === 'project' &&
      commandKey === 'settings workflow templates create' &&
      getBoolFlag(parsed.flags, 'shared')
    ) {
      throw new TbError('FORBIDDEN', '单项目远程令牌不支持创建工作区共享工作流模板（--shared）');
    }
    return;
  }

  const tokenLabel = remote.kind === 'workspace' ? '全局远程令牌' : '单项目远程令牌';
  throw new TbError('FORBIDDEN', `${tokenLabel}不允许执行该命令：${commandKey}`);
}
