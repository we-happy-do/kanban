'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { ConfirmActionButton } from '@/ui/settings/confirm-action-button';
import { PendingSubmitButton } from '@/ui/settings/pending-submit-button';
import {
  SettingsActionForm,
  useSettingsSectionAction,
  type SettingsSectionAction,
} from '@/ui/settings/settings-action-form';
import { IterationRolloverTrigger } from '@/ui/workspace/iteration-rollover-trigger';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';

export function StatusNameInput({ name }: { name: string }) {
  const { t } = useLocale();
  const label = statusLabel(name, t);
  const [draft, setDraft] = useState<string | null>(null);
  const preserveOriginal = label !== name && (draft === null || draft === label);
  return (
    <>
      <input
        className="app-input"
        name={preserveOriginal ? undefined : 'name'}
        value={draft ?? label}
        onChange={(event) => setDraft(event.currentTarget.value)}
        required
        maxLength={120}
      />
      {preserveOriginal && <input type="hidden" name="name" value={name} />}
    </>
  );
}

export function IterationRowActions({
  projectId,
  projectCode,
  iterationId,
  iterationName,
  archived,
  projectArchived,
  archiveAction,
  unarchiveAction,
}: {
  projectId: string;
  projectCode: string;
  iterationId: string;
  iterationName: string;
  archived: boolean;
  projectArchived: boolean;
  archiveAction: SettingsSectionAction;
  unarchiveAction: SettingsSectionAction;
}) {
  const { t } = useLocale();
  const runAction = useSettingsSectionAction();
  return (
    <div className="mgmt-actions">
      {!archived && (
        <IterationRolloverTrigger
          projectId={projectId}
          projectCode={projectCode}
          iterationId={iterationId}
          iterationName={iterationName}
        />
      )}
      {archived ? (
        <SettingsActionForm action={unarchiveAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.restoring')}>
            {t('set.row.unarchiveIter')}
          </PendingSubmitButton>
        </SettingsActionForm>
      ) : (
        <ConfirmActionButton
          triggerLabel={t('set.row.archiveIter')}
          disabled={projectArchived}
          title={t('set.row.archiveIterTitle')}
          description={t('set.row.archiveIterDesc', { name: iterationName })}
          confirmLabel={t('set.common.confirmArchive')}
          pendingLabel={t('set.common.archiving')}
          onConfirm={async () => {
            await runAction(archiveAction);
          }}
        />
      )}
    </div>
  );
}

export function StatusRowActions({
  statusName,
  enabled,
  isFirst,
  isLast,
  isTypeFiltered,
  isTypeDefault,
  canSetDefault,
  projectArchived,
  upAction,
  downAction,
  disableAction,
  enableAction,
  defaultAction,
}: {
  statusName: string;
  enabled: boolean;
  isFirst: boolean;
  isLast: boolean;
  isTypeFiltered: boolean;
  isTypeDefault: boolean;
  canSetDefault: boolean;
  projectArchived: boolean;
  upAction: SettingsSectionAction;
  downAction: SettingsSectionAction;
  disableAction: SettingsSectionAction;
  enableAction: SettingsSectionAction;
  defaultAction: SettingsSectionAction;
}) {
  const { t } = useLocale();
  const runAction = useSettingsSectionAction();
  const [reorderDir, setReorderDir] = useState<'up' | 'down' | null>(null);
  const [reordering, startReorder] = useTransition();
  const upBtnRef = useRef<HTMLButtonElement | null>(null);
  const downBtnRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusDirRef = useRef<'up' | 'down' | null>(null);

  useEffect(() => {
    if (reordering || !pendingFocusDirRef.current) return;
    const dir = pendingFocusDirRef.current;
    pendingFocusDirRef.current = null;
    if (isTypeFiltered) return;
    const active = document.activeElement;
    const focusStillUnclaimed =
      active === null ||
      active === document.body ||
      active === document.documentElement ||
      active === upBtnRef.current ||
      active === downBtnRef.current;
    if (!focusStillUnclaimed) return;
    const preferred =
      dir === 'up' ? (isFirst ? downBtnRef.current : upBtnRef.current) : isLast ? upBtnRef.current : downBtnRef.current;
    const fallback = preferred === upBtnRef.current ? downBtnRef.current : upBtnRef.current;
    const target = preferred && !preferred.disabled ? preferred : fallback && !fallback.disabled ? fallback : null;
    target?.focus({ preventScroll: true });
  }, [reordering, isFirst, isLast, isTypeFiltered]);

  function handleReorder(direction: 'up' | 'down') {
    if (reordering) return;
    setReorderDir(direction);
    startReorder(async () => {
      try {
        const ok = await runAction(direction === 'up' ? upAction : downAction);
        if (ok) {
          pendingFocusDirRef.current = direction;
        }
      } finally {
        setReorderDir(null);
      }
    });
  }

  return (
    <div className="mgmt-actions">
      <button
        ref={upBtnRef}
        type="button"
        className="ws-btn"
        disabled={projectArchived || isTypeFiltered || isFirst || reordering}
        aria-busy={(reordering && reorderDir === 'up') || undefined}
        title={isTypeFiltered ? t('set.row.reorderTip') : undefined}
        onClick={() => handleReorder('up')}
      >
        {reordering && reorderDir === 'up' ? t('set.row.movingUp') : t('set.row.moveUp')}
      </button>
      <button
        ref={downBtnRef}
        type="button"
        className="ws-btn"
        disabled={projectArchived || isTypeFiltered || isLast || reordering}
        aria-busy={(reordering && reorderDir === 'down') || undefined}
        title={isTypeFiltered ? t('set.row.reorderTip') : undefined}
        onClick={() => handleReorder('down')}
      >
        {reordering && reorderDir === 'down' ? t('set.row.movingDown') : t('set.row.moveDown')}
      </button>
      {enabled ? (
        <ConfirmActionButton
          triggerLabel={t('set.row.disableStatus')}
          disabled={projectArchived || isTypeDefault}
          title={t('set.row.disableTitle')}
          description={t('set.row.disableDesc', { name: statusLabel(statusName, t) })}
          confirmLabel={t('set.row.confirmDisable')}
          pendingLabel={t('set.row.disabling')}
          confirmVariant="danger"
          onConfirm={async () => {
            await runAction(disableAction);
          }}
        />
      ) : (
        <SettingsActionForm action={enableAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.enabling')} disabled={isTypeDefault}>
            {t('set.row.enableStatus')}
          </PendingSubmitButton>
        </SettingsActionForm>
      )}
      {canSetDefault && (
        <SettingsActionForm action={defaultAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.setting')}>
            {t('set.row.setDefault')}
          </PendingSubmitButton>
        </SettingsActionForm>
      )}
    </div>
  );
}

export function MemberRowActions({
  displayName,
  isAdmin,
  projectArchived,
  toggleRoleAction,
  removeAction,
}: {
  displayName: string;
  isAdmin: boolean;
  projectArchived: boolean;
  toggleRoleAction: SettingsSectionAction;
  removeAction: SettingsSectionAction;
}) {
  const { t } = useLocale();
  const runAction = useSettingsSectionAction();
  return (
    <div className="mgmt-actions">
      <SettingsActionForm action={toggleRoleAction}>
        <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.updating')}>
          {isAdmin ? t('set.row.toMember') : t('set.row.toAdmin')}
        </PendingSubmitButton>
      </SettingsActionForm>
      <ConfirmActionButton
        triggerLabel={t('set.row.remove')}
        triggerClassName="ws-btn app-btn-danger"
        disabled={projectArchived}
        title={t('set.row.removeTitle')}
        description={t('set.row.removeDesc', { name: displayName })}
        confirmLabel={t('set.row.confirmRemove')}
        pendingLabel={t('set.row.removing')}
        confirmVariant="danger"
        onConfirm={async () => {
          await runAction(removeAction);
        }}
      />
    </div>
  );
}
