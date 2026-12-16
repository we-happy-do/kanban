import { spawn } from 'node:child_process';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  loadServerConfigFile,
  parseCliServerArgs,
  resolveServerConfig,
  type ResolvedServerConfig,
} from '../src/lib/dev-config';

export type ServerMode = 'dev' | 'start';

export type PreparedServerLaunch = {
  mode: ServerMode;
  resolved: ResolvedServerConfig;
  passthrough: string[];
  nextArgs: string[];
  env: Record<string, string | undefined>;
  lanHint?: string;
  loginNotice?: string;
};

const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '[::]']);
const NEXT_BIN_PATH = path.join('node_modules', 'next', 'dist', 'bin', 'next');

export function parseServerMode(raw: string | undefined): ServerMode {
  if (raw === 'dev' || raw === 'start') {
    return raw;
  }
  throw new Error(`无效的启动模式: ${raw ?? '(空)'}，仅支持 dev 或 start`);
}

export function buildServerChildEnv(
  mode: ServerMode,
  resolved: ResolvedServerConfig,
  baseEnv: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const childEnv: Record<string, string | undefined> = { ...baseEnv };

  if (mode === 'dev') {
    childEnv.APP_BASE_URL = resolved.appBaseUrl;
    childEnv.ALLOW_INSECURE_DEV_ORIGIN = resolved.allowInsecureDevOrigin ? '1' : '0';
    childEnv.ALLOWED_DEV_ORIGINS = resolved.allowedDevOrigins.join(',');
    return childEnv;
  }

  delete childEnv.ALLOW_INSECURE_DEV_ORIGIN;
  delete childEnv.ALLOWED_DEV_ORIGINS;
  if (resolved.allowInsecureLanHttp) {
    childEnv.ALLOW_INSECURE_LAN_HTTP = '1';
  } else {
    delete childEnv.ALLOW_INSECURE_LAN_HTTP;
  }
  if (childEnv.APP_BASE_URL === undefined || childEnv.APP_BASE_URL.trim() === '') {
    delete childEnv.APP_BASE_URL;
  }
  return childEnv;
}

export function prepareServerLaunch(input: {
  modeRaw: string | undefined;
  argv: readonly string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  exists?: (filePath: string) => boolean;
  loadFile?: (filePath: string) => unknown;
}): PreparedServerLaunch {
  const mode = parseServerMode(input.modeRaw);
  const parsed = parseCliServerArgs(input.argv);
  const cwd = input.cwd ?? process.cwd();
  const baseEnv = input.env ?? process.env;
  const fileExists = input.exists ?? existsSync;
  const loadFile = input.loadFile ?? loadServerConfigFile;

  let file: unknown;
  if (parsed.configPath !== undefined) {
    const explicitPath = path.resolve(cwd, parsed.configPath);
    file = loadFile(explicitPath);
  } else {
    const defaultConfigPath = path.resolve(cwd, 'config.json');
    if (fileExists(defaultConfigPath)) {
      file = loadFile(defaultConfigPath);
    }
  }

  const resolved = resolveServerConfig({
    file,
    env: baseEnv,
    cli: {
      ...(parsed.hostname !== undefined ? { hostname: parsed.hostname } : {}),
      ...(parsed.port !== undefined ? { port: parsed.port } : {}),
    },
  });

  const env = buildServerChildEnv(mode, resolved, baseEnv);
  const nextArgs = [
    NEXT_BIN_PATH,
    mode,
    '--hostname',
    resolved.hostname,
    '--port',
    String(resolved.port),
    ...parsed.passthrough,
  ];

  const lanHint =
    mode === 'dev' && WILDCARD_HOSTS.has(resolved.hostname) && !resolved.hasExplicitAppBaseUrl
      ? '提示：当前监听通配地址且未配置显式 appBaseUrl / APP_BASE_URL。如需局域网访问，请在 config.json 中设置 appBaseUrl 与 allowInsecureDevOrigin: true，或设置环境变量 APP_BASE_URL 与 ALLOW_INSECURE_DEV_ORIGIN=1。'
      : undefined;

  const loginNotice = mode === 'dev' ? `打开 ${resolved.appBaseUrl}/login 登录。` : undefined;

  return {
    mode,
    resolved,
    passthrough: parsed.passthrough,
    nextArgs,
    env,
    ...(lanHint !== undefined ? { lanHint } : {}),
    ...(loginNotice !== undefined ? { loginNotice } : {}),
  };
}

function runServerChild(launch: PreparedServerLaunch): void {
  if (launch.mode === 'dev') {
    rmSync(path.join(process.cwd(), '.next', 'types'), { recursive: true, force: true });
  }
  const child = spawn(process.execPath, launch.nextArgs, {
    stdio: 'inherit',
    env: launch.env as NodeJS.ProcessEnv,
  });

  const forwardSignal = (signal: NodeJS.Signals) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };

  const onSigint = () => forwardSignal('SIGINT');
  const onSigterm = () => forwardSignal('SIGTERM');
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);

  child.on('error', (error) => {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    process.stderr.write(`启动 Next.js 失败: ${error.message}\n`);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    if (signal) {
      process.exit(signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1);
    }
    process.exit(code ?? 1);
  });
}

function isMainModule(): boolean {
  if (process.env.VITEST) {
    return false;
  }
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url;
  }
}

if (isMainModule()) {
  try {
    const launch = prepareServerLaunch({
      modeRaw: process.argv[2],
      argv: process.argv.slice(3),
    });
    if (launch.lanHint) {
      process.stderr.write(`${launch.lanHint}\n`);
    }
    if (launch.loginNotice) {
      process.stdout.write(`${launch.loginNotice}\n`);
    }
    runServerChild(launch);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}
