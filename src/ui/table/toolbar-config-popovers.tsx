'use client';

import { ArrowDown, ArrowUp, ArrowUpDown, Layers } from 'lucide-react';
import { useState } from 'react';
import { defaultView, type BuiltinColumnKey, type ColumnKey, type GroupKey, type SortKey } from '@/shared/view-config';
import { useLocale } from '@/ui/i18n/locale-context';
import { WorkspacePopover } from '@/ui/workspace/popover';

const smallBtnClass = 'ws-btn h-6.5 px-2 text-xs';
const smallPrimaryBtnClass = 'ws-btn ws-btn-primary h-6.5 px-2 text-xs';
const selectClass =
  'app-select h-7.5 w-auto rounded-sm border border-input bg-card px-2 pr-7 text-[13px] text-foreground';

function swap<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function isDefaultSort(sort: readonly SortKey[]): boolean {
  return (
    sort.length === defaultView.sort.length &&
    sort.every((rule, index) => {
      const expected = defaultView.sort[index];
      return expected !== undefined && rule.key === expected.key && rule.direction === expected.direction;
    })
  );
}

export type GroupConfigPopoverProps = {
  configKey: string;
  groupBy: readonly GroupKey[];
  groupOptions: readonly GroupKey[];
  getColumnLabel: (key: ColumnKey) => string;
  onApply: (nextGroupBy: GroupKey[]) => void;
};

export function GroupConfigPopover({
  configKey,
  groupBy,
  groupOptions,
  getColumnLabel,
  onApply,
}: GroupConfigPopoverProps) {
  const { t } = useLocale();
  const [prevConfigKey, setPrevConfigKey] = useState(configKey);
  const [groupDraft, setGroupDraft] = useState<GroupKey[]>(() => [...groupBy]);

  if (prevConfigKey !== configKey) {
    setPrevConfigKey(configKey);
    setGroupDraft([...groupBy]);
  }

  return (
    <WorkspacePopover
      iconOnly
      label={t('tbl.tb.group')}
      icon={<Layers size={15} strokeWidth={1.75} aria-hidden="true" />}
      badge={groupBy.length}
      onDismiss={() => setGroupDraft([...groupBy])}
    >
      {(close) => (
        <div className="flex min-w-[17rem] flex-col gap-2.5">
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex items-center justify-between gap-1.5 text-[13px]">
              <label className="inline-flex items-center gap-1.5">
                <span>{t('tbl.tb.group.level', { n: index + 1 })}</span>
                <select
                  className={selectClass}
                  value={groupDraft[index] ?? ''}
                  disabled={index > groupDraft.length}
                  onChange={(event) => {
                    const selected = event.target.value as GroupKey | '';
                    setGroupDraft((prev) => {
                      const next = [...prev];
                      if (selected) next[index] = selected;
                      else next.splice(index, 1);
                      return next;
                    });
                  }}
                >
                  <option value="">{t('tbl.tb.group.none')}</option>
                  {groupOptions.map((key) => (
                    <option key={key} value={key} disabled={groupDraft.includes(key) && groupDraft[index] !== key}>
                      {getColumnLabel(key)}
                    </option>
                  ))}
                </select>
              </label>
              <span className="inline-flex gap-1">
                <button
                  type="button"
                  className={smallBtnClass}
                  aria-label={t('tbl.tb.group.up', { n: index + 1 })}
                  disabled={index === 0 || index >= groupDraft.length}
                  onClick={() => setGroupDraft((prev) => swap(prev, index, index - 1))}
                >
                  <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={smallBtnClass}
                  aria-label={t('tbl.tb.group.down', { n: index + 1 })}
                  disabled={index >= groupDraft.length - 1}
                  onClick={() => setGroupDraft((prev) => swap(prev, index, index + 1))}
                >
                  <ArrowDown size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </span>
            </div>
          ))}
          <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
            <button
              type="button"
              className={smallBtnClass}
              disabled={groupBy.length === 0 && groupDraft.length === 0}
              onClick={() => {
                setGroupDraft([]);
                if (groupBy.length > 0) onApply([]);
                close();
              }}
            >
              {t('tbl.tb.clear')}
            </button>
            <button
              type="button"
              className={smallBtnClass}
              onClick={() => {
                setGroupDraft([...groupBy]);
                close();
              }}
            >
              {t('tbl.tb.cancel')}
            </button>
            <button
              type="button"
              className={smallPrimaryBtnClass}
              onClick={() => {
                onApply(groupDraft);
                close();
              }}
            >
              {t('tbl.tb.apply')}
            </button>
          </div>
        </div>
      )}
    </WorkspacePopover>
  );
}

export type SortConfigPopoverProps = {
  configKey: string;
  sort: readonly SortKey[];
  builtinColumns: readonly BuiltinColumnKey[];
  columnLabels: Record<BuiltinColumnKey, string>;
  onApply: (nextSort: SortKey[]) => void;
};

export function SortConfigPopover({ configKey, sort, builtinColumns, columnLabels, onApply }: SortConfigPopoverProps) {
  const { t } = useLocale();
  const [prevConfigKey, setPrevConfigKey] = useState(configKey);
  const [sortDraft, setSortDraft] = useState<SortKey[]>(() => sort.map((s) => ({ ...s })));

  if (prevConfigKey !== configKey) {
    setPrevConfigKey(configKey);
    setSortDraft(sort.map((s) => ({ ...s })));
  }

  return (
    <WorkspacePopover
      iconOnly
      label={t('tbl.tb.sort')}
      icon={<ArrowUpDown size={15} strokeWidth={1.75} aria-hidden="true" />}
      badge={sort.length}
      onDismiss={() => setSortDraft(sort.map((s) => ({ ...s })))}
    >
      {(close) => (
        <div className="flex min-w-[17rem] flex-col gap-2.5">
          {sortDraft.length > 0 && (
            <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-4.5">
              {sortDraft.map((rule, index) => (
                <li key={rule.key} className="text-[13px]">
                  <div className="flex items-center justify-between gap-1.5 text-[13px]">
                    <span>{columnLabels[rule.key]}</span>
                    <span className="inline-flex gap-1">
                      <button
                        type="button"
                        className={smallBtnClass}
                        onClick={() =>
                          setSortDraft((prev) =>
                            prev.map((s) =>
                              s.key === rule.key ? { ...s, direction: s.direction === 'asc' ? 'desc' : 'asc' } : s,
                            ),
                          )
                        }
                      >
                        {rule.direction === 'asc' ? t('tbl.tb.sort.asc') : t('tbl.tb.sort.desc')}
                      </button>
                      <button
                        type="button"
                        className={smallBtnClass}
                        disabled={index === 0}
                        onClick={() => setSortDraft((prev) => swap(prev, index, index - 1))}
                      >
                        {t('tbl.tb.sort.first')}
                      </button>
                      <button
                        type="button"
                        className={smallBtnClass}
                        onClick={() => setSortDraft((prev) => prev.filter((s) => s.key !== rule.key))}
                      >
                        {t('tbl.tb.sort.remove')}
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <label className="flex items-center justify-between gap-2 text-[13px]">
            <span>{t('tbl.tb.sort.add')}</span>
            <select
              className={selectClass}
              value=""
              onChange={(event) => {
                const key = event.target.value as BuiltinColumnKey;
                if (key) setSortDraft((prev) => [...prev, { key, direction: 'asc' }]);
              }}
            >
              <option value="">{t('tbl.tb.sort.choose')}</option>
              {builtinColumns
                .filter((key) => !sortDraft.some((s) => s.key === key))
                .map((key) => (
                  <option key={key} value={key}>
                    {columnLabels[key]}
                  </option>
                ))}
            </select>
          </label>
          <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
            <button
              type="button"
              className={smallBtnClass}
              disabled={isDefaultSort(sort) && isDefaultSort(sortDraft)}
              onClick={() => {
                const nextSort = defaultView.sort.map((s) => ({ ...s }));
                setSortDraft(nextSort);
                if (!isDefaultSort(sort)) onApply(nextSort);
                close();
              }}
            >
              {t('tbl.tb.reset')}
            </button>
            <button
              type="button"
              className={smallBtnClass}
              onClick={() => {
                setSortDraft(sort.map((s) => ({ ...s })));
                close();
              }}
            >
              {t('tbl.tb.cancel')}
            </button>
            <button
              type="button"
              className={smallPrimaryBtnClass}
              onClick={() => {
                onApply(sortDraft);
                close();
              }}
            >
              {t('tbl.tb.apply')}
            </button>
          </div>
        </div>
      )}
    </WorkspacePopover>
  );
}
