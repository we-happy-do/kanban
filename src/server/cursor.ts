import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DomainError, parse } from '@/shared/contracts';

export const digestScope = (...values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
export const makeCursor = (context: string, key: unknown) =>
  Buffer.from(JSON.stringify({ context, key })).toString('base64url');

export function parseCursor<T>(value: string | undefined, context: string, key: z.ZodType<T>): T | undefined {
  if (!value) return;
  if (value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new DomainError('invalid');
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    throw new DomainError('invalid');
  }
  return parse(z.object({ context: z.literal(context), key }), decoded).key;
}
