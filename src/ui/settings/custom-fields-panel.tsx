'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import {
  reorderCustomFieldAction,
  saveCustomFieldAction,
  type CustomFieldActionResult,
} from '@/app/projects/[projectId]/settings/custom-field-actions';
import type { Id, StatusColor } from '@/server/contracts';
import type { CustomFieldDef, CustomFieldType } from '@/server/work-items/types';
import { statusColorOptions } from '@/ui/workspace/status-colors';

const MAX_ENABLED_FIELDS = 15;

const fieldTypeLabels: Record<CustomFieldType, string> = {
  single_select: '单选',
  multi_select: '多选',
  number: '数值',
};

type OptionDraft = {
  key: string;
  id?: Id;
  label: string;
  color: StatusColor | '';
  enabled: boolean;
};

type Props = {
  projectId: Id;
  fields: CustomFieldDef[];
};

let draftKeySeq = 0;
function nextDraftKey() {
  draftKeySeq += 1;
  return `opt-${draftKeySeq}`;
}

function emptyOptionDraft(): OptionDraft {
  return { key: nextDraftKey(), label: '', color: '', enabled: true };
}

export function CustomFieldsPanel({ projectId, fields }: Props) {
  const router = useRouter();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [pending, startTransition] = useTransition();

  // Create form state
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<CustomFieldType>('single_select');
  const [newShowInTable, setNewShowInTable] = useState(false);
  const [newShowInBoard, setNewShowInBoard] = useState(false);
  const [newOptions, setNewOptions] = useState<OptionDraft[]>(() => [emptyOptionDraft()]);

  const enabledCount = fields.filter((field) => field.enabled).length;

  function run<T>(action: () => Promise<CustomFieldActionResult<T>>, onSuccess: (data: T) => void) {
    setNotice(undefined);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          onSuccess(result.data);
          router.refresh();
        } else {
          setNotice({ text: result.error, error: true });
        }
      } catch {
        setNotice({ text: '操作未完成，请刷新后重试。', error: true });
      }
    });
  }

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setNotice({ text: '请输入自定义字段名称。', error: true });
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
        }),
      () => {
        setNewName('');
        setNewShowInTable(false);
        setNewShowInBoard(false);
        setNewOptions([emptyOptionDraft()]);
        setNotice({ text: '已创建自定义字段。' });
      },
    );
  }

  return (
    <section className="app-card" id="project-custom-fields">
      <div className="app-card-header">
        <h2 className="app-card-title">自定义字段</h2>
        <span className="app-card-meta">
          已启用 {enabledCount} / {MAX_ENABLED_FIELDS} · 共 {fields.length} 个字段
        </span>
      </div>
      <div className="app-card-body mgmt-workflow">
        {notice && (
          <p className={notice.error ? 'ws-alert' : 'app-status-banner'} role={notice.error ? 'alert' : 'status'}>
            {notice.text}
          </p>
        )}

        <form onSubmit={handleCreate} className="mgmt-create-strip mgmt-cf-form">
          <div className="app-inline-form">
            <label className="app-field mgmt-field-grow">
              <span className="app-label">字段名称</span>
              <input
                className="app-input"
                name="name"
                value={newName}
                onChange={(event) => setNewName(event.currentTarget.value)}
                required
                maxLength={60}
                placeholder="例如：所属模块、故事点"
                disabled={pending}
              />
            </label>
            <label className="app-field mgmt-field-compact">
              <span className="app-label">字段类型</span>
              <select
                className="app-select"
                name="fieldType"
                value={newType}
                onChange={(event) => setNewType(event.currentTarget.value as CustomFieldType)}
                disabled={pending}
              >
                <option value="single_select">单选</option>
                <option value="multi_select">多选</option>
                <option value="number">数值</option>
              </select>
            </label>
            <label className="mgmt-workflow-check">
              <input
                type="checkbox"
                checked={newShowInTable}
                onChange={(event) => setNewShowInTable(event.currentTarget.checked)}
                disabled={pending}
              />
              表格显示
            </label>
            <label className="mgmt-workflow-check">
              <input
                type="checkbox"
                checked={newShowInBoard}
                onChange={(event) => setNewShowInBoard(event.currentTarget.checked)}
                disabled={pending}
              />
              看板显示
            </label>
            <button
              type="submit"
              className="ws-btn ws-btn-primary"
              disabled={pending || enabledCount >= MAX_ENABLED_FIELDS}
              title={enabledCount >= MAX_ENABLED_FIELDS ? `已达到最多 ${MAX_ENABLED_FIELDS} 个启用字段上限` : undefined}
            >
              添加字段
            </button>
          </div>

          {newType !== 'number' && (
            <div className="mgmt-cf-options">
              <div className="mgmt-cf-options-head">
                <span className="app-label">字段选项</span>
                <button
                  type="button"
                  className="ws-btn"
                  disabled={pending}
                  onClick={() => setNewOptions((prev) => [...prev, emptyOptionDraft()])}
                >
                  添加选项
                </button>
              </div>
              <div className="mgmt-cf-option-list">
                {newOptions.map((opt, index) => (
                  <div key={opt.key} className="mgmt-cf-option-row">
                    <input
                      className="app-input mgmt-field-grow"
                      aria-label={`新选项 ${index + 1} 名称`}
                      value={opt.label}
                      maxLength={60}
                      placeholder={`选项 ${index + 1}`}
                      disabled={pending}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setNewOptions((prev) =>
                          prev.map((row) => (row.key === opt.key ? { ...row, label: value } : row)),
                        );
                      }}
                    />
                    <select
                      className="app-select mgmt-field-compact"
                      aria-label={`新选项 ${index + 1} 颜色`}
                      value={opt.color}
                      disabled={pending}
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
                      className="ws-btn"
                      disabled={pending || newOptions.length <= 1}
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

        <ol className="mgmt-list">
          {fields.length === 0 ? (
            <li className="mgmt-empty-row">暂无自定义字段，可在上方创建第一个自定义字段。</li>
          ) : (
            fields.map((field, index) => (
              <CustomFieldRow
                key={`${field.id}:${field.name}:${field.enabled}:${field.showInTable}:${field.showInBoard}:${field.options.map((o) => `${o.id}:${o.label}:${o.color ?? ''}:${o.enabled}`).join('|')}`}
                projectId={projectId}
                field={field}
                isFirst={index === 0}
                isLast={index === fields.length - 1}
                canEnable={enabledCount < MAX_ENABLED_FIELDS}
                pending={pending}
                onRun={run}
                onNotice={setNotice}
              />
            ))
          )}
        </ol>
      </div>
    </section>
  );
}

type RowProps = {
  projectId: Id;
  field: CustomFieldDef;
  isFirst: boolean;
  isLast: boolean;
  canEnable: boolean;
  pending: boolean;
  onRun: <T>(action: () => Promise<CustomFieldActionResult<T>>, onSuccess: (data: T) => void) => void;
  onNotice: (notice: { text: string; error?: boolean }) => void;
};

function CustomFieldRow({ projectId, field, isFirst, isLast, canEnable, pending, onRun, onNotice }: RowProps) {
  const [name, setName] = useState(field.name);
  const [showInTable, setShowInTable] = useState(field.showInTable);
  const [showInBoard, setShowInBoard] = useState(field.showInBoard);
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
    const trimmedName = name.trim();
    if (!trimmedName) {
      onNotice({ text: '字段名称不能为空。', error: true });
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
        }),
      () => onNotice({ text: `已保存自定义字段「${trimmedName}」。` }),
    );
  }

  return (
    <li className={field.enabled ? 'mgmt-row mgmt-template-row' : 'mgmt-row mgmt-row-muted mgmt-template-row'}>
      <div className="mgmt-row-main">
        <span className="mgmt-row-title">{field.name}</span>
        <span className="app-chip">{fieldTypeLabels[field.fieldType]}</span>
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
          disabled={pending || isFirst}
          onClick={() =>
            onRun(
              () => reorderCustomFieldAction(projectId, field.id, 'up'),
              () => onNotice({ text: `已上移字段「${field.name}」。` }),
            )
          }
        >
          上移
        </button>
        <button
          type="button"
          className="ws-btn"
          disabled={pending || isLast}
          onClick={() =>
            onRun(
              () => reorderCustomFieldAction(projectId, field.id, 'down'),
              () => onNotice({ text: `已下移字段「${field.name}」。` }),
            )
          }
        >
          下移
        </button>
        <button
          type="button"
          className="ws-btn"
          disabled={pending || (!field.enabled && !canEnable)}
          onClick={() =>
            onRun(
              () =>
                saveCustomFieldAction(projectId, {
                  id: field.id,
                  name: field.name,
                  enabled: !field.enabled,
                }),
              () =>
                onNotice({ text: field.enabled ? `已停用字段「${field.name}」。` : `已启用字段「${field.name}」。` }),
            )
          }
        >
          {field.enabled ? '停用字段' : '启用字段'}
        </button>
      </div>

      <details className="mgmt-template-edit">
        <summary>编辑字段</summary>
        <form onSubmit={handleSave} className="mgmt-cf-form">
          <div className="app-inline-form">
            <label className="app-field mgmt-field-grow">
              <span className="app-label">字段名称</span>
              <input
                className="app-input"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                required
                maxLength={60}
                disabled={pending}
              />
            </label>
            <div className="app-field mgmt-field-compact">
              <span className="app-label">字段类型</span>
              <span className="mgmt-row-sub">{fieldTypeLabels[field.fieldType]}（不可修改）</span>
            </div>
            <label className="mgmt-workflow-check">
              <input
                type="checkbox"
                checked={showInTable}
                onChange={(event) => setShowInTable(event.currentTarget.checked)}
                disabled={pending}
              />
              表格显示
            </label>
            <label className="mgmt-workflow-check">
              <input
                type="checkbox"
                checked={showInBoard}
                onChange={(event) => setShowInBoard(event.currentTarget.checked)}
                disabled={pending}
              />
              看板显示
            </label>
            <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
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
                  disabled={pending}
                  onClick={() => setOptions((prev) => [...prev, emptyOptionDraft()])}
                >
                  添加选项
                </button>
              </div>
              <div className="mgmt-cf-option-list">
                {options.map((opt, index) => (
                  <div key={opt.key} className="mgmt-cf-option-row">
                    <input
                      className="app-input mgmt-field-grow"
                      aria-label={`${field.name} 选项 ${index + 1} 名称`}
                      value={opt.label}
                      maxLength={60}
                      disabled={pending}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setOptions((prev) => prev.map((row) => (row.key === opt.key ? { ...row, label: value } : row)));
                      }}
                    />
                    <select
                      className="app-select mgmt-field-compact"
                      aria-label={`${field.name} 选项 ${index + 1} 颜色`}
                      value={opt.color}
                      disabled={pending}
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
                        disabled={pending}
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
                      className="ws-btn"
                      disabled={pending}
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
    </li>
  );
}
