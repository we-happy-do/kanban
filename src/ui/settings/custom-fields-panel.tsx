'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import {
  reorderCustomFieldsAction,
  saveCustomFieldAction,
  type CustomFieldActionResult,
} from '@/actions/project-custom-fields';
import type { Id, StatusColor } from '@/shared/contracts';
import type { BuiltinRequiredFieldKey, CustomFieldDef, CustomFieldType } from '@/shared/work-item-types';
import { SortableList } from '@/ui/workspace/sortable-list';
import { statusColorOptions } from '@/ui/workspace/status-colors';
import { notifySuccess } from '@/ui/workspace/toast';
import {
  CustomFieldEditorRow,
  RequiredBuiltinFieldsStrip,
  emptyOptionDraft,
  type OptionDraft,
} from './custom-field-editor-row';

const MAX_ENABLED_FIELDS = 15;

type Props = {
  projectId: Id;
  fields: CustomFieldDef[];
  requiredBuiltinFields: BuiltinRequiredFieldKey[];
  readOnly?: boolean;
};

export function CustomFieldsPanel({ projectId, fields, requiredBuiltinFields, readOnly = false }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const errorRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [error]);

  // Create form state
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<CustomFieldType>('single_select');
  const [newShowInTable, setNewShowInTable] = useState(false);
  const [newShowInBoard, setNewShowInBoard] = useState(false);
  const [newRequired, setNewRequired] = useState(false);
  const [newOptions, setNewOptions] = useState<OptionDraft[]>(() => [emptyOptionDraft()]);

  const enabledCount = fields.filter((field) => field.enabled).length;
  const isDisabled = readOnly || pending;

  function run<T>(action: () => Promise<CustomFieldActionResult<T>>, onSuccess: (data: T) => void) {
    if (readOnly) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          onSuccess(result.data);
          router.refresh();
        } else {
          setError(result.error);
        }
      } catch {
        setError('操作未完成，请刷新后重试。');
      }
    });
  }

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isDisabled) return;
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setError('请输入自定义字段名称。');
      return;
    }
    const isSelect = newType !== 'number';
    const cleanedOptions = isSelect
      ? newOptions
          .map((opt) => ({
            label: opt.label.trim(),
            color: (opt.color || null) as StatusColor | null,
            enabled: true,
          }))
          .filter((opt) => opt.label.length > 0)
      : undefined;

    run(
      () =>
        saveCustomFieldAction(projectId, {
          name: trimmedName,
          fieldType: newType,
          options: cleanedOptions,
          showInTable: newShowInTable,
          showInBoard: newShowInBoard,
          enabled: true,
          required: newRequired,
        }),
      () => {
        setNewName('');
        setNewShowInTable(false);
        setNewShowInBoard(false);
        setNewRequired(false);
        setNewOptions([emptyOptionDraft()]);
        notifySuccess('已创建自定义字段。');
      },
    );
  }

  return (
    <section className="app-card scroll-mt-20" id="project-custom-fields">
      <div className="app-card-header">
        <h2 className="app-card-title">自定义字段</h2>
        <span className="app-card-meta">
          已启用 {enabledCount} / {MAX_ENABLED_FIELDS} · 共 {fields.length} 个字段
        </span>
      </div>
      <div className="app-card-body flex flex-col gap-4">
        {error && (
          <p ref={errorRef} className="ws-alert scroll-mt-20 m-0" role="alert">
            {error}
          </p>
        )}

        <RequiredBuiltinFieldsStrip
          key={requiredBuiltinFields.join(',')}
          projectId={projectId}
          initialFields={requiredBuiltinFields}
          disabled={isDisabled}
          onRun={run}
        />

        <form onSubmit={handleCreate} className="mgmt-create-strip mgmt-cf-form mb-0">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
            <label className="app-field">
              <span className="app-label">字段名称</span>
              <input
                className="app-input"
                name="name"
                value={newName}
                onChange={(event) => setNewName(event.currentTarget.value)}
                required
                maxLength={60}
                placeholder="例如：所属模块、故事点"
                disabled={isDisabled}
              />
            </label>
            <label className="app-field">
              <span className="app-label">字段类型</span>
              <select
                className="app-select"
                name="fieldType"
                value={newType}
                onChange={(event) => setNewType(event.currentTarget.value as CustomFieldType)}
                disabled={isDisabled}
              >
                <option value="single_select">单选</option>
                <option value="multi_select">多选</option>
                <option value="number">数值</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={newShowInTable}
                  onChange={(event) => setNewShowInTable(event.currentTarget.checked)}
                  disabled={isDisabled}
                />
                表格显示
              </label>
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={newShowInBoard}
                  onChange={(event) => setNewShowInBoard(event.currentTarget.checked)}
                  disabled={isDisabled}
                />
                看板显示
              </label>
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={newRequired}
                  onChange={(event) => setNewRequired(event.currentTarget.checked)}
                  disabled={isDisabled}
                />
                必填
              </label>
            </div>
            <button
              type="submit"
              className="ws-btn ws-btn-primary h-9"
              disabled={isDisabled || enabledCount >= MAX_ENABLED_FIELDS}
              title={enabledCount >= MAX_ENABLED_FIELDS ? `已达到最多 ${MAX_ENABLED_FIELDS} 个启用字段上限` : undefined}
            >
              {pending ? '添加中...' : '添加字段'}
            </button>
          </div>

          {newType !== 'number' && (
            <div className="mgmt-cf-options">
              <div className="mgmt-cf-options-head">
                <span className="app-label">字段选项</span>
                <button
                  type="button"
                  className="ws-btn"
                  disabled={isDisabled}
                  onClick={() => setNewOptions((prev) => [...prev, emptyOptionDraft()])}
                >
                  添加选项
                </button>
              </div>
              <div className="mgmt-cf-option-list">
                {newOptions.map((opt, index) => (
                  <div key={opt.key} className="mgmt-cf-option-row">
                    <input
                      className="app-input min-w-[160px] flex-1"
                      aria-label={`新选项 ${index + 1} 名称`}
                      value={opt.label}
                      maxLength={60}
                      placeholder={`选项 ${index + 1}`}
                      disabled={isDisabled}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setNewOptions((prev) =>
                          prev.map((row) => (row.key === opt.key ? { ...row, label: value } : row)),
                        );
                      }}
                    />
                    <select
                      className="app-select w-full sm:w-[140px] sm:flex-none"
                      aria-label={`新选项 ${index + 1} 颜色`}
                      value={opt.color}
                      disabled={isDisabled}
                      onChange={(event) => {
                        const value = event.currentTarget.value as StatusColor | '';
                        setNewOptions((prev) =>
                          prev.map((row) => (row.key === opt.key ? { ...row, color: value } : row)),
                        );
                      }}
                    >
                      <option value="">默认颜色</option>
                      {statusColorOptions.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="ws-btn h-9"
                      disabled={isDisabled || newOptions.length <= 1}
                      onClick={() => setNewOptions((prev) => prev.filter((row) => row.key !== opt.key))}
                    >
                      移除
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        {fields.length === 0 ? (
          <ol className="mgmt-list">
            <li className="mgmt-empty-row">暂无自定义字段，可在上方创建第一个自定义字段。</li>
          </ol>
        ) : (
          <SortableList
            as="ol"
            className="mgmt-list"
            items={fields}
            getId={(field) => field.id}
            disabled={isDisabled}
            onReorder={(orderedIds) =>
              run(
                () => reorderCustomFieldsAction(projectId, orderedIds),
                () => notifySuccess('已更新自定义字段顺序。'),
              )
            }
          >
            {(orderedFields) =>
              orderedFields.map((field) => (
                <CustomFieldEditorRow
                  key={`${field.id}:${field.name}:${field.enabled}:${field.required}:${field.showInTable}:${field.showInBoard}:${field.options.map((o) => `${o.id}:${o.label}:${o.color ?? ''}:${o.enabled}`).join('|')}`}
                  projectId={projectId}
                  field={field}
                  canEnable={enabledCount < MAX_ENABLED_FIELDS}
                  disabled={isDisabled}
                  onRun={run}
                  onError={setError}
                />
              ))
            }
          </SortableList>
        )}
      </div>
    </section>
  );
}
