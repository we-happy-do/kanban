// @vitest-environment happy-dom
import { render } from '@testing-library/react';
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
import { UI_IDS } from '../support/ui-fixtures';

const USER_A = '33333333-3333-4333-8333-333333333333';
const USER_B = '44444444-4444-4444-8444-444444444444';

function makeAttachment(overrides: Partial<WorkItemAttachment> = {}): WorkItemAttachment {
  const id = overrides.id ?? '55555555-5555-4555-8555-555555555555';
  return {
    id,
    projectId: UI_IDS.project,
    itemId: UI_IDS.item,
    uploadedBy: { id: USER_A, displayName: '张三' },
    filename: 'screenshot.png',
    mimeType: 'image/png',
    sizeBytes: 2048,
    sha256: 'a'.repeat(64),
    url: `/projects/${UI_IDS.project}/attachments/${id}`,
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
    expect(
      extractClipboardImages({
        items: [
          { kind: 'string', type: 'text/plain', getAsFile: () => null },
          { kind: 'file', type: 'text/plain', getAsFile: () => txtFile },
          { kind: 'file', type: 'image/png', getAsFile: () => imgFile },
        ],
        files: [imgFile, txtFile],
      } as unknown as DataTransfer),
    ).toEqual([imgFile]);
    expect(extractClipboardImages({ items: [], files: [txtFile, imgFile] } as unknown as DataTransfer)).toEqual([
      imgFile,
    ]);
  });

  it('rejects empty and oversized files before calling fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(
      await uploadItemAttachment(UI_IDS.project, UI_IDS.item, new File([], 'empty.png', { type: 'image/png' })),
    ).toEqual({
      ok: false,
      error: '附件内容不能为空',
    });
    expect(
      await uploadItemAttachment(UI_IDS.project, UI_IDS.item, {
        size: ATTACHMENT_MAX_BYTES + 1,
        name: 'huge.png',
      } as File),
    ).toEqual({ ok: false, error: '附件大小不能超过 10 MB' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('merges uploaded attachments without duplication and removes by id cleanly', () => {
    const first = makeAttachment({ id: '66666666-6666-4666-8666-666666666666', filename: 'first.png' });
    const second = makeAttachment({ id: '77777777-7777-4777-8777-777777777777', filename: 'second.png' });
    const third = makeAttachment({ id: '88888888-8888-4888-8888-888888888888', filename: 'third.png' });
    const afterAdd = mergeUploadedAttachment([first], second);
    expect(afterAdd).toEqual([first, second]);
    expect(mergeUploadedAttachment(afterAdd, second)).toEqual([first, second]);
    expect(removeAttachmentById(mergeUploadedAttachment(afterAdd, third), first.id)).toEqual([second, third]);
  });

  it('posts multipart FormData and handles server success, error, and network failures', async () => {
    const file = new File(['hello'], 'shot.png', { type: 'image/png' });
    const attachment = makeAttachment();
    const fetchOk = vi.fn(async () => new Response(JSON.stringify({ ok: true, attachment }), { status: 201 }));
    vi.stubGlobal('fetch', fetchOk);
    expect(await uploadItemAttachment(UI_IDS.project, UI_IDS.item, file)).toEqual({ ok: true, attachment });
    expect(fetchOk).toHaveBeenCalledWith(
      `/projects/${UI_IDS.project}/items/${UI_IDS.item}/attachments`,
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) }),
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: false, error: '不支持该文件格式' }), { status: 400 })),
    );
    expect(await uploadItemAttachment(UI_IDS.project, UI_IDS.item, file)).toEqual({
      ok: false,
      error: '不支持该文件格式',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    expect(await uploadItemAttachment(UI_IDS.project, UI_IDS.item, file)).toEqual({
      ok: false,
      error: '上传附件失败，请检查网络连接后重试。',
    });
  });
});

describe('AttachmentsSection markup & permissions', () => {
  const baseProps = {
    projectId: UI_IDS.project,
    itemId: UI_IDS.item,
    currentUserId: USER_A,
    onAttachmentsChange: () => {},
  };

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

    const { container, rerender } = render(
      <AttachmentsSection {...baseProps} attachments={[ownImage, otherDoc]} isProjectAdmin={false} readOnly={false} />,
    );
    for (const txt of [
      '附件',
      `2 / ${ATTACHMENT_MAX_COUNT_PER_ITEM}`,
      '上传附件',
      'screenshot.png',
      'trace.log',
      '李四',
    ]) {
      expect(container.textContent).toContain(txt);
    }
    expect(container.querySelector(`a[href="${ownImage.url}?download=1"]`)).not.toBeNull();
    expect(container.querySelector(`a[href="${otherDoc.url}?download=1"]`)).not.toBeNull();
    expect(container.querySelector('[aria-label="删除 screenshot.png"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="删除 trace.log"]')).toBeNull();

    rerender(<AttachmentsSection {...baseProps} attachments={[ownImage, otherDoc]} isProjectAdmin readOnly={false} />);
    expect(container.querySelector('[aria-label="删除 trace.log"]')).not.toBeNull();
  });

  it('hides upload and delete controls in readOnly mode or at max count limit', () => {
    const ownImage = makeAttachment();
    const { container, rerender } = render(
      <AttachmentsSection {...baseProps} attachments={[ownImage]} isProjectAdmin readOnly />,
    );
    expect(container.textContent).not.toContain('上传附件');
    expect(container.querySelector('[aria-label="删除 screenshot.png"]')).toBeNull();
    expect(container.querySelector(`a[href="${ownImage.url}?download=1"]`)).not.toBeNull();

    const fullAttachments = Array.from({ length: ATTACHMENT_MAX_COUNT_PER_ITEM }, (_, i) =>
      makeAttachment({ id: `88888888-8888-4888-8888-${String(i).padStart(12, '0')}`, filename: `img-${i}.png` }),
    );
    rerender(<AttachmentsSection {...baseProps} attachments={fullAttachments} isProjectAdmin readOnly={false} />);
    expect(container.textContent).toContain(`${ATTACHMENT_MAX_COUNT_PER_ITEM} / ${ATTACHMENT_MAX_COUNT_PER_ITEM}`);
    expect(container.textContent).not.toContain('上传附件');
  });
});
