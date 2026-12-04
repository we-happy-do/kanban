import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const params = { N: 65_536, r: 8, p: 1, maxmem: 80 * 1024 * 1024 };
const version = 'scrypt$65536$8$1';
const fakeSalt = Buffer.alloc(16);
let pending = 0;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (pending >= 6) return Promise.reject(new Error('Password verification busy'));
  pending++;
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, params, (error, hash) => (error ? reject(error) : resolve(hash)));
  }).finally(() => {
    pending--;
  });
}

export const loginSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._@+-]{1,119}$/);
export const displayNameSchema = z.string().trim().min(1).max(120);
export const passwordSchema = z.string().min(6).max(256);
export const opaque = () => randomBytes(32).toString('base64url');
export const digest = (secret: string) => createHash('sha256').update(secret).digest('hex');
export const validSecret = (secret: string) => /^[A-Za-z0-9_-]{43}$/.test(secret);

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `${version}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  const fields = encoded?.split('$');
  const valid =
    fields?.length === 6 &&
    fields.slice(0, 4).join('$') === version &&
    /^[a-f0-9]{32}$/.test(fields[4]) &&
    /^[a-f0-9]{128}$/.test(fields[5]);
  const hash = await derive(password, valid ? Buffer.from(fields![4], 'hex') : fakeSalt);
  return !!valid && timingSafeEqual(hash, Buffer.from(fields![5], 'hex'));
}
