'use client';

import { useRouter } from 'next/navigation';
import { useRef, useTransition, type CSSProperties } from 'react';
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

const sectionStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  minWidth: '17rem',
};

const formStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  paddingTop: '8px',
  borderTop: '1px solid var(--ws-border)',
};

const firstFormStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
};

const labelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
  fontSize: '12px',
  fontWeight: 500,
  color: 'var(--ws-text-secondary)',
};

const inputStyle: CSSProperties = {
  width: '100%',
  height: '30px',
  padding: '0 8px',
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 'var(--ws-radius-sm)',
  background: 'var(--ws-surface)',
  color: 'var(--ws-text)',
  fontSize: '13px',
};

const rowActionsStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  flexWrap: 'wrap',
};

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
  const editable = !readOnly && selected && (selected.kind === 'personal' || admin);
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
    <section aria-label={t('tbl.tb.sv.region')} style={sectionStyle}>
      <form
        action={path}
        style={firstFormStyle}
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
        <label style={labelStyle}>
          {t('tbl.tb.sv.saved')}
          <select name="view" defaultValue={selected?.id ?? ''} key={selected?.id ?? 'default'} style={inputStyle}>
            <option value="">{t('tbl.tb.sv.default')}</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.kind === 'team' ? t('tbl.tb.sv.team') : t('tbl.tb.sv.personal')} · {v.name}
              </option>
            ))}
          </select>
        </label>
        <div style={rowActionsStyle}>
          <button type="submit" className="ws-btn" style={{ height: '28px', fontSize: '12px' }}>
            {t('tbl.tb.sv.open')}
          </button>
        </div>
      </form>
      {!readOnly && (
        <form action={wrapAction(create)} style={formStyle}>
          <label style={labelStyle}>
            {t('tbl.tb.sv.name')}
            <input name="name" required maxLength={100} style={inputStyle} />
          </label>
          {admin ? (
            <label style={labelStyle}>
              {t('tbl.tb.sv.visibility')}
              <select name="kind" defaultValue="personal" style={inputStyle}>
                <option value="personal">{t('tbl.tb.sv.personalView')}</option>
                <option value="team">{t('tbl.tb.sv.teamView')}</option>
              </select>
            </label>
          ) : (
            <input type="hidden" name="kind" value="personal" />
          )}
          <div style={rowActionsStyle}>
            <button
              type="submit"
              className="ws-btn ws-btn-primary"
              disabled={pending}
              style={{ height: '28px', fontSize: '12px' }}
            >
              {t('tbl.tb.sv.save')}
            </button>
          </div>
        </form>
      )}
      {editable && (
        <form action={wrapAction(update)} key={selected.id} style={formStyle}>
          <label style={labelStyle}>
            {t('tbl.tb.sv.currentName')}
            <input name="name" defaultValue={selected.name} required maxLength={100} style={inputStyle} />
          </label>
          <div style={rowActionsStyle}>
            <button type="submit" className="ws-btn" disabled={pending} style={{ height: '28px', fontSize: '12px' }}>
              {t('tbl.tb.sv.update')}
            </button>
            <button
              type="submit"
              formAction={wrapAction(remove)}
              formNoValidate
              disabled={pending}
              className="ws-btn"
              style={{
                height: '28px',
                fontSize: '12px',
                color: 'var(--ws-danger-fg)',
                borderColor: 'var(--ws-danger-border)',
                background: 'var(--ws-danger-bg)',
              }}
            >
              {t('tbl.tb.sv.delete')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
