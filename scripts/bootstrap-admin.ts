import { readFile } from 'node:fs/promises';
import { bootstrapAdmin } from '../src/server/accounts/admin';

async function main() {
  const [login, displayName] = process.argv.slice(2);
  if (!login || !displayName || process.stdin.isTTY) {
    process.stderr.write('Usage: npm run admin:bootstrap -- LOGIN DISPLAY_NAME < private-password-file\n');
    return 1;
  }
  try {
    const password = (await readFile('/dev/stdin', 'utf8')).replace(/\r?\n$/, '');
    await bootstrapAdmin({ login, displayName, password });
    process.stdout.write('Workspace administrator initialized.\n');
    return 0;
  } catch {
    process.stderr.write(
      'Administrator initialization failed. Check configuration or whether the workspace is already initialized.\n',
    );
    return 1;
  }
}

// The CLI owns the process and all outstanding work is committed before it exits.
process.exit(await main());
