import { translate, type MessageKey } from '@/shared/i18n';

export type DetailT = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Default (zh-CN) translator for pure helpers called without a locale. */
export const zhT: DetailT = (key, params) => translate('zh-CN', key, params);
