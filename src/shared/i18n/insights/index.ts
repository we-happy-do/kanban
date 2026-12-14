import { en as chartsEn, zh as chartsZh } from './charts';
import { en as reportingEn, zh as reportingZh } from './reporting';
import { en as timelineEn, zh as timelineZh } from './timeline';

export const zh = { ...reportingZh, ...timelineZh, ...chartsZh } as const;

export const en: Record<keyof typeof zh, string> = { ...reportingEn, ...timelineEn, ...chartsEn };
