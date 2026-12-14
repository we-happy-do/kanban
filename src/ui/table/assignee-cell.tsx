'use client';

import type { ProjectMember } from '@/server/projects/access';
import type { TableRow } from '@/server/views/queries';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { translate, type MessageKey } from '@/shared/i18n';
import { useLocale } from '../i18n/locale-context';

type Assignee = Pick<TableRow, 'assigneeId' | 'assigneeName' | 'assigneeActive'>;

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;
const defaultT: Translate = (key, params) => translate('zh-CN', key, params);

export function assigneeLabel({ assigneeName, assigneeActive }: Assignee, t: Translate = defaultT) {
  return (assigneeName ?? t('tbl.row.unassigned')) + (assigneeActive === false ? t('tbl.row.leftSuffix') : '');
}

export function AssigneeCell({
  assignee,
  activeMembers,
  includeUnassigned = true,
  pending,
  change,
}: {
  assignee: Assignee;
  activeMembers: ProjectMember[];
  includeUnassigned?: boolean;
  pending: boolean;
  change: (assigneeId: string | null) => void;
}) {
  const { t } = useLocale();
  const currentFormer =
    assignee.assigneeId && assignee.assigneeActive === false
      ? { id: assignee.assigneeId, displayName: assignee.assigneeName ?? t('tbl.row.formerMember') }
      : null;
  const comboboxMembers =
    assignee.assigneeId &&
    assignee.assigneeActive !== false &&
    !activeMembers.some((member) => member.id === assignee.assigneeId)
      ? [
          ...activeMembers,
          {
            id: assignee.assigneeId,
            displayName: assignee.assigneeName ?? t('tbl.row.localAdmin'),
            role: 'admin' as const,
            active: true,
            assignable: false,
          },
        ]
      : activeMembers;

  return (
    <MemberCombobox
      compact
      lazy
      members={comboboxMembers}
      value={assignee.assigneeId ?? null}
      currentFormer={currentFormer}
      ariaLabel={t('tbl.row.assignee')}
      includeUnassigned={includeUnassigned}
      disabled={pending}
      onValueChange={(next) => {
        if (next !== (assignee.assigneeId ?? null)) {
          change(next);
        }
      }}
    />
  );
}
