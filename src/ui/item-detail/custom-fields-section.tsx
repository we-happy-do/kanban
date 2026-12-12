'use client';

import type { Dispatch, SetStateAction } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { Id } from '@/shared/contracts';
import type { CustomFieldDef, CustomFieldValue } from '@/shared/work-item-types';
import { RequiredMark } from '@/ui/workspace/required-field-helpers';
import { formatCustomFieldReadonly } from './custom-field-helpers';

type Props = {
  baseId: string;
  fields: CustomFieldDef[];
  savedValues: Record<Id, CustomFieldValue>;
  drafts: Record<Id, string | Id[]>;
  disabled: boolean;
  onDraftsChange: Dispatch<SetStateAction<Record<Id, string | Id[]>>>;
};

/**
 * Editable custom fields sub-section rendered inside the work item properties panel.
 */
export function CustomFieldsSection({ baseId, fields, savedValues, drafts, disabled, onDraftsChange }: Props) {
  if (fields.length === 0) return null;

  return (
    <div className="item-cf-section">
      <h3 className="item-cf-heading">自定义字段</h3>
      {fields.map((field) => {
        const controlId = `${baseId}-cf-${field.id}`;
        if (!field.enabled) {
          return (
            <div key={field.id} className="app-field">
              <span className="app-label">{field.name}（已停用）</span>
              <div className="item-readonly-value">{formatCustomFieldReadonly(field, savedValues[field.id])}</div>
            </div>
          );
        }
        if (field.fieldType === 'single_select') {
          const savedVal = typeof savedValues[field.id] === 'string' ? (savedValues[field.id] as string) : '';
          const currentVal = Object.hasOwn(drafts, field.id) ? String(drafts[field.id] ?? '') : savedVal;
          const visibleOptions = field.options.filter((opt) => opt.enabled || opt.id === savedVal);
          const selectedOpt = visibleOptions.find((opt) => opt.id === currentVal);
          return (
            <div key={field.id} className="app-field">
              <label className="app-label" htmlFor={controlId}>
                {field.name}
                {field.required && <RequiredMark />}
              </label>
              <Select
                value={currentVal ? currentVal : field.required ? null : '__empty__'}
                disabled={disabled}
                required={field.required}
                onValueChange={(next) => {
                  if (next === null) return;
                  const value = next === '__empty__' ? '' : next;
                  onDraftsChange((prev) => ({ ...prev, [field.id]: value }));
                }}
              >
                <SelectTrigger
                  id={controlId}
                  aria-label={field.name}
                  aria-required={field.required || undefined}
                  className="h-9 w-full text-[13px]"
                >
                  {selectedOpt ? `${selectedOpt.label}${selectedOpt.enabled ? '' : '（已停用）'}` : '未设置'}
                </SelectTrigger>
                <SelectContent>
                  {(!field.required || !currentVal) && <SelectItem value="__empty__">未设置</SelectItem>}
                  {visibleOptions.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id} disabled={!opt.enabled}>
                      {opt.label}
                      {opt.enabled ? '' : '（已停用）'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        }
        if (field.fieldType === 'multi_select') {
          const savedArr = Array.isArray(savedValues[field.id]) ? (savedValues[field.id] as Id[]) : [];
          const currentArr = Object.hasOwn(drafts, field.id) ? ((drafts[field.id] as Id[]) ?? []) : savedArr;
          const selectableOptions = field.options.filter((opt) => opt.enabled || savedArr.includes(opt.id));
          return (
            <div key={field.id} className="app-field">
              <span className="app-label" id={`${controlId}-label`}>
                {field.name}
                {field.required && <RequiredMark />}
              </span>
              {field.required && (
                <span className="sr-only" id={`${controlId}-required`}>
                  必填，至少选择一项
                </span>
              )}
              <div
                className="item-cf-multi"
                role="group"
                aria-labelledby={`${controlId}-label`}
                aria-describedby={field.required ? `${controlId}-required` : undefined}
              >
                {selectableOptions.length === 0 ? (
                  <span className="item-readonly-meta">暂无可用选项</span>
                ) : (
                  selectableOptions.map((opt) => {
                    const checked = currentArr.includes(opt.id);
                    return (
                      <label key={opt.id} className="item-cf-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled || (!opt.enabled && !checked)}
                          onChange={(event) => {
                            const isChecked = event.currentTarget.checked;
                            onDraftsChange((prev) => {
                              const base = Object.hasOwn(prev, field.id) ? ((prev[field.id] as Id[]) ?? []) : savedArr;
                              const next = isChecked
                                ? [...new Set([...base, opt.id])]
                                : base.filter((id) => id !== opt.id);
                              return { ...prev, [field.id]: next };
                            });
                          }}
                        />
                        <span>
                          {opt.label}
                          {opt.enabled ? '' : '（已停用）'}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          );
        }
        const savedNum = typeof savedValues[field.id] === 'number' ? String(savedValues[field.id]) : '';
        const currentStr = Object.hasOwn(drafts, field.id) ? String(drafts[field.id] ?? '') : savedNum;
        return (
          <div key={field.id} className="app-field">
            <label className="app-label" htmlFor={controlId}>
              {field.name}
              {field.required && <RequiredMark />}
            </label>
            <input
              id={controlId}
              type="number"
              step="any"
              aria-required={field.required || undefined}
              className="app-input"
              value={currentStr}
              disabled={disabled}
              onChange={(event) => {
                const value = event.currentTarget.value;
                onDraftsChange((prev) => ({ ...prev, [field.id]: value }));
              }}
            />
          </div>
        );
      })}
    </div>
  );
}
