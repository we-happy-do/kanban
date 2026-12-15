'use client';
import { ConfirmActionButton } from '@/ui/settings/confirm-action-button';
import { PendingSubmitButton } from '@/ui/settings/pending-submit-button';
import { IterationRolloverTrigger } from '@/ui/workspace/iteration-rollover-trigger';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';

import { useState } from 'react';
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
type ServerFormAction = (formData: FormData) => Promise<void>;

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
  archiveAction: ServerFormAction;
  unarchiveAction: ServerFormAction;
}) {
  const { t } = useLocale();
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
        <form action={unarchiveAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.restoring')}>
            {t('set.row.unarchiveIter')}
          </PendingSubmitButton>
        </form>
      ) : (
        <ConfirmActionButton
          triggerLabel={t('set.row.archiveIter')}
          disabled={projectArchived}
          title={t('set.row.archiveIterTitle')}
          description={t('set.row.archiveIterDesc', { name: iterationName })}
          confirmLabel={t('set.common.confirmArchive')}
          pendingLabel={t('set.common.archiving')}
          action={archiveAction}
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
  upAction: ServerFormAction;
  downAction: ServerFormAction;
  disableAction: ServerFormAction;
  enableAction: ServerFormAction;
  defaultAction: ServerFormAction;
}) {
  const { t } = useLocale();
  return (
    <div className="mgmt-actions">
      <form action={upAction}>
        <PendingSubmitButton
          className="ws-btn"
          pendingLabel={t('set.row.movingUp')}
          disabled={isTypeFiltered || isFirst}
          title={isTypeFiltered ? t('set.row.reorderTip') : undefined}
        >
          {t('set.row.moveUp')}
        </PendingSubmitButton>
      </form>
      <form action={downAction}>
        <PendingSubmitButton
          className="ws-btn"
          pendingLabel={t('set.row.movingDown')}
          disabled={isTypeFiltered || isLast}
          title={isTypeFiltered ? t('set.row.reorderTip') : undefined}
        >
          {t('set.row.moveDown')}
        </PendingSubmitButton>
      </form>
      {enabled ? (
        <ConfirmActionButton
          triggerLabel={t('set.row.disableStatus')}
          disabled={projectArchived || isTypeDefault}
          title={t('set.row.disableTitle')}
          description={t('set.row.disableDesc', { name: statusLabel(statusName, t) })}
          confirmLabel={t('set.row.confirmDisable')}
          pendingLabel={t('set.row.disabling')}
          confirmVariant="danger"
          action={disableAction}
        />
      ) : (
        <form action={enableAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.enabling')} disabled={isTypeDefault}>
            {t('set.row.enableStatus')}
          </PendingSubmitButton>
        </form>
      )}
      {canSetDefault && (
        <form action={defaultAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.setting')}>
            {t('set.row.setDefault')}
          </PendingSubmitButton>
        </form>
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
  toggleRoleAction: ServerFormAction;
  removeAction: ServerFormAction;
}) {
  const { t } = useLocale();
  return (
    <div className="mgmt-actions">
      <form action={toggleRoleAction}>
        <PendingSubmitButton className="ws-btn" pendingLabel={t('set.row.updating')}>
          {isAdmin ? t('set.row.toMember') : t('set.row.toAdmin')}
        </PendingSubmitButton>
      </form>
      <ConfirmActionButton
        triggerLabel={t('set.row.remove')}
        triggerClassName="ws-btn app-btn-danger"
        disabled={projectArchived}
        title={t('set.row.removeTitle')}
        description={t('set.row.removeDesc', { name: displayName })}
        confirmLabel={t('set.row.confirmRemove')}
        pendingLabel={t('set.row.removing')}
        confirmVariant="danger"
        action={removeAction}
      />
    </div>
  );
}
