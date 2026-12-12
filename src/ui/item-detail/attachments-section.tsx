'use client';

import { Download, FileText, ImageOff, Trash2, Upload, X } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { deleteAttachmentAction } from '@/actions/attachments';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { ATTACHMENT_MAX_COUNT_PER_ITEM, formatAttachmentSize, type WorkItemAttachment } from '@/shared/attachments';
import type { Id } from '@/shared/contracts';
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
      aria-label={`预览图片 ${attachment.filename}`}
      className="relative flex aspect-[4/3] w-full cursor-zoom-in items-center justify-center overflow-hidden border-0 bg-[var(--ws-surface)] p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ws-primary)]"
    >
      {failed ? (
        <span className="flex flex-col items-center gap-1 px-2 text-center text-xs text-[var(--ws-text-muted)]">
          <ImageOff className="size-5" aria-hidden="true" />
          <span>图片无法加载</span>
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
          errors.push(`单工作项最多上传 ${ATTACHMENT_MAX_COUNT_PER_ITEM} 个附件`);
          break;
        }
        const result = await uploadItemAttachment(projectId, itemId, file);
        if (result.ok) {
          current = mergeUploadedAttachment(current, result.attachment);
          if (onAttachmentAdded) {
            onAttachmentAdded(result.attachment);
          } else {
            onAttachmentsChange(current);
          }
        } else {
          errors.push(files.length === 1 ? result.error : `${file.name}：${result.error}`);
        }
      }
      if (errors.length > 0) {
        setError(errors.join('；'));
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
      setError(`单工作项最多上传 ${ATTACHMENT_MAX_COUNT_PER_ITEM} 个附件`);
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
      notifySuccess('已删除附件');
    } catch {
      setDeleteError('删除附件失败，请重试。');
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
            附件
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
              aria-label="选择上传附件文件"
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
              上传附件
            </Button>
          </>
        ) : (
          !readOnly && (
            <span className="text-xs text-[var(--ws-text-muted)]">
              已达附件上限（最多 {ATTACHMENT_MAX_COUNT_PER_ITEM} 个）
            </span>
          )
        )}
      </div>

      <div className="app-card-body flex min-w-0 flex-col gap-3">
        {dragging && canUpload && (
          <div className="rounded-[var(--ws-radius-sm)] border-2 border-dashed border-[var(--ws-primary)] bg-[var(--ws-primary-soft)] px-3 py-2 text-center text-xs font-medium text-[var(--ws-primary)]">
            松开上传附件
          </div>
        )}

        {uploading && (
          <p aria-live="polite" className="m-0 text-xs font-medium text-[var(--ws-primary)]">
            正在上传…
          </p>
        )}

        {error && (
          <p role="alert" className="ws-alert m-0">
            {error}
          </p>
        )}

        {attachments.length === 0 ? (
          <p className="item-collaboration-empty">
            {readOnly ? '暂无附件' : '暂无附件，支持点击上传、拖拽文件到此处，或在描述/评论框直接粘贴截图'}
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
                            aria-label={`下载 ${att.filename}`}
                            title="下载"
                            className="inline-flex size-6 items-center justify-center rounded-[var(--ws-radius-sm)] text-[var(--ws-text-secondary)] hover:bg-[var(--ws-surface-hover)] hover:text-[var(--ws-text)]"
                          >
                            <Download className="size-3.5" aria-hidden="true" />
                          </a>
                          {canDelete(att) && (
                            <button
                              type="button"
                              aria-label={`删除 ${att.filename}`}
                              title="删除"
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
                        aria-label={`下载 ${att.filename}`}
                        className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7 px-2 text-xs')}
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        下载
                      </a>
                      {canDelete(att) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`删除 ${att.filename}`}
                          disabled={deleting && confirmTarget?.id === att.id}
                          onClick={() => {
                            setDeleteError('');
                            setConfirmTarget(att);
                          }}
                          className="h-7 border-[var(--ws-danger-border)] px-2 text-xs text-[var(--ws-danger-fg)] hover:border-destructive hover:bg-[var(--ws-danger-bg)] hover:text-[var(--ws-danger-fg)]"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          删除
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
                <DialogTitle>确认删除附件</DialogTitle>
                <button
                  type="button"
                  className="ws-btn shrink-0 px-2"
                  aria-label="关闭弹窗"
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
                  确定要删除附件「<strong>{confirmTarget.filename}</strong>」吗？此操作不可恢复。
                </p>
                {confirmTarget.isImage && (
                  <p className="m-0 rounded-[var(--ws-radius-sm)] border border-[var(--ws-warn-border)] bg-[var(--ws-warn-bg)] px-3 py-2 text-xs text-[var(--ws-warn-fg)]">
                    如果描述或评论引用了此图片，删除后引用处将不再显示。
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
                  取消
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                >
                  {deleting ? '删除中…' : '确认删除'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
