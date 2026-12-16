import { translate, type Locale, type MessageKey } from '@/shared/i18n';

type T = (key: MessageKey) => string;

export function getColumnLabels(t: T) {
  return {
    number: t('tbl.tb.col.number'),
    title: t('tbl.tb.col.title'),
    status: t('tbl.tb.col.status'),
    assignee: t('tbl.tb.col.assignee'),
    type: t('tbl.tb.col.type'),
    priority: t('tbl.tb.col.priority'),
    startDate: t('tbl.tb.col.startDate'),
    dueDate: t('tbl.tb.col.dueDate'),
    estimateDays: t('tbl.tb.col.estimateDays'),
  } as const;
}

export function getColumnHeaderLabels(t: T) {
  return {
    ...getColumnLabels(t),
    estimateDays: t('tbl.tb.col.estimateDaysShort'),
  } as const;
}

export function getTypeLabelsT(t: T) {
  return {
    task: t('tbl.tb.type.task'),
    requirement: t('tbl.tb.type.requirement'),
    defect: t('tbl.tb.type.defect'),
  } as const;
}

export function getPriorityLabelsT(t: T) {
  return {
    low: t('tbl.tb.pri.low'),
    normal: t('tbl.tb.pri.normal'),
    high: t('tbl.tb.pri.high'),
    urgent: t('tbl.tb.pri.urgent'),
  } as const;
}

const zhT: T = (key) => translate('zh-CN', key);
const enT: T = (key) => translate('en', key);

/** Default (zh-CN) label tables kept for callers that are not locale-aware. */
export const columnLabels = getColumnLabels(zhT);
export const typeLabels = getTypeLabelsT(zhT);
export const priorityLabels = getPriorityLabelsT(zhT);

export function getColumnLabelsFor(locale: Locale) {
  return getColumnLabels(locale === 'en' ? enT : zhT);
}

export function getTypeLabels(locale: Locale) {
  return getTypeLabelsT(locale === 'en' ? enT : zhT);
}

export function getPriorityLabels(locale: Locale) {
  return getPriorityLabelsT(locale === 'en' ? enT : zhT);
}
