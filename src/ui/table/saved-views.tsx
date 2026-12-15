'use client';

import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { SavedView } from '@/server/views/preferences';
import { useLocale } from '@/ui/i18n/locale-context';
import { useDetailNavigation } from '@/ui/item-detail/detail-navigation';

type Props = {
  path: string;
  scope: string;
  q: string;
  views: SavedView[];
  selected?: SavedView;
  admin: boolean;
  readOnly?: boolean;
  create: (form: FormData) => Promise<void>;
  update: (form: FormData) => Promise<void>;
  remove: (form: FormData) => Promise<void>;
  onDone?: () => void;
};

const DEFAULT_VIEW_VALUE = '__default__';

const inputClass =
  'h-8 w-full rounded-[var(--ws-radius-sm)] border border-input bg-card px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground transition-colors outline-none hover:border-[var(--ws-slate-dot)] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-focus-tint disabled:pointer-events-none disabled:opacity-50';

const labelClass = 'flex flex-col gap-1.5 text-xs font-medium text-[var(--ws-text-secondary)]';
const sectionDividerClass = 'flex flex-col gap-2 border-t border-border pt-2.5';
const actionBtnClass = 'ws-btn h-7 px-2.5 text-xs';

export function SavedViews({
  path,
  scope,
  q,
  views,
  selected,
  admin,
  readOnly = false,
  create,
  update,
  remove,
  onDone,
}: Props) {
  const router = useRouter();
  const { t } = useLocale();
  const { requestLeave } = useDetailNavigation();
  const [pending, startTransition] = useTransition();
  const submittingRef = useRef(false);
  const baseId = useId();
  const [viewValue, setViewValue] = useState<string>(() => selected?.id ?? DEFAULT_VIEW_VALUE);
  const [prevSelectedId, setPrevSelectedId] = useState(selected?.id);
  if (prevSelectedId !== selected?.id) {
    setPrevSelectedId(selected?.id);
    setViewValue(selected?.id ?? DEFAULT_VIEW_VALUE);
  }
  const [kindValue, setKindValue] = useState<'personal' | 'team'>('personal');
  const editable = !readOnly && selected && (selected.kind === 'personal' || admin);

  const selectedViewOption = views.find((v) => v.id === viewValue);
  const effectiveViewValue = selectedViewOption ? viewValue : DEFAULT_VIEW_VALUE;
  const viewTriggerLabel = selectedViewOption
    ? `${selectedViewOption.kind === 'team' ? t('tbl.tb.sv.team') : t('tbl.tb.sv.personal')} · ${selectedViewOption.name}`
    : t('tbl.tb.sv.default');
  const kindTriggerLabel = kindValue === 'team' ? t('tbl.tb.sv.teamView') : t('tbl.tb.sv.personalView');

  const wrapAction = (action: (form: FormData) => Promise<void>) => (form: FormData) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    startTransition(async () => {
      try {
        await action(form);
      } finally {
        submittingRef.current = false;
        onDone?.();
      }
    });
  };

  return (
    <section aria-label={t('tbl.tb.sv.region')} className="flex min-w-[17rem] flex-col gap-2.5">
      <form
        action={path}
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const params = new URLSearchParams();
          for (const [key, value] of new FormData(event.currentTarget).entries()) {
            if (typeof value === 'string' && (key !== 'view' || value.length > 0)) {
              params.set(key, value);
            }
          }
          const qs = params.toString();
          const nextHref = qs ? `${path}?${qs}` : path;
          requestLeave(() => {
            onDone?.();
            router.push(nextHref);
          });
        }}
      >
        <input type="hidden" name="scope" value={scope} />
        {q && <input type="hidden" name="q" value={q} />}
        <input type="hidden" name="view" value={effectiveViewValue === DEFAULT_VIEW_VALUE ? '' : effectiveViewValue} />
        <div className={labelClass}>
          <label htmlFor={`${baseId}-saved-view`}>{t('tbl.tb.sv.saved')}</label>
          <Select
            value={effectiveViewValue}
            onValueChange={(next) => {
              if (next !== null) setViewValue(next);
            }}
          >
            <SelectTrigger
              id={`${baseId}-saved-view`}
              aria-label={t('tbl.tb.sv.saved')}
              className="h-8 w-full text-[13px]"
            >
              {viewTriggerLabel}
            </SelectTrigger>
            <SelectContent finalFocus={(closeType) => closeType === 'keyboard'}>
              <SelectItem value={DEFAULT_VIEW_VALUE}>{t('tbl.tb.sv.default')}</SelectItem>
              {views.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.kind === 'team' ? t('tbl.tb.sv.team') : t('tbl.tb.sv.personal')} · {v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="submit" className={actionBtnClass}>
            {t('tbl.tb.sv.open')}
          </button>
        </div>
      </form>
      {!readOnly && (
        <form action={wrapAction(create)} className={sectionDividerClass}>
          <label className={labelClass}>
            {t('tbl.tb.sv.name')}
            <input name="name" required maxLength={100} className={inputClass} />
          </label>
          {admin ? (
            <div className={labelClass}>
              <input type="hidden" name="kind" value={kindValue} />
              <label htmlFor={`${baseId}-visibility`}>{t('tbl.tb.sv.visibility')}</label>
              <Select
                value={kindValue}
                onValueChange={(next) => {
                  if (next === 'personal' || next === 'team') setKindValue(next);
                }}
              >
                <SelectTrigger
                  id={`${baseId}-visibility`}
                  aria-label={t('tbl.tb.sv.visibility')}
                  className="h-8 w-full text-[13px]"
                >
                  {kindTriggerLabel}
                </SelectTrigger>
                <SelectContent finalFocus={(closeType) => closeType === 'keyboard'}>
                  <SelectItem value="personal">{t('tbl.tb.sv.personalView')}</SelectItem>
                  <SelectItem value="team">{t('tbl.tb.sv.teamView')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : (
            <input type="hidden" name="kind" value="personal" />
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="submit" className="ws-btn ws-btn-primary h-7 px-2.5 text-xs" disabled={pending}>
              {t('tbl.tb.sv.save')}
            </button>
          </div>
        </form>
      )}
      {editable && (
        <form action={wrapAction(update)} key={selected.id} className={sectionDividerClass}>
          <label className={labelClass}>
            {t('tbl.tb.sv.currentName')}
            <input name="name" defaultValue={selected.name} required maxLength={100} className={inputClass} />
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="submit" className={actionBtnClass} disabled={pending}>
              {t('tbl.tb.sv.update')}
            </button>
            <button
              type="submit"
              formAction={wrapAction(remove)}
              formNoValidate
              disabled={pending}
              className="ws-btn h-7 border-[var(--ws-danger-border)] bg-[var(--ws-danger-bg)] px-2.5 text-xs text-[var(--ws-danger-fg)] hover:border-[var(--ws-danger-fg)] hover:bg-[var(--ws-danger-bg)]"
            >
              {t('tbl.tb.sv.delete')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
