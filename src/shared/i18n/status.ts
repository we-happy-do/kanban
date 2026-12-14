import type { Locale, MessageKey } from './messages';
import { domainLabel } from './domain';
const builtins = new Set([
  '未知状态',
  '未开始',
  '进行中',
  '已完成',
  '待评估',
  '待开发',
  '开发中',
  '提测中',
  '已发布',
  '待确认',
  '修复中',
  '待验证',
  '已解决',
]);
export function statusLabel(name: string, t: (key: MessageKey) => string) {
  return localizedStatus(name, t('locale.id') === 'en' ? 'en' : 'zh-CN');
}
export function localizedStatus(name: string, locale: Locale) {
  return builtins.has(name) ? domainLabel(name, locale) : name;
}
