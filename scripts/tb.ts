import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { closeDb } from '@/server/db';
import { dispatchTbCommand, toTbError } from '@/server/tb/dispatch';
import { getJsonOrFileFlagsForCommand, resolveCanonicalCommandKey } from '@/server/tb/remote-policy';
import {
  getBoolFlag,
  getStringFlag,
  parseArgs,
  TbError,
  type TbCommandContext,
  type TbDbTarget,
  type TbRunContext,
} from '@/server/tb/types';
import { resolveTbConnection, runConfigCommand } from './tb/config';
import { resolveActor, resolveDatabaseUrl } from './tb/runtime';

const USAGE_TEXT = [
  '用法：npm run tb -- <resource> <action> [options]',
  '',
  '全局选项：',
  '  --json                   输出结构化 JSON（OpenCode 推荐始终开启）',
  '  --dry-run                预演模式（用于批量导入、批量更新、结转、应用模板、删除项目）',
  '  --url <baseUrl>          远程服务地址（或环境变量 TB_URL），开启内网远程 HTTP 模式',
  '  --token <secret>         项目令牌（或环境变量 TB_TOKEN），配合 --url 使用',
  '  --profile <name>         使用本地配置文件（~/.config/traceboard/tb.json）中的指定远程档案',
  '  --local                  强制使用本机直连数据库模式（忽略已保存的远程配置）',
  '  --as <login>             本地模式指定执行账号（默认优先 admin 或唯一活跃工作区管理员）',
  '  --target <dev|test>      本地模式目标数据库（默认 dev；test 强绑定本地 kanban_test）',
  '',
  '资源与子命令：',
  '  config    show | set | use | remove',
  '  accounts  list | create',
  '  projects  list | get | create | update | set-admin | archive | unarchive | delete',
  '  items     list | get | create | update | bulk-update | move | reparent | archive | restore | import | export',
  '  links     list | create | delete',
  '  views     list | save | delete',
  '  settings  show | iterations | statuses | members | workflow | fields | templates | tokens',
].join('\n');

function readLocalFile(filePath: string): string {
  if (!existsSync(filePath)) {
    throw new TbError('NOT_FOUND', `找不到输入文件：${filePath}`);
  }
  return readFileSync(filePath, 'utf8');
}

function writeLocalFile(filePath: string, content: string): void {
  writeFileSync(filePath, content, 'utf8');
}

type PreparedRemoteRequest = {
  argv: string[];
  stdin?: string;
  outPath?: string;
};

async function prepareRemoteRequest(
  rawArgv: readonly string[],
  stdinText: () => Promise<string>,
): Promise<PreparedRemoteRequest> {
  const outArgv: string[] = [];
  let stdinPayload: string | undefined;
  let outPath: string | undefined;
  let needsStdin = false;

  const stripFlags = new Set(['url', 'token', 'profile', 'local']);
  const fileValueFlags = new Set(['file']);
  const commandKey = resolveCanonicalCommandKey(parseArgs(rawArgv).positionals);
  const jsonOrFileFlags = new Set(getJsonOrFileFlagsForCommand(commandKey));

  for (let i = 0; i < rawArgv.length; i += 1) {
    const token = rawArgv[i]!;
    if (token === '--') {
      outArgv.push(...rawArgv.slice(i));
      break;
    }
    if (!token.startsWith('--')) {
      outArgv.push(token);
      continue;
    }
    const raw = token.slice(2);
    const eqIdx = raw.indexOf('=');
    const name = eqIdx === -1 ? raw : raw.slice(0, eqIdx);
    const hasInlineVal = eqIdx !== -1;
    const inlineVal = hasInlineVal ? raw.slice(eqIdx + 1) : undefined;

    if (stripFlags.has(name)) {
      if (!hasInlineVal && rawArgv[i + 1] !== undefined && !rawArgv[i + 1]!.startsWith('--')) {
        i += 1;
      }
      continue;
    }

    if (name === 'out') {
      if (hasInlineVal) {
        outPath = inlineVal;
      } else if (rawArgv[i + 1] !== undefined) {
        outPath = rawArgv[i + 1]!;
        i += 1;
      }
      continue;
    }

    if (fileValueFlags.has(name)) {
      const val = hasInlineVal ? inlineVal! : rawArgv[i + 1];
      if (!hasInlineVal && val !== undefined) i += 1;
      if (val === '-') {
        needsStdin = true;
        outArgv.push('--file', '-');
      } else if (val !== undefined) {
        stdinPayload = readLocalFile(val);
        outArgv.push('--file', '-');
      } else {
        outArgv.push(token);
      }
      continue;
    }

    if (jsonOrFileFlags.has(name)) {
      const val = hasInlineVal ? inlineVal! : rawArgv[i + 1];
      if (!hasInlineVal && val !== undefined) i += 1;
      if (val === undefined) {
        outArgv.push(token);
      } else if (val.trim() === '-') {
        needsStdin = true;
        outArgv.push(`--${name}`, '-');
      } else if (val.trim().startsWith('{') || val.trim().startsWith('[')) {
        outArgv.push(`--${name}`, val);
      } else {
        const content = readLocalFile(val);
        outArgv.push(`--${name}`, content);
      }
      continue;
    }

    outArgv.push(token);
  }

  if (needsStdin && stdinPayload === undefined) {
    stdinPayload = await stdinText();
  }

  return {
    argv: outArgv,
    ...(stdinPayload !== undefined ? { stdin: stdinPayload } : {}),
    ...(outPath ? { outPath } : {}),
  };
}

async function runRemoteTb(
  rawArgv: readonly string[],
  baseUrl: string,
  token: string,
  json: boolean,
  out: (line: string) => void,
  err: (line: string) => void,
  stdinText: () => Promise<string>,
  fetchImpl: typeof fetch,
): Promise<number> {
  const prepared = await prepareRemoteRequest(rawArgv, stdinText);
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/tb`;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      argv: prepared.argv,
      ...(prepared.stdin !== undefined ? { stdin: prepared.stdin } : {}),
    }),
  });

  const payload = (await response.json()) as
    | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown>; summary?: string }
    | { ok: false; error: { code: string; message: string; details?: unknown } };

  if (!payload.ok) {
    if (json) {
      out(JSON.stringify(payload));
    } else {
      err(`[${payload.error.code}] ${payload.error.message}`);
    }
    return 1;
  }

  let data = payload.data;
  let summary = payload.summary;
  if (prepared.outPath && payload.command === 'items export') {
    const format = data.format;
    if (format === 'csv' && typeof data.csv === 'string') {
      writeLocalFile(prepared.outPath, data.csv);
      data = { ...data, outPath: prepared.outPath };
      summary = `已导出 CSV 到 ${prepared.outPath}`;
    } else if (format === 'json' && Array.isArray(data.items)) {
      const items = data.items;
      writeLocalFile(prepared.outPath, JSON.stringify(items, null, 2));
      data = { ...data, outPath: prepared.outPath };
      summary = `已导出 ${items.length} 条 JSON 到 ${prepared.outPath}`;
    }
  }

  if (json) {
    out(JSON.stringify({ ok: true, command: payload.command, dryRun: payload.dryRun, data }));
  } else {
    out(summary ?? JSON.stringify(data, null, 2));
  }
  return 0;
}

export async function runTb(argv: readonly string[], ctx: TbRunContext = {}): Promise<number> {
  const out = ctx.stdout ?? ((line: string) => console.log(line));
  const err = ctx.stderr ?? ((line: string) => console.error(line));
  const stdinText = ctx.stdinText ?? (() => text(process.stdin));
  const env = ctx.env ?? process.env;
  const parsed = parseArgs(argv);
  const json = getBoolFlag(parsed.flags, 'json');

  if (parsed.positionals.length === 0 || getBoolFlag(parsed.flags, 'help') || getBoolFlag(parsed.flags, 'h')) {
    if (json) {
      out(JSON.stringify({ ok: true, command: 'help', dryRun: false, data: { usage: USAGE_TEXT } }));
    } else {
      out(USAGE_TEXT);
    }
    return 0;
  }

  if (parsed.positionals[0] === 'config') {
    try {
      const result = runConfigCommand(parsed.positionals[1], parsed.flags, env);
      if (json) {
        out(JSON.stringify({ ok: true, command: result.command, dryRun: false, data: result.data }));
      } else {
        out(result.summary ?? JSON.stringify(result.data, null, 2));
      }
      return 0;
    } catch (caught) {
      const tbError = toTbError(caught);
      const payload = {
        ok: false,
        error: {
          code: tbError.code,
          message: tbError.message,
          ...(tbError.details !== undefined ? { details: tbError.details } : {}),
        },
      };
      if (json) out(JSON.stringify(payload));
      else err(`[${tbError.code}] ${tbError.message}`);
      return 1;
    }
  }

  let connection: ReturnType<typeof resolveTbConnection>;
  try {
    connection = resolveTbConnection(parsed.flags, env);
  } catch (caught) {
    const tbError = toTbError(caught);
    const payload = {
      ok: false,
      error: {
        code: tbError.code,
        message: tbError.message,
        ...(tbError.details !== undefined ? { details: tbError.details } : {}),
      },
    };
    if (json) out(JSON.stringify(payload));
    else err(`[${tbError.code}] ${tbError.message}`);
    return 1;
  }

  if (connection.mode === 'remote') {
    try {
      return await runRemoteTb(
        argv,
        connection.url,
        connection.token,
        json,
        out,
        err,
        stdinText,
        ctx.fetchImpl ?? fetch,
      );
    } catch (caught) {
      const tbError = toTbError(caught);
      const payload = {
        ok: false,
        error: {
          code: tbError.code,
          message: tbError.message,
          ...(tbError.details !== undefined ? { details: tbError.details } : {}),
        },
      };
      if (json) {
        out(JSON.stringify(payload));
      } else {
        err(`[${tbError.code}] ${tbError.message}`);
      }
      return 1;
    }
  }

  const prevDatabaseUrl = process.env.DATABASE_URL;
  const pgOverrideKeys = ['PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGSERVICE', 'PGPASSFILE'] as const;
  const savedPgEnv: Partial<Record<(typeof pgOverrideKeys)[number], string | undefined>> = {};
  let clearedPgEnv = false;
  let switchedDatabaseUrl = false;
  try {
    const rawTarget = getStringFlag(parsed.flags, 'target') ?? 'dev';
    if (rawTarget !== 'dev' && rawTarget !== 'test') {
      throw new TbError('INVALID_INPUT', `不支持的 --target 值：${rawTarget}（仅支持 dev | test）`);
    }
    const target: TbDbTarget = rawTarget;
    const dbUrl = resolveDatabaseUrl(target, { repoRoot: ctx.repoRoot, env });
    if (target === 'test') {
      for (const key of pgOverrideKeys) {
        if (key in process.env) {
          savedPgEnv[key] = process.env[key];
          delete process.env[key];
          clearedPgEnv = true;
        }
      }
    }
    if (process.env.DATABASE_URL !== dbUrl) {
      await closeDb();
      process.env.DATABASE_URL = dbUrl;
      switchedDatabaseUrl = true;
    }

    const asLogin = getStringFlag(parsed.flags, 'as');
    const resolvedActor = await resolveActor(asLogin, env);
    const cmdCtx: TbCommandContext = {
      actor: resolvedActor.actor,
      actorLogin: resolvedActor.login,
      dryRun: getBoolFlag(parsed.flags, 'dry-run'),
      json,
      flags: parsed.flags,
      multiFlags: parsed.multiFlags,
      stdinText,
      readFile: readLocalFile,
      writeFile: writeLocalFile,
    };

    const result = await dispatchTbCommand(parsed, cmdCtx);

    if (json) {
      out(
        JSON.stringify({
          ok: true,
          command: result.command,
          dryRun: result.dryRun ?? false,
          data: result.data,
        }),
      );
    } else {
      out(result.summary ?? JSON.stringify(result.data, null, 2));
    }
    return 0;
  } catch (caught) {
    const tbError = toTbError(caught);
    const payload = {
      ok: false,
      error: {
        code: tbError.code,
        message: tbError.message,
        ...(tbError.details !== undefined ? { details: tbError.details } : {}),
      },
    };
    if (json) {
      out(JSON.stringify(payload));
    } else {
      err(`[${tbError.code}] ${tbError.message}`);
    }
    return 1;
  } finally {
    if (clearedPgEnv) {
      for (const key of pgOverrideKeys) {
        if (Object.hasOwn(savedPgEnv, key)) {
          const prev = savedPgEnv[key];
          if (prev === undefined) delete process.env[key];
          else process.env[key] = prev;
        }
      }
    }
    if (switchedDatabaseUrl) {
      await closeDb();
      if (prevDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = prevDatabaseUrl;
      }
    } else if (ctx.closeDbOnExit !== false) {
      await closeDb();
    }
  }
}

const isDirectEntry = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  runTb(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
