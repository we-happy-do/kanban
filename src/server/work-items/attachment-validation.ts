import { createHash } from 'node:crypto';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_FILENAME_LENGTH } from '@/shared/attachments';
import { DomainError } from '@/shared/contracts';

export type ValidatedAttachment = {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
};

type DetectedFormat =
  | {
      kind: 'image';
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      canonicalExt: '.png' | '.jpg' | '.webp' | '.gif';
      allowedExts: readonly string[];
    }
  | {
      kind: 'binary';
      mimeType: 'application/pdf';
      canonicalExt: '.pdf';
      allowedExts: readonly string[];
    }
  | {
      kind: 'zip';
      canonicalExt: '.zip';
      allowedExts: readonly string[];
      mimeTypeByExt: Readonly<Record<string, string>>;
    };

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const TEXT_EXTENSIONS = new Set(['.txt', '.log', '.md', '.csv', '.json']);
const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

function sanitizeBaseFilename(rawFilename: string): string {
  const segment = rawFilename.split(/[/\\]/).pop() ?? '';
  const cleaned = segment.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (cleaned === '.' || cleaned === '..') return '';
  return cleaned;
}

function splitStemAndExtension(filename: string): { stem: string; ext: string; rawExt: string } {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex === -1) return { stem: filename, ext: '', rawExt: '' };
  if (dotIndex === 0) return { stem: '', ext: filename.toLowerCase(), rawExt: filename };
  if (dotIndex === filename.length - 1) {
    return { stem: filename.slice(0, dotIndex).trim(), ext: '', rawExt: '' };
  }
  const rawExt = filename.slice(dotIndex);
  return { stem: filename.slice(0, dotIndex), ext: rawExt.toLowerCase(), rawExt };
}

function truncateFilenamePreservingExt(filename: string, fallbackStem: string): string {
  if (filename.length <= ATTACHMENT_MAX_FILENAME_LENGTH) return filename;
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex <= 0) {
    return trimTrailingHighSurrogate(filename.slice(0, ATTACHMENT_MAX_FILENAME_LENGTH));
  }
  const ext = filename.slice(dotIndex);
  const maxStemLength = ATTACHMENT_MAX_FILENAME_LENGTH - ext.length;
  if (maxStemLength <= 0) {
    return trimTrailingHighSurrogate(filename.slice(0, ATTACHMENT_MAX_FILENAME_LENGTH));
  }
  const slicedStem = trimTrailingHighSurrogate(filename.slice(0, dotIndex).slice(0, maxStemLength)).trimEnd();
  const safeStem = slicedStem || fallbackStem.slice(0, maxStemLength);
  return `${safeStem}${ext}`;
}

function trimTrailingHighSurrogate(value: string): string {
  if (value.length === 0) return value;
  const lastCode = value.charCodeAt(value.length - 1);
  return lastCode >= 0xd800 && lastCode <= 0xdbff ? value.slice(0, -1) : value;
}

function detectMagicFormat(buffer: Buffer): DetectedFormat | null {
  if (buffer.length >= PNG_MAGIC.length && buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    return {
      kind: 'image',
      mimeType: 'image/png',
      canonicalExt: '.png',
      allowedExts: ['.png'],
    };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return {
      kind: 'image',
      mimeType: 'image/jpeg',
      canonicalExt: '.jpg',
      allowedExts: ['.jpg', '.jpeg'],
    };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return {
      kind: 'image',
      mimeType: 'image/webp',
      canonicalExt: '.webp',
      allowedExts: ['.webp'],
    };
  }
  if (buffer.length >= 6) {
    const gifHeader = buffer.subarray(0, 6).toString('ascii');
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
      return {
        kind: 'image',
        mimeType: 'image/gif',
        canonicalExt: '.gif',
        allowedExts: ['.gif'],
      };
    }
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return {
      kind: 'binary',
      mimeType: 'application/pdf',
      canonicalExt: '.pdf',
      allowedExts: ['.pdf'],
    };
  }
  if (buffer.length >= ZIP_MAGIC.length && buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) {
    return {
      kind: 'zip',
      canonicalExt: '.zip',
      allowedExts: ['.zip', '.docx', '.xlsx', '.pptx'],
      mimeTypeByExt: {
        '.zip': 'application/zip',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      },
    };
  }
  return null;
}

export function validateAttachmentUpload(input: { filename: string; buffer: Buffer }): ValidatedAttachment {
  const { buffer } = input;
  if (buffer.length === 0) {
    throw new DomainError('invalid', '附件内容不能为空');
  }
  if (buffer.length > ATTACHMENT_MAX_BYTES) {
    throw new DomainError('invalid', '附件大小不能超过 10 MB');
  }

  const sanitized = sanitizeBaseFilename(input.filename);
  const { stem, ext, rawExt } = splitStemAndExtension(sanitized);
  const magic = detectMagicFormat(buffer);

  let mimeType: string;
  let resolvedFilename: string;
  let fallbackStem: string;

  if (magic) {
    if (ext !== '' && !magic.allowedExts.includes(ext)) {
      throw new DomainError('invalid', '附件扩展名与文件内容不匹配');
    }
    const effectiveExt = ext === '' ? magic.canonicalExt : rawExt;
    fallbackStem = magic.kind === 'image' ? 'screenshot' : 'attachment';
    resolvedFilename = stem === '' ? `${fallbackStem}${effectiveExt}` : `${stem}${effectiveExt}`;
    mimeType =
      magic.kind === 'zip'
        ? (magic.mimeTypeByExt[ext === '' ? magic.canonicalExt : ext] ?? 'application/zip')
        : magic.mimeType;
  } else {
    if (ext === '' || !TEXT_EXTENSIONS.has(ext)) {
      throw new DomainError('invalid', '不支持的附件文件类型');
    }
    if (buffer.includes(0)) {
      throw new DomainError('invalid', '文本附件不允许包含空字节');
    }
    try {
      utf8FatalDecoder.decode(buffer);
    } catch {
      throw new DomainError('invalid', '文本附件必须是有效的 UTF-8 编码');
    }
    fallbackStem = 'attachment';
    resolvedFilename = stem === '' ? `${fallbackStem}${rawExt}` : `${stem}${rawExt}`;
    mimeType = 'text/plain';
  }

  const finalFilename = truncateFilenamePreservingExt(resolvedFilename, fallbackStem);
  const sha256 = createHash('sha256').update(buffer).digest('hex');

  return {
    filename: finalFilename,
    mimeType,
    sizeBytes: buffer.length,
    sha256,
  };
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value.toWellFormed()).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function buildContentDisposition(disposition: 'inline' | 'attachment', filename: string): string {
  const safeDisposition = disposition === 'inline' ? 'inline' : 'attachment';
  const sanitized = sanitizeBaseFilename(filename) || 'attachment';
  const { stem, rawExt } = splitStemAndExtension(sanitized);
  const safeAsciiExt = rawExt.replace(/[^\x21-\x7e]|["\\;]/g, '_');
  const asciiStem = stem.replace(/[^\x20-\x7e]|["\\;]/g, '_').trim();
  const asciiFallback = /[a-zA-Z0-9]/.test(asciiStem) ? `${asciiStem}${safeAsciiExt}` : `attachment${safeAsciiExt}`;
  const encoded = encodeRfc5987(sanitized);
  return `${safeDisposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}
