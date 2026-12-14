'use client';

import { useLocale } from '@/ui/i18n/locale-context';

/** `description` stacks description, checklist and attachments; `hierarchy` holds subtasks/links; `activity` holds comments and history. */
export type DetailTabKey = 'description' | 'hierarchy' | 'activity';

export type DetailTabCounts = {
  hierarchyLabel: string | null;
  activityCount: number;
};

export function ItemDetailTabBar({
  activeTab,
  onSelect,
  counts,
}: {
  activeTab: DetailTabKey;
  onSelect: (tab: DetailTabKey) => void;
  counts: DetailTabCounts;
}) {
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
    <div
      role="tablist"
      aria-label={t('dtl.tabs.ariaLabel')}
      className="flex shrink-0 items-center gap-4 overflow-x-auto border-b border-border px-4"
    >
      {tabs.map((tab) => {
        const selected = activeTab === tab.key;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(tab.key)}
            className={`relative inline-flex h-9 items-center gap-1.5 border-b-2 text-[13px] font-medium whitespace-nowrap transition-colors ${
              selected
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <span>{tab.label}</span>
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
  );
}
