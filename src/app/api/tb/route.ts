import { z } from 'zod';
import { configuredAppUrl, isPrivateLanOrLoopbackHost } from '@/server/accounts/auth';
import { requireTbBearer } from '@/server/integrations/tokens';
import { dispatchTbCommand, toTbError } from '@/server/tb/dispatch';
import { getBoolFlag, parseArgs, TbError, type TbCommandContext, type TbErrorCode } from '@/server/tb/types';

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const noStore = { 'cache-control': 'no-store' };
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const noNulString = z.string().refine((value) => !value.includes('\u0000'), '包含非法空字节');

const requestBodySchema = z.object({
  argv: z.array(noNulString).max(256),
  stdin: noNulString.optional(),
});

const statusByCode: Record<TbErrorCode, number> = {
  AUTH_ERROR: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  AMBIGUOUS: 400,
  CONFLICT: 409,
  INTERNAL: 500,
};

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...noStore, ...extraHeaders } });
}

function parseSafeRequestOrigin(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.origin === 'null') {
      return null;
    }
    if (
      url.protocol === 'http:' &&
      process.env.NODE_ENV === 'production' &&
      !(process.env.ALLOW_INSECURE_LAN_HTTP === '1' && isPrivateLanOrLoopbackHost(url.hostname))
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function resolveTbBaseUrl(request: Request): string | undefined {
  let configured: URL | null = null;
  try {
    configured = configuredAppUrl();
  } catch {
    configured = null;
  }
  if (process.env.NODE_ENV === 'production') {
    return configured?.origin;
  }
  if (configured && !LOOPBACK_HOSTS.has(configured.hostname.toLowerCase())) {
    return configured.origin;
  }
  const requestOrigin = parseSafeRequestOrigin(request.url);
  if (requestOrigin && (!configured || !LOOPBACK_HOSTS.has(requestOrigin.hostname.toLowerCase()))) {
    return requestOrigin.origin;
  }
  return configured?.origin ?? requestOrigin?.origin;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('请求体过大（上限 5 MiB）');
    this.name = 'PayloadTooLargeError';
  }
}

async function readRequestTextWithLimit(request: Request, maxBytes: number): Promise<string> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

export async function POST(request: Request) {
  try {
    const auth = await requireTbBearer(request);
    const rawText = await readRequestTextWithLimit(request, MAX_BODY_BYTES);

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      throw new TbError('INVALID_INPUT', '请求体必须是合法 JSON');
    }

    const parsedBody = requestBodySchema.safeParse(rawJson);
    if (!parsedBody.success) {
      throw new TbError('INVALID_INPUT', '请求体格式无效，需要 { argv: string[], stdin?: string }');
    }

    const parsed = parseArgs(parsedBody.data.argv);
    const stdinContent = parsedBody.data.stdin ?? '';
    const baseUrl = resolveTbBaseUrl(request);
    const cmdCtx: TbCommandContext = {
      actor: { kind: 'user', userId: auth.issuerUserId },
      actorLogin: auth.issuerLogin,
      dryRun: getBoolFlag(parsed.flags, 'dry-run'),
      json: true,
      flags: parsed.flags,
      multiFlags: parsed.multiFlags,
      stdinText: async () => stdinContent,
      ...(baseUrl ? { baseUrl } : {}),
      remote:
        auth.kind === 'workspace'
          ? {
              kind: 'workspace',
              tokenId: auth.tokenId,
              scope: auth.scope,
              allowComments: auth.allowComments,
            }
          : {
              kind: 'project',
              tokenId: auth.tokenId,
              projectId: auth.projectId,
              scope: auth.scope,
              allowComments: auth.allowComments,
            },
    };

    const result = await dispatchTbCommand(parsed, cmdCtx);
    return jsonResponse({
      ok: true,
      command: result.command,
      dryRun: result.dryRun ?? false,
      data: result.data,
      ...(result.summary !== undefined ? { summary: result.summary } : {}),
    });
  } catch (caught) {
    if (caught instanceof PayloadTooLargeError) {
      return jsonResponse({ ok: false, error: { code: 'INVALID_INPUT', message: caught.message } }, 413);
    }
    const tbError = toTbError(caught);
    const status = statusByCode[tbError.code] ?? 500;
    if (tbError.code === 'INTERNAL') {
      console.error('[api/tb] internal error:', caught);
    }
    const message = tbError.code === 'INTERNAL' ? '服务端内部错误' : tbError.message;
    return jsonResponse(
      {
        ok: false,
        error: {
          code: tbError.code,
          message,
          ...(tbError.code !== 'INTERNAL' && tbError.details !== undefined ? { details: tbError.details } : {}),
        },
      },
      status,
      tbError.code === 'AUTH_ERROR' ? { 'www-authenticate': 'Bearer' } : {},
    );
  }
}
