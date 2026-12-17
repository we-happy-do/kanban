'use client';

import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { Toaster as SonnerToaster, type ToasterProps } from 'sonner';

export function Toaster({
  icons,
  toastOptions,
  closeLabel = '关闭提示',
  ...props
}: ToasterProps & { closeLabel?: string }) {
  return (
    <SonnerToaster
      position="bottom-right"
      offset={{ bottom: 64, right: 16 }}
      mobileOffset={{ bottom: 64, right: 12, left: 12 }}
      closeButton
      richColors={false}
      icons={{
        success: (
          <CheckCircle2
            size={16}
            strokeWidth={1.75}
            aria-hidden="true"
            style={{ color: 'var(--ws-status-completed-fg)' }}
          />
        ),
        error: <AlertCircle size={16} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--ws-danger-fg)' }} />,
        info: <Info size={16} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--ws-primary)' }} />,
        ...icons,
      }}
      toastOptions={{
        closeButtonAriaLabel: closeLabel,
        ...toastOptions,
        style: {
          background: 'var(--ws-surface)',
          border: '1px solid var(--ws-border)',
          color: 'var(--ws-text)',
          boxShadow: 'var(--ws-shadow-md)',
          borderRadius: 'var(--ws-radius-md)',
          fontSize: '13px',
          ...toastOptions?.style,
        },
      }}
      {...props}
    />
  );
}
