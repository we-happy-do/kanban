import { z } from 'zod';
import { requireTbBearer } from '@/server/integrations/tokens';
import { dispatchTbCommand, toTbError } from '@/server/tb/dispatch';
import { getBoolFlag, parseArgs, TbError, type TbCommandContext, type TbErrorCode } from '@/server/tb/types';

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const noStore = { 'cache-control': 'no-store' };

const requestBodySchema = z.object({
  argv: z.array(z.string()).max(256),
  stdin: z.string().optional(),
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
    const cmdCtx: TbCommandContext = {
      actor: { kind: 'user', userId: auth.issuerUserId },
      actorLogin: auth.issuerLogin,
      dryRun: getBoolFlag(parsed.flags, 'dry-run'),
      json: true,
      flags: parsed.flags,
      multiFlags: parsed.multiFlags,
      stdinText: async () => stdinContent,
      remote: {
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
    return jsonResponse(
      {
        ok: false,
        error: {
          code: tbError.code,
          message: tbError.message,
          ...(tbError.details !== undefined ? { details: tbError.details } : {}),
        },
      },
      status,
      tbError.code === 'AUTH_ERROR' ? { 'www-authenticate': 'Bearer' } : {},
    );
  }
}
