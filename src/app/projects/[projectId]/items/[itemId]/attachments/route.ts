import { configuredAppUrl, requireBusinessActor } from '@/server/accounts/auth';
import { createItemAttachment } from '@/server/work-items/attachments';
import { ATTACHMENT_MAX_BYTES } from '@/shared/attachments';
import { DomainError, type ErrorCode } from '@/shared/contracts';
import { sessionCookie } from '@/actions/session';
import { getRequestLocale } from '@/app/locale';
import { translate, type Locale, type MessageKey } from '@/shared/i18n';
import { englishError } from '@/shared/i18n/errors';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
};

const FALLBACK_ERRORS: Record<ErrorCode, MessageKey> = {
  invalid: 'dtl.route.invalid',
  unauthenticated: 'dtl.route.unauthenticated',
  forbidden: 'dtl.route.forbidden',
  not_found: 'dtl.route.notFound',
  conflict: 'dtl.route.conflict',
};

const NO_STORE_HEADERS = { 'cache-control': 'private, no-store' };

function jsonError(error: string, status: number): Response {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE_HEADERS });
}

export async function POST(request: Request, { params }: { params: Promise<{ projectId: string; itemId: string }> }) {
  const locale: Locale = await getRequestLocale();
  try {
    const actor = await requireBusinessActor(await sessionCookie());
    if (request.headers.get('origin') !== configuredAppUrl().origin) {
      throw new DomainError('forbidden', translate(locale, 'dtl.route.badOrigin'));
    }

    const rawContentLength = request.headers.get('content-length');
    if (rawContentLength !== null) {
      const contentLength = Number(rawContentLength);
      if (Number.isFinite(contentLength) && contentLength > ATTACHMENT_MAX_BYTES + 1024 * 1024) {
        return jsonError(translate(locale, 'dtl.upload.tooLarge'), 413);
      }
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new DomainError('invalid', translate(locale, 'dtl.route.badForm'));
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new DomainError('invalid', translate(locale, 'dtl.route.noFile'));
    }
    if (file.size === 0) {
      throw new DomainError('invalid', translate(locale, 'dtl.upload.empty'));
    }
    if (file.size > ATTACHMENT_MAX_BYTES) {
      return jsonError(translate(locale, 'dtl.upload.tooLarge'), 413);
    }

    const { projectId, itemId } = await params;
    const buffer = Buffer.from(await file.arrayBuffer());
    const attachment = await createItemAttachment(actor, projectId, itemId, {
      filename: file.name,
      buffer,
    });

    return Response.json({ ok: true, attachment }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    const message =
      error.message && error.message !== error.code
        ? locale === 'en'
          ? englishError(error.message)
          : error.message
        : translate(locale, FALLBACK_ERRORS[error.code]);
    return jsonError(message, STATUS_BY_CODE[error.code]);
  }
}
