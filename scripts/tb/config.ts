import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  assertAllowedFlags,
  getBoolFlag,
  getStringFlag,
  requireStringFlag,
  TbError,
  type TbCommandResult,
} from '@/server/tb/types';

const FORBIDDEN_PROFILE_NAMES = new Set(['__proto__', 'prototype', 'constructor']);
const PROFILE_NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;

function assertValidProfileName(name: string): void {
  if (!name) throw new TbError('INVALID_INPUT', '参数 --profile 不能为空');
  if (FORBIDDEN_PROFILE_NAMES.has(name) || !PROFILE_NAME_RE.test(name)) {
    throw new TbError('INVALID_INPUT', `无效的档案名称 "${name}"（仅支持 1-64 位字母、数字、.、_、-）`);
  }
}

export type TbRemoteProfile = {
  url: string;
  token: string;
};

export type TbConfigFile = {
  defaultProfile?: string;
  profiles: Record<string, TbRemoteProfile>;
};

const profileSchema = z.object({
  url: z.string().trim().min(1),
  token: z.string().trim().min(1),
});

const configFileSchema = z.object({
  defaultProfile: z.string().trim().min(1).optional(),
  profiles: z.record(z.string(), profileSchema).default({}),
});

export function resolveTbConfigPath(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.TB_CONFIG?.trim();
  if (explicit) return path.resolve(explicit);
  const xdg = env.XDG_CONFIG_HOME?.trim();
  const baseDir = xdg || path.join(homedir(), '.config');
  return path.join(baseDir, 'traceboard', 'tb.json');
}

export function maskSecret(secret: string): string {
  if (secret.length <= 6) return '***';
  return `***${secret.slice(-4)}`;
}

export function loadTbConfig(env: Record<string, string | undefined> = process.env): TbConfigFile | null {
  const filePath = resolveTbConfigPath(env);
  if (!existsSync(filePath)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new TbError(
      'INVALID_INPUT',
      `配置文件 ${filePath} JSON 解析失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = configFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new TbError('INVALID_INPUT', `配置文件 ${filePath} 格式无效`);
  }
  const cleanProfiles: Record<string, TbRemoteProfile> = {};
  for (const [name, entry] of Object.entries(parsed.data.profiles)) {
    if (FORBIDDEN_PROFILE_NAMES.has(name)) continue;
    cleanProfiles[name] = entry;
  }
  return {
    ...(parsed.data.defaultProfile !== undefined ? { defaultProfile: parsed.data.defaultProfile } : {}),
    profiles: cleanProfiles,
  };
}

export function saveTbConfig(config: TbConfigFile, env: Record<string, string | undefined> = process.env): string {
  const filePath = resolveTbConfigPath(env);
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Best-effort on filesystems without POSIX chmod
  }
  const tmpPath = path.join(dir, `.tb.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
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

export function resolveProfileFromConfig(
  profileName: string | undefined,
  env: Record<string, string | undefined> = process.env,
): { name: string; profile: TbRemoteProfile; configPath: string } | null {
  const config = loadTbConfig(env);
  const configPath = resolveTbConfigPath(env);
  if (!config) {
    if (profileName) {
      throw new TbError('NOT_FOUND', `找不到远程配置文件 ${configPath}，请先执行 npm run tb -- config set`);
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

export type TbResolvedConnection = { mode: 'local' } | { mode: 'remote'; url: string; token: string };

export function resolveTbConnection(
  flags: Record<string, string | boolean>,
  env: Record<string, string | undefined> = process.env,
): TbResolvedConnection {
  const forceLocal = getBoolFlag(flags, 'local') || 'target' in flags || 'as' in flags;
  const flagUrl = getStringFlag(flags, 'url')?.trim() || undefined;
  const flagToken = getStringFlag(flags, 'token')?.trim() || undefined;
  const flagProfile = getStringFlag(flags, 'profile')?.trim() || undefined;

  if (forceLocal) {
    if (flagUrl || flagToken || flagProfile) {
      throw new TbError(
        'INVALID_INPUT',
        '远程参数（--url / --token / --profile）不能与本地参数（--local / --target / --as）混用',
      );
    }
    return { mode: 'local' };
  }

  const envUrl = env.TB_URL?.trim() || undefined;
  const envToken = env.TB_TOKEN?.trim() || undefined;
  const envProfile = env.TB_PROFILE?.trim() || undefined;

  if (flagProfile) {
    const loaded = resolveProfileFromConfig(flagProfile, env)!;
    return {
      mode: 'remote',
      url: flagUrl ?? loaded.profile.url,
      token: flagToken ?? loaded.profile.token,
    };
  }

  if (flagUrl) {
    const token = flagToken ?? envToken;
    if (!token) {
      throw new TbError('AUTH_ERROR', '远程模式需要通过 --token、环境变量 TB_TOKEN 或 config set 提供项目令牌');
    }
    return { mode: 'remote', url: flagUrl, token };
  }

  if (envProfile) {
    const loaded = resolveProfileFromConfig(envProfile, env)!;
    return {
      mode: 'remote',
      url: loaded.profile.url,
      token: flagToken ?? loaded.profile.token,
    };
  }

  if (envUrl) {
    const token = flagToken ?? envToken;
    if (!token) {
      throw new TbError('AUTH_ERROR', '远程模式需要通过 --token、环境变量 TB_TOKEN 或 config set 提供项目令牌');
    }
    return { mode: 'remote', url: envUrl, token };
  }

  const defaultLoaded = resolveProfileFromConfig(undefined, env);
  if (defaultLoaded) {
    return {
      mode: 'remote',
      url: defaultLoaded.profile.url,
      token: flagToken ?? defaultLoaded.profile.token,
    };
  }

  if (flagToken) {
    throw new TbError('INVALID_INPUT', '使用 --token 时必须同时提供 --url / --profile（或配置 TB_URL / 默认档案）');
  }

  return { mode: 'local' };
}

function normalizeRemoteUrl(flags: Record<string, string | boolean>): string {
  const rawUrl = getStringFlag(flags, 'url');
  const host = getStringFlag(flags, 'host');
  const port = getStringFlag(flags, 'port');
  const protocol = (getStringFlag(flags, 'protocol') ?? 'http').replace(/:$/, '');

  let candidate: string;
  if (rawUrl) {
    candidate = rawUrl.trim();
  } else if (host) {
    const cleanHost = host.trim();
    candidate = port ? `${protocol}://${cleanHost}:${port.trim()}` : `${protocol}://${cleanHost}`;
  } else {
    throw new TbError('INVALID_INPUT', '请提供 --url <http://ip:port> 或 --host <ip> [--port <port>]');
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new TbError('INVALID_INPUT', `无效的远程服务地址：${candidate}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new TbError('INVALID_INPUT', `远程服务地址仅支持 http:// 或 https://：${candidate}`);
  }
  return parsed.origin;
}

export function runConfigCommand(
  action: string | undefined,
  flags: Record<string, string | boolean>,
  env: Record<string, string | undefined> = process.env,
): TbCommandResult {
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
      const next: TbConfigFile = {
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
      const next: TbConfigFile = { ...existing, defaultProfile: name };
      const savedPath = saveTbConfig(next, env);
      return {
        command: 'config use',
        data: { configPath: savedPath, defaultProfile: name, url: existing.profiles[name]!.url },
        summary: `已切换默认远程档案为 ${name}（${existing.profiles[name]!.url}）`,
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
      const next: TbConfigFile = {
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
