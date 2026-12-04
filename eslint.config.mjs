import { defineConfig, globalIgnores } from 'eslint/config';
import next from 'eslint-config-next/core-web-vitals';
import ts from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier/flat';

export default defineConfig([
  ...next,
  ...ts,
  globalIgnores([
    '.agents/',
    '.codex/',
    '.husky/_/',
    '.next*/',
    '.stitch/',
    '.superpowers/',
    '.vscode/',
    '.worktrees/',
    'coverage/',
    'next-env.d.ts',
    'playwright-report/',
    'test-results/',
  ]),
  prettier,
]);
