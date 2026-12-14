'use client';

import { X } from 'lucide-react';
import type { ProjectMember } from '@/server/projects/access';
import type { Id, StatusColor } from '@/shared/contracts';
import { CUSTOM_FIELD_EMPTY_FILTER, type CustomFieldFilterValue, type Filters } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { translate, type MessageKey } from '@/shared/i18n';
import { getPriorityLabelsT, getTypeLabelsT } from '@/ui/table/config';
import { CustomFieldDot } from './custom-field-tag';
import { resolveStatusColor } from './status-colors';

export type ActiveFilterBarProps = {
  filters: Filters;
  statuses: Status[];
  members: ProjectMember[];
  customFields: CustomFieldDef[];
  ignoreStatusIds?: boolean;
  onUpdateFilters: (next: Filters) => void;
  /** Locale-aware translator; defaults to zh-CN so the component stays hook-free. */
  t?: (key: MessageKey, params?: Record<string, string | number>) => string;
};

type FilterPill = {
  key: string;
  fieldLabel: string;
  valueLabel: string;
  dotColor?: StatusColor;
  onRemove: () => void;
};

function removeListItem<K extends 'statusIds' | 'assignees' | 'types' | 'priorities'>(
  filters: Filters,
  key: K,
  target: NonNullable<Filters[K]>[number],
): Filters {
  const current = filters[key] as readonly string[] | undefined;
  const remaining = (current ?? []).filter((item) => item !== target);
  const next: Filters = { ...filters };
  if (remaining.length > 0) {
    next[key] = remaining as Filters[K];
  } else {
    delete next[key];
  }
  return next;
}

function removeCustomFieldItem(filters: Filters, rawFieldKey: Id, value: CustomFieldFilterValue): Filters {
  const nextCustomFields = { ...(filters.customFields ?? {}) };
  const remaining = (nextCustomFields[rawFieldKey] ?? []).filter((item) => item !== value);
  if (remaining.length > 0) nextCustomFields[rawFieldKey] = remaining;
  else delete nextCustomFields[rawFieldKey];
  const next: Filters = { ...filters };
  if (Object.keys(nextCustomFields).length > 0) next.customFields = nextCustomFields;
  else delete next.customFields;
  return next;
}

const zhT = (key: MessageKey, params?: Record<string, string | number>) => translate('zh-CN', key, params);

/** Displays active filters as removable pills with a trailing clear-all button. */
export function ActiveFilterBar({
  filters,
  statuses,
  members,
  customFields,
  ignoreStatusIds = false,
  onUpdateFilters,
  t = zhT,
}: ActiveFilterBarProps) {
  const statusById = new Map(statuses.map((s) => [s.id, s]));
  const memberById = new Map(members.map((m) => [m.id, m]));
  const cfEntriesByLowerId = new Map(
    Object.entries(filters.customFields ?? {}).map(([rawKey, values]) => [rawKey.toLowerCase(), { rawKey, values }]),
  );

  const pills: FilterPill[] = [];

  for (const def of customFields) {
    if (!def.enabled || (def.fieldType !== 'single_select' && def.fieldType !== 'multi_select')) continue;
    const entry = cfEntriesByLowerId.get(def.id.toLowerCase());
    if (!entry || entry.values.length === 0) continue;
    for (const val of entry.values) {
      if (val === CUSTOM_FIELD_EMPTY_FILTER) {
        pills.push({
          key: `cf:${def.id}:${CUSTOM_FIELD_EMPTY_FILTER}`,
          fieldLabel: def.name,
          valueLabel: t('shl.wk.unfilled'),
          onRemove: () => onUpdateFilters(removeCustomFieldItem(filters, entry.rawKey, val)),
        });
        continue;
      }
      const opt = def.options.find((item) => item.id === val);
      pills.push({
        key: `cf:${def.id}:${val}`,
        fieldLabel: def.name,
        valueLabel: opt ? `${opt.label}${opt.enabled ? '' : t('shl.wk.disabledSuffix')}` : val,
        dotColor: opt?.color ?? 'slate',
        onRemove: () => onUpdateFilters(removeCustomFieldItem(filters, entry.rawKey, val)),
      });
    }
  }

  if (!ignoreStatusIds) {
    for (const statusId of filters.statusIds ?? []) {
      const status = statusById.get(statusId);
      pills.push({
        key: `status:${statusId}`,
        fieldLabel: t('shl.wk.filterStatus'),
        valueLabel: status
          ? `${statusLabel(status.name, t)}${status.enabled ? '' : t('shl.wk.disabledSuffix')}`
          : statusId,
        dotColor: status ? resolveStatusColor(status.color, status.category) : undefined,
        onRemove: () => onUpdateFilters(removeListItem(filters, 'statusIds', statusId)),
      });
    }
  }

  for (const assignee of filters.assignees ?? []) {
    const member = assignee === 'unassigned' ? undefined : memberById.get(assignee);
    const label =
      assignee === 'unassigned'
        ? t('shl.wk.unassigned')
        : member
          ? `${member.displayName}${member.active ? '' : t('shl.wk.formerSuffix')}`
          : assignee;
    pills.push({
      key: `assignee:${assignee}`,
      fieldLabel: t('shl.wk.filterAssignee'),
      valueLabel: label,
      onRemove: () => onUpdateFilters(removeListItem(filters, 'assignees', assignee)),
    });
  }

  for (const itemType of filters.types ?? []) {
    pills.push({
      key: `type:${itemType}`,
      fieldLabel: t('shl.wk.filterType'),
      valueLabel: getTypeLabelsT(t)[itemType],
      onRemove: () => onUpdateFilters(removeListItem(filters, 'types', itemType)),
    });
  }

  for (const priority of filters.priorities ?? []) {
    pills.push({
      key: `priority:${priority}`,
      fieldLabel: t('shl.wk.filterPriority'),
      valueLabel: getPriorityLabelsT(t)[priority],
      onRemove: () => onUpdateFilters(removeListItem(filters, 'priorities', priority)),
    });
  }

  if (pills.length === 0) return null;

  function handleClearAll() {
    const cleared: Filters = {};
    if (ignoreStatusIds && filters.statusIds && filters.statusIds.length > 0) {
      cleared.statusIds = filters.statusIds;
    }
    onUpdateFilters(cleared);
  }

  return (
    <div
      role="region"
      aria-label={t('shl.wk.currentFilters')}
      className="mb-3 flex max-w-full flex-wrap items-center gap-1.5"
    >
      {pills.map((pill) => (
        <span
          key={pill.key}
          className="inline-flex max-w-full items-center gap-1 overflow-hidden rounded-full border border-border bg-card px-2 py-0.5 text-xs text-foreground shadow-xs"
        >
          <span className="min-w-0 max-w-[9rem] truncate text-[var(--ws-text-muted)]">{pill.fieldLabel}:</span>
          {pill.dotColor && <CustomFieldDot color={pill.dotColor} />}
          <span className="max-w-[12rem] truncate font-medium">{pill.valueLabel}</span>
          <button
            type="button"
            onClick={pill.onRemove}
            aria-label={t('shl.wk.removeFilter', { field: pill.fieldLabel, value: pill.valueLabel })}
            className="ml-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X size={12} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={handleClearAll}
        className="ws-btn h-6 px-2 text-xs text-[var(--ws-text-secondary)]"
      >
        {t('shl.wk.clearFilters')}
      </button>
    </div>
  );
}

export type CustomFieldFilterFieldsetsProps = {
  fields: readonly CustomFieldDef[];
  selectedByField: Record<Id, CustomFieldFilterValue[]>;
  onToggle: (fieldId: Id, value: CustomFieldFilterValue, checked: boolean) => void;
  classNames?: {
    fieldset?: string;
    legend?: string;
    list?: string;
    label?: string;
  };
};

/** Shared filter popover fieldsets for enabled select custom fields, including `未填写`. */
export function CustomFieldFilterFieldsets({
  fields,
  selectedByField,
  onToggle,
  classNames,
}: CustomFieldFilterFieldsetsProps) {
  const { t } = useLocale();
  const fieldsetClass = classNames?.fieldset ?? 'm-0 rounded-sm border border-border px-2 py-1.5';
  const legendClass = classNames?.legend ?? 'px-1 text-xs font-semibold text-[var(--ws-text-secondary)]';
  const listClass = classNames?.list ?? 'mt-1 flex flex-col gap-1';
  const labelClass =
    classNames?.label ??
    'inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 text-[13px] text-foreground';

  return (
    <>
      {fields.map((field) => {
        const selectedIds = selectedByField[field.id] ?? [];
        const visibleOptions = field.options.filter((opt) => opt.enabled || selectedIds.includes(opt.id));
        return (
          <fieldset key={field.id} className={fieldsetClass}>
            <legend className={legendClass}>{field.name}</legend>
            <div className={listClass}>
              <label className={labelClass}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(CUSTOM_FIELD_EMPTY_FILTER)}
                  onChange={(event) => onToggle(field.id, CUSTOM_FIELD_EMPTY_FILTER, event.target.checked)}
                />
                <span>{t('shl.wk.unfilled')}</span>
              </label>
              {visibleOptions.map((opt) => (
                <label key={opt.id} className={labelClass}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(opt.id)}
                    onChange={(event) => onToggle(field.id, opt.id, event.target.checked)}
                  />
                  <CustomFieldDot color={opt.color} />
                  <span className="min-w-0 truncate">
                    {opt.label}
                    {!opt.enabled ? t('shl.wk.disabledSuffix') : ''}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </>
  );
}
