'use client';

import { Download, FileText, ImageOff, Trash2, Upload, X } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { deleteAttachmentAction } from '@/actions/attachments';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { ATTACHMENT_MAX_COUNT_PER_ITEM, formatAttachmentSize, type WorkItemAttachment } from '@/shared/attachments';
import type { Id } from '@/shared/contracts';
import { useLocale } from '@/ui/i18n/locale-context';
import { LocalTime } from '@/ui/reporting/local-time';
import { notifySuccess } from '@/ui/workspace/toast';
import type { LightboxImage } from './attachment-lightbox';
import {
  extractDroppedFiles,
  hasTransferFiles,
  mergeUploadedAttachment,
  removeAttachmentById,
  uploadItemAttachment,
} from './attachment-upload';

type Props = {
  projectId: Id;
  itemId: Id;
  attachments: WorkItemAttachment[];
  currentUserId: Id;
  isProjectAdmin: boolean;
  readOnly: boolean;
  onAttachmentsChange: (attachments: WorkItemAttachment[]) => void;
  onAttachmentAdded?: (attachment: WorkItemAttachment) => void;
  onAttachmentRemoved?: (attachmentId: Id) => void;
  onPreviewImage?: (image: LightboxImage) => void;
};

function AttachmentThumbnail({
  attachment,
  onPreview,
}: {
  attachment: WorkItemAttachment;
  onPreview?: (image: LightboxImage) => void;
}) {
  const { t } = useLocale();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl === attachment.url;

  return (
    <button
      type="button"
      onClick={() =>
        onPreview?.({
          src: attachment.url,
          alt: attachment.filename,
          filename: attachment.filename,
          sizeBytes: attachment.sizeBytes,
        })
      }
      aria-label={t('dtl.att.previewImage', { name: attachment.filename })}
      className="relative flex aspect-[4/3] w-full cursor-zoom-in items-center justify-center overflow-hidden border-0 bg-[var(--ws-surface)] p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ws-primary)]"
    >
      {failed ? (
        <span className="flex flex-col items-center gap-1 px-2 text-center text-xs text-[var(--ws-text-muted)]">
          <ImageOff className="size-5" aria-hidden="true" />
          <span>{t('dtl.att.imageFailed')}</span>
        </span>
      ) : (
        <img
          src={attachment.url}
          alt={attachment.filename}
          loading="lazy"
          onError={() => setFailedUrl(attachment.url)}
          className="h-full w-full object-cover"
        />
      )}
    </button>
  );
}

/**
 * Work item attachment panel supporting file upload, drag-and-drop, image lightbox preview, download, and deletion.
 */
export function AttachmentsSection({
  projectId,
  itemId,
  attachments,
  currentUserId,
  isProjectAdmin,
  readOnly,
  onAttachmentsChange,
  onAttachmentAdded,
  onAttachmentRemoved,
  onPreviewImage,
}: Props) {
  const { t } = useLocale();
  const headingId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadingRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<WorkItemAttachment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const imageAttachments = attachments.filter((att) => att.isImage);
  const fileAttachments = attachments.filter((att) => !att.isImage);
  const canUpload = !readOnly && attachments.length < ATTACHMENT_MAX_COUNT_PER_ITEM;
  const canDelete = (att: WorkItemAttachment) => !readOnly && (att.uploadedBy.id === currentUserId || isProjectAdmin);

  async function uploadFiles(files: File[]) {
    if (readOnly || uploadingRef.current || files.length === 0) return;
    uploadingRef.current = true;
    setError('');
    setUploading(true);
    let current = attachments;
    const errors: string[] = [];
    try {
      for (const file of files) {
        if (current.length >= ATTACHMENT_MAX_COUNT_PER_ITEM) {
          errors.push(t('dtl.att.maxCount', { max: ATTACHMENT_MAX_COUNT_PER_ITEM }));
          break;
        }
        const result = await uploadItemAttachment(projectId, itemId, file, t);
        if (result.ok) {
          current = mergeUploadedAttachment(current, result.attachment);
          if (onAttachmentAdded) {
            onAttachmentAdded(result.attachment);
          } else {
            onAttachmentsChange(current);
          }
        } else {
          errors.push(files.length === 1 ? result.error : t('dtl.fileError', { name: file.name, error: result.error }));
        }
      }
      if (errors.length > 0) {
        setError(errors.join(t('dtl.errorSeparator')));
      }
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
    event.currentTarget.value = '';
    if (readOnly || uploading || uploadingRef.current) return;
    void uploadFiles(selected);
  }

  function handleDragEnter(event: DragEvent<HTMLElement>) {
    if (!canUpload || uploading || uploadingRef.current || !hasTransferFiles(event.dataTransfer)) return;
    event.preventDefault();
    setDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (readOnly || !hasTransferFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (!canUpload || uploading || uploadingRef.current) {
      event.dataTransfer.dropEffect = 'none';
      setDragging(false);
      return;
    }
    event.dataTransfer.dropEffect = 'copy';
    setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    if (readOnly) return;
    const files = extractDroppedFiles(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    setDragging(false);
    if (!canUpload) {
      setError(t('dtl.att.maxCount', { max: ATTACHMENT_MAX_COUNT_PER_ITEM }));
      return;
    }
    if (uploading || uploadingRef.current) return;
    void uploadFiles(files);
  }

  async function handleConfirmDelete() {
    if (!confirmTarget || deleting) return;
    const target = confirmTarget;
    setDeleteError('');
    setDeleting(true);
    try {
      const result = await deleteAttachmentAction(projectId, itemId, target.id);
      if (!result.ok) {
        setDeleteError(result.error);
        return;
      }
      if (onAttachmentRemoved) {
        onAttachmentRemoved(target.id);
      } else {
        onAttachmentsChange(removeAttachmentById(attachments, target.id));
      }
      setConfirmTarget(null);
      notifySuccess(t('dtl.att.deleted'));
    } catch {
      setDeleteError(t('dtl.att.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section
      className="app-card item-collaboration-card"
      aria-labelledby={headingId}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="app-card-header">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id={headingId} className="app-card-title">
            {t('dtl.att.heading')}
          </h2>
          <span className="app-card-meta tabular-nums">
            {attachments.length} / {ATTACHMENT_MAX_COUNT_PER_ITEM}
          </span>
        </div>
        {canUpload ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              aria-label={t('dtl.att.pickAria')}
              disabled={uploading}
              onChange={handleFileInputChange}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              {t('dtl.att.upload')}
            </Button>
          </>
        ) : (
          !readOnly && (
            <span className="text-xs text-[var(--ws-text-muted)]">
              {t('dtl.att.limitReached', { max: ATTACHMENT_MAX_COUNT_PER_ITEM })}
            </span>
          )
        )}
      </div>

      <div className="app-card-body flex min-w-0 flex-col gap-3 has-[>.sr-only:only-child]:p-0">
        {dragging && canUpload && (
          <div className="rounded-[var(--ws-radius-sm)] border-2 border-dashed border-[var(--ws-primary)] bg-[var(--ws-primary-soft)] px-3 py-2 text-center text-xs font-medium text-[var(--ws-primary)]">
            {t('dtl.att.dropHint')}
          </div>
        )}

        {uploading && (
          <p aria-live="polite" className="m-0 text-xs font-medium text-[var(--ws-primary)]">
            {t('dtl.att.uploading')}
          </p>
        )}

        {error && (
          <p role="alert" className="ws-alert m-0">
            {error}
          </p>
        )}

        {attachments.length === 0 ? (
          <p className={readOnly ? 'item-collaboration-empty' : 'sr-only'}>
            {readOnly ? t('dtl.att.emptyReadOnly') : t('dtl.att.empty')}
          </p>
        ) : (
          <>
            {imageAttachments.length > 0 && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {imageAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex min-w-0 flex-col overflow-hidden rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)]"
                  >
                    <AttachmentThumbnail attachment={att} onPreview={onPreviewImage} />
                    <div className="flex min-w-0 flex-col gap-1 border-t border-[var(--ws-border)] bg-[var(--ws-surface)] p-2">
                      <span className="truncate text-xs font-medium text-[var(--ws-text)]" title={att.filename}>
                        {att.filename}
                      </span>
                      <div className="flex min-w-0 items-center justify-between gap-1 text-[11px] text-[var(--ws-text-muted)]">
                        <span className="shrink-0 tabular-nums">{formatAttachmentSize(att.sizeBytes)}</span>
                        <div className="flex shrink-0 items-center gap-1">
                          <a
                            href={`${att.url}?download=1`}
                            download={att.filename}
                            aria-label={t('dtl.att.downloadAria', { name: att.filename })}
                            title={t('dtl.img.download')}
                            className="inline-flex size-6 items-center justify-center rounded-[var(--ws-radius-sm)] text-[var(--ws-text-secondary)] hover:bg-[var(--ws-surface-hover)] hover:text-[var(--ws-text)]"
                          >
                            <Download className="size-3.5" aria-hidden="true" />
                          </a>
                          {canDelete(att) && (
                            <button
                              type="button"
                              aria-label={t('dtl.att.deleteAria', { name: att.filename })}
                              title={t('dtl.delete')}
                              disabled={deleting && confirmTarget?.id === att.id}
                              onClick={() => {
                                setDeleteError('');
                                setConfirmTarget(att);
                              }}
                              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] border-0 bg-transparent p-0 text-[var(--ws-danger-fg)] hover:bg-[var(--ws-danger-bg)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {fileAttachments.length > 0 && (
              <ul className="m-0 flex list-none flex-col divide-y divide-[var(--ws-border)] rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface)] p-0">
                {fileAttachments.map((att) => (
                  <li
                    key={att.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <FileText className="size-4 shrink-0 text-[var(--ws-text-muted)]" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-[var(--ws-text)]" title={att.filename}>
                          {att.filename}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ws-text-muted)]">
                          <span className="tabular-nums">{formatAttachmentSize(att.sizeBytes)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{att.uploadedBy.displayName}</span>
                          <span aria-hidden="true">·</span>
                          <LocalTime value={att.createdAt} mode="relative" />
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <a
                        href={`${att.url}?download=1`}
                        download={att.filename}
                        aria-label={t('dtl.att.downloadAria', { name: att.filename })}
                        className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7 px-2 text-xs')}
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        {t('dtl.img.download')}
                      </a>
                      {canDelete(att) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={t('dtl.att.deleteAria', { name: att.filename })}
                          disabled={deleting && confirmTarget?.id === att.id}
                          onClick={() => {
                            setDeleteError('');
                            setConfirmTarget(att);
                          }}
                          className="h-7 border-[var(--ws-danger-border)] px-2 text-xs text-[var(--ws-danger-fg)] hover:border-destructive hover:bg-[var(--ws-danger-bg)] hover:text-[var(--ws-danger-fg)]"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          {t('dtl.delete')}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <Dialog
        open={Boolean(confirmTarget)}
        preventClose={deleting}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleting) {
            setDeleteError('');
            setConfirmTarget(null);
          }
        }}
      >
        <DialogContent backdropClassName="z-[60]" className="z-[60]">
          {confirmTarget && (
            <>
              <DialogHeader className="min-w-0">
                <DialogTitle>{t('dtl.att.confirmTitle')}</DialogTitle>
                <button
                  type="button"
                  className="ws-btn shrink-0 px-2"
                  aria-label={t('dtl.att.closeDialog')}
                  disabled={deleting}
                  onClick={() => {
                    setDeleteError('');
                    setConfirmTarget(null);
                  }}
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </DialogHeader>
              <div className="flex flex-col gap-3 px-4.5 py-4 text-sm text-[var(--ws-text)]">
                <p className="m-0 break-all">
                  {t('dtl.att.confirmBefore')}
                  <strong>{confirmTarget.filename}</strong>
                  {t('dtl.att.confirmAfter')}
                </p>
                {confirmTarget.isImage && (
                  <p className="m-0 rounded-[var(--ws-radius-sm)] border border-[var(--ws-warn-border)] bg-[var(--ws-warn-bg)] px-3 py-2 text-xs text-[var(--ws-warn-fg)]">
                    {t('dtl.att.imageRefWarn')}
                  </p>
                )}
                {deleteError && (
                  <p role="alert" className="ws-alert m-0">
                    {deleteError}
                  </p>
                )}
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteError('');
                    setConfirmTarget(null);
                  }}
                >
                  {t('dtl.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                >
                  {deleting ? t('dtl.att.deleting') : t('dtl.att.confirmDelete')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
