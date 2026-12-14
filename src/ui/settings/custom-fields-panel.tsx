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
import { useLocale } from '@/ui/i18n/locale-context';
import { SortableList } from '@/ui/workspace/sortable-list';
import { statusColorOptions } from '@/ui/workspace/status-colors';
import { notifySuccess } from '@/ui/workspace/toast';
import { colorLabelKeys, fieldTypeLabelKeys } from './settings-labels';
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
  const { t } = useLocale();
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
        setError(t('set.cfp.actionFailed'));
      }
    });
  }

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isDisabled) return;
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setError(t('set.cfp.nameRequired'));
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
        notifySuccess(t('set.cfp.created'));
      },
    );
  }

  return (
    <section className="app-card scroll-mt-20" id="project-custom-fields">
      <div className="app-card-header">
        <h2 className="app-card-title">{t('set.cfp.title')}</h2>
        <span className="app-card-meta">
          {t('set.cfp.meta', { enabled: enabledCount, max: MAX_ENABLED_FIELDS, total: fields.length })}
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
              <span className="app-label">{t('set.cf.fieldName')}</span>
              <input
                className="app-input"
                name="name"
                value={newName}
                onChange={(event) => setNewName(event.currentTarget.value)}
                required
                maxLength={60}
                placeholder={t('set.cfp.namePh')}
                disabled={isDisabled}
              />
            </label>
            <label className="app-field">
              <span className="app-label">{t('set.cf.fieldType')}</span>
              <select
                className="app-select"
                name="fieldType"
                value={newType}
                onChange={(event) => setNewType(event.currentTarget.value as CustomFieldType)}
                disabled={isDisabled}
              >
                <option value="single_select">{t(fieldTypeLabelKeys.single_select)}</option>
                <option value="multi_select">{t(fieldTypeLabelKeys.multi_select)}</option>
                <option value="number">{t(fieldTypeLabelKeys.number)}</option>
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
                {t('set.cf.showTable')}
              </label>
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={newShowInBoard}
                  onChange={(event) => setNewShowInBoard(event.currentTarget.checked)}
                  disabled={isDisabled}
                />
                {t('set.cf.showBoard')}
              </label>
              <label className="mgmt-workflow-check">
                <input
                  type="checkbox"
                  checked={newRequired}
                  onChange={(event) => setNewRequired(event.currentTarget.checked)}
                  disabled={isDisabled}
                />
                {t('set.cf.required')}
              </label>
            </div>
            <button
              type="submit"
              className="ws-btn ws-btn-primary h-9"
              disabled={isDisabled || enabledCount >= MAX_ENABLED_FIELDS}
              title={enabledCount >= MAX_ENABLED_FIELDS ? t('set.cfp.maxTip', { max: MAX_ENABLED_FIELDS }) : undefined}
            >
              {pending ? t('set.cfp.adding') : t('set.cfp.add')}
            </button>
          </div>

          {newType !== 'number' && (
            <div className="mgmt-cf-options">
              <div className="mgmt-cf-options-head">
                <span className="app-label">{t('set.cfp.options')}</span>
                <button
                  type="button"
                  className="ws-btn"
                  disabled={isDisabled}
                  onClick={() => setNewOptions((prev) => [...prev, emptyOptionDraft()])}
                >
                  {t('set.cf.addOption')}
                </button>
              </div>
              <div className="mgmt-cf-option-list">
                {newOptions.map((opt, index) => (
                  <div key={opt.key} className="mgmt-cf-option-row">
                    <input
                      className="app-input min-w-[160px] flex-1"
                      aria-label={t('set.cfp.newOptName', { n: index + 1 })}
                      value={opt.label}
                      maxLength={60}
                      placeholder={t('set.cfp.optPh', { n: index + 1 })}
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
                      aria-label={t('set.cfp.newOptColor', { n: index + 1 })}
                      value={opt.color}
                      disabled={isDisabled}
                      onChange={(event) => {
                        const value = event.currentTarget.value as StatusColor | '';
                        setNewOptions((prev) =>
                          prev.map((row) => (row.key === opt.key ? { ...row, color: value } : row)),
                        );
                      }}
                    >
                      <option value="">{t('set.cf.defaultColor')}</option>
                      {statusColorOptions.map((c) => (
                        <option key={c.value} value={c.value}>
                          {t(colorLabelKeys[c.value])}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="ws-btn h-9"
                      disabled={isDisabled || newOptions.length <= 1}
                      onClick={() => setNewOptions((prev) => prev.filter((row) => row.key !== opt.key))}
                    >
                      {t('set.cf.remove')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        {fields.length === 0 ? (
          <ol className="mgmt-list">
            <li className="mgmt-empty-row">{t('set.cfp.empty')}</li>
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
                () => notifySuccess(t('set.cfp.reordered')),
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
