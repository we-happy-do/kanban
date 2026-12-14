'use client';

import { Download, ImageOff, X } from 'lucide-react';
import { useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { formatAttachmentSize } from '@/shared/attachments';
import { useLocale } from '@/ui/i18n/locale-context';

export type LightboxImage = {
  src: string;
  alt: string;
  filename?: string;
  sizeBytes?: number;
};

function LightboxBody({ image, onClose }: { image: LightboxImage; onClose: () => void }) {
  const { t } = useLocale();
  const [failed, setFailed] = useState(false);
  const label = image.filename ?? (image.alt || t('dtl.img.preview'));

  return (
    <>
      <DialogHeader className="min-w-0">
        <DialogTitle className="min-w-0 truncate">{label}</DialogTitle>
        <button type="button" className="ws-btn shrink-0 px-2" aria-label={t('dtl.img.closePreview')} onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </DialogHeader>
      <div className="flex min-h-[12rem] flex-1 items-center justify-center overflow-auto bg-[var(--ws-surface-subtle)] p-4">
        {failed ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-[var(--ws-text-muted)]">
            <ImageOff className="size-8" aria-hidden="true" />
            <span>{t('dtl.img.deletedOrFailed')}</span>
          </div>
        ) : (
          <img
            src={image.src}
            alt={image.alt || label}
            onError={() => setFailed(true)}
            className="max-h-[75vh] max-w-full rounded-[var(--ws-radius-sm)] object-contain"
          />
        )}
      </div>
      <DialogFooter className="flex-wrap justify-between gap-2">
        {image.sizeBytes !== undefined ? (
          <span className="text-xs text-[var(--ws-text-muted)] tabular-nums">
            {formatAttachmentSize(image.sizeBytes)}
          </span>
        ) : (
          <span />
        )}
        <div className="flex shrink-0 items-center gap-2">
          {!failed && (
            <a
              href={`${image.src}?download=1`}
              download={image.filename}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              <Download className="size-3.5" aria-hidden="true" />
              {t('dtl.img.download')}
            </a>
          )}
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('dtl.close')}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

/**
 * Full-size image preview modal backed by the Base UI Dialog primitive.
 */
export function AttachmentLightbox({ image, onClose }: { image: LightboxImage | null; onClose: () => void }) {
  return (
    <Dialog
      open={Boolean(image)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        backdropClassName="z-[60]"
        className="z-[60] w-[min(64rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)]"
      >
        {image && <LightboxBody key={image.src} image={image} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
