'use client';

import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { formatMarkdownImageInsert, type WorkItemAttachment } from '@/shared/attachments';
import type { Id } from '@/shared/contracts';
import type { LightboxImage } from './attachment-lightbox';
import {
  extractClipboardImages,
  formatDescriptionImageBlock,
  hasTransferFiles,
  insertTextAtSelection,
  uploadItemAttachment,
} from './attachment-upload';
import { useLocale } from '@/ui/i18n/locale-context';
import { RequiredMark } from '@/ui/workspace/required-field-helpers';
import { SafeMarkdown } from './safe-markdown';

type Props = {
  projectId: Id;
  itemId: Id;
  descId: string;
  mode: 'page' | 'drawer';
  description: string;
  preview: boolean;
  disabled: boolean;
  required?: boolean;
  onPreviewChange?: (preview: boolean) => void;
  onChange: (next: string) => void;
  onApplyDescription: (transform: (current: string) => string) => void;
  onAttachmentUploaded: (attachment: WorkItemAttachment) => void;
  onPreviewImage: (image: LightboxImage) => void;
};

/**
 * Editable work item description field with Markdown preview and clipboard/drop screenshot upload.
 */
export function DescriptionField({
  projectId,
  itemId,
  descId,
  mode,
  description,
  preview,
  disabled,
  required = false,
  onPreviewChange,
  onChange,
  onApplyDescription,
  onAttachmentUploaded,
  onPreviewImage,
}: Props) {
  const { t } = useLocale();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const uploadQueueRef = useRef(Promise.resolve());
  const [activeUploads, setActiveUploads] = useState(0);
  const [draggingFile, setDraggingFile] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const uploading = activeUploads > 0;

  function handleUploadImages(files: File[]) {
    if (disabled || files.length === 0) return;
    setUploadError('');
    setActiveUploads((count) => count + 1);
    const task = uploadQueueRef.current.then(async () => {
      const errors: string[] = [];
      const snippets: string[] = [];
      try {
        for (const file of files) {
          const result = await uploadItemAttachment(projectId, itemId, file, t);
          if (!result.ok) {
            errors.push(
              files.length === 1 ? result.error : t('dtl.fileError', { name: file.name, error: result.error }),
            );
            continue;
          }
          onAttachmentUploaded(result.attachment);
          snippets.push(formatMarkdownImageInsert(result.attachment.filename, result.attachment.url));
        }
        if (snippets.length > 0) {
          const combined = snippets.join('\n');
          const el = textareaRef.current;
          const rawStart = el?.selectionStart;
          const rawEnd = el?.selectionEnd;
          let nextCursor = 0;
          onApplyDescription((current) => {
            const safeStart = Math.min(rawStart ?? current.length, current.length);
            const safeEnd = Math.min(Math.max(safeStart, rawEnd ?? safeStart), current.length);
            const block = formatDescriptionImageBlock(current, combined, safeStart, safeEnd);
            const inserted = insertTextAtSelection(current, block, safeStart, safeEnd);
            nextCursor = inserted.cursor;
            return inserted.value;
          });
          requestAnimationFrame(() => {
            const target = textareaRef.current;
            if (!target) return;
            target.focus();
            target.setSelectionRange(nextCursor, nextCursor);
          });
        }
        if (errors.length > 0) {
          setUploadError(errors.join(t('dtl.errorSeparator')));
        }
      } finally {
        setActiveUploads((count) => Math.max(0, count - 1));
      }
    });
    uploadQueueRef.current = task.catch(() => {});
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const images = extractClipboardImages(event.clipboardData);
    if (images.length === 0) return;
    event.preventDefault();
    void handleUploadImages(images);
  }

  function handleDragOver(event: DragEvent<HTMLTextAreaElement>) {
    if (!disabled && hasTransferFiles(event.dataTransfer)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDraggingFile(true);
    }
  }

  function handleDrop(event: DragEvent<HTMLTextAreaElement>) {
    setDraggingFile(false);
    if (disabled) return;
    const images = extractClipboardImages(event.dataTransfer);
    if (images.length > 0) {
      event.preventDefault();
      void handleUploadImages(images);
      return;
    }
    if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
      event.preventDefault();
      setUploadError(t('dtl.desc.onlyImages'));
    }
  }

  return (
    <div className="app-field flex-1 min-h-[90px] has-[.item-description-header]:min-h-[124px] [&_textarea]:min-h-0 [&_textarea]:flex-1 [&_.item-description-preview]:min-h-0 [&_.item-description-preview]:flex-1 [&_.item-description-preview]:overflow-y-auto">
      <div className={onPreviewChange ? 'item-description-header' : 'sr-only'}>
        <label id={`${descId}-label`} className="app-label" htmlFor={preview ? undefined : descId}>
          {t('dtl.desc.label')}
          {required && <RequiredMark />}
        </label>
        {onPreviewChange && <DescriptionToggle preview={preview} onPreviewChange={onPreviewChange} />}
      </div>

      {preview ? (
        <div className="item-description-preview" role="region" aria-labelledby={`${descId}-label`}>
          {description.trim() ? (
            <SafeMarkdown
              source={description}
              className="item-markdown"
              attachmentProjectId={projectId}
              onPreviewImage={onPreviewImage}
            />
          ) : (
            <p className="item-collaboration-empty">{t('dtl.desc.empty')}</p>
          )}
        </div>
      ) : (
        <textarea
          id={descId}
          ref={textareaRef}
          className={
            draggingFile
              ? 'app-textarea item-detail-desc-textarea border-[var(--ws-primary)] bg-[var(--ws-primary-soft)]'
              : 'app-textarea item-detail-desc-textarea'
          }
          name="description"
          value={description}
          onChange={(event) => onChange(event.currentTarget.value)}
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDragLeave={() => setDraggingFile(false)}
          onDrop={handleDrop}
          rows={mode === 'drawer' ? 3 : 10}
          maxLength={50_000}
          aria-required={required || undefined}
          placeholder={t('dtl.desc.placeholder')}
          disabled={disabled}
        />
      )}

      {uploading && (
        <span aria-live="polite" className="text-xs font-medium text-[var(--ws-primary)]">
          {t('dtl.desc.uploading')}
        </span>
      )}
      {uploadError && (
        <p role="alert" className="ws-alert m-0">
          {uploadError}
        </p>
      )}
    </div>
  );
}

export function DescriptionToggle({
  preview,
  onPreviewChange,
}: {
  preview: boolean;
  onPreviewChange: (preview: boolean) => void;
}) {
  const { t } = useLocale();
  return (
    <div className="item-description-toggle" role="group" aria-label={t('dtl.desc.modeAria')}>
      <button type="button" aria-pressed={!preview} onClick={() => onPreviewChange(false)}>
        {t('dtl.edit')}
      </button>
      <button type="button" aria-pressed={preview} onClick={() => onPreviewChange(true)}>
        {t('dtl.desc.preview')}
      </button>
    </div>
  );
}
