'use client';

import { ArrowRightLeft, CircleDot, Flag, FolderTree, Tag, Unlink, UserRound } from 'lucide-react';
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ProjectMember } from '@/server/projects/access';
import type { Id, ItemType, Priority, Scope } from '@/shared/contracts';
import type { Status } from '@/shared/work-item-types';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '../i18n/locale-context';
import { itemTypeDotClass, priorityDotClass } from '../workspace/status-colors';
import { resolveStatusColor } from '../workspace/status-colors';
import { getPriorityLabelsT, getTypeLabelsT } from './config';
import type { InactiveCurrentStatus, MoveScopeTarget } from './row-context-menu-model';

export const UNASSIGNED_MENU_VALUE = '__unassigned__';
const priorityOrder: readonly Priority[] = ['low', 'normal', 'high', 'urgent'];
const itemTypeOrder: readonly ItemType[] = ['task', 'requirement', 'defect'];
/** Renders the status radio submenu shared by single-row and bulk context menus. */
export function StatusSubmenu({
  label,
  value,
  statuses,
  inactiveCurrent,
  pending,
  onSelect,
}: {
  label: string;
  value: string;
  statuses: readonly Status[];
  inactiveCurrent?: InactiveCurrentStatus | null;
  pending: boolean;
  onSelect: (statusId: Id) => void;
}) {
  const { t } = useLocale();
  const hasOptions = statuses.length > 0 || Boolean(inactiveCurrent);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={pending || !hasOptions}>
        <CircleDot />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-[11rem]">
        <DropdownMenuRadioGroup value={value} onValueChange={(nextId) => nextId && onSelect(nextId)}>
          {inactiveCurrent && (
            <DropdownMenuRadioItem value={inactiveCurrent.id} disabled>
              <span
                className="ws-status-dot shrink-0"
                data-status-color={resolveStatusColor(inactiveCurrent.color, inactiveCurrent.category)}
                aria-hidden="true"
              />
              <span className="truncate">{statusLabel(inactiveCurrent.name, t)}</span>
            </DropdownMenuRadioItem>
          )}
          {statuses.map((status) => (
            <DropdownMenuRadioItem key={status.id} value={status.id} disabled={pending}>
              <span
                className="ws-status-dot shrink-0"
                data-status-color={resolveStatusColor(status.color, status.category)}
                aria-hidden="true"
              />
              <span className="truncate">{statusLabel(status.name, t)}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Renders the assignee radio submenu shared by single-row and bulk context menus. */
export function AssigneeSubmenu({
  label,
  value,
  includeUnassigned,
  inactiveCurrent,
  activeMembers,
  pending,
  onSelect,
}: {
  label: string;
  value: string;
  includeUnassigned: boolean;
  inactiveCurrent?: { id: Id; label: string } | null;
  activeMembers: readonly ProjectMember[];
  pending: boolean;
  onSelect: (assigneeId: Id | null) => void;
}) {
  const { t } = useLocale();
  const hasOptions = includeUnassigned || Boolean(inactiveCurrent) || activeMembers.length > 0;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={pending || !hasOptions}>
        <UserRound />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-64 min-w-[11.5rem] overflow-y-auto">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(nextVal) => onSelect(nextVal === UNASSIGNED_MENU_VALUE ? null : nextVal)}
        >
          {includeUnassigned && (
            <DropdownMenuRadioItem value={UNASSIGNED_MENU_VALUE} disabled={pending}>
              {t('tbl.row.unassignedOption')}
            </DropdownMenuRadioItem>
          )}
          {inactiveCurrent && (
            <DropdownMenuRadioItem value={inactiveCurrent.id} disabled>
              <span className="truncate">{inactiveCurrent.label}</span>
            </DropdownMenuRadioItem>
          )}
          {activeMembers.map((member) => (
            <DropdownMenuRadioItem key={member.id} value={member.id} disabled={pending}>
              <span className="truncate">{member.displayName}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Renders the priority radio submenu shared by single-row and bulk context menus. */
export function PrioritySubmenu({
  label,
  value,
  pending,
  onSelect,
}: {
  label: string;
  value: string;
  pending: boolean;
  onSelect: (priority: Priority) => void;
}) {
  const { t } = useLocale();
  const priorityLabels = getPriorityLabelsT(t);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={pending}>
        <Flag />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-[10rem]">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => next && onSelect(next as Priority)}>
          {priorityOrder.map((p) => (
            <DropdownMenuRadioItem key={p} value={p} disabled={pending}>
              <span className={cn('size-2 shrink-0 rounded-full', priorityDotClass[p])} aria-hidden="true" />
              {priorityLabels[p]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Renders the item type radio submenu shared by single-row and bulk context menus. */
export function TypeSubmenu({
  label,
  value,
  pending,
  onSelect,
}: {
  label: string;
  value: string;
  pending: boolean;
  onSelect: (type: ItemType) => void;
}) {
  const { t } = useLocale();
  const typeLabels = getTypeLabelsT(t);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={pending}>
        <Tag />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-[10rem]">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => next && onSelect(next as ItemType)}>
          {itemTypeOrder.map((ty) => (
            <DropdownMenuRadioItem key={ty} value={ty} disabled={pending}>
              <span className={cn('size-2 shrink-0 rounded-[2px]', itemTypeDotClass[ty])} aria-hidden="true" />
              {typeLabels[ty]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Renders the scope/parent move submenu shared by single-row and bulk context menus. */
export function MoveSubmenu({
  label,
  targets,
  parentActionLabel,
  unlinkLabel,
  pending,
  onMoveScope,
  onOpenParentMove,
  onUnlinkParent,
}: {
  label: string;
  targets: readonly MoveScopeTarget[];
  parentActionLabel: string;
  unlinkLabel?: string;
  pending: boolean;
  onMoveScope: (target: Scope) => void;
  onOpenParentMove: () => void;
  onUnlinkParent: () => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={pending}>
        <ArrowRightLeft />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-72 min-w-[12.5rem] overflow-y-auto">
        {targets.map((target) => (
          <DropdownMenuItem key={target.key} disabled={pending} onClick={() => onMoveScope(target.scope)}>
            <span className="truncate">{target.label}</span>
          </DropdownMenuItem>
        ))}
        {targets.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem disabled={pending} onClick={onOpenParentMove}>
          <FolderTree />
          {parentActionLabel}
        </DropdownMenuItem>
        {unlinkLabel && (
          <DropdownMenuItem disabled={pending} onClick={onUnlinkParent}>
            <Unlink />
            {unlinkLabel}
          </DropdownMenuItem>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
