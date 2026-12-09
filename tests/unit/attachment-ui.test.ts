import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_COUNT_PER_ITEM, type WorkItemAttachment } from '@/shared/attachments';
import {
  extractClipboardImages,
  formatDescriptionImageBlock,
  insertTextAtSelection,
  mergeUploadedAttachment,
  removeAttachmentById,
  uploadItemAttachment,
} from '@/ui/item-detail/attachment-upload';
import { AttachmentsSection } from '@/ui/item-detail/attachments-section';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const USER_A = '33333333-3333-4333-8333-333333333333';
const USER_B = '44444444-4444-4444-8444-444444444444';

function makeAttachment(overrides: Partial<WorkItemAttachment> = {}): WorkItemAttachment {
  const id = overrides.id ?? '55555555-5555-4555-8555-555555555555';
  return {
    id,
    projectId: PROJECT_ID,
    itemId: ITEM_ID,
    uploadedBy: { id: USER_A, displayName: '张三' },
    filename: 'screenshot.png',
    mimeType: 'image/png',
    sizeBytes: 2048,
    sha256: 'a'.repeat(64),
    url: `/projects/${PROJECT_ID}/attachments/${id}`,
    isImage: true,
    createdAt: '2026-12-09T12:00:00.000Z',
    ...overrides,
  };
}

describe('attachment upload helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('inserts text at selection range and clamps out-of-bounds offsets', () => {
    expect(insertTextAtSelection('', '![a](u)', 0, 0)).toEqual({ value: '![a](u)', cursor: 7 });
    expect(insertTextAtSelection('hello world', 'X', 5, 6)).toEqual({ value: 'helloXworld', cursor: 6 });
    expect(insertTextAtSelection('abc', '!', -3, 99)).toEqual({ value: '!', cursor: 1 });
  });

  it('separates Markdown image blocks from surrounding text with newlines', () => {
    expect(formatDescriptionImageBlock('', '![a](u)', 0, 0)).toBe('![a](u)\n');
    expect(formatDescriptionImageBlock('步骤：', '![a](u)', 3, 3)).toBe('\n![a](u)\n');
    expect(formatDescriptionImageBlock('前\n后', '![a](u)', 2, 2)).toBe('![a](u)\n');
    expect(formatDescriptionImageBlock('前\n\n后', '![a](u)', 2, 2)).toBe('![a](u)');
    expect(formatDescriptionImageBlock('前文后文', '![a](u)', 2, 2)).toBe('\n![a](u)\n');
  });

  it('extracts clipboard images from items first and falls back to files', () => {
    expect(extractClipboardImages(null)).toEqual([]);

    const imgFile = new File(['png'], 'shot.png', { type: 'image/png' });
    const txtFile = new File(['txt'], 'notes.txt', { type: 'text/plain' });

    const withItems = {
      items: [
        { kind: 'string', type: 'text/plain', getAsFile: () => null },
        { kind: 'file', type: 'text/plain', getAsFile: () => txtFile },
        { kind: 'file', type: 'image/png', getAsFile: () => imgFile },
      ],
      files: [imgFile, txtFile],
    } as unknown as DataTransfer;
    expect(extractClipboardImages(withItems)).toEqual([imgFile]);

    const fallbackFiles = {
      items: [],
      files: [txtFile, imgFile],
    } as unknown as DataTransfer;
    expect(extractClipboardImages(fallbackFiles)).toEqual([imgFile]);
  });

  it('rejects empty and oversized files before calling fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const empty = new File([], 'empty.png', { type: 'image/png' });
    expect(await uploadItemAttachment(PROJECT_ID, ITEM_ID, empty)).toEqual({
      ok: false,
      error: '附件内容不能为空',
    });

    const oversized = { size: ATTACHMENT_MAX_BYTES + 1, name: 'huge.png' } as File;
    expect(await uploadItemAttachment(PROJECT_ID, ITEM_ID, oversized)).toEqual({
      ok: false,
      error: '附件大小不能超过 10 MB',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('merges uploaded attachments without duplication and removes by id cleanly', () => {
    const first = makeAttachment({ id: '66666666-6666-4666-8666-666666666666', filename: 'first.png' });
    const second = makeAttachment({ id: '77777777-7777-4777-8777-777777777777', filename: 'second.png' });
    const third = makeAttachment({ id: '88888888-8888-4888-8888-888888888888', filename: 'third.png' });

    const afterAdd = mergeUploadedAttachment([first], second);
    expect(afterAdd).toEqual([first, second]);
    expect(mergeUploadedAttachment(afterAdd, second)).toEqual([first, second]);

    const afterConcurrentAdd = mergeUploadedAttachment(afterAdd, third);
    expect(removeAttachmentById(afterConcurrentAdd, first.id)).toEqual([second, third]);
  });

  it('posts multipart FormData and handles server success, error, and network failures', async () => {
    const file = new File(['hello'], 'shot.png', { type: 'image/png' });
    const attachment = makeAttachment();

    const fetchOk = vi.fn(async () => new Response(JSON.stringify({ ok: true, attachment }), { status: 201 }));
    vi.stubGlobal('fetch', fetchOk);
    const resOk = await uploadItemAttachment(PROJECT_ID, ITEM_ID, file);
    expect(resOk).toEqual({ ok: true, attachment });
    expect(fetchOk).toHaveBeenCalledWith(
      `/projects/${PROJECT_ID}/items/${ITEM_ID}/attachments`,
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) }),
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: false, error: '不支持该文件格式' }), { status: 400 })),
    );
    expect(await uploadItemAttachment(PROJECT_ID, ITEM_ID, file)).toEqual({
      ok: false,
      error: '不支持该文件格式',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    expect(await uploadItemAttachment(PROJECT_ID, ITEM_ID, file)).toEqual({
      ok: false,
      error: '上传附件失败，请检查网络连接后重试。',
    });
  });
});

describe('AttachmentsSection markup & permissions', () => {
  it('renders image grid, file list, download links, and per-uploader delete buttons', () => {
    const ownImage = makeAttachment({
      id: '66666666-6666-4666-8666-666666666666',
      uploadedBy: { id: USER_A, displayName: '张三' },
    });
    const otherDoc = makeAttachment({
      id: '77777777-7777-4777-8777-777777777777',
      uploadedBy: { id: USER_B, displayName: '李四' },
      filename: 'trace.log',
      mimeType: 'text/plain',
      isImage: false,
      sizeBytes: 4096,
    });

    const memberHtml = renderToStaticMarkup(
      createElement(AttachmentsSection, {
        projectId: PROJECT_ID,
        itemId: ITEM_ID,
        attachments: [ownImage, otherDoc],
        currentUserId: USER_A,
        isProjectAdmin: false,
        readOnly: false,
        onAttachmentsChange: () => {},
      }),
    );

    expect(memberHtml).toContain('附件');
    expect(memberHtml).toContain(`2 / ${ATTACHMENT_MAX_COUNT_PER_ITEM}`);
    expect(memberHtml).toContain('上传附件');
    expect(memberHtml).toContain('screenshot.png');
    expect(memberHtml).toContain('trace.log');
    expect(memberHtml).toContain('李四');
    expect(memberHtml).toContain(`href="${ownImage.url}?download=1"`);
    expect(memberHtml).toContain(`href="${otherDoc.url}?download=1"`);
    expect(memberHtml).toContain('aria-label="删除 screenshot.png"');
    expect(memberHtml).not.toContain('aria-label="删除 trace.log"');

    const adminHtml = renderToStaticMarkup(
      createElement(AttachmentsSection, {
        projectId: PROJECT_ID,
        itemId: ITEM_ID,
        attachments: [ownImage, otherDoc],
        currentUserId: USER_A,
        isProjectAdmin: true,
        readOnly: false,
        onAttachmentsChange: () => {},
      }),
    );
    expect(adminHtml).toContain('aria-label="删除 trace.log"');
  });

  it('hides upload and delete controls in readOnly mode or at max count limit', () => {
    const ownImage = makeAttachment();
    const readOnlyHtml = renderToStaticMarkup(
      createElement(AttachmentsSection, {
        projectId: PROJECT_ID,
        itemId: ITEM_ID,
        attachments: [ownImage],
        currentUserId: USER_A,
        isProjectAdmin: true,
        readOnly: true,
        onAttachmentsChange: () => {},
      }),
    );

    expect(readOnlyHtml).not.toContain('上传附件');
    expect(readOnlyHtml).not.toContain('删除 screenshot.png');
    expect(readOnlyHtml).toContain(`href="${ownImage.url}?download=1"`);

    const fullAttachments = Array.from({ length: ATTACHMENT_MAX_COUNT_PER_ITEM }, (_, idx) =>
      makeAttachment({ id: `88888888-8888-4888-8888-${String(idx).padStart(12, '0')}`, filename: `img-${idx}.png` }),
    );
    const fullHtml = renderToStaticMarkup(
      createElement(AttachmentsSection, {
        projectId: PROJECT_ID,
        itemId: ITEM_ID,
        attachments: fullAttachments,
        currentUserId: USER_A,
        isProjectAdmin: true,
        readOnly: false,
        onAttachmentsChange: () => {},
      }),
    );
    expect(fullHtml).toContain(`${ATTACHMENT_MAX_COUNT_PER_ITEM} / ${ATTACHMENT_MAX_COUNT_PER_ITEM}`);
    expect(fullHtml).not.toContain('上传附件');
  });
});
