import type { TypeFilter } from '@/shared/contracts';
import { translate, type MessageKey } from '@/shared/i18n';
import type { ChangeCategory } from '@/shared/reporting-types';
import type { EventKind } from '@/server/work-items/events';

type Translate = (key: MessageKey) => string;

export const typeLabelKeys: Record<TypeFilter, MessageKey> = {
  task: 'ins.rep.type.task',
  requirement: 'ins.rep.type.requirement',
  defect: 'ins.rep.type.defect',
  all: 'ins.rep.type.all',
};
export const categoryLabelKeys: Record<ChangeCategory, MessageKey> = {
  completed: 'ins.rep.cat.completed',
  reopened: 'ins.rep.cat.reopened',
  moved_in: 'ins.rep.cat.moved_in',
  moved_out: 'ins.rep.cat.moved_out',
  created: 'ins.rep.cat.created',
  created_completed: 'ins.rep.cat.created_completed',
};
export const eventLabelKeys: Record<EventKind, MessageKey> = {
  created: 'ins.rep.event.created',
  status: 'ins.rep.event.status',
  assignee: 'ins.rep.event.assignee',
  type: 'ins.rep.event.type',
  moved: 'ins.rep.event.moved',
  archived: 'ins.rep.event.archived',
  restored: 'ins.rep.event.restored',
};

function resolveLabels<K extends string>(keys: Record<K, MessageKey>, t: Translate): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const name of Object.keys(keys) as K[]) out[name] = t(keys[name]);
  return out;
}

export function getTypeLabels(t: Translate): Record<TypeFilter, string> {
  return resolveLabels(typeLabelKeys, t);
}
export function getCategoryLabels(t: Translate): Record<ChangeCategory, string> {
  return resolveLabels(categoryLabelKeys, t);
}
export function getEventLabels(t: Translate): Record<EventKind, string> {
  return resolveLabels(eventLabelKeys, t);
}

const zhT: Translate = (key) => translate('zh-CN', key);
/** Default-locale (zh-CN) label tables kept for server pages that have not migrated to the t-based getters. */
export const typeLabels = getTypeLabels(zhT);
export const categoryLabels = getCategoryLabels(zhT);
export const eventLabels = getEventLabels(zhT);
