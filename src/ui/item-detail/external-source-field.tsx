'use client';

import { ExternalLink } from 'lucide-react';
import { toSafeHttpUrl } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';

/** Compact read-only external ticket key and link displayed when present. */
export function ExternalSourceField({
  externalKey,
  externalUrl,
}: {
  externalKey: string | null;
  externalUrl: string | null;
}) {
  const { t } = useLocale();
  const key = externalKey?.trim() || null;
  const url = externalUrl?.trim() || null;
  if (!key && !url) return null;

  const safeUrl = toSafeHttpUrl(url);
  const label = key ? t('dtl.ed.externalKey') : t('dtl.ed.externalSource');

  return (
    <div className="app-field col-span-full">
      <span className="item-rail-label">{label}</span>
      <div className="item-readonly-value">
        {safeUrl ? (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={url ?? undefined}
            className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-primary hover:text-[var(--ws-primary-hover)] hover:underline"
          >
            <span className={key ? 'truncate font-mono text-[12px]' : 'truncate text-[12px]'}>{key ?? safeUrl}</span>
            <ExternalLink size={12} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
          </a>
        ) : (
          <span className="truncate font-mono text-[12px] text-foreground" title={key ?? url ?? undefined}>
            {key ?? url}
          </span>
        )}
      </div>
    </div>
  );
}
