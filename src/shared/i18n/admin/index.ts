import { en as adminEn, zh as adminZh } from './admin';
import { en as changesEn, zh as changesZh } from './changes';
import { en as settingsEn, zh as settingsZh } from './settings';
import { en as settings2En, zh as settings2Zh } from './settings2';

export const zh = { ...adminZh, ...changesZh, ...settingsZh, ...settings2Zh } as const;

export const en: Record<keyof typeof zh, string> = { ...adminEn, ...changesEn, ...settingsEn, ...settings2En };
