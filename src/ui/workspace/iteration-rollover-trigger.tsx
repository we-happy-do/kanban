'use client';

import { RefreshCw } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { Id } from '@/shared/contracts';
import { useLocale } from '@/ui/i18n/locale-context';

const LazyIterationRolloverDialog = dynamic(
  () => import('./iteration-rollover-dialog').then((mod) => ({ default: mod.IterationRolloverDialog })),
  { ssr: false },
);

export type IterationRolloverTriggerProps = {
  projectId: Id;
  projectCode?: string;
  iterationId: Id;
  iterationName: string;
  navigateOnSuccess?: boolean;
  className?: string;
};

/**
 * SSR-rendered rollover trigger button that lazy-loads the heavy rollover dialog chunk
 * only when the user actually clicks it, preventing header/table CLS layout shifts.
 */
export function IterationRolloverTrigger({
  projectId,
  projectCode,
  iterationId,
  iterationName,
  navigateOnSuccess = false,
  className = 'ws-btn',
}: IterationRolloverTriggerProps) {
  const { t } = useLocale();
  const [openSeq, setOpenSeq] = useState(0);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setOpenSeq((n) => n + 1);
          setOpen(true);
        }}
      >
        <RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />
        {t('shl.wk.rlButton')}
      </button>
      {open && (
        <LazyIterationRolloverDialog
          key={openSeq}
          projectId={projectId}
          projectCode={projectCode}
          iterationId={iterationId}
          iterationName={iterationName}
          navigateOnSuccess={navigateOnSuccess}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
