import type { MessageKey } from '@/shared/i18n';

export type ChartTranslate = (key: MessageKey, params?: Record<string, string | number>) => string;
