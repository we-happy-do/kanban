import { configuredAppUrl, requireBusinessActor } from '@/server/accounts/auth';
import { createItemAttachment } from '@/server/work-items/attachments';
import { ATTACHMENT_MAX_BYTES } from '@/shared/attachments';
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
  invalid: '上传参数无效，请检查文件后重试。',
  unauthenticated: '请先登录。',
  forbidden: '无权执行此操作。',
  not_found: '工作项不存在或不可见。',
  conflict: '当前工作项或项目无法上传附件。',
};

const NO_STORE_HEADERS = { 'cache-control': 'private, no-store' };

function jsonError(error: string, status: number): Response {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE_HEADERS });
}

export async function POST(request: Request, { params }: { params: Promise<{ projectId: string; itemId: string }> }) {
  try {
    const actor = await requireBusinessActor(await sessionCookie());
    if (request.headers.get('origin') !== configuredAppUrl().origin) {
      throw new DomainError('forbidden', '非法来源请求');
    }

    const rawContentLength = request.headers.get('content-length');
    if (rawContentLength !== null) {
      const contentLength = Number(rawContentLength);
      if (Number.isFinite(contentLength) && contentLength > ATTACHMENT_MAX_BYTES + 1024 * 1024) {
        return jsonError('附件大小不能超过 10 MB', 413);
      }
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new DomainError('invalid', '请使用有效的文件表单上传附件');
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new DomainError('invalid', '请选择要上传的附件文件');
    }
    if (file.size === 0) {
      throw new DomainError('invalid', '附件内容不能为空');
    }
    if (file.size > ATTACHMENT_MAX_BYTES) {
      return jsonError('附件大小不能超过 10 MB', 413);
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
    const message = error.message && error.message !== error.code ? error.message : FALLBACK_ERRORS[error.code];
    return jsonError(message, STATUS_BY_CODE[error.code]);
  }
}
