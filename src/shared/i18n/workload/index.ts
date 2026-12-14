import { en as capacityEn, zh as capacityZh } from './capacity';
import { en as dashboardEn, zh as dashboardZh } from './dashboard';
import { en as mytasksEn, zh as mytasksZh } from './mytasks';

export const zh = { ...dashboardZh, ...capacityZh, ...mytasksZh } as const;

export const en: Record<keyof typeof zh, string> = { ...dashboardEn, ...capacityEn, ...mytasksEn };
