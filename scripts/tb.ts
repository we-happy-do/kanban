import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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
import { resolveActor, resolveDatabaseUrl, resolveLocalAppBaseUrl } from './tb/runtime';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_LOCAL_FILE_BYTES = 5 * 1024 * 1024;

const USAGE_TEXT = [
  '用法：npm run tb -- <resource> <action> [options]',
  '',
  '全局选项：',
  '  --json                   输出结构化 JSON（OpenCode 推荐始终开启）',
  '  --dry-run                预演模式（用于批量导入、批量更新、结转、应用模板、删除项目）',
  '  --url <baseUrl>          远程服务地址（或环境变量 TB_URL），开启内网远程 HTTP 模式',
  '  --token <secret>         全局或项目令牌（或环境变量 TB_TOKEN），配合 --url 使用',
  '  --profile <name>         使用本地配置文件（~/.config/traceboard/tb.json）中的指定远程档案',
  '  --local                  强制使用本机直连数据库模式（忽略已保存的远程配置）',
  '  --as <login>             本地模式指定执行账号（默认优先 admin 或唯一活跃工作区管理员）',
  '  --target <dev|test>      本地模式目标数据库（默认 dev；test 强绑定本地 kanban_test）',
  '',
  '资源与子命令：',
  '  config    show | set | use | remove',
  '  tokens    list | create | revoke',
  '  accounts  list | create',
  '  projects  list | get | create | update | set-admin | archive | unarchive | delete',
  '  items     list | get | comments list | create | update | bulk-update | move | reparent | archive | restore | import | export',
  '  links     list | create | delete',
  '  views     list | save | delete',
  '  reports   changes | analytics | workload',
  '  settings  show | iterations | statuses | members | workflow | fields | templates | tokens',
].join('\n');

function readLocalFile(filePath: string): string {
  if (!existsSync(filePath)) {
    throw new TbError('NOT_FOUND', `找不到输入文件：${filePath}`);
  }
  const stats = statSync(filePath);
  if (!stats.isFile()) {
    throw new TbError('INVALID_INPUT', `输入路径不是普通文件：${filePath}`);
  }
  if (stats.size > MAX_LOCAL_FILE_BYTES) {
    throw new TbError('INVALID_INPUT', `输入文件过大（上限 5 MiB）：${filePath}`);
  }
  return readFileSync(filePath, 'utf8');
}

function writeLocalFile(filePath: string, content: string): void {
  const parentDir = path.dirname(path.resolve(filePath));
  if (!existsSync(parentDir)) {
    throw new TbError('NOT_FOUND', `导出目标目录不存在：${parentDir}`);
  }
  try {
    writeFileSync(filePath, content, 'utf8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new TbError('INVALID_INPUT', `写入导出文件失败（${filePath}）：${detail}`);
  }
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
  let inferredImportFormat: 'csv' | 'json' | undefined;

  const stripFlags = new Set(['url', 'token', 'profile', 'local']);
  const fileValueFlags = new Set(['file']);
  const parsedInput = parseArgs(rawArgv);
  const commandKey = resolveCanonicalCommandKey(parsedInput.positionals);
  const hasExplicitFormat = 'format' in parsedInput.flags;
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

    if (name === 'out' && commandKey === 'items export') {
      const candidate = hasInlineVal ? inlineVal : rawArgv[i + 1];
      if (!hasInlineVal) {
        if (candidate === undefined || candidate.startsWith('--')) {
          throw new TbError('INVALID_INPUT', '参数 --out 需要提供有效的文件路径');
        }
        i += 1;
      }
      if (!candidate || candidate.trim().length === 0) {
        throw new TbError('INVALID_INPUT', '参数 --out 需要提供有效的文件路径');
      }
      outPath = candidate;
      continue;
    }

    if (fileValueFlags.has(name)) {
      const val = hasInlineVal ? inlineVal : rawArgv[i + 1];
      if (!hasInlineVal) {
        if (val === undefined || (val !== '-' && val.startsWith('--'))) {
          throw new TbError('INVALID_INPUT', '参数 --file 需要提供有效的文件路径或 -');
        }
        i += 1;
      }
      if (val === undefined || val.trim().length === 0) {
        throw new TbError('INVALID_INPUT', '参数 --file 需要提供有效的文件路径或 -');
      }
      if (val === '-') {
        needsStdin = true;
        outArgv.push('--file', '-');
      } else {
        stdinPayload = readLocalFile(val);
        outArgv.push('--file', '-');
        if (commandKey === 'items import' && !hasExplicitFormat) {
          const lowerPath = val.toLowerCase();
          if (lowerPath.endsWith('.csv')) inferredImportFormat = 'csv';
          else if (lowerPath.endsWith('.json')) inferredImportFormat = 'json';
        }
      }
      continue;
    }

    if (jsonOrFileFlags.has(name)) {
      const val = hasInlineVal ? inlineVal : rawArgv[i + 1];
      if (!hasInlineVal) {
        if (val === undefined || (val !== '-' && val.startsWith('--'))) {
          throw new TbError('INVALID_INPUT', `参数 --${name} 需要提供 JSON 字符串、文件路径或 -`);
        }
        i += 1;
      }
      if (val === undefined || val.trim().length === 0) {
        throw new TbError('INVALID_INPUT', `参数 --${name} 需要提供 JSON 字符串、文件路径或 -`);
      }
      if (val.trim() === '-') {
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

  if (inferredImportFormat) {
    outArgv.push('--format', inferredImportFormat);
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
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw new TbError('INVALID_INPUT', `无效的远程服务地址：${baseUrl}`);
  }
  if (endpointUrl.protocol !== 'http:' && endpointUrl.protocol !== 'https:') {
    throw new TbError('INVALID_INPUT', `远程服务地址仅支持 http:// 或 https://：${baseUrl}`);
  }

  let response: Response;
  let rawText: string;
  try {
    response = await fetchImpl(endpointUrl.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        argv: prepared.argv,
        ...(prepared.stdin !== undefined ? { stdin: prepared.stdin } : {}),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers?.get?.('location');
      throw new TbError(
        'INVALID_INPUT',
        `远程服务返回重定向（HTTP ${response.status}${location ? ` -> ${location}` : ''}），请直接将 --url 配置为目标服务地址`,
      );
    }
    rawText = await response.text();
  } catch (error) {
    if (error instanceof TbError) throw error;
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new TbError('INTERNAL', `请求远程服务超时（${REQUEST_TIMEOUT_MS / 1000}s）：${endpointUrl.toString()}`);
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new TbError('INTERNAL', `无法连接远程服务 ${endpointUrl.toString()}：${detail}`);
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(rawText);
  } catch {
    const snippet = rawText.trim().slice(0, 160);
    throw new TbError(
      'INTERNAL',
      `远程服务返回非 JSON 响应（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`,
    );
  }
  if (
    !parsedPayload ||
    typeof parsedPayload !== 'object' ||
    Array.isArray(parsedPayload) ||
    typeof (parsedPayload as { ok?: unknown }).ok !== 'boolean'
  ) {
    throw new TbError('INTERNAL', `远程服务返回无效响应格式（HTTP ${response.status}）`);
  }
  const payload = parsedPayload as
    | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown>; summary?: string }
    | { ok: false; error?: { code?: string; message?: string; details?: unknown } };

  if (!payload.ok) {
    const code = typeof payload.error?.code === 'string' ? payload.error.code : 'INTERNAL';
    const message =
      typeof payload.error?.message === 'string' ? payload.error.message : `远程请求失败（HTTP ${response.status}）`;
    const errPayload = {
      ok: false,
      error: {
        code,
        message,
        ...(payload.error?.details !== undefined ? { details: payload.error.details } : {}),
      },
    };
    if (json) {
      out(JSON.stringify(errPayload));
    } else {
      err(`[${code}] ${message}`);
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
  const rawJsonFlag = parsed.flags.json;
  let json = rawJsonFlag === true || rawJsonFlag === 'true' || rawJsonFlag === '1';

  try {
    json = getBoolFlag(parsed.flags, 'json');

    if (parsed.positionals.length === 0 || getBoolFlag(parsed.flags, 'help') || getBoolFlag(parsed.flags, 'h')) {
      if (json) {
        out(JSON.stringify({ ok: true, command: 'help', dryRun: false, data: { usage: USAGE_TEXT } }));
      } else {
        out(USAGE_TEXT);
      }
      return 0;
    }

    if (parsed.positionals[0] === 'config') {
      const result = runConfigCommand(parsed.positionals[1], parsed.flags, env);
      if (json) {
        out(JSON.stringify({ ok: true, command: result.command, dryRun: false, data: result.data }));
      } else {
        out(result.summary ?? JSON.stringify(result.data, null, 2));
      }
      return 0;
    }

    const connection = resolveTbConnection(parsed.flags, env);
    if (connection.mode === 'remote') {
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
    }

    const prevDatabaseUrl = process.env.DATABASE_URL;
    const pgOverrideKeys = [
      'PGHOST',
      'PGHOSTADDR',
      'PGPORT',
      'PGDATABASE',
      'PGUSER',
      'PGSERVICE',
      'PGPASSFILE',
    ] as const;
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
      const localBaseUrl = resolveLocalAppBaseUrl({ repoRoot: ctx.repoRoot, env });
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
        ...(localBaseUrl ? { baseUrl: localBaseUrl } : {}),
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
