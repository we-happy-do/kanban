'use client';

import { useId, type ReactNode } from 'react';
import { DescriptionToggle } from './description-field';
import { RequiredMark } from '@/ui/workspace/required-field-helpers';
import { useLocale } from '@/ui/i18n/locale-context';

/** `description` stacks description, checklist and attachments; `hierarchy` holds subtasks/links; `activity` holds comments and history. */
export type DetailTabKey = 'description' | 'hierarchy' | 'activity';

export type DetailTabCounts = {
  hierarchyLabel: string | null;
  activityCount: number;
};

export function ItemDetailTabs({
  activeTab,
  onSelect,
  counts,
  description,
  children,
}: {
  activeTab: DetailTabKey;
  onSelect: (tab: DetailTabKey) => void;
  counts: DetailTabCounts;
  description?: { preview: boolean; onPreviewChange: (value: boolean) => void; required: boolean };
  children: ReactNode;
}) {
  const id = useId();
  const { t } = useLocale();
  const tabs: Array<{ key: DetailTabKey; label: string; badge?: string | null }> = [
    { key: 'description', label: t('dtl.tabs.description') },
    { key: 'hierarchy', label: t('dtl.tabs.hierarchy'), badge: counts.hierarchyLabel },
    {
      key: 'activity',
      label: t('dtl.tabs.activity'),
      badge: counts.activityCount > 0 ? String(counts.activityCount) : null,
    },
  ];

  return (
    <>
      <div className="item-detail-tabbar flex shrink-0 flex-wrap items-center justify-between gap-x-1 border-b border-border px-4">
        <div role="tablist" aria-label={t('dtl.tabs.ariaLabel')} className="flex items-center gap-3 overflow-x-auto">
          {tabs.map((tab, index) => {
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={id + '-' + tab.key}
                aria-controls={id}
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                onKeyDown={(event) => {
                  const next = {
                    ArrowRight: (index + 1) % tabs.length,
                    ArrowLeft: (index + tabs.length - 1) % tabs.length,
                    Home: 0,
                    End: tabs.length - 1,
                  };
                  if (!Object.hasOwn(next, event.key)) return;
                  event.preventDefault();
                  const key = tabs[next[event.key as keyof typeof next]].key;
                  onSelect(key);
                  document.getElementById(id + '-' + key)?.focus();
                }}
                onClick={() => onSelect(tab.key)}
                className={`relative inline-flex h-9 items-center gap-1.5 border-b-2 text-[13px] font-medium whitespace-nowrap transition-colors ${
                  selected
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>
                  {tab.label}
                  {tab.key === 'description' && description?.required && <RequiredMark />}
                </span>
                {tab.badge && (
                  <span
                    className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-medium tabular-nums ${
                      selected ? 'bg-accent text-primary' : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {description && activeTab === 'description' && (
          <div className="ml-auto [&_button]:px-1.5 [&_button]:py-1 [&_button]:text-xs">
            <DescriptionToggle {...description} />
          </div>
        )}
      </div>
      <div
        className="item-detail-tabpanel has-[>.item-desc-panel:not([hidden])]:pb-0"
        role="tabpanel"
        id={id}
        aria-labelledby={id + '-' + activeTab}
      >
        {children}
      </div>
    </>
  );
}
