import { DomainError, type Actor, type ErrorCode, type Id, type TokenScope } from '@/shared/contracts';

export type TbErrorCode =
  'INVALID_INPUT' | 'NOT_FOUND' | 'AMBIGUOUS' | 'CONFLICT' | 'FORBIDDEN' | 'AUTH_ERROR' | 'INTERNAL';

export class TbError extends Error {
  constructor(
    readonly code: TbErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'TbError';
  }
}

export function mapDomainError(error: DomainError): TbError {
  const codeMap: Record<ErrorCode, TbErrorCode> = {
    unauthenticated: 'AUTH_ERROR',
    not_found: 'NOT_FOUND',
    forbidden: 'FORBIDDEN',
    invalid: 'INVALID_INPUT',
    conflict: 'CONFLICT',
  };
  return new TbError(codeMap[error.code], error.message);
}

export type TbDbTarget = 'dev' | 'test';

export type TbRunContext = {
  repoRoot?: string;
  env?: Record<string, string | undefined>;
  stdinText?: () => Promise<string>;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  closeDbOnExit?: boolean;
  fetchImpl?: typeof fetch;
};

export type TbParsedArgs = {
  positionals: string[];
  flags: Record<string, string | boolean>;
  multiFlags: Record<string, string[]>;
};

export type TbRemoteContext =
  | {
      kind: 'workspace';
      tokenId: Id;
      scope: TokenScope;
      allowComments: boolean;
    }
  | {
      kind: 'project';
      tokenId: Id;
      projectId: Id;
      scope: TokenScope;
      allowComments: boolean;
    };

export type TbCommandContext = {
  actor: Extract<Actor, { kind: 'user' }>;
  actorLogin: string;
  dryRun: boolean;
  json: boolean;
  flags: Record<string, string | boolean>;
  multiFlags: Record<string, string[]>;
  stdinText: () => Promise<string>;
  baseUrl?: string;
  remote?: TbRemoteContext;
  readFile?: (filePath: string) => string;
  writeFile?: (filePath: string, content: string) => void;
};

export type TbCommandResult<T = unknown> = {
  command: string;
  dryRun?: boolean;
  data: T;
  summary?: string;
};

const BOOLEAN_FLAGS = new Set([
  'json',
  'dry-run',
  'help',
  'h',
  'archived',
  'include-archived',
  'shared',
  'allow-comments',
  'archive-source',
  'continue-on-error',
  'stdin',
  'local',
  'default',
  'open',
  'overdue',
  'include-overdue',
  'blocked',
  'unassigned',
  'unscheduled',
  'unestimated',
  'include-archived-projects',
  'only-overloaded',
]);

export function parseArgs(argv: readonly string[]): TbParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multiFlags: Record<string, string[]> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith('--')) {
      if (token === '-h') {
        flags.help = true;
      } else {
        positionals.push(token);
      }
      continue;
    }
    const raw = token.slice(2);
    if (!raw) continue;
    const eqIndex = raw.indexOf('=');
    if (eqIndex !== -1) {
      const name = raw.slice(0, eqIndex);
      const value = raw.slice(eqIndex + 1);
      flags[name] = value;
      (multiFlags[name] ??= []).push(value);
      continue;
    }
    if (BOOLEAN_FLAGS.has(raw)) {
      flags[raw] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || (next.startsWith('--') && next !== '-')) {
      flags[raw] = true;
      continue;
    }
    i += 1;
    flags[raw] = next;
    (multiFlags[raw] ??= []).push(next);
  }

  return { positionals, flags, multiFlags };
}

export function getStringFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const value = flags[name];
  if (value === undefined || value === false) return undefined;
  if (value === true) throw new TbError('INVALID_INPUT', `参数 --${name} 需要提供一个值`);
  return value;
}

export function requireStringFlag(flags: Record<string, string | boolean>, name: string): string {
  const value = getStringFlag(flags, name);
  if (value === undefined || value.trim().length === 0) {
    throw new TbError('INVALID_INPUT', `缺少必填参数 --${name}`);
  }
  return value;
}

export function getBoolFlag(flags: Record<string, string | boolean>, name: string): boolean {
  const value = flags[name];
  if (value === undefined || value === false) return false;
  if (value === true) return true;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  throw new TbError('INVALID_INPUT', `参数 --${name} 必须是布尔值`);
}

export function getIntFlag(flags: Record<string, string | boolean>, name: string): number | undefined {
  const raw = getStringFlag(flags, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    throw new TbError('INVALID_INPUT', `参数 --${name} 必须是整数`);
  }
  return parsed;
}

export function assertAllowedFlags(flags: Record<string, string | boolean>, allowed: readonly string[]): void {
  const allowedSet = new Set(['json', 'as', 'target', 'url', 'token', 'profile', 'local', 'help', 'h', ...allowed]);
  for (const key of Object.keys(flags)) {
    if (!allowedSet.has(key)) {
      throw new TbError('INVALID_INPUT', `不支持的参数 --${key}`);
    }
  }
}

export async function readTextInput(source: string, ctx: TbCommandContext): Promise<string> {
  if (source === '-') {
    return ctx.stdinText();
  }
  if (!ctx.readFile) {
    throw new TbError('INVALID_INPUT', '远程模式不支持直接读取服务端本地文件，请通过 stdin 或本地 CLI --file 传入');
  }
  return ctx.readFile(source);
}

export async function readJsonInput<T = unknown>(source: string, ctx: TbCommandContext): Promise<T> {
  const trimmed = source.trim();
  let rawText: string;
  if (trimmed === '-') {
    rawText = await ctx.stdinText();
  } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    rawText = trimmed;
  } else {
    rawText = await readTextInput(source, ctx);
  }
  try {
    return JSON.parse(rawText) as T;
  } catch (error) {
    throw new TbError('INVALID_INPUT', `JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
