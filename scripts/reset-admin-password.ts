import { readFile } from 'node:fs/promises';
import { transaction } from '../src/server/db';
import { hashPassword, loginSchema, passwordSchema } from '../src/server/accounts/passwords';

async function main() {
  const [rawLogin] = process.argv.slice(2);
  if (!rawLogin || process.stdin.isTTY) {
    process.stderr.write('Usage: npm run admin:reset-password -- LOGIN < private-password-file\n');
    return 1;
  }
  try {
    const login = loginSchema.parse(rawLogin);
    const password = passwordSchema.parse((await readFile('/dev/stdin', 'utf8')).replace(/\r?\n$/, ''));
    const hash = await hashPassword(password);
    const updated = await transaction(async (client) => {
      const res = await client.query<{ id: string }>(
        `update accounts
           set password_hash = $1,
               temp_digest = null,
               temp_expires = null,
               failed_logins = 0,
               first_failure_at = null
         where login = $2 and workspace_admin = true and disabled_at is null
         returning id`,
        [hash, login],
      );
      if (!res.rowCount) return false;
      await client.query('delete from user_sessions where user_id = $1', [res.rows[0].id]);
      return true;
    });
    if (!updated) {
      process.stderr.write(`Active workspace administrator "${login}" not found.\n`);
      return 1;
    }
    process.stdout.write('Workspace administrator password updated.\n');
    return 0;
  } catch {
    process.stderr.write('Administrator password reset failed. Password must be 6-256 characters.\n');
    return 1;
  }
}

// The CLI owns the process and all outstanding work is committed before it exits.
process.exit(await main());
