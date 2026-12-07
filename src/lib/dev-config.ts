import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export type ServerRunMode = 'dev' | 'prod';

export type ServerConfigFile = {
  mode?: ServerRunMode;
  hostname?: string;
  port?: number;
  appBaseUrl?: string;
  allowInsecureDevOrigin?: boolean;
  allowInsecureLanHttp?: boolean;
  allowedDevOrigins?: string[];
};

export type ResolvedServerConfig = {
  mode: ServerRunMode;
  hostname: string;
  port: number;
  appBaseUrl: string;
  allowInsecureDevOrigin: boolean;
  allowInsecureLanHttp: boolean;
  allowedDevOrigins: string[];
  hasExplicitAppBaseUrl: boolean;
};

export type ConfigSetPatch = {
  mode?: ServerRunMode;
  hostname?: string;
  port?: number;
  appBaseUrl?: string | null;
  lan?: boolean;
  lanIp?: string;
  allowInsecureDevOrigin?: boolean;
  allowInsecureLanHttp?: boolean;
  allowedDevOrigins?: string[];
};

const DEFAULT_MODE: ServerRunMode = 'dev';
const DEFAULT_HOSTNAME = '127.0.0.1';
const DEFAULT_PORT = 3000;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '[::]']);

const serverConfigFileSchema = z
  .object({
    mode: z.enum(['dev', 'prod'], { message: 'config.json 中的 mode 必须是 dev 或 prod' }).optional(),
    hostname: z.string().trim().min(1, 'config.json 中的 hostname 不能为空').optional(),
    port: z
      .number({ message: 'config.json 中的 port 必须是数字' })
      .int('config.json 中的 port 必须是整数')
      .min(1, 'config.json 中的 port 必须在 1-65535 之间')
      .max(65535, 'config.json 中的 port 必须在 1-65535 之间')
      .optional(),
    appBaseUrl: z.string().trim().min(1, 'config.json 中的 appBaseUrl 不能为空').optional(),
    allowInsecureDevOrigin: z.boolean({ message: 'config.json 中的 allowInsecureDevOrigin 必须是布尔值' }).optional(),
    allowInsecureLanHttp: z.boolean({ message: 'config.json 中的 allowInsecureLanHttp 必须是布尔值' }).optional(),
    allowedDevOrigins: z.array(z.string()).optional(),
  })
  .strict();

function parsePortNumber(raw: unknown, label: string): number {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > 65535) {
      throw new Error(`${label} 必须是 1-65535 之间的整数，收到: ${raw}`);
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`${label} 必须是 1-65535 之间的整数，收到: ${raw}`);
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      throw new Error(`${label} 必须是 1-65535 之间的整数，收到: ${raw}`);
    }
    return parsed;
  }
  throw new Error(`${label} 必须是 1-65535 之间的整数`);
}

function parseHostname(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error(`${label} 不能为空或包含空白字符`);
  }
  return trimmed;
}

function parsePureOrigin(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('?') || trimmed.includes('#')) {
    throw new Error(`${label} must be a pure origin without path, query, hash, or credentials`);
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`${label} is not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${label} must use http:// or https://`);
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${label} must be a pure origin without path, query, hash, or credentials`);
  }
  return url.origin;
}

function parseEnvBoolean(raw: string, label: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  throw new Error(`${label} 必须是 1/0 或 true/false，收到: ${raw}`);
}

function parseServerRunMode(raw: string, label: string): ServerRunMode {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'dev' || normalized === 'prod') return normalized;
  throw new Error(`${label} 必须是 dev 或 prod，收到: ${raw}`);
}

function formatOriginHost(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function deriveAppBaseUrl(hostname: string, port: number): string {
  const baseHost = WILDCARD_HOSTS.has(hostname) ? DEFAULT_HOSTNAME : hostname;
  return new URL(`http://${formatOriginHost(baseHost)}:${port}`).origin;
}

function stripUndefinedConfigKeys(config: ServerConfigFile): ServerConfigFile {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned as ServerConfigFile;
}

function normalizeAndValidateServerConfigFile(rawConfig: ServerConfigFile): ServerConfigFile {
  const parsed = serverConfigFileSchema.parse(stripUndefinedConfigKeys(rawConfig));
  const next: ServerConfigFile = { ...parsed };
  if (next.hostname !== undefined) {
    next.hostname = parseHostname(next.hostname, 'config.json 中的 hostname');
  }
  if (next.port !== undefined) {
    next.port = parsePortNumber(next.port, 'config.json 中的 port');
  }
  if (next.appBaseUrl !== undefined) {
    next.appBaseUrl = parsePureOrigin(next.appBaseUrl, 'config.json 中的 appBaseUrl');
  }
  return stripUndefinedConfigKeys(next);
}

function getOriginPort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

function extractLanFallbackHost(appBaseUrl: string | undefined): string | undefined {
  if (!appBaseUrl) return undefined;
  try {
    const host = new URL(appBaseUrl).hostname;
    if (!host || LOOPBACK_HOSTS.has(host.toLowerCase()) || WILDCARD_HOSTS.has(host.toLowerCase())) {
      return undefined;
    }
    return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  } catch {
    return undefined;
  }
}

function extractOriginHost(entry: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;

  let candidate: string;
  if (trimmed.includes('://')) {
    candidate = trimmed;
  } else if (trimmed.startsWith('[')) {
    candidate = `http://${trimmed}`;
  } else if ((trimmed.match(/:/g)?.length ?? 0) >= 2) {
    candidate = `http://[${trimmed}]`;
  } else {
    candidate = `http://${trimmed}`;
  }

  try {
    const hostname = new URL(candidate).hostname.toLowerCase();
    if (!hostname || LOOPBACK_HOSTS.has(hostname)) return null;
    return hostname;
  } catch {
    return null;
  }
}

export function deriveAllowedDevOrigins(appBaseUrl?: string, extraOrigins?: string | readonly string[]): string[] {
  const hosts = new Set<string>();
  const addEntry = (raw: string) => {
    const host = extractOriginHost(raw);
    if (host) hosts.add(host);
  };

  if (appBaseUrl) {
    addEntry(appBaseUrl);
  }

  if (typeof extraOrigins === 'string') {
    for (const part of extraOrigins.split(',')) {
      addEntry(part);
    }
  } else if (extraOrigins) {
    for (const item of extraOrigins) {
      for (const part of item.split(',')) {
        addEntry(part);
      }
    }
  }

  return Array.from(hosts);
}

export function parseCliServerArgs(argv: readonly string[]): {
  hostname?: string;
  port?: number;
  configPath?: string;
  passthrough: string[];
} {
  let hostname: string | undefined;
  let port: number | undefined;
  let configPath: string | undefined;
  const passthrough: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      passthrough.push(...argv.slice(i));
      break;
    }

    const readNextValue = (flag: string): string => {
      if (i + 1 >= argv.length) {
        throw new Error(`CLI 参数 ${flag} 缺少参数值`);
      }
      i += 1;
      return argv[i];
    };

    if (arg === '--port' || arg === '-p') {
      port = parsePortNumber(readNextValue(arg), `CLI 参数 ${arg}`);
    } else if (arg.startsWith('--port=') || arg.startsWith('-p=')) {
      const eqIdx = arg.indexOf('=');
      port = parsePortNumber(arg.slice(eqIdx + 1), `CLI 参数 ${arg.slice(0, eqIdx)}`);
    } else if (arg === '--hostname' || arg === '-H') {
      hostname = parseHostname(readNextValue(arg), `CLI 参数 ${arg}`);
    } else if (arg.startsWith('--hostname=') || arg.startsWith('-H=')) {
      const eqIdx = arg.indexOf('=');
      hostname = parseHostname(arg.slice(eqIdx + 1), `CLI 参数 ${arg.slice(0, eqIdx)}`);
    } else if (arg === '--config') {
      const value = readNextValue(arg).trim();
      if (!value) throw new Error('CLI 参数 --config 不能为空');
      configPath = value;
    } else if (arg.startsWith('--config=')) {
      const value = arg.slice('--config='.length).trim();
      if (!value) throw new Error('CLI 参数 --config 不能为空');
      configPath = value;
    } else {
      passthrough.push(arg);
    }
  }

  return {
    ...(hostname !== undefined ? { hostname } : {}),
    ...(port !== undefined ? { port } : {}),
    ...(configPath !== undefined ? { configPath } : {}),
    passthrough,
  };
}

export function loadServerConfigFile(configPath: string): unknown {
  if (!existsSync(configPath)) {
    throw new Error(`找不到服务器配置文件: ${configPath}`);
  }
  const content = readFileSync(configPath, 'utf8');
  try {
    return JSON.parse(content) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`服务器配置文件 JSON 解析失败 (${configPath}): ${reason}`);
  }
}

export function resolveServerConfig(input: {
  file?: unknown;
  env?: Record<string, string | undefined>;
  cli?: {
    hostname?: string;
    port?: number;
    mode?: ServerRunMode;
    appBaseUrl?: string;
    allowInsecureLanHttp?: boolean;
    allowInsecureDevOrigin?: boolean;
  };
}): ResolvedServerConfig {
  let parsedFile: ServerConfigFile = {};
  if (input.file !== undefined) {
    const result = serverConfigFileSchema.safeParse(input.file);
    if (!result.success) {
      const detail = result.error.issues.map((issue) => issue.message).join('; ');
      throw new Error(`无效的服务器配置: ${detail}`);
    }
    parsedFile = result.data;
  }

  const env = input.env ?? {};
  const cli = input.cli ?? {};

  const envMode =
    env.APP_MODE !== undefined && env.APP_MODE.trim() !== ''
      ? parseServerRunMode(env.APP_MODE, '环境变量 APP_MODE')
      : undefined;
  const cliMode = cli.mode !== undefined ? parseServerRunMode(cli.mode, 'CLI 参数 mode') : undefined;
  const mode = cliMode ?? envMode ?? parsedFile.mode ?? DEFAULT_MODE;

  const fileHostname =
    parsedFile.hostname !== undefined ? parseHostname(parsedFile.hostname, 'config.json 中的 hostname') : undefined;
  const envHostname =
    env.HOSTNAME !== undefined && env.HOSTNAME.trim() !== ''
      ? parseHostname(env.HOSTNAME, '环境变量 HOSTNAME')
      : undefined;
  const cliHostname = cli.hostname !== undefined ? parseHostname(cli.hostname, 'CLI 参数 hostname') : undefined;
  const hostname = cliHostname ?? envHostname ?? fileHostname ?? DEFAULT_HOSTNAME;

  const filePort =
    parsedFile.port !== undefined ? parsePortNumber(parsedFile.port, 'config.json 中的 port') : undefined;
  const envPort =
    env.PORT !== undefined && env.PORT.trim() !== '' ? parsePortNumber(env.PORT, '环境变量 PORT') : undefined;
  const cliPort = cli.port !== undefined ? parsePortNumber(cli.port, 'CLI 参数 port') : undefined;
  const port = cliPort ?? envPort ?? filePort ?? DEFAULT_PORT;

  const fileAppBaseUrl =
    parsedFile.appBaseUrl !== undefined
      ? parsePureOrigin(parsedFile.appBaseUrl, 'config.json 中的 appBaseUrl')
      : undefined;
  const envAppBaseUrl =
    env.APP_BASE_URL !== undefined && env.APP_BASE_URL.trim() !== ''
      ? parsePureOrigin(env.APP_BASE_URL, '环境变量 APP_BASE_URL')
      : undefined;
  const cliAppBaseUrl =
    cli.appBaseUrl !== undefined ? parsePureOrigin(cli.appBaseUrl, 'CLI 参数 appBaseUrl') : undefined;
  const explicitAppBaseUrl = cliAppBaseUrl ?? envAppBaseUrl ?? fileAppBaseUrl;
  const hasExplicitAppBaseUrl = explicitAppBaseUrl !== undefined;
  const appBaseUrl = explicitAppBaseUrl ?? deriveAppBaseUrl(hostname, port);

  const envAllowInsecure =
    env.ALLOW_INSECURE_DEV_ORIGIN !== undefined && env.ALLOW_INSECURE_DEV_ORIGIN.trim() !== ''
      ? parseEnvBoolean(env.ALLOW_INSECURE_DEV_ORIGIN, '环境变量 ALLOW_INSECURE_DEV_ORIGIN')
      : undefined;
  const allowInsecureDevOrigin =
    cli.allowInsecureDevOrigin ?? envAllowInsecure ?? parsedFile.allowInsecureDevOrigin ?? false;

  const envAllowInsecureLanHttp =
    env.ALLOW_INSECURE_LAN_HTTP !== undefined && env.ALLOW_INSECURE_LAN_HTTP.trim() !== ''
      ? parseEnvBoolean(env.ALLOW_INSECURE_LAN_HTTP, '环境变量 ALLOW_INSECURE_LAN_HTTP')
      : undefined;
  const allowInsecureLanHttp =
    cli.allowInsecureLanHttp ?? envAllowInsecureLanHttp ?? parsedFile.allowInsecureLanHttp ?? false;

  const extraOrigins = env.ALLOWED_DEV_ORIGINS !== undefined ? env.ALLOWED_DEV_ORIGINS : parsedFile.allowedDevOrigins;
  const allowedDevOrigins = deriveAllowedDevOrigins(appBaseUrl, extraOrigins);

  return {
    mode,
    hostname,
    port,
    appBaseUrl,
    allowInsecureDevOrigin,
    allowInsecureLanHttp,
    allowedDevOrigins,
    hasExplicitAppBaseUrl,
  };
}

export function updateServerConfigPatch(current: ServerConfigFile, patch: ConfigSetPatch): ServerConfigFile {
  const base = normalizeAndValidateServerConfigFile(current);
  const next: ServerConfigFile = { ...base };
  const prevPort = base.port ?? DEFAULT_PORT;
  const nextPort = patch.port !== undefined ? parsePortNumber(patch.port, 'port') : base.port;
  const effectivePort = nextPort ?? DEFAULT_PORT;
  if (nextPort !== undefined) {
    next.port = nextPort;
  }
  if (patch.mode !== undefined) {
    next.mode = parseServerRunMode(patch.mode, 'mode');
  }

  if (patch.lan === true) {
    const rawLanIp = patch.lanIp ?? extractLanFallbackHost(base.appBaseUrl);
    if (!rawLanIp) {
      throw new Error('开启局域网模式需要提供 lanIp');
    }
    const parsedLanIp = parseHostname(rawLanIp, 'lanIp');
    if (WILDCARD_HOSTS.has(parsedLanIp.toLowerCase())) {
      throw new Error(`lanIp 不能为通配地址: ${parsedLanIp}`);
    }
    const lanOrigin = parsePureOrigin(`http://${formatOriginHost(parsedLanIp)}:${effectivePort}`, 'lanIp');
    next.hostname = '0.0.0.0';
    next.appBaseUrl = lanOrigin;
    next.allowInsecureDevOrigin = true;
    next.allowInsecureLanHttp = true;
    next.allowedDevOrigins = deriveAllowedDevOrigins(lanOrigin);
  } else if (patch.lan === false) {
    next.hostname = DEFAULT_HOSTNAME;
    delete next.appBaseUrl;
    next.allowInsecureDevOrigin = false;
    next.allowInsecureLanHttp = true;
    next.allowedDevOrigins = [];
  } else if (patch.port !== undefined && patch.appBaseUrl === undefined && base.appBaseUrl !== undefined) {
    const prevUrl = new URL(base.appBaseUrl);
    if (getOriginPort(prevUrl) === prevPort) {
      prevUrl.port = String(effectivePort);
      next.appBaseUrl = prevUrl.origin;
    }
  }

  if (patch.hostname !== undefined) {
    next.hostname = parseHostname(patch.hostname, 'hostname');
  }
  if (patch.appBaseUrl === null) {
    delete next.appBaseUrl;
  } else if (patch.appBaseUrl !== undefined) {
    next.appBaseUrl = parsePureOrigin(patch.appBaseUrl, 'appBaseUrl');
  }
  if (patch.allowInsecureDevOrigin !== undefined) {
    next.allowInsecureDevOrigin = patch.allowInsecureDevOrigin;
  }
  if (patch.allowInsecureLanHttp !== undefined) {
    next.allowInsecureLanHttp = patch.allowInsecureLanHttp;
  }
  if (patch.allowedDevOrigins !== undefined) {
    next.allowedDevOrigins = [...patch.allowedDevOrigins];
  }

  return normalizeAndValidateServerConfigFile(next);
}

export function saveServerConfigFile(configPath: string, nextConfig: ServerConfigFile): ServerConfigFile {
  const validated = normalizeAndValidateServerConfigFile(nextConfig);
  const dir = path.dirname(configPath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${configPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
    renameSync(tmpPath, configPath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // ignore temp file cleanup error
    }
    throw error;
  }
  return validated;
}
