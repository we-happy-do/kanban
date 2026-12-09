import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_COUNT_PER_ITEM,
  ATTACHMENT_MAX_FILENAME_LENGTH,
  buildAttachmentUrl,
  formatAttachmentSize,
  formatMarkdownImageInsert,
  isInlineImageMime,
  parseSameProjectAttachmentUrl,
} from '@/shared/attachments';
import { DomainError } from '@/shared/contracts';
import { buildContentDisposition, validateAttachmentUpload } from '@/server/work-items/attachment-validation';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const ATTACHMENT_ID = '33333333-3333-4333-8333-333333333333';

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP_BYTES = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
const GIF89_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00', 'latin1');
const GIF87_BYTES = Buffer.from('GIF87a\x01\x00\x01\x00\x80\x00\x00', 'latin1');
const PDF_BYTES = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n', 'utf8');
const ZIP_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);

function expectInvalid(fn: () => unknown): void {
  try {
    fn();
    expect.fail('Expected DomainError("invalid") to be thrown');
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('invalid');
  }
}

describe('shared attachment contract', () => {
  it('exposes exact attachment limits', () => {
    expect(ATTACHMENT_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(ATTACHMENT_MAX_COUNT_PER_ITEM).toBe(30);
    expect(ATTACHMENT_MAX_FILENAME_LENGTH).toBe(200);
  });

  it('builds and strictly parses same-project attachment URLs', () => {
    const url = buildAttachmentUrl(PROJECT_ID, ATTACHMENT_ID);
    expect(url).toBe(`/projects/${PROJECT_ID}/attachments/${ATTACHMENT_ID}`);

    expect(parseSameProjectAttachmentUrl(url, PROJECT_ID)).toEqual({
      projectId: PROJECT_ID,
      attachmentId: ATTACHMENT_ID,
    });
    expect(parseSameProjectAttachmentUrl(url.toUpperCase(), PROJECT_ID)).toEqual({
      projectId: PROJECT_ID.toUpperCase(),
      attachmentId: ATTACHMENT_ID.toUpperCase(),
    });

    const invalidCases = [
      `/projects/${OTHER_PROJECT_ID}/attachments/${ATTACHMENT_ID}`,
      `${url}?download=1`,
      `${url}#section`,
      `${url}/`,
      `${url}/extra`,
      `/projects/${PROJECT_ID}/attachments/../attachments/${ATTACHMENT_ID}`,
      `https://example.com${url}`,
      `/projects/not-a-uuid/attachments/${ATTACHMENT_ID}`,
      `/projects/${PROJECT_ID}/attachments/not-a-uuid`,
      ` ${url}`,
      `${url} `,
      '',
    ];

    for (const candidate of invalidCases) {
      expect(parseSameProjectAttachmentUrl(candidate, PROJECT_ID)).toBeNull();
    }
    expect(parseSameProjectAttachmentUrl(url, 'not-a-uuid')).toBeNull();
  });

  it('identifies inline image MIME types safely', () => {
    expect(isInlineImageMime('image/png')).toBe(true);
    expect(isInlineImageMime('image/jpeg')).toBe(true);
    expect(isInlineImageMime('image/webp')).toBe(true);
    expect(isInlineImageMime('image/gif')).toBe(true);
    expect(isInlineImageMime('IMAGE/PNG')).toBe(true);

    expect(isInlineImageMime('image/svg+xml')).toBe(false);
    expect(isInlineImageMime('application/pdf')).toBe(false);
    expect(isInlineImageMime('text/plain')).toBe(false);
    expect(isInlineImageMime('')).toBe(false);
  });

  it('formats sizes in B, KB, and MB', () => {
    expect(formatAttachmentSize(0)).toBe('0 B');
    expect(formatAttachmentSize(512)).toBe('512 B');
    expect(formatAttachmentSize(1023)).toBe('1023 B');
    expect(formatAttachmentSize(1024)).toBe('1 KB');
    expect(formatAttachmentSize(248 * 1024)).toBe('248 KB');
    expect(formatAttachmentSize(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatAttachmentSize(10 * 1024 * 1024)).toBe('10.0 MB');
  });

  it('escapes Markdown special characters and newlines in alt text', () => {
    const url = buildAttachmentUrl(PROJECT_ID, ATTACHMENT_ID);
    expect(formatMarkdownImageInsert('screenshot.png', url)).toBe(`![screenshot.png](${url})`);

    const inserted = formatMarkdownImageInsert('bug [1](2)\r\nnext\\line.png', url);
    expect(inserted).toBe(`![bug \\[1\\]\\(2\\) next\\\\line.png](${url})`);
    expect(inserted).not.toContain('\r');
    expect(inserted).not.toContain('\n');
  });
});

describe('validateAttachmentUpload', () => {
  it('accepts genuine magic-byte images, PDF, ZIP/Office OpenXML, and valid UTF-8 text files', () => {
    const png = validateAttachmentUpload({ filename: 'shot.png', buffer: PNG_BYTES });
    expect(png).toEqual({
      filename: 'shot.png',
      mimeType: 'image/png',
      sizeBytes: PNG_BYTES.length,
      sha256: createHash('sha256').update(PNG_BYTES).digest('hex'),
    });

    expect(validateAttachmentUpload({ filename: 'photo.jpg', buffer: JPEG_BYTES }).mimeType).toBe('image/jpeg');
    expect(validateAttachmentUpload({ filename: 'photo.jpeg', buffer: JPEG_BYTES }).mimeType).toBe('image/jpeg');
    expect(validateAttachmentUpload({ filename: 'anim.webp', buffer: WEBP_BYTES }).mimeType).toBe('image/webp');
    expect(validateAttachmentUpload({ filename: 'anim.gif', buffer: GIF89_BYTES }).mimeType).toBe('image/gif');
    expect(validateAttachmentUpload({ filename: 'old.gif', buffer: GIF87_BYTES }).mimeType).toBe('image/gif');
    expect(validateAttachmentUpload({ filename: 'spec.pdf', buffer: PDF_BYTES }).mimeType).toBe('application/pdf');
    expect(validateAttachmentUpload({ filename: 'bundle.zip', buffer: ZIP_BYTES }).mimeType).toBe('application/zip');
    expect(validateAttachmentUpload({ filename: 'doc.docx', buffer: ZIP_BYTES }).mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(validateAttachmentUpload({ filename: 'sheet.xlsx', buffer: ZIP_BYTES }).mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(validateAttachmentUpload({ filename: 'slides.pptx', buffer: ZIP_BYTES }).mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );

    const utf8Text = Buffer.from('日志内容：第一行\n{"ok":true}\n', 'utf8');
    for (const ext of ['txt', 'log', 'md', 'csv', 'json']) {
      const result = validateAttachmentUpload({ filename: `file.${ext}`, buffer: utf8Text });
      expect(result.mimeType).toBe('text/plain');
      expect(result.filename).toBe(`file.${ext}`);
    }
  });

  it('assigns canonical extension to extensionless pasted images', () => {
    expect(validateAttachmentUpload({ filename: 'blob', buffer: PNG_BYTES }).filename).toBe('blob.png');
    expect(validateAttachmentUpload({ filename: 'blob', buffer: JPEG_BYTES }).filename).toBe('blob.jpg');
    expect(validateAttachmentUpload({ filename: 'blob', buffer: WEBP_BYTES }).filename).toBe('blob.webp');
    expect(validateAttachmentUpload({ filename: 'blob', buffer: GIF89_BYTES }).filename).toBe('blob.gif');
  });

  it('accepts buffer at exact max byte limit', () => {
    const exactMax = Buffer.alloc(ATTACHMENT_MAX_BYTES, 0x41);
    PNG_BYTES.copy(exactMax, 0);
    const result = validateAttachmentUpload({ filename: 'max.png', buffer: exactMax });
    expect(result.sizeBytes).toBe(ATTACHMENT_MAX_BYTES);
    expect(result.mimeType).toBe('image/png');
  });

  it('rejects empty, oversized, dangerous, mismatched, or corrupt files with DomainError("invalid")', () => {
    expectInvalid(() => validateAttachmentUpload({ filename: 'empty.png', buffer: Buffer.alloc(0) }));
    expectInvalid(() =>
      validateAttachmentUpload({ filename: 'huge.txt', buffer: Buffer.alloc(ATTACHMENT_MAX_BYTES + 1, 0x61) }),
    );
    expectInvalid(() =>
      validateAttachmentUpload({
        filename: 'icon.svg',
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8'),
      }),
    );
    expectInvalid(() =>
      validateAttachmentUpload({ filename: 'page.html', buffer: Buffer.from('<h1>Hello</h1>', 'utf8') }),
    );
    expectInvalid(() =>
      validateAttachmentUpload({ filename: 'app.js', buffer: Buffer.from('console.log(1);', 'utf8') }),
    );
    expectInvalid(() =>
      validateAttachmentUpload({ filename: 'fake.png', buffer: Buffer.from('<html><script>alert(1)</script></html>') }),
    );
    expectInvalid(() => validateAttachmentUpload({ filename: 'fake.pdf', buffer: PNG_BYTES }));
    expectInvalid(() => validateAttachmentUpload({ filename: 'fake.txt', buffer: PNG_BYTES }));
    expectInvalid(() =>
      validateAttachmentUpload({ filename: 'fake.xlsx', buffer: Buffer.from('not-openxml-content', 'utf8') }),
    );
    expectInvalid(() => validateAttachmentUpload({ filename: 'fake.pptx', buffer: PNG_BYTES }));
    expectInvalid(() => validateAttachmentUpload({ filename: 'nul.txt', buffer: Buffer.from('abc\x00def', 'utf8') }));
    expectInvalid(() =>
      validateAttachmentUpload({ filename: 'bad.log', buffer: Buffer.from([0xff, 0xfe, 0x80, 0x81]) }),
    );
    expectInvalid(() => validateAttachmentUpload({ filename: 'run.exe', buffer: Buffer.from('MZ\x90\x00') }));
    expectInvalid(() => validateAttachmentUpload({ filename: 'blob', buffer: Buffer.from('<html></html>', 'utf8') }));
    expectInvalid(() => validateAttachmentUpload({ filename: 'short.webp', buffer: Buffer.from('RIFF1234', 'ascii') }));
    expectInvalid(() => validateAttachmentUpload({ filename: 'short.jpg', buffer: Buffer.from([0xff, 0xd8]) }));
  });

  it('sanitizes paths, control characters, empty fallbacks, and overly long filenames', () => {
    expect(validateAttachmentUpload({ filename: '../../a/b.png', buffer: PNG_BYTES }).filename).toBe('b.png');
    expect(validateAttachmentUpload({ filename: 'C:\\Users\\demo\\shot.png', buffer: PNG_BYTES }).filename).toBe(
      'shot.png',
    );
    expect(validateAttachmentUpload({ filename: 'bad\r\n\x00name.png', buffer: PNG_BYTES }).filename).toBe(
      'badname.png',
    );
    expect(validateAttachmentUpload({ filename: '', buffer: PNG_BYTES }).filename).toBe('screenshot.png');
    expect(validateAttachmentUpload({ filename: '../../', buffer: PNG_BYTES }).filename).toBe('screenshot.png');
    expect(validateAttachmentUpload({ filename: '\r\n\t', buffer: PDF_BYTES }).filename).toBe('attachment.pdf');

    const longName = `${'a'.repeat(230)}.png`;
    const truncated = validateAttachmentUpload({ filename: longName, buffer: PNG_BYTES }).filename;
    expect(truncated.length).toBeLessThanOrEqual(ATTACHMENT_MAX_FILENAME_LENGTH);
    expect(truncated.endsWith('.png')).toBe(true);
  });
});

describe('buildContentDisposition', () => {
  it('produces safe ASCII fallback and RFC 5987 UTF-8 filename without CRLF or unescaped quotes', () => {
    const inlineHeader = buildContentDisposition('inline', '截图 "2026"\r\n(1).png');
    expect(inlineHeader.startsWith('inline; ')).toBe(true);
    expect(inlineHeader).not.toMatch(/[\r\n]/);
    expect(inlineHeader).toContain('filename="');
    expect(inlineHeader).toContain("filename*=UTF-8''");

    const fallbackMatch = /filename="([^"]*)"/.exec(inlineHeader);
    expect(fallbackMatch).not.toBeNull();
    expect(fallbackMatch?.[1]).toMatch(/^[\x20-\x7e]+$/);
    expect(fallbackMatch?.[1]).not.toContain('"');

    const utf8Part = inlineHeader.split("filename*=UTF-8''")[1];
    expect(decodeURIComponent(utf8Part)).toBe('截图 "2026"(1).png');

    const attachmentHeader = buildContentDisposition('attachment', '../../dir/report 1.pdf');
    expect(attachmentHeader).toBe('attachment; filename="report 1.pdf"; filename*=UTF-8\'\'report%201.pdf');
  });
});
