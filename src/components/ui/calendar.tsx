'use client';

import { format, type Locale } from 'date-fns';
import { zhCN } from 'date-fns/locale/zh-CN';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DayPicker, type DayPickerProps } from 'react-day-picker';

import { cn } from '@/lib/utils';

export type CalendarProps = DayPickerProps & {
  /** date-fns 格式串，用于月份标题。 */
  captionFormat?: string;
  previousLabel?: string;
  nextLabel?: string;
};

export function Calendar({
  className,
  classNames,
  showOutsideDays,
  numberOfMonths,
  locale = zhCN,
  captionFormat = 'yyyy年M月',
  previousLabel = '上一月',
  nextLabel = '下一月',
  weekStartsOn = 1,
  ...props
}: CalendarProps) {
  const resolvedShowOutsideDays = showOutsideDays ?? (numberOfMonths === undefined || numberOfMonths <= 1);
  return (
    <DayPicker
      locale={locale}
      weekStartsOn={weekStartsOn}
      numberOfMonths={numberOfMonths}
      showOutsideDays={resolvedShowOutsideDays}
      formatters={{
        formatCaption: (month) => format(month, captionFormat, { locale: locale as Locale }),
        ...props.formatters,
      }}
      labels={{
        labelPrevious: () => previousLabel,
        labelNext: () => nextLabel,
        ...props.labels,
      }}
      className={cn('p-1 text-foreground select-none', className)}
      classNames={{
        root: 'relative mx-auto w-fit',
        months: 'relative flex flex-col gap-4 sm:flex-row',
        month: 'flex flex-col gap-2',
        month_caption: 'relative flex h-8 items-center justify-center px-8',
        caption_label: 'text-[13px] font-semibold tracking-tight text-foreground',
        nav: 'pointer-events-none absolute inset-x-0 top-0 z-10 flex h-8 items-center justify-between',
        button_previous:
          'pointer-events-auto inline-flex size-7 cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] border border-transparent bg-transparent text-muted-foreground transition-colors hover:border-[var(--ws-border)] hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
        button_next:
          'pointer-events-auto inline-flex size-7 cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] border border-transparent bg-transparent text-muted-foreground transition-colors hover:border-[var(--ws-border)] hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
        month_grid: 'w-full border-collapse',
        weekdays: 'flex',
        weekday: 'w-8 py-1 text-center text-[11px] font-medium text-muted-foreground',
        weeks: 'flex flex-col gap-0.5',
        week: 'flex w-full',
        day: 'relative size-8 p-0 text-center text-[13px] focus-within:relative focus-within:z-20',
        day_button:
          'inline-flex size-8 cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] text-[13px] font-normal text-foreground transition-colors hover:bg-muted focus-visible:rounded-[var(--ws-radius-sm)] focus-visible:outline-none focus-visible:shadow-[var(--ws-focus-ring)]',
        selected:
          '[&:not(.rdp-range-middle)>button]:bg-[var(--ws-primary)] [&>button]:font-medium [&:not(.rdp-range-middle)>button]:text-primary-foreground [&:not(.rdp-range-middle)>button]:hover:bg-[var(--ws-primary-hover)]',
        range_start:
          'rounded-l-[var(--ws-radius-sm)] bg-[var(--ws-primary-soft)] [&>button]:bg-[var(--ws-primary)] [&>button]:font-medium [&>button]:text-primary-foreground [&>button]:hover:bg-[var(--ws-primary-hover)]',
        range_end:
          'rounded-r-[var(--ws-radius-sm)] bg-[var(--ws-primary-soft)] [&>button]:bg-[var(--ws-primary)] [&>button]:font-medium [&>button]:text-primary-foreground [&>button]:hover:bg-[var(--ws-primary-hover)]',
        range_middle:
          'rdp-range-middle bg-[var(--ws-primary-soft)] [&>button]:rounded-none [&>button]:bg-transparent [&>button]:text-[var(--ws-primary-hover)]! [&>button]:hover:bg-[var(--ws-primary-soft)]',
        today:
          '[&>button]:font-semibold [&>button]:text-[var(--ws-primary)] [&:not(.rdp-range-middle)>button]:ring-1 [&:not(.rdp-range-middle)>button]:ring-focus-tint [&.rdp-range-middle>button]:rounded-[var(--ws-radius-sm)] [&.rdp-range-middle>button]:ring-1 [&.rdp-range-middle>button]:ring-inset [&.rdp-range-middle>button]:ring-focus-tint',
        outside: '[&>button]:text-muted-foreground',
        disabled: '[&>button]:pointer-events-none [&>button]:opacity-40',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === 'left' ? (
            <ChevronLeft size={15} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <ChevronRight size={15} strokeWidth={1.75} aria-hidden="true" />
          ),
        ...props.components,
      }}
      {...props}
    />
  );
}
