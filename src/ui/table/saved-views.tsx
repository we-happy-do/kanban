'use client';

import { useRouter } from 'next/navigation';
import { useRef, useTransition, type CSSProperties } from 'react';
import type { SavedView } from '@/server/views/preferences';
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
    <section aria-label="保存视图" style={sectionStyle}>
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
          已保存视图
          <select name="view" defaultValue={selected?.id ?? ''} key={selected?.id ?? 'default'} style={inputStyle}>
            <option value="">默认视图</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.kind === 'team' ? '团队' : '个人'} · {v.name}
              </option>
            ))}
          </select>
        </label>
        <div style={rowActionsStyle}>
          <button type="submit" className="ws-btn" style={{ height: '28px', fontSize: '12px' }}>
            打开视图
          </button>
        </div>
      </form>
      {!readOnly && (
        <form action={wrapAction(create)} style={formStyle}>
          <label style={labelStyle}>
            视图名称
            <input name="name" required maxLength={100} style={inputStyle} />
          </label>
          {admin ? (
            <label style={labelStyle}>
              视图可见性
              <select name="kind" defaultValue="personal" style={inputStyle}>
                <option value="personal">个人视图</option>
                <option value="team">团队视图</option>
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
              保存新视图
            </button>
          </div>
        </form>
      )}
      {editable && (
        <form action={wrapAction(update)} key={selected.id} style={formStyle}>
          <label style={labelStyle}>
            当前视图名称
            <input name="name" defaultValue={selected.name} required maxLength={100} style={inputStyle} />
          </label>
          <div style={rowActionsStyle}>
            <button type="submit" className="ws-btn" disabled={pending} style={{ height: '28px', fontSize: '12px' }}>
              更新当前视图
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
              删除当前视图
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
