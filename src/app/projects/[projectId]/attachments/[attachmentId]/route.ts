import { requireBusinessActor } from '@/server/accounts/auth';
import { buildContentDisposition } from '@/server/work-items/attachment-validation';
import { getAttachmentBlob } from '@/server/work-items/attachments';
import { isInlineImageMime } from '@/shared/attachments';
import { DomainError, type ErrorCode } from '@/shared/contracts';
import { sessionCookie } from '@/actions/session';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
};

const FALLBACK_ERRORS: Record<ErrorCode, string> = {
  invalid: '请求参数无效。',
  unauthenticated: '请先登录。',
  forbidden: '无权访问此附件。',
  not_found: '附件不存在或不可见。',
  conflict: '请求冲突。',
};

function matchesIfNoneMatch(headerValue: string | null, expectedEtag: string): boolean {
  if (!headerValue) return false;
  const trimmed = headerValue.trim();
  if (trimmed === '*') return true;
  const tokens = trimmed.match(/(?:W\/)?"[^"]*"/g);
  if (!tokens) return false;
  return tokens.some((token) => (token.startsWith('W/') ? token.slice(2) : token) === expectedEtag);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ projectId: string; attachmentId: string }> },
) {
  try {
    const actor = await requireBusinessActor(await sessionCookie());
    const { projectId, attachmentId } = await params;
    const { attachment, content } = await getAttachmentBlob(actor, projectId, attachmentId);

    const forceDownload = new URL(request.url).searchParams.get('download') === '1';
    const disposition = isInlineImageMime(attachment.mimeType) && !forceDownload ? 'inline' : 'attachment';
    const etag = `"sha256-${attachment.sha256}"`;
    const baseHeaders = {
      etag,
      'cache-control': 'private, no-cache',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'content-disposition': buildContentDisposition(disposition, attachment.filename),
    };

    if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: baseHeaders });
    }

    return new Response(new Uint8Array(content), {
      status: 200,
      headers: {
        ...baseHeaders,
        'content-type': attachment.mimeType === 'text/plain' ? 'text/plain; charset=utf-8' : attachment.mimeType,
        'content-length': String(content.byteLength),
      },
    });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    const message = error.message && error.message !== error.code ? error.message : FALLBACK_ERRORS[error.code];
    return Response.json(
      { ok: false, error: message },
      {
        status: STATUS_BY_CODE[error.code],
        headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
      },
    );
  }
}
