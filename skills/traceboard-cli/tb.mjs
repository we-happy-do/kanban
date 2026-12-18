#!/usr/bin/env node

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_LOCAL_FILE_BYTES = 5 * 1024 * 1024;
const FORBIDDEN_PROFILE_NAMES = new Set(['__proto__', 'prototype', 'constructor']);
const PROFILE_NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;

function assertValidProfileName(name) {
  if (!name) throw new TbError('INVALID_INPUT', '参数 --profile 不能为空');
  if (FORBIDDEN_PROFILE_NAMES.has(name) || !PROFILE_NAME_RE.test(name)) {
    throw new TbError('INVALID_INPUT', `无效的档案名称 "${name}"（仅支持 1-64 位字母、数字、.、_、-）`);
  }
}

const USAGE_TEXT = [
  '用法：node skills/traceboard-cli/tb.mjs <resource> <action> [options]',
  '',
  '全局选项：',
  '  --json                   输出结构化 JSON（OpenCode 推荐始终开启）',
  '  --dry-run                预演模式（用于批量导入、批量更新、结转、应用模板）',
  '  --url <baseUrl>          远程服务地址（或环境变量 TB_URL）',
  '  --token <secret>         全局或项目令牌（或环境变量 TB_TOKEN），配合 --url 使用',
  '  --profile <name>         使用本地配置文件（~/.config/traceboard/tb.json）中的指定远程档案',
  '',
  '资源与子命令（仅内网远程模式；本地直连数据库请在部署机仓库内使用 npm run tb）：',
  '  config    show | set | use | remove',
  '  accounts  list',
  '  projects  list | get | create | update | archive | unarchive',
  '  items     list | get | comments list | create | update | bulk-update | move | reparent | archive | restore | import | export',
  '  links     list | create | delete',
  '  views     list | save | delete',
  '  reports   changes | analytics | workload',
  '  settings  show | iterations | statuses | members | workflow | fields | templates | tokens',
].join('\n');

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

const ALWAYS_JSON_OR_FILE_FLAGS = ['input', 'op', 'clone-options'];
const FIELDS_JSON_COMMANDS = new Set(['items create', 'items update']);
const LOCAL_ONLY_FLAGS = ['local', 'target', 'as'];

class TbError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'TbError';
    this.code = code;
    this.details = details;
  }
}

function toTbError(error) {
  if (error instanceof TbError) return error;
  if (error instanceof Error) return new TbError('INTERNAL', error.message);
  return new TbError('INTERNAL', String(error));
}

function toErrorPayload(tbError) {
  return {
    ok: false,
    error: {
      code: tbError.code,
      message: tbError.message,
      ...(tbError.details !== undefined ? { details: tbError.details } : {}),
    },
  };
}

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  const multiFlags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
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

function getStringFlag(flags, name) {
  const value = flags[name];
  if (value === undefined || value === false) return undefined;
  if (value === true) throw new TbError('INVALID_INPUT', `参数 --${name} 需要提供一个值`);
  return value;
}

function requireStringFlag(flags, name) {
  const value = getStringFlag(flags, name);
  if (value === undefined || value.trim().length === 0) {
    throw new TbError('INVALID_INPUT', `缺少必填参数 --${name}`);
  }
  return value;
}

function getBoolFlag(flags, name) {
  const value = flags[name];
  if (value === undefined || value === false) return false;
  if (value === true) return true;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  throw new TbError('INVALID_INPUT', `参数 --${name} 必须是布尔值`);
}

function assertAllowedFlags(flags, allowed) {
  const allowedSet = new Set(['json', 'url', 'token', 'profile', 'help', 'h', ...allowed]);
  for (const key of Object.keys(flags)) {
    if (!allowedSet.has(key)) {
      throw new TbError('INVALID_INPUT', `不支持的参数 --${key}`);
    }
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveTbConfigPath(env = process.env) {
  const explicit = env.TB_CONFIG?.trim();
  if (explicit) return path.resolve(explicit);
  const xdg = env.XDG_CONFIG_HOME?.trim();
  const baseDir = xdg || path.join(homedir(), '.config');
  return path.join(baseDir, 'traceboard', 'tb.json');
}

function maskSecret(secret) {
  if (secret.length <= 6) return '***';
  return `***${secret.slice(-4)}`;
}

function parseConfigSchema(raw, filePath) {
  if (!isPlainObject(raw)) {
    throw new TbError('INVALID_INPUT', `配置文件 ${filePath} 格式无效`);
  }
  let defaultProfile;
  if (raw.defaultProfile !== undefined) {
    if (typeof raw.defaultProfile !== 'string' || raw.defaultProfile.trim().length === 0) {
      throw new TbError('INVALID_INPUT', `配置文件 ${filePath} 格式无效`);
    }
    defaultProfile = raw.defaultProfile.trim();
  }
  const rawProfiles = raw.profiles === undefined ? {} : raw.profiles;
  if (!isPlainObject(rawProfiles)) {
    throw new TbError('INVALID_INPUT', `配置文件 ${filePath} 格式无效`);
  }
  const profiles = {};
  for (const [name, entry] of Object.entries(rawProfiles)) {
    if (FORBIDDEN_PROFILE_NAMES.has(name)) continue;
    if (!isPlainObject(entry)) {
      throw new TbError('INVALID_INPUT', `配置文件 ${filePath} 格式无效`);
    }
    if (typeof entry.url !== 'string' || entry.url.trim().length === 0) {
      throw new TbError('INVALID_INPUT', `配置文件 ${filePath} 格式无效`);
    }
    if (typeof entry.token !== 'string' || entry.token.trim().length === 0) {
      throw new TbError('INVALID_INPUT', `配置文件 ${filePath} 格式无效`);
    }
    profiles[name] = { url: entry.url.trim(), token: entry.token.trim() };
  }
  return {
    ...(defaultProfile !== undefined ? { defaultProfile } : {}),
    profiles,
  };
}

function loadTbConfig(env = process.env) {
  const filePath = resolveTbConfigPath(env);
  if (!existsSync(filePath)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new TbError(
      'INVALID_INPUT',
      `配置文件 ${filePath} JSON 解析失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseConfigSchema(raw, filePath);
}

function saveTbConfig(config, env = process.env) {
  const filePath = resolveTbConfigPath(env);
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Best-effort on filesystems without POSIX chmod
  }
  const tmpPath = path.join(dir, `.tb.${process.pid}.${globalThis.crypto.randomUUID()}.tmp`);
  try {
    writeFileSync(tmpPath, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try {
      chmodSync(tmpPath, 0o600);
    } catch {
      // Best-effort on filesystems without POSIX chmod
    }
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
    throw error;
  }
  return filePath;
}

function resolveProfileFromConfig(profileName, env = process.env) {
  const config = loadTbConfig(env);
  const configPath = resolveTbConfigPath(env);
  if (!config) {
    if (profileName) {
      throw new TbError('NOT_FOUND', `找不到远程配置文件 ${configPath}，请先执行 config set`);
    }
    return null;
  }
  const targetName = profileName ?? config.defaultProfile;
  if (!targetName) return null;
  const profile = Object.hasOwn(config.profiles, targetName) ? config.profiles[targetName] : undefined;
  if (!profile) {
    throw new TbError('NOT_FOUND', `配置 ${configPath} 中找不到档案 "${targetName}"`, {
      availableProfiles: Object.keys(config.profiles),
    });
  }
  return { name: targetName, profile, configPath };
}

function normalizeRemoteUrl(flags) {
  const rawUrl = getStringFlag(flags, 'url');
  const host = getStringFlag(flags, 'host');
  const port = getStringFlag(flags, 'port');
  const protocol = (getStringFlag(flags, 'protocol') ?? 'http').replace(/:$/, '');

  let candidate;
  if (rawUrl) {
    candidate = rawUrl.trim();
  } else if (host) {
    const cleanHost = host.trim();
    candidate = port ? `${protocol}://${cleanHost}:${port.trim()}` : `${protocol}://${cleanHost}`;
  } else {
    throw new TbError('INVALID_INPUT', '请提供 --url <http://ip:port> 或 --host <ip> [--port <port>]');
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new TbError('INVALID_INPUT', `无效的远程服务地址：${candidate}`);
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.origin === 'null') {
    throw new TbError('INVALID_INPUT', `远程服务地址仅支持 http:// 或 https://：${candidate}`);
  }
  return parsed.origin;
}

function runConfigCommand(action, flags, env = process.env) {
  const configPath = resolveTbConfigPath(env);
  switch (action) {
    case 'show': {
      assertAllowedFlags(flags, ['profile']);
      const config = loadTbConfig(env);
      const profileName = getStringFlag(flags, 'profile');
      const profiles = Object.entries(config?.profiles ?? {}).map(([name, p]) => ({
        name,
        url: p.url,
        token: maskSecret(p.token),
        isDefault: config?.defaultProfile === name,
      }));
      const filtered = profileName ? profiles.filter((p) => p.name === profileName) : profiles;
      return {
        command: 'config show',
        data: {
          configPath,
          exists: config !== null,
          defaultProfile: config?.defaultProfile ?? null,
          profiles: filtered,
        },
        summary:
          filtered.length === 0
            ? `尚未配置远程连接（配置文件：${configPath}）`
            : filtered.map((p) => `${p.isDefault ? '* ' : '  '}${p.name}: ${p.url} (${p.token})`).join('\n'),
      };
    }

    case 'set': {
      assertAllowedFlags(flags, ['profile', 'url', 'host', 'port', 'protocol', 'token', 'default']);
      const name = (getStringFlag(flags, 'profile') ?? 'default').trim();
      assertValidProfileName(name);
      const url = normalizeRemoteUrl(flags);
      const token = requireStringFlag(flags, 'token').trim();
      const setDefault = getBoolFlag(flags, 'default');

      const existing = loadTbConfig(env) ?? { profiles: {} };
      const next = {
        defaultProfile: setDefault || !existing.defaultProfile ? name : existing.defaultProfile,
        profiles: {
          ...existing.profiles,
          [name]: { url, token },
        },
      };
      const savedPath = saveTbConfig(next, env);
      return {
        command: 'config set',
        data: {
          configPath: savedPath,
          profile: name,
          url,
          token: maskSecret(token),
          isDefault: next.defaultProfile === name,
        },
        summary: `已保存远程配置档案 ${name}（${url}，令牌 ${maskSecret(token)}）至 ${savedPath}`,
      };
    }

    case 'use': {
      assertAllowedFlags(flags, ['profile']);
      const name = requireStringFlag(flags, 'profile').trim();
      const existing = loadTbConfig(env);
      if (!existing || !Object.hasOwn(existing.profiles, name)) {
        throw new TbError('NOT_FOUND', `找不到远程配置档案：${name}`);
      }
      const next = { ...existing, defaultProfile: name };
      const savedPath = saveTbConfig(next, env);
      return {
        command: 'config use',
        data: { configPath: savedPath, defaultProfile: name, url: existing.profiles[name].url },
        summary: `已切换默认远程档案为 ${name}（${existing.profiles[name].url}）`,
      };
    }

    case 'remove': {
      assertAllowedFlags(flags, ['profile']);
      const name = requireStringFlag(flags, 'profile').trim();
      const existing = loadTbConfig(env);
      if (!existing || !Object.hasOwn(existing.profiles, name)) {
        throw new TbError('NOT_FOUND', `找不到远程配置档案：${name}`);
      }
      const rest = { ...existing.profiles };
      delete rest[name];
      const remainingNames = Object.keys(rest);
      const nextDefault = existing.defaultProfile === name ? remainingNames[0] : existing.defaultProfile;
      const next = {
        ...(nextDefault ? { defaultProfile: nextDefault } : {}),
        profiles: rest,
      };
      const savedPath = saveTbConfig(next, env);
      return {
        command: 'config remove',
        data: { configPath: savedPath, removed: name, defaultProfile: nextDefault ?? null },
        summary: `已移除远程配置档案 ${name}`,
      };
    }

    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 config 子命令：${action ?? '(空)'}（支持 show | set | use | remove）`,
      );
  }
}

function resolveRemoteConnection(flags, env = process.env) {
  const flagUrl = getStringFlag(flags, 'url')?.trim() || undefined;
  const flagToken = getStringFlag(flags, 'token')?.trim() || undefined;
  const flagProfile = getStringFlag(flags, 'profile')?.trim() || undefined;

  const envUrl = env.TB_URL?.trim() || undefined;
  const envToken = env.TB_TOKEN?.trim() || undefined;
  const envProfile = env.TB_PROFILE?.trim() || undefined;

  if (flagProfile) {
    const loaded = resolveProfileFromConfig(flagProfile, env);
    return {
      url: flagUrl ?? loaded.profile.url,
      token: flagToken ?? loaded.profile.token,
    };
  }

  if (flagUrl) {
    const token = flagToken ?? envToken;
    if (!token) {
      throw new TbError('AUTH_ERROR', '远程模式需要通过 --token、环境变量 TB_TOKEN 或 config set 提供访问令牌');
    }
    return { url: flagUrl, token };
  }

  if (envProfile) {
    const loaded = resolveProfileFromConfig(envProfile, env);
    return {
      url: loaded.profile.url,
      token: flagToken ?? loaded.profile.token,
    };
  }

  if (envUrl) {
    const token = flagToken ?? envToken;
    if (!token) {
      throw new TbError('AUTH_ERROR', '远程模式需要通过 --token、环境变量 TB_TOKEN 或 config set 提供访问令牌');
    }
    return { url: envUrl, token };
  }

  const defaultLoaded = resolveProfileFromConfig(undefined, env);
  if (defaultLoaded) {
    return {
      url: defaultLoaded.profile.url,
      token: flagToken ?? defaultLoaded.profile.token,
    };
  }

  if (flagToken) {
    throw new TbError('INVALID_INPUT', '使用 --token 时必须同时提供 --url / --profile（或配置 TB_URL / 默认档案）');
  }

  const configPath = resolveTbConfigPath(env);
  throw new TbError(
    'NOT_FOUND',
    `尚未配置远程连接（配置文件：${configPath}），请先执行 config set 设置服务地址与令牌，或通过 --url 与 --token 指定`,
  );
}

function resolveCanonicalCommandKey(positionals) {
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

function getJsonOrFileFlagsForCommand(commandKey) {
  return FIELDS_JSON_COMMANDS.has(commandKey) ? [...ALWAYS_JSON_OR_FILE_FLAGS, 'fields'] : ALWAYS_JSON_OR_FILE_FLAGS;
}

function readLocalFile(filePath) {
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

function writeLocalFile(filePath, content) {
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

async function prepareRemoteRequest(rawArgv, stdinText) {
  const outArgv = [];
  let stdinPayload;
  let outPath;
  let needsStdin = false;
  let inferredImportFormat;

  const stripFlags = new Set(['url', 'token', 'profile', 'local']);
  const fileValueFlags = new Set(['file']);
  const parsedInput = parseArgs(rawArgv);
  const commandKey = resolveCanonicalCommandKey(parsedInput.positionals);
  const hasExplicitFormat = 'format' in parsedInput.flags;
  const jsonOrFileFlags = new Set(getJsonOrFileFlagsForCommand(commandKey));

  for (let i = 0; i < rawArgv.length; i += 1) {
    const token = rawArgv[i];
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
      if (!hasInlineVal && rawArgv[i + 1] !== undefined && !rawArgv[i + 1].startsWith('--')) {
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

async function runRemoteTb(rawArgv, baseUrl, token, json, out, err, stdinText, fetchImpl) {
  const prepared = await prepareRemoteRequest(rawArgv, stdinText);
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/tb`;

  let endpointUrl;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw new TbError('INVALID_INPUT', `无效的远程服务地址：${baseUrl}`);
  }
  if (endpointUrl.protocol !== 'http:' && endpointUrl.protocol !== 'https:') {
    throw new TbError('INVALID_INPUT', `远程服务地址仅支持 http:// 或 https://：${baseUrl}`);
  }

  let response;
  let rawText;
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
    const detail =
      error instanceof Error
        ? error.cause instanceof Error
          ? `${error.message}: ${error.cause.message}`
          : error.message
        : String(error);
    throw new TbError('INTERNAL', `无法连接远程服务 ${endpointUrl.toString()}：${detail}`);
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    const snippet = rawText.trim().slice(0, 160);
    throw new TbError(
      'INTERNAL',
      `远程服务返回非 JSON 响应（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`,
    );
  }

  if (!isPlainObject(payload) || typeof payload.ok !== 'boolean') {
    throw new TbError('INTERNAL', `远程服务返回无效响应格式（HTTP ${response.status}）`);
  }

  if (!payload.ok) {
    const errObj = isPlainObject(payload.error) ? payload.error : {};
    const code = typeof errObj.code === 'string' ? errObj.code : 'INTERNAL';
    const message = typeof errObj.message === 'string' ? errObj.message : `远程请求失败（HTTP ${response.status}）`;
    const errPayload = {
      ok: false,
      error: {
        code,
        message,
        ...(errObj.details !== undefined ? { details: errObj.details } : {}),
      },
    };
    if (json) {
      out(JSON.stringify(errPayload));
    } else {
      err(`[${code}] ${message}`);
    }
    return 1;
  }

  let data = isPlainObject(payload.data) ? payload.data : {};
  let summary = typeof payload.summary === 'string' ? payload.summary : undefined;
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
    out(JSON.stringify({ ok: true, command: payload.command, dryRun: Boolean(payload.dryRun), data }));
  } else {
    out(summary ?? JSON.stringify(data, null, 2));
  }
  return 0;
}

export async function runStandaloneTb(argv, ctx = {}) {
  const out = ctx.stdout ?? ((line) => console.log(line));
  const err = ctx.stderr ?? ((line) => console.error(line));
  const stdinText = ctx.stdinText ?? (() => text(process.stdin));
  const env = ctx.env ?? process.env;
  const fetchImpl = ctx.fetchImpl ?? fetch;

  const parsed = parseArgs(argv);
  const rawJsonFlag = parsed.flags.json;
  let json = rawJsonFlag === true || rawJsonFlag === 'true' || rawJsonFlag === '1';

  try {
    json = getBoolFlag(parsed.flags, 'json');

    if (LOCAL_ONLY_FLAGS.some((flag) => flag in parsed.flags)) {
      throw new TbError(
        'INVALID_INPUT',
        '独立客户端仅支持内网远程模式，本地直连数据库请在部署机仓库内使用 `npm run tb`',
      );
    }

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

    const connection = resolveRemoteConnection(parsed.flags, env);
    return await runRemoteTb(argv, connection.url, connection.token, json, out, err, stdinText, fetchImpl);
  } catch (caught) {
    const tbError = toTbError(caught);
    if (json) {
      out(JSON.stringify(toErrorPayload(tbError)));
    } else {
      err(`[${tbError.code}] ${tbError.message}`);
    }
    return 1;
  }
}

function isDirectCliEntry(entryArg) {
  if (!entryArg) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entryArg)).href;
  } catch {
    return import.meta.url === pathToFileURL(entryArg).href;
  }
}

if (isDirectCliEntry(process.argv[1])) {
  runStandaloneTb(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
