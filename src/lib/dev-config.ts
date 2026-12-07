import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';

export type ServerConfigFile = {
  hostname?: string;
  port?: number;
  appBaseUrl?: string;
  allowInsecureDevOrigin?: boolean;
  allowedDevOrigins?: string[];
};

export type ResolvedServerConfig = {
  hostname: string;
  port: number;
  appBaseUrl: string;
  allowInsecureDevOrigin: boolean;
  allowedDevOrigins: string[];
  hasExplicitAppBaseUrl: boolean;
};

const DEFAULT_HOSTNAME = '127.0.0.1';
const DEFAULT_PORT = 3000;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '[::]']);

const serverConfigFileSchema = z
  .object({
    hostname: z.string().trim().min(1, 'config.json 中的 hostname 不能为空').optional(),
    port: z
      .number({ message: 'config.json 中的 port 必须是数字' })
      .int('config.json 中的 port 必须是整数')
      .min(1, 'config.json 中的 port 必须在 1-65535 之间')
      .max(65535, 'config.json 中的 port 必须在 1-65535 之间')
      .optional(),
    appBaseUrl: z.string().trim().min(1, 'config.json 中的 appBaseUrl 不能为空').optional(),
    allowInsecureDevOrigin: z.boolean({ message: 'config.json 中的 allowInsecureDevOrigin 必须是布尔值' }).optional(),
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

function deriveAppBaseUrl(hostname: string, port: number): string {
  const baseHost = WILDCARD_HOSTS.has(hostname) ? DEFAULT_HOSTNAME : hostname;
  const formattedHost = baseHost.includes(':') && !baseHost.startsWith('[') ? `[${baseHost}]` : baseHost;
  return new URL(`http://${formattedHost}:${port}`).origin;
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
  cli?: { hostname?: string; port?: number };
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
  const explicitAppBaseUrl = envAppBaseUrl ?? fileAppBaseUrl;
  const hasExplicitAppBaseUrl = explicitAppBaseUrl !== undefined;
  const appBaseUrl = explicitAppBaseUrl ?? deriveAppBaseUrl(hostname, port);

  const envAllowInsecure =
    env.ALLOW_INSECURE_DEV_ORIGIN !== undefined && env.ALLOW_INSECURE_DEV_ORIGIN.trim() !== ''
      ? parseEnvBoolean(env.ALLOW_INSECURE_DEV_ORIGIN, '环境变量 ALLOW_INSECURE_DEV_ORIGIN')
      : undefined;
  const allowInsecureDevOrigin = envAllowInsecure ?? parsedFile.allowInsecureDevOrigin ?? false;

  const extraOrigins = env.ALLOWED_DEV_ORIGINS !== undefined ? env.ALLOWED_DEV_ORIGINS : parsedFile.allowedDevOrigins;
  const allowedDevOrigins = deriveAllowedDevOrigins(appBaseUrl, extraOrigins);

  return {
    hostname,
    port,
    appBaseUrl,
    allowInsecureDevOrigin,
    allowedDevOrigins,
    hasExplicitAppBaseUrl,
  };
}
