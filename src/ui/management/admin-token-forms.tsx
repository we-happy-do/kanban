'use client';

import { addDays } from 'date-fns';
import { Check, Copy, KeyRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from 'react';
import { administerWorkspace, type AdminState } from '@/actions/admin';
import type { Id, TokenScope } from '@/shared/contracts';
import { DateTimePicker } from '@/ui/date/date-time-picker';
import { formatLocalIsoDateTime } from '@/ui/date/date-utils';
import { useLocale } from '@/ui/i18n/locale-context';
import { LocalTime } from '@/ui/reporting/local-time';
import { ConfirmDialog } from '@/ui/settings/confirm-action-button';
import { notifySuccess, notifyWarning } from '@/ui/workspace/toast';
import { AdminCreatePendingContext, AdminCreateProtectBackdropContext } from './admin-create-project-form';

export type WorkspaceTokenState = 'active' | 'expired' | 'revoked';

export type AdminTokenView = {
  id: Id;
  name: string;
  issuedBy: string;
  issuedByLogin: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  allowComments: boolean;
  scope: TokenScope;
  state: WorkspaceTokenState;
};

const subscribeNoop = () => () => {};

function useOrigin(): string {
  return useSyncExternalStore(
    subscribeNoop,
    () => window.location.origin,
    () => 'https://tb.lan',
  );
}

function buildTbConfigCommand(origin: string, secret: string): string {
  return `node skills/traceboard-cli/tb.mjs config set --profile default --url ${origin} --token "${secret}" --default --json`;
}

async function copyTextToClipboard(value: string, anchor?: HTMLElement | null): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fallback below for non-secure LAN HTTP contexts.
    }
  }
  if (typeof document === 'undefined') return false;
  const container = anchor?.closest<HTMLElement>('[role="dialog"]') ?? anchor?.parentElement ?? document.body;
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', 'true');
  textarea.className = 'fixed -left-[9999px] opacity-0';
  container.appendChild(textarea);
  let ok = false;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    textarea.remove();
    anchor?.focus({ preventScroll: true });
  }
  return ok;
}

function CopyButton({ value, label, copiedLabel }: { value: string; label: string; copiedLabel: string }) {
  const { t } = useLocale();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    const ok = await copyTextToClipboard(value, buttonRef.current);
    if (ok) {
      setCopied(true);
    } else {
      notifyWarning(t('adm.tok.copyFailed'));
    }
  }

  return (
    <button ref={buttonRef} type="button" className="ws-btn h-7 shrink-0 px-2.5 text-xs" onClick={handleCopy}>
      {copied ? (
        <Check size={13} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <Copy size={13} strokeWidth={1.75} aria-hidden="true" />
      )}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}

function getTokenStatusMeta(state: WorkspaceTokenState) {
  if (state === 'revoked') {
    return {
      key: 'adm.tok.stateRevoked' as const,
      dotClass: 'bg-[var(--ws-slate-dot)]',
      textClass: 'text-[var(--ws-text-muted)]',
      chipClass: 'app-chip app-chip-muted',
    };
  }
  if (state === 'expired') {
    return {
      key: 'adm.tok.stateExpired' as const,
      dotClass: 'bg-[var(--ws-amber-dot)]',
      textClass: 'text-[var(--ws-amber-fg)]',
      chipClass: 'app-chip app-chip-warn',
    };
  }
  return {
    key: 'adm.tok.stateActive' as const,
    dotClass: 'bg-[var(--ws-emerald-dot)]',
    textClass: 'text-[var(--ws-emerald-fg)]',
    chipClass: 'app-chip app-chip-success',
  };
}

export function AdminTokenSummary({ token }: { token: AdminTokenView }) {
  const { t } = useLocale();
  const status = getTokenStatusMeta(token.state);
  const isMuted = token.state !== 'active';

  return (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className={`inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--ws-radius-sm)] ${
            isMuted ? 'bg-muted text-[var(--ws-text-secondary)]' : 'bg-accent text-primary'
          }`}
          aria-hidden="true"
        >
          <KeyRound size={14} strokeWidth={1.75} />
        </span>
        <span
          className={`truncate text-sm font-medium ${isMuted ? 'text-[var(--ws-text-secondary)]' : 'text-foreground'}`}
          title={token.name}
        >
          {token.name}
        </span>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className={token.scope === 'read_write' ? 'app-chip app-chip-warn' : 'app-chip app-chip-muted'}>
          {token.scope === 'read_write' ? t('tokens.scopeReadWriteBadge') : t('tokens.scopeReadOnlyBadge')}
        </span>
        <span className={token.allowComments ? 'app-chip app-chip-primary' : 'app-chip app-chip-muted'}>
          {token.allowComments ? t('tokens.withComments') : t('tokens.metadataOnly')}
        </span>
      </div>

      <div
        className="flex min-w-0 items-center gap-1.5 text-[13px]"
        title={t('app.qualifiedName', { name: token.issuedBy, detail: token.issuedByLogin })}
      >
        <span
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-primary"
          aria-hidden="true"
        >
          {token.issuedBy.slice(0, 1)}
        </span>
        <span className="truncate text-foreground">{token.issuedBy}</span>
      </div>

      <span className={`inline-flex items-center gap-1.5 text-[13px] ${status.textClass}`}>
        <span className={`inline-block size-2 shrink-0 rounded-full ${status.dotClass}`} aria-hidden="true" />
        <span>{t(status.key)}</span>
      </span>
    </>
  );
}

export function AdminTokenIssueForm() {
  const { t } = useLocale();
  const origin = useOrigin();
  const expiresAtId = useId();
  const formRef = useRef<HTMLFormElement | null>(null);
  const inFlightRef = useRef(false);
  const defaultExpiresAt = useMemo(() => formatLocalIsoDateTime(addDays(new Date(), 90), 23, 59), []);
  const setCreatePending = useContext(AdminCreatePendingContext);
  const setProtectBackdrop = useContext(AdminCreateProtectBackdropContext);
  const [name, setName] = useState('');
  const [state, setState] = useState<AdminState>({});
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setProtectBackdrop?.(Boolean(state.tokenSecret));
  }, [setProtectBackdrop, state.tokenSecret]);

  useEffect(() => {
    return () => {
      inFlightRef.current = false;
      setCreatePending?.(false);
      setProtectBackdrop?.(false);
    };
  }, [setCreatePending, setProtectBackdrop]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || pending) return;
    inFlightRef.current = true;
    const formData = new FormData(event.currentTarget);
    formData.set('operation', 'issue-workspace-token');
    setCreatePending?.(true);
    startTransition(async () => {
      try {
        const next = await administerWorkspace({}, formData);
        setState(next);
        if (next.tokenSecret) {
          setName('');
          formRef.current?.reset();
        }
      } catch {
        setState({ error: t('adm.form.opFailed') });
      } finally {
        inFlightRef.current = false;
        setCreatePending?.(false);
      }
    });
  }

  const cliCommand = state.tokenSecret ? buildTbConfigCommand(origin, state.tokenSecret) : '';

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="mgmt-admin-form flex flex-col gap-3.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="app-field">
          <span className="app-label">{t('tokens.nameLabel')}</span>
          <input
            className="app-input"
            name="name"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            maxLength={120}
            placeholder={t('adm.tok.namePlaceholder')}
            required
            disabled={pending}
          />
        </label>

        <label className="app-field">
          <span className="app-label">{t('tokens.scopeLabel')}</span>
          <select className="app-select" name="scope" defaultValue="read_only" disabled={pending}>
            <option value="read_only">{t('adm.tok.scopeReadOnly')}</option>
            <option value="read_write">{t('adm.tok.scopeReadWrite')}</option>
          </select>
        </label>

        <div className="app-field">
          <label htmlFor={expiresAtId} className="app-label">
            {t('tokens.expiresAtLabel')}
          </label>
          <DateTimePicker
            id={expiresAtId}
            name="expiresAt"
            defaultValue={defaultExpiresAt}
            maxLength={40}
            required
            disabled={pending}
            ariaLabel={t('tokens.expiresAtLabel')}
          />
        </div>

        <div className="app-field justify-end">
          <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-[13px] text-foreground">
            <input type="checkbox" name="allowComments" className="accent-[var(--ws-primary)]" disabled={pending} />
            <span>{t('tokens.allowComments')}</span>
          </label>
        </div>
      </div>

      <div className="flex justify-end pt-1">
        <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
          {pending ? t('adm.tok.issuing') : t('adm.tok.submit')}
        </button>
      </div>

      {state.error && (
        <p role="alert" className="ws-alert m-0">
          {state.error}
        </p>
      )}

      {state.tokenSecret && (
        <div role="status" className="app-secret-box flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-foreground">{t('adm.tok.secretNotice')}</span>
            <CopyButton
              value={state.tokenSecret}
              label={t('adm.tok.copyToken')}
              copiedLabel={t('adm.tok.copiedToken')}
            />
          </div>
          <code className="app-secret-value mt-0" data-testid="workspace-token-secret">
            {state.tokenSecret}
          </code>

          <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--ws-text-secondary)]">{t('adm.tok.cliHint')}</span>
              <CopyButton
                value={cliCommand}
                label={t('adm.tok.copyCommand')}
                copiedLabel={t('adm.tok.copiedCommand')}
              />
            </div>
            <code className="app-secret-value mt-0 text-xs" data-testid="workspace-token-cli-command">
              {cliCommand}
            </code>
          </div>
        </div>
      )}
    </form>
  );
}

export function AdminTokenDetails({ token }: { token: AdminTokenView }) {
  const { t } = useLocale();
  const router = useRouter();
  const origin = useOrigin();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const status = getTokenStatusMeta(token.state);

  function handleRevoke() {
    if (pending || token.revokedAt) return;
    setError(null);
    startTransition(async () => {
      const form = new FormData();
      form.set('operation', 'revoke-workspace-token');
      form.set('tokenId', token.id);
      try {
        const res = await administerWorkspace({}, form);
        if (res.error) {
          setError(res.error);
          return;
        }
        notifySuccess(t('adm.tok.revokedDone'));
        router.refresh();
      } catch {
        setError(t('adm.form.opFailed'));
      } finally {
        setConfirmOpen(false);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-border bg-secondary p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mgmt-row-title">{token.name}</span>
          <span className={status.chipClass}>{t(status.key)}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={token.scope === 'read_write' ? 'app-chip app-chip-warn' : 'app-chip app-chip-muted'}>
            {token.scope === 'read_write' ? t('tokens.scopeReadWriteBadge') : t('tokens.scopeReadOnlyBadge')}
          </span>
          <span className={token.allowComments ? 'app-chip app-chip-primary' : 'app-chip app-chip-muted'}>
            {token.allowComments ? t('tokens.withComments') : t('tokens.metadataOnly')}
          </span>
        </div>

        <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-2 border-t border-border pt-3 text-xs sm:grid-cols-2">
          <div className="flex flex-col gap-0.5">
            <dt className="text-[var(--ws-text-muted)]">{t('adm.tok.fieldScope')}</dt>
            <dd className="m-0 font-medium text-foreground">{t('adm.tok.scopeAllProjects')}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-[var(--ws-text-muted)]">{t('adm.tok.fieldIssuer')}</dt>
            <dd className="m-0 wrap-anywhere font-medium text-foreground">
              {t('app.qualifiedName', { name: token.issuedBy, detail: token.issuedByLogin })}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-[var(--ws-text-muted)]">{t('adm.tok.fieldCreatedAt')}</dt>
            <dd className="m-0 font-medium text-foreground">
              <LocalTime value={token.createdAt} />
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-[var(--ws-text-muted)]">{t('adm.tok.fieldExpiresAt')}</dt>
            <dd className="m-0 font-medium text-foreground">
              <LocalTime value={token.expiresAt} />
            </dd>
          </div>
          {token.revokedAt && (
            <div className="flex flex-col gap-0.5 sm:col-span-2">
              <dt className="text-[var(--ws-text-muted)]">{t('adm.tok.fieldRevokedAt')}</dt>
              <dd className="m-0 font-medium text-foreground">
                <LocalTime value={token.revokedAt} />
              </dd>
            </div>
          )}
        </dl>
      </section>

      <section className="flex flex-col gap-2 rounded-[var(--ws-radius-md)] border border-border bg-card p-4">
        <p className="m-0 text-xs leading-relaxed text-[var(--ws-text-secondary)]">{t('adm.tok.unrecoverableNote')}</p>
        <code className="app-secret-value mt-0 text-xs">{buildTbConfigCommand(origin, '<SECRET>')}</code>
      </section>

      {token.revokedAt ? (
        <p role="status" className="app-status-banner m-0">
          {t('adm.tok.revokedDone')}
        </p>
      ) : (
        <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-danger-border bg-danger-surface p-4">
          <div className="flex flex-col gap-0.5">
            <h3 className="m-0 text-sm font-semibold text-destructive">{t('adm.tok.dangerTitle')}</h3>
            <p className="m-0 text-xs leading-relaxed text-destructive">{t('adm.tok.dangerHint')}</p>
          </div>
          <div className="mgmt-actions">
            <button
              type="button"
              className="ws-btn app-btn-danger"
              disabled={pending}
              onClick={() => setConfirmOpen(true)}
            >
              {pending ? t('adm.tok.revoking') : t('adm.tok.revokeBtn')}
            </button>
          </div>
        </section>
      )}

      {error && (
        <p role="alert" className="ws-alert m-0">
          {error}
        </p>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('adm.tok.revokeConfirmTitle')}
        description={t('adm.tok.revokeConfirmDesc', { name: token.name })}
        confirmLabel={t('adm.tok.revokeConfirmBtn')}
        pendingLabel={t('adm.tok.revoking')}
        confirmVariant="danger"
        pending={pending}
        onConfirm={handleRevoke}
      />
    </div>
  );
}
