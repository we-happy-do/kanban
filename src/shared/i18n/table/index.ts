import * as bulk from './bulk';
import * as date from './date';
import * as rows from './rows';
import * as toolbar from './toolbar';

export const zh = { ...bulk.zh, ...toolbar.zh, ...rows.zh, ...date.zh } as const;

export const en: Record<keyof typeof zh, string> = { ...bulk.en, ...toolbar.en, ...rows.en, ...date.en };
