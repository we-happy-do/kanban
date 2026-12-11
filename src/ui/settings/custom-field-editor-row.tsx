'use client';

import { ChevronRight } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  saveCustomFieldAction,
  saveRequiredBuiltinFieldsAction,
  type CustomFieldActionResult,
} from '@/actions/project-custom-fields';
import type { Id, StatusColor } from '@/shared/contracts';
import {
  builtinRequiredFieldKeys,
  builtinRequiredFieldLabels,
  type BuiltinRequiredFieldKey,
  type CustomFieldDef,
  type CustomFieldType,
} from '@/shared/work-item-types';
import { SortableHandle, SortableRow } from '@/ui/workspace/sortable-list';
import { statusColorOptions } from '@/ui/workspace/status-colors';
import { notifySuccess } from '@/ui/workspace/toast';

export const fieldTypeLabels: Record<CustomFieldType, string> = {
  single_select: '单选',
  multi_select: '多选',
  number: '数值',
};

export type OptionDraft = {
  key: string;
  id?: Id;
  label: string;
  color: StatusColor | '';
  enabled: boolean;
};

let draftKeySeq = 0;
function nextDraftKey() {
  draftKeySeq += 1;
  return `opt-${draftKeySeq}`;
}

export function emptyOptionDraft(): OptionDraft {
  return { key: nextDraftKey(), label: '', color: '', enabled: true };
}

export type ActionRunner = <T>(action: () => Promise<CustomFieldActionResult<T>>, onSuccess: (data: T) => void) => void;

type BuiltinStripProps = {
  projectId: Id;
  initialFields: BuiltinRequiredFieldKey[];
  disabled: boolean;
  onRun: ActionRunner;
};

/**
 * Compact strip for toggling project-level required built-in fields.
 * Uses a non-form container so the create custom-field form remains the first `<form>` in the card.
 */
export function RequiredBuiltinFieldsStrip({ projectId, initialFields, disabled, onRun }: BuiltinStripProps) {
  const [selected, setSelected] = useState<BuiltinRequiredFieldKey[]>(() =>
    builtinRequiredFieldKeys.filter((key) => initialFields.includes(key)),
  );

  function toggleField(key: BuiltinRequiredFieldKey, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return builtinRequiredFieldKeys.filter((item) => next.has(item));
    });
  }

  function handleSave() {
    if (disabled) return;
    onRun(
      () => saveRequiredBuiltinFieldsAction(projectId, selected),
      () => notifySuccess('已保存内置字段必填配置。'),
    );
  }

  return (
    <div
      className="flex min-w-0 flex-col gap-3 rounded-[var(--ws-radius-md)] border border-[var(--ws-border)] bg-[var(--ws-surface)] p-4"
      role="group"
      aria-labelledby="builtin-required-fields-label"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-2">
          <span id="builtin-required-fields-label" className="text-[13px] font-semibold text-[var(--ws-text)]">
            内置字段必填
          </span>
          <span className="text-xs text-[var(--ws-text-secondary)]">
            标题与状态默认必填，勾选后新建或编辑工作项时将校验以下内置字段
          </span>
        </div>
        <button type="button" className="ws-btn" disabled={disabled} onClick={handleSave}>
          保存必填配置
        </button>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--ws-border)]/70 pt-2.5">
        {builtinRequiredFieldKeys.map((key) => (
          <label key={key} className="mgmt-workflow-check">
            <input
              type="checkbox"
              checked={selected.includes(key)}
              onChange={(event) => toggleField(key, event.currentTarget.checked)}
              disabled={disabled}
            />
            {builtinRequiredFieldLabels[key]}
          </label>
        ))}
      </div>
    </div>
  );
}

type EditorRowProps = {
  projectId: Id;
  field: CustomFieldDef;
  canEnable: boolean;
  disabled: boolean;
  onRun: ActionRunner;
  onError: (message: string) => void;
};

/** Sortable custom field row with inline editor and required-field toggle. */
export function CustomFieldEditorRow({ projectId, field, canEnable, disabled, onRun, onError }: EditorRowProps) {
  const [name, setName] = useState(field.name);
  const [showInTable, setShowInTable] = useState(field.showInTable);
  const [showInBoard, setShowInBoard] = useState(field.showInBoard);
  const [required, setRequired] = useState(field.required);
  const [options, setOptions] = useState<OptionDraft[]>(() =>
    field.options.map((opt) => ({
      key: opt.id,
      id: opt.id,
      label: opt.label,
      color: opt.color ?? '',
      enabled: opt.enabled,
    })),
  );

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      onError('字段名称不能为空。');
      return;
    }
    const payloadOptions =
      field.fieldType === 'number'
        ? undefined
        : options
            .map((opt) => ({
              ...(opt.id ? { id: opt.id } : {}),
              label: opt.label.trim(),
              color: (opt.color || null) as StatusColor | null,
              enabled: opt.enabled,
            }))
            .filter((opt) => opt.label.length > 0);

    onRun(
      () =>
        saveCustomFieldAction(projectId, {
          id: field.id,
          name: trimmedName,
          options: payloadOptions,
          showInTable,
          showInBoard,
          enabled: field.enabled,
          required: field.enabled ? required : false,
        }),
      () => notifySuccess(`已保存自定义字段「${trimmedName}」。`),
    );
  }

  return (
    <SortableRow
      id={field.id}
      handleLabel={`拖动排序 ${field.name}`}
      customHandle
      className={field.enabled ? 'mgmt-row mgmt-template-row' : 'mgmt-row mgmt-row-muted mgmt-template-row'}
    >
      <div className="mgmt-row-main">
        <SortableHandle />
        <span className="mgmt-row-title">{field.name}</span>
        <span className="app-chip">{fieldTypeLabels[field.fieldType]}</span>
        {field.enabled && field.required && <span className="app-chip app-chip-warn">* 必填</span>}
        {field.showInTable && <span className="app-chip app-chip-primary">表格显示</span>}
        {field.showInBoard && <span className="app-chip app-chip-primary">看板显示</span>}
        {!field.enabled && <span className="app-chip app-chip-muted">已停用</span>}
        {field.fieldType !== 'number' && (
          <span className="mgmt-row-sub">
            {field.options.filter((o) => o.enabled).length} 个启用选项
            {field.options.some((o) => !o.enabled)
              ? `（含 ${field.options.filter((o) => !o.enabled).length} 个已停用）`
              : ''}
          </span>
        )}
      </div>

      <div className="mgmt-actions">
        <button
          type="button"
          className="ws-btn"
          disabled={disabled || (!field.enabled && !canEnable)}
          onClick={() =>
            onRun(
              () =>
                saveCustomFieldAction(projectId, {
                  id: field.id,
                  name: field.name,
                  enabled: !field.enabled,
                }),
              () => notifySuccess(field.enabled ? `已停用字段「${field.name}」。` : `已启用字段「${field.name}」。`),
            )
          }
        >
          {field.enabled ? '停用字段' : '启用字段'}
        </button>
      </div>

      <details className="mgmt-template-edit group mt-0.5">
        <summary className="inline-flex cursor-pointer list-none select-none items-center gap-1 rounded-[var(--ws-radius-sm)] border border-transparent px-2 py-1 text-xs font-medium text-[var(--ws-text-secondary)] transition-colors hover:border-[var(--ws-border)] hover:bg-[var(--ws-surface-hover)] hover:text-[var(--ws-text)] [&::-webkit-details-marker]:hidden">
          <ChevronRight
            size={14}
            strokeWidth={2}
            aria-hidden="true"
            className="shrink-0 transition-transform group-open:rotate-90"
          />
          编辑字段
        </summary>
        <form
          onSubmit={handleSave}
          className="mgmt-cf-form mt-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] p-3.5"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
            <label className="app-field">
              <span className="app-label">字段名称</span>
              <input
                className="app-input"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                required
                maxLength={60}
                disabled={disabled}
              />
            </label>
            <div className="app-field">
              <span className="app-label">字段类型</span>
              <div className="flex h-9 items-center rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] px-3 text-[13px] text-[var(--ws-text-secondary)]">
                {fieldTypeLabels[field.fieldType]}（不可修改）
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={showInTable}
                  onChange={(event) => setShowInTable(event.currentTarget.checked)}
                  disabled={disabled}
                />
                表格显示
              </label>
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={showInBoard}
                  onChange={(event) => setShowInBoard(event.currentTarget.checked)}
                  disabled={disabled}
                />
                看板显示
              </label>
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={field.enabled ? required : false}
                  onChange={(event) => setRequired(event.currentTarget.checked)}
                  disabled={disabled || !field.enabled}
                  title={!field.enabled ? '停用字段无法设为必填' : undefined}
                />
                必填
              </label>
            </div>
            <button type="submit" className="ws-btn ws-btn-primary h-9" disabled={disabled}>
              保存字段
            </button>
          </div>

          {field.fieldType !== 'number' && (
            <div className="mgmt-cf-options">
              <div className="mgmt-cf-options-head">
                <span className="app-label">字段选项（已被工作项引用的移除选项将自动停用保留）</span>
                <button
                  type="button"
                  className="ws-btn"
                  disabled={disabled}
                  onClick={() => setOptions((prev) => [...prev, emptyOptionDraft()])}
                >
                  添加选项
                </button>
              </div>
              <div className="mgmt-cf-option-list">
                {options.map((opt, index) => (
                  <div key={opt.key} className="mgmt-cf-option-row">
                    <input
                      className="app-input min-w-[160px] flex-1"
                      aria-label={`${field.name} 选项 ${index + 1} 名称`}
                      value={opt.label}
                      maxLength={60}
                      disabled={disabled}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setOptions((prev) => prev.map((row) => (row.key === opt.key ? { ...row, label: value } : row)));
                      }}
                    />
                    <select
                      className="app-select w-full sm:w-[140px] sm:flex-none"
                      aria-label={`${field.name} 选项 ${index + 1} 颜色`}
                      value={opt.color}
                      disabled={disabled}
                      onChange={(event) => {
                        const value = event.currentTarget.value as StatusColor | '';
                        setOptions((prev) => prev.map((row) => (row.key === opt.key ? { ...row, color: value } : row)));
                      }}
                    >
                      <option value="">默认颜色</option>
                      {statusColorOptions.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <label className="mgmt-workflow-check">
                      <input
                        type="checkbox"
                        checked={opt.enabled}
                        disabled={disabled}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setOptions((prev) =>
                            prev.map((row) => (row.key === opt.key ? { ...row, enabled: checked } : row)),
                          );
                        }}
                      />
                      启用
                    </label>
                    <button
                      type="button"
                      className="ws-btn h-9"
                      disabled={disabled}
                      onClick={() => setOptions((prev) => prev.filter((row) => row.key !== opt.key))}
                    >
                      移除
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>
      </details>
    </SortableRow>
  );
}
