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
        setError('默认每月可用工作日须为 0–31 之间的数字（最多两位小数）。');
        return;
      }
      if (
        nextWeekly === null ||
        !Number.isFinite(nextWeekly) ||
        nextWeekly <= 0 ||
        nextWeekly > 7 ||
        !hasAtMostTwoDecimals(nextWeekly)
      ) {
        setError('默认每周可用工作日须为 0–7 之间的数字（最多两位小数）。');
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
          setError(`${month} 特定月份标准须为 0–31 之间的数字（最多两位小数），或留空继承默认。`);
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
        setError(`填写成员「${member.displayName}」的调整备注前，请先设置其本月可用人天。`);
        return;
      }

      if (nextDays !== null) {
        if (!Number.isFinite(nextDays) || nextDays < 0 || nextDays > 31 || !hasAtMostTwoDecimals(nextDays)) {
          setError(`成员「${member.displayName}」的可用人天须为 0–31 之间的数字（最多两位小数）。`);
          return;
        }
        if (nextNote.length > 120) {
          setError(`成员「${member.displayName}」的调整备注不能超过 120 字。`);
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
      setError('保存容量配置失败，请稍后重试。');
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
              <DialogTitle className="wl-modal-title text-lg font-bold">容量与工作日设置</DialogTitle>
              <DialogDescription className="wl-modal-subtitle mt-1 text-xs">
                {period === 'week'
                  ? `当前编辑月份：${month}（周视图下特定月份标准与成员个人上限按该自然月生效），保存后立即生效于所有人力统计与超标预警`
                  : `当前编辑月份：${month} · 配置默认工作日基准、法定节假日月份与成员请假微调，立即生效于所有人力统计与超标预警`}
              </DialogDescription>
            </div>
            <button
              type="button"
              className="wl-modal-close"
              aria-label="关闭弹窗"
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
            {!snapshot.canEditWorkspace && (
              <div className="wl-modal-permission-note">
                仅工作区管理员可修改公司默认标准与特定月份标准；您作为项目管理员可调整所管理项目成员的个人上限。
              </div>
            )}

            {/* Section 1: Company Defaults */}
            <section className="wl-modal-section">
              <h3 className="wl-modal-section-title">公司默认标准</h3>
              <div className="wl-modal-box wl-modal-defaults-grid">
                <label className="wl-modal-field">
                  <span className="wl-modal-label">默认每月可用工作日（人天）</span>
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
                    <span className="wl-input-suffix">天/月</span>
                  </div>
                </label>
                <label className="wl-modal-field">
                  <span className="wl-modal-label">默认每周可用工作日（人天）</span>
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
                    <span className="wl-input-suffix">天/周</span>
                  </div>
                </label>
              </div>
            </section>

            {/* Section 2: Specific Month Override */}
            <section className="wl-modal-section">
              <h3 className="wl-modal-section-title">{month} 特定月份标准</h3>
              <div className="wl-modal-box wl-modal-month-row">
                <span className="wl-month-pill">{month}</span>
                <div className="wl-input-suffix-wrap wl-month-input-wrap">
                  <input
                    type="number"
                    className="app-input wl-modal-num-input"
                    aria-label={`${month} 特定月份工作日`}
                    min="0.01"
                    max="31"
                    step="0.01"
                    placeholder={defaultMonthly || '21'}
                    value={monthOverrideText}
                    disabled={!snapshot.canEditWorkspace || submitting}
                    onChange={(e) => setMonthOverrideText(e.target.value)}
                  />
                  <span className="wl-input-suffix">天</span>
                </div>
                <span className="wl-modal-helper">如遇春节、国庆等法定长假月份，可在此覆盖为 17–19 天</span>
                <button
                  type="button"
                  className="wl-link-btn"
                  disabled={!snapshot.canEditWorkspace || submitting || monthOverrideText === ''}
                  onClick={() => setMonthOverrideText('')}
                >
                  恢复默认
                </button>
              </div>
            </section>

            {/* Section 3: Member Personal Overrides */}
            <section className="wl-modal-section">
              <h3 className="wl-modal-section-title">{month} 成员个人上限</h3>
              <p className="wl-modal-section-desc">
                默认继承当月公司标准（{effectiveCompanyPreview} 天）；若成员请假、培训或非全职投入，可单独覆盖并填写备注
              </p>
              {activeMembers.length === 0 ? (
                <div className="wl-modal-box wl-modal-empty">当前项目范围内暂无有效成员。</div>
              ) : (
                <div className="ws-scroll-x wl-modal-table-wrap" tabIndex={0}>
                  <table className="wl-modal-table">
                    <thead>
                      <tr>
                        <th scope="col">成员</th>
                        <th scope="col">本月可用（天）</th>
                        <th scope="col">调整备注</th>
                        <th scope="col" className="wl-modal-op-col">
                          操作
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
                                aria-label={`${member.displayName} ${month} 可用人天`}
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
                                aria-label={`${member.displayName} 调整备注`}
                                maxLength={120}
                                placeholder="如：年假 3 天"
                                value={draft.note}
                                disabled={!canEditRow || submitting}
                                onChange={(e) => updateMemberDraft(member.userId, { note: e.target.value })}
                              />
                            </td>
                            <td className="wl-modal-op-col">
                              {!canEditRow ? (
                                <span className="wl-modal-muted">仅查看</span>
                              ) : hasOverride ? (
                                <button
                                  type="button"
                                  className="wl-link-btn"
                                  disabled={submitting}
                                  onClick={() => updateMemberDraft(member.userId, { daysText: '', note: '' })}
                                >
                                  重置
                                </button>
                              ) : (
                                <span className="wl-modal-muted">继承默认</span>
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
            <span className="wl-modal-footer-hint">工作区管理员可修改公司基准；项目管理员可微调同项目成员个人上限</span>
            <div className="wl-modal-footer-actions ml-auto">
              <button type="button" className="ws-btn" disabled={submitting} onClick={handleRequestClose}>
                取消
              </button>
              <button type="submit" className="ws-btn ws-btn-primary" disabled={submitting}>
                {submitting ? '保存中…' : '保存配置'}
              </button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
