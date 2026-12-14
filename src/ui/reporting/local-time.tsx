'use client';

import { useSyncExternalStore } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useLocale } from '../i18n/locale-context';
import { formatRelativeZh } from '@/ui/date/date-utils';

const subscribe = () => () => {};
const ready = () => true;
const server = () => false;

function formatExact(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'medium' });
}

export function LocalTime({ value, mode = 'exact' }: { value: string; mode?: 'relative' | 'exact' }) {
  const { locale, t } = useLocale();
  const browser = useSyncExternalStore(subscribe, ready, server);

  if (!browser) {
    return (
      <time dateTime={value} title={value} className="tabular-nums">
        {value}
      </time>
    );
  }

  const exact = formatExact(value, locale);
  if (mode === 'relative') {
    const relative = formatRelativeZh(value, undefined, t);
    return (
      <Tooltip>
        <TooltipTrigger render={<time dateTime={value} className="cursor-default tabular-nums" />}>
          {relative}
        </TooltipTrigger>
        <TooltipContent>{exact}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <time dateTime={value} title={exact} className="tabular-nums">
      {exact}
    </time>
  );
}
