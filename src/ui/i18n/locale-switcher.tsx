'use client';

import { Languages } from 'lucide-react';
import { useLocale } from './locale-context';

export function LocaleSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useLocale();
  const nextLocale = locale === 'zh-CN' ? 'en' : 'zh-CN';

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => setLocale(nextLocale)}
        aria-label={t('app.localeSwitchTo')}
        title={t('app.localeSwitchTo')}
        className="flex h-9 w-[58px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Languages size={14} strokeWidth={1.75} aria-hidden="true" />
        <span>{t('app.localeShort')}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setLocale(nextLocale)}
      aria-label={t('app.localeSwitchTo')}
      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
    >
      <Languages size={14} strokeWidth={1.75} aria-hidden="true" />
      <span>{locale === 'zh-CN' ? 'English' : '简体中文'}</span>
    </button>
  );
}
