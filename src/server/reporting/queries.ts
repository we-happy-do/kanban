import { createHash } from 'node:crypto';
import { z } from 'zod';
import { dateRangeSchema,DomainError,parse,type Actor,type DateRange,type Id,type Scope } from '../contracts';
import { requireProject } from '../projects/access';
import { requireScope } from '../work-items/settings';

export const reportingPageSize=50;
export const digestScope=(...values:unknown[])=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
export const makeCursor=(context:string,key:unknown)=>Buffer.from(JSON.stringify({context,key})).toString('base64url');
export function parseCursor<T>(value:string|undefined,context:string,key:z.ZodType<T>):T|undefined {
  if (!value) return;
  if (value.length>1024 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new DomainError('invalid');
  let decoded:unknown;
  try { decoded=JSON.parse(Buffer.from(value,'base64url').toString('utf8')); } catch { throw new DomainError('invalid'); }
  const cursor=parse(z.object({context:z.literal(context),key}),decoded);
  return cursor.key;
}

export async function requireReportScope(actor:Actor,projectId:Id,scope:Scope) {
  await requireProject(actor,projectId,'read');
  await requireScope(projectId,scope);
}

export function recentRange(now = new Date()): DateRange {
  return {from:new Date(now.getTime()-7*86_400_000).toISOString(),to:now.toISOString()};
}

function comparable(value: string) {
  const milliseconds=Date.parse(value);
  const fraction=value.match(/\.(\d+)/)?.[1]??'';
  return {milliseconds,extra:fraction.slice(3)};
}
export function parseRange(input:DateRange):DateRange {
  const range=parse(dateRangeSchema,input);
  const a=comparable(range.from),b=comparable(range.to);
  const precision=Math.max(a.extra.length,b.extra.length);
  if (!Number.isFinite(a.milliseconds)||!Number.isFinite(b.milliseconds)||a.milliseconds>b.milliseconds||
      (a.milliseconds===b.milliseconds&&a.extra.padEnd(precision,'0')>=b.extra.padEnd(precision,'0'))) throw new DomainError('invalid');
  return range;
}
