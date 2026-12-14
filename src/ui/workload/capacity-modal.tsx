'use client';

import { X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import type { SaveCapacityConfigInput } from '@/actions/workload';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { Id } from '@/shared/contracts';
import type { MonthCapacitySnapshot } from '@/server/reporting/capacity';
import { useLocale } from '@/ui/i18n/locale-context';

export type CapacityModalMember = {
  userId: Id;
  displayName: string;
};

type Props = {
  open: boolean;
  month: string;
  period?: 'month' | 'week';
  snapshot: MonthCapacitySnapshot & { canEditWorkspace: boolean; editableMemberIds: Id[] };
  activeMembers: readonly CapacityModalMember[];
  saveAction: (input: SaveCapacityConfigInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  onClose: () => void;
  onSaved: () => void;
};

type MemberDraft = {
  daysText: string;
  note: string;
};

function parseDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return Number.NaN;
  return num;
}

function hasAtMostTwoDecimals(n: number): boolean {
  return Math.round(n * 100) / 100 === n;
}

export function CapacityModal({
  open,
  month,
  period = 'month',
  snapshot,
  activeMembers,
  saveAction,
  onClose,
  onSaved,
}: Props) {
  const { t } = useLocale();
  const editableSet = useMemo(() => new Set(snapshot.editableMemberIds), [snapshot.editableMemberIds]);

  const [defaultMonthly, setDefaultMonthly] = useState(String(snapshot.defaults.defaultMonthlyCapacity));
  const [defaultWeekly, setDefaultWeekly] = useState(String(snapshot.defaults.defaultWeeklyCapacity));
  const [monthOverrideText, setMonthOverrideText] = useState(
    snapshot.monthOverride ? String(snapshot.monthOverride.workingDays) : '',
  );
  const [memberDrafts, setMemberDrafts] = useState<Record<Id, MemberDraft>>(() => {
    const initial: Record<Id, MemberDraft> = {};
    for (const m of activeMembers) {
      const ov = snapshot.memberOverrides[m.userId];
      initial[m.userId] = {
        daysText: ov ? String(ov.availableDays) : '',
        note: ov?.note ?? '',
      };
    }
    return initial;
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleRequestClose() {
    if (submitting) return;
    setError(null);
    onClose();
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      handleRequestClose();
    }
  }

  const parsedMonthly = parseDecimal(defaultMonthly);
  const parsedMonthOverride = parseDecimal(monthOverrideText);
  const effectiveCompanyPreview =
    parsedMonthOverride !== null && Number.isFinite(parsedMonthOverride) && parsedMonthOverride > 0
      ? String(parsedMonthOverride)
      : parsedMonthly !== null && Number.isFinite(parsedMonthly) && parsedMonthly > 0
        ? String(parsedMonthly)
        : String(snapshot.effectiveCompanyDays);

  const updateMemberDraft = (userId: Id, patch: Partial<MemberDraft>) => {
    setMemberDrafts((prev) => ({
      ...prev,
      [userId]: {
        daysText: prev[userId]?.daysText ?? '',
        note: prev[userId]?.note ?? '',
        ...patch,
      },
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const payload: SaveCapacityConfigInput = { month };
    let hasChanges = false;

    if (snapshot.canEditWorkspace) {
      const nextMonthly = parseDecimal(defaultMonthly);
      const nextWeekly = parseDecimal(defaultWeekly);
      if (
        nextMonthly === null ||
        !Number.isFinite(nextMonthly) ||
        nextMonthly <= 0 ||
        nextMonthly > 31 ||
        !hasAtMostTwoDecimals(nextMonthly)
      ) {
        setError(t('wl.cap.errDefaultMonthly'));
        return;
      }
      if (
        nextWeekly === null ||
        !Number.isFinite(nextWeekly) ||
        nextWeekly <= 0 ||
        nextWeekly > 7 ||
        !hasAtMostTwoDecimals(nextWeekly)
      ) {
        setError(t('wl.cap.errDefaultWeekly'));
        return;
      }

      const changedDefaults: NonNullable<SaveCapacityConfigInput['defaults']> = {};
      if (nextMonthly !== snapshot.defaults.defaultMonthlyCapacity) {
        changedDefaults.defaultMonthlyCapacity = nextMonthly;
      }
      if (nextWeekly !== snapshot.defaults.defaultWeeklyCapacity) {
        changedDefaults.defaultWeeklyCapacity = nextWeekly;
      }
      if (Object.keys(changedDefaults).length > 0) {
        payload.defaults = changedDefaults;
        hasChanges = true;
      }

      const nextMonthDays = parseDecimal(monthOverrideText);
      if (nextMonthDays !== null) {
        if (
          !Number.isFinite(nextMonthDays) ||
          nextMonthDays <= 0 ||
          nextMonthDays > 31 ||
          !hasAtMostTwoDecimals(nextMonthDays)
        ) {
          setError(t('wl.cap.errMonthOverride', { month }));
          return;
        }
      }
      const prevMonthDays = snapshot.monthOverride?.workingDays ?? null;
      if (nextMonthDays !== prevMonthDays) {
        payload.monthOverride = { workingDays: nextMonthDays };
        hasChanges = true;
      }
    }

    const changedMemberOverrides: NonNullable<SaveCapacityConfigInput['memberOverrides']> = [];
    for (const member of activeMembers) {
      if (!editableSet.has(member.userId)) continue;
      const draft = memberDrafts[member.userId] ?? { daysText: '', note: '' };
      const nextDays = parseDecimal(draft.daysText);
      const nextNote = draft.note.trim();

      if (nextDays === null && nextNote.length > 0) {
        setError(t('wl.cap.errNoteNeedsDays', { name: member.displayName }));
        return;
      }

      if (nextDays !== null) {
        if (!Number.isFinite(nextDays) || nextDays < 0 || nextDays > 31 || !hasAtMostTwoDecimals(nextDays)) {
          setError(t('wl.cap.errMemberDays', { name: member.displayName }));
          return;
        }
        if (nextNote.length > 120) {
          setError(t('wl.cap.errNoteLength', { name: member.displayName }));
          return;
        }
      }

      const prev = snapshot.memberOverrides[member.userId];
      const prevDays = prev ? prev.availableDays : null;
      const prevNote = prev?.note ?? '';

      if (nextDays !== prevDays || (nextDays !== null && nextNote !== prevNote)) {
        changedMemberOverrides.push({
          userId: member.userId,
          availableDays: nextDays,
          note: nextDays !== null ? nextNote : '',
        });
        hasChanges = true;
      }
    }

    if (changedMemberOverrides.length > 0) {
      payload.memberOverrides = changedMemberOverrides;
    }

    if (!hasChanges) {
      onClose();
      return;
    }

    setSubmitting(true);
    try {
      const res = await saveAction(payload);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSaved();
    } catch {
      setError(t('wl.cap.errSave'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} preventClose={submitting} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[calc(100vh-3rem)] w-[calc(100vw-2rem)] max-w-[640px]">
        <form className="wl-modal-form" noValidate onSubmit={handleSubmit}>
          <DialogHeader className="wl-modal-header items-start px-4 pt-5 pb-4 sm:px-6">
            <div>
              <DialogTitle className="wl-modal-title text-lg font-bold">{t('wl.cap.title')}</DialogTitle>
              <DialogDescription className="wl-modal-subtitle mt-1 text-xs">
                {period === 'week' ? t('wl.cap.descWeek', { month }) : t('wl.cap.descMonth', { month })}
              </DialogDescription>
            </div>
            <button
              type="button"
              className="wl-modal-close"
              aria-label={t('wl.cap.close')}
              disabled={submitting}
              onClick={handleRequestClose}
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </DialogHeader>

          {error && (
            <div className="px-4 pt-3 sm:px-6">
              <div className="wl-modal-error" role="alert">
                {error}
              </div>
            </div>
          )}

          <div className="wl-modal-body px-4 sm:px-6" tabIndex={0}>
            {!snapshot.canEditWorkspace && <div className="wl-modal-permission-note">{t('wl.cap.permissionNote')}</div>}

            {/* Section 1: Company Defaults */}
            <section className="wl-modal-section">
              <h3 className="wl-modal-section-title">{t('wl.cap.sectionDefaults')}</h3>
              <div className="wl-modal-box wl-modal-defaults-grid">
                <label className="wl-modal-field">
                  <span className="wl-modal-label">{t('wl.cap.defaultMonthlyLabel')}</span>
                  <div className="wl-input-suffix-wrap">
                    <input
                      type="number"
                      className="app-input wl-modal-num-input"
                      min="0.01"
                      max="31"
                      step="0.01"
                      value={defaultMonthly}
                      disabled={!snapshot.canEditWorkspace || submitting}
                      onChange={(e) => setDefaultMonthly(e.target.value)}
                    />
                    <span className="wl-input-suffix">{t('wl.cap.perMonth')}</span>
                  </div>
                </label>
                <label className="wl-modal-field">
                  <span className="wl-modal-label">{t('wl.cap.defaultWeeklyLabel')}</span>
                  <div className="wl-input-suffix-wrap">
                    <input
                      type="number"
                      className="app-input wl-modal-num-input"
                      min="0.01"
                      max="7"
                      step="0.01"
                      value={defaultWeekly}
                      disabled={!snapshot.canEditWorkspace || submitting}
                      onChange={(e) => setDefaultWeekly(e.target.value)}
                    />
                    <span className="wl-input-suffix">{t('wl.cap.perWeek')}</span>
                  </div>
                </label>
              </div>
            </section>

            {/* Section 2: Specific Month Override */}
            <section className="wl-modal-section">
              <h3 className="wl-modal-section-title">{t('wl.cap.sectionMonth', { month })}</h3>
              <div className="wl-modal-box wl-modal-month-row">
                <span className="wl-month-pill">{month}</span>
                <div className="wl-input-suffix-wrap wl-month-input-wrap">
                  <input
                    type="number"
                    className="app-input wl-modal-num-input"
                    aria-label={t('wl.cap.ariaMonthDays', { month })}
                    min="0.01"
                    max="31"
                    step="0.01"
                    placeholder={defaultMonthly || '21'}
                    value={monthOverrideText}
                    disabled={!snapshot.canEditWorkspace || submitting}
                    onChange={(e) => setMonthOverrideText(e.target.value)}
                  />
                  <span className="wl-input-suffix">{t('wl.cap.dayUnit')}</span>
                </div>
                <span className="wl-modal-helper">{t('wl.cap.monthHelper')}</span>
                <button
                  type="button"
                  className="wl-link-btn"
                  disabled={!snapshot.canEditWorkspace || submitting || monthOverrideText === ''}
                  onClick={() => setMonthOverrideText('')}
                >
                  {t('wl.cap.restoreDefault')}
                </button>
              </div>
            </section>

            {/* Section 3: Member Personal Overrides */}
            <section className="wl-modal-section">
              <h3 className="wl-modal-section-title">{t('wl.cap.sectionMembers', { month })}</h3>
              <p className="wl-modal-section-desc">{t('wl.cap.membersDesc', { days: effectiveCompanyPreview })}</p>
              {activeMembers.length === 0 ? (
                <div className="wl-modal-box wl-modal-empty">{t('wl.cap.noMembers')}</div>
              ) : (
                <div className="ws-scroll-x wl-modal-table-wrap" tabIndex={0}>
                  <table className="wl-modal-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('wl.cap.colMember')}</th>
                        <th scope="col">{t('wl.cap.colAvailable')}</th>
                        <th scope="col">{t('wl.cap.colNote')}</th>
                        <th scope="col" className="wl-modal-op-col">
                          {t('wl.cap.colActions')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeMembers.map((member) => {
                        const canEditRow = editableSet.has(member.userId);
                        const draft = memberDrafts[member.userId] ?? { daysText: '', note: '' };
                        const hasOverride = draft.daysText.trim() !== '';
                        return (
                          <tr key={member.userId}>
                            <td className="wl-modal-member-name">{member.displayName}</td>
                            <td>
                              <input
                                type="number"
                                className={`app-input wl-modal-member-days${hasOverride ? ' wl-input-overridden' : ''}`}
                                aria-label={t('wl.cap.ariaMemberDays', { name: member.displayName, month })}
                                min="0"
                                max="31"
                                step="0.01"
                                placeholder={effectiveCompanyPreview}
                                value={draft.daysText}
                                disabled={!canEditRow || submitting}
                                onChange={(e) => updateMemberDraft(member.userId, { daysText: e.target.value })}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="app-input wl-modal-member-note"
                                aria-label={t('wl.cap.ariaMemberNote', { name: member.displayName })}
                                maxLength={120}
                                placeholder={t('wl.cap.notePlaceholder')}
                                value={draft.note}
                                disabled={!canEditRow || submitting}
                                onChange={(e) => updateMemberDraft(member.userId, { note: e.target.value })}
                              />
                            </td>
                            <td className="wl-modal-op-col">
                              {!canEditRow ? (
                                <span className="wl-modal-muted">{t('wl.cap.viewOnly')}</span>
                              ) : hasOverride ? (
                                <button
                                  type="button"
                                  className="wl-link-btn"
                                  disabled={submitting}
                                  onClick={() => updateMemberDraft(member.userId, { daysText: '', note: '' })}
                                >
                                  {t('wl.cap.reset')}
                                </button>
                              ) : (
                                <span className="wl-modal-muted">{t('wl.cap.inheritDefault')}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <DialogFooter className="wl-modal-footer flex-wrap justify-between gap-2.5 px-4 py-3.5 sm:px-6">
            <span className="wl-modal-footer-hint">{t('wl.cap.footerHint')}</span>
            <div className="wl-modal-footer-actions ml-auto">
              <button type="button" className="ws-btn" disabled={submitting} onClick={handleRequestClose}>
                {t('wl.cap.cancel')}
              </button>
              <button type="submit" className="ws-btn ws-btn-primary" disabled={submitting}>
                {submitting ? t('wl.cap.saving') : t('wl.cap.save')}
              </button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
