import { en as boardEn, zh as boardZh } from './board';
import { en as projectsEn, zh as projectsZh } from './projects';
import { en as workspaceEn, zh as workspaceZh } from './workspace';

export const zh = { ...workspaceZh, ...boardZh, ...projectsZh } as const;

export const en: Record<keyof typeof zh, string> = { ...workspaceEn, ...boardEn, ...projectsEn };
