import { parseCustomFieldKey, type ColumnKey } from '@/shared/view-config';

const BUILTIN_COLUMN_WIDTH_CLASSES: Record<string, string> = {
  number: 'w-[96px]',
  title: 'w-[448px]',
  status: 'w-[120px]',
  assignee: 'w-[128px] px-1.5',
  type: 'w-[96px]',
  priority: 'w-[96px]',
  startDate: 'w-[160px] px-1.5',
  dueDate: 'w-[160px] px-1.5',
  estimateDays: 'w-[108px]',
};

export function columnWidthClass(column: ColumnKey): string {
  if (parseCustomFieldKey(column)) return 'w-[148px]';
  return BUILTIN_COLUMN_WIDTH_CLASSES[column] ?? 'w-[128px]';
}

export function ParentToggleIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      className={`h-[11px] w-[11px] transition-transform duration-150 ease-out${expanded ? ' rotate-90' : ''}`}
      viewBox="0 0 12 12"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M4.2 2.4a.6.6 0 0 1 .96-.48l4.2 3.36a.92.92 0 0 1 0 1.44l-4.2 3.36a.6.6 0 0 1-.96-.48V2.4Z" />
    </svg>
  );
}

export function SubtaskBranchIcon() {
  return (
    <svg className="h-[15px] w-[15px] shrink-0" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.5 2.5v6a3 3 0 0 0 3 3h5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="13" cy="11.5" r="1.15" fill="currentColor" />
    </svg>
  );
}

export function ParentRefIcon() {
  return (
    <svg className="h-3 w-3 shrink-0 text-[var(--ws-text-muted)]" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M3.75 2.25v5.25a2.5 2.5 0 0 0 2.5 2.5h4.25"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="11" cy="10" r="1" fill="currentColor" />
    </svg>
  );
}
