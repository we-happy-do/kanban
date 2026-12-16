import { z } from 'zod';

export const idSchema = z.uuid();
export type Id = string;
export const postgresText = z.string().refine((text) => !text.includes('\0'));
export const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('backlog') }),
  z.object({ kind: z.literal('iteration'), iterationId: idSchema }),
]);
export type Scope = z.infer<typeof scopeSchema>;
export const itemTypeSchema = z.enum(['task', 'requirement', 'defect']);
export type ItemType = z.infer<typeof itemTypeSchema>;
export const typeFilterSchema = z.enum(['all', ...itemTypeSchema.options]);
export type TypeFilter = z.infer<typeof typeFilterSchema>;
export const statusCategorySchema = z.enum(['unstarted', 'started', 'completed']);
export type StatusCategory = z.infer<typeof statusCategorySchema>;
export const statusColorSchema = z.enum(['slate', 'blue', 'indigo', 'violet', 'emerald', 'amber', 'orange', 'rose']);
export type StatusColor = z.infer<typeof statusColorSchema>;
export const projectColorSchema = statusColorSchema;
export type ProjectColor = StatusColor;
export const prioritySchema = z.enum(['low', 'normal', 'high', 'urgent']);
export type Priority = z.infer<typeof prioritySchema>;
export const dateRangeSchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});
export type DateRange = z.infer<typeof dateRangeSchema>;
export type Page<T> = { items: T[]; nextCursor: string | null };
export const tokenScopeSchema = z.enum(['read_only', 'read_write']);
export type TokenScope = z.infer<typeof tokenScopeSchema>;
export type Actor =
  | { kind: 'user'; userId: Id }
  | { kind: 'token'; tokenId: Id; projectId: Id; allowComments: boolean; scope: TokenScope };
export type ErrorCode = 'unauthenticated' | 'not_found' | 'forbidden' | 'invalid' | 'conflict';
export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) throw new DomainError('invalid');
  return result.data;
}
