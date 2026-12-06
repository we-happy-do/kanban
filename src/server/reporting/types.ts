import { z } from 'zod';
import type { DateRange, Id, TypeFilter } from '../contracts';
import type { ItemEvent } from '../work-items/events';

export const categories = ['completed', 'reopened', 'moved_in', 'moved_out', 'created', 'created_completed'] as const;
export const changeCategorySchema = z.enum(categories);
export type ChangeCategory = (typeof categories)[number];
export type MemberEstimateDays = {
  total: number;
  completed: number;
  open: number;
};
export type MemberRow = {
  assigneeId: Id | null;
  displayName: string;
  active: boolean;
  total: number;
  completed: number;
  open: number;
  rate: number | null;
  estimateDays: MemberEstimateDays;
};
export type MemberStats = {
  projectId: Id;
  scope: { kind: 'iteration'; iterationId: Id };
  type: TypeFilter;
  members: MemberRow[];
};
export type Change = ItemEvent & {
  category: ChangeCategory | null;
  createdCompleted: boolean;
  item: { id: Id; number: number; title: string };
  actorName: string;
  beforeAssigneeName: string | null;
  afterAssigneeName: string | null;
};
export type ChangeCount = { eventCount: number; distinctItemCount: number };
export type ChangeSummary = DateRange & {
  projectId: Id;
  scope: { kind: 'iteration'; iterationId: Id };
  type: TypeFilter;
  counts: Record<ChangeCategory, ChangeCount>;
};
