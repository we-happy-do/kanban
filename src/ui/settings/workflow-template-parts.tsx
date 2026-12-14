'use client';

import { useLocale } from '@/ui/i18n/locale-context';

export function TemplateFields({
  name,
  description,
  disabled,
}: {
  name?: string;
  description?: string;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  return (
    <>
      <label className="app-field">
        <span className="app-label">{t('set.wf.tplName')}</span>
        <input name="name" className="app-input" required maxLength={120} defaultValue={name} disabled={disabled} />
      </label>
      <label className="app-field mgmt-field-grow">
        <span className="app-label">{t('set.wf.tplDesc')}</span>
        <input
          name="description"
          className="app-input"
          maxLength={2000}
          defaultValue={description}
          disabled={disabled}
        />
      </label>
    </>
  );
}

export function PreviewList({ title, values }: { title: string; values: string[] }) {
  const { t } = useLocale();
  return (
    <div>
      <h3 className="app-card-title">{title}</h3>
      {values.length ? (
        <ul className="my-1 list-disc space-y-1 pl-5 text-[13px]">
          {values.map((value, index) => (
            <li key={`${index}:${value}`}>{value}</li>
          ))}
        </ul>
      ) : (
        <p className="app-card-meta">{t('set.wf.none')}</p>
      )}
    </div>
  );
}
