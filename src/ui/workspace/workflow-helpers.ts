import type { Id, ItemType, StatusCategory } from '../../server/contracts';
import type { Status } from '../../server/work-items/types';

export type ProjectWorkflowConfig = {
  typeDefaults: Record<ItemType, Id>;
  rules: Record<ItemType, boolean>;
  transitions: Array<{ itemType: ItemType; fromStatusId: Id; toStatusId: Id }>;
};

export function isTransitionAllowedByConfig(
  workflow: ProjectWorkflowConfig | undefined,
  itemType: ItemType,
  fromStatusId: Id,
  toStatusId: Id,
): boolean {
  return (
    fromStatusId === toStatusId ||
    !workflow?.rules[itemType] ||
    workflow.transitions.some(
      (edge) => edge.itemType === itemType && edge.fromStatusId === fromStatusId && edge.toStatusId === toStatusId,
    )
  );
}

export function allowedStatusOptions(
  statuses: readonly Status[],
  workflow: ProjectWorkflowConfig | undefined,
  itemType: ItemType,
  currentStatusId?: Id,
): Status[] {
  return statuses.filter(
    (s) =>
      s.enabled &&
      s.applicableTypes.includes(itemType) &&
      (!currentStatusId || isTransitionAllowedByConfig(workflow, itemType, currentStatusId, s.id)),
  );
}

export function pickQuickCreateType(
  status: Pick<Status, 'applicableTypes'>,
  filteredTypes?: readonly ItemType[],
): ItemType {
  if (status.applicableTypes.includes('task')) return 'task';
  if (filteredTypes?.length === 1 && status.applicableTypes.includes(filteredTypes[0])) return filteredTypes[0];
  return status.applicableTypes[0];
}

export function pickRemappedStatus(
  statuses: readonly Status[],
  newType: ItemType,
  previousCategory: StatusCategory,
  defaultStatusId?: Id,
): Id | null {
  const options = allowedStatusOptions(statuses, undefined, newType);
  return (
    options.find((s) => s.category === previousCategory)?.id ??
    options.find((s) => s.id === defaultStatusId && s.category === 'unstarted')?.id ??
    options.find((s) => s.category === 'unstarted')?.id ??
    null
  );
}
