import { z } from 'zod';

export const categories = ['completed', 'reopened', 'moved_in', 'moved_out', 'created', 'created_completed'] as const;
export const changeCategorySchema = z.enum(categories);
export type ChangeCategory = (typeof categories)[number];
