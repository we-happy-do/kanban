'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveProjectItemTemplateAction } from '@/actions/project-lifecycle';
import { itemTypeSchema, type Id, type ItemType } from '@/shared/contracts';
import { recommendedItemTemplates, type ProjectItemTemplatesMap } from '@/shared/item-templates';
import { domainLabel } from '@/shared/i18n/domain';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabels } from '@/ui/table/config';
import { notifySuccess } from '@/ui/workspace/toast';

type Props = {
  projectId: Id;
  initialTemplates: ProjectItemTemplatesMap;
  readOnly?: boolean;
  disabled?: boolean;
};

const MAX_LENGTH = 10000;

export function ItemTemplatesPanel({ projectId, initialTemplates, readOnly = false, disabled = false }: Props) {
  const { t, locale } = useLocale();
  const typeLabels = getTypeLabels(locale);
  const isReadOnly = readOnly || disabled;
  const router = useRouter();
  const [activeType, setActiveType] = useState<ItemType>('task');
  const [drafts, setDrafts] = useState<ProjectItemTemplatesMap>(() => ({ ...initialTemplates }));
  const [saved, setSaved] = useState<ProjectItemTemplatesMap>(() => ({ ...initialTemplates }));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const currentValue = drafts[activeType];
  const isDirty = currentValue !== saved[activeType];
  const currentLabel = typeLabels[activeType];

  function handleSave() {
    if (isReadOnly || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await saveProjectItemTemplateAction(projectId, activeType, currentValue);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setSaved(res.templates);
        setDrafts((prev) => ({ ...prev, [activeType]: res.templates[activeType] }));
        notifySuccess(
          res.templates[activeType]
            ? t('set.tpl.saved', { label: currentLabel })
            : t('set.tpl.cleared', { label: currentLabel }),
        );
        router.refresh();
      } catch {
        setError(t('set.tpl.saveFailed'));
      }
    });
  }

  return (
    <section className="app-card" aria-labelledby="project-item-templates">
      <div className="app-card-header">
        <h2 className="app-card-title" id="project-item-templates">
          {t('set.tpl.title')}
        </h2>
        <span className="app-card-meta">{t('set.tpl.meta')}</span>
      </div>
      <div className="app-card-body flex flex-col gap-3">
        {error && (
          <p role="alert" className="ws-alert m-0">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={t('set.tpl.tabsLabel')}>
          {itemTypeSchema.options.map((type) => {
            const active = type === activeType;
            const hasSaved = saved[type].length > 0;
            return (
              <button
                key={type}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? 'ws-btn ws-btn-primary' : 'ws-btn'}
                onClick={() => setActiveType(type)}
              >
                {typeLabels[type]}
                {hasSaved && (
                  <span className={active ? 'ml-1 text-[11px]' : 'ml-1 text-[11px] text-[var(--ws-text-secondary)]'}>
                    {t('set.tpl.configured')}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <label className="app-field">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="app-label">{t('set.tpl.fieldLabel', { label: currentLabel })}</span>
            <span className="text-xs text-[var(--ws-text-secondary)]">
              {currentValue.length} / {MAX_LENGTH}
            </span>
          </div>
          <textarea
            className="app-textarea min-h-[168px] font-mono text-[13px] leading-relaxed disabled:cursor-not-allowed disabled:opacity-60"
            value={currentValue}
            maxLength={MAX_LENGTH}
            disabled={isReadOnly || pending}
            placeholder={t('set.tpl.placeholder', { label: currentLabel })}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDrafts((prev) => ({ ...prev, [activeType]: value }));
            }}
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="ws-btn h-9"
              disabled={isReadOnly || pending}
              onClick={() =>
                setDrafts((prev) => ({
                  ...prev,
                  [activeType]: domainLabel(recommendedItemTemplates[activeType], locale),
                }))
              }
            >
              {t('set.tpl.useRecommended')}
            </button>
            <button
              type="button"
              className="ws-btn h-9"
              disabled={isReadOnly || pending || currentValue.length === 0}
              onClick={() => setDrafts((prev) => ({ ...prev, [activeType]: '' }))}
            >
              {t('set.tpl.clear')}
            </button>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary h-9"
            disabled={isReadOnly || pending || !isDirty}
            onClick={handleSave}
          >
            {pending ? t('set.common.saving') : t('set.tpl.save')}
          </button>
        </div>
      </div>
    </section>
  );
}
