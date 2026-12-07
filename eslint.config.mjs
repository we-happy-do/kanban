import { defineConfig, globalIgnores } from 'eslint/config';
import next from 'eslint-config-next/core-web-vitals';
import ts from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier/flat';

const bannedLibraryPatterns = {
  group: [
    'antd',
    'antd/*',
    '@mui/*',
    '@chakra-ui/*',
    '@arco-design/*',
    '@douyinfe/semi-ui',
    'styled-components',
    '@emotion/*',
  ],
  message:
    '禁止引入带预设视觉体系的通用 UI 库或 CSS-in-JS 库；请使用 Tailwind CSS v4、--ws-* 令牌与 src/components/ui/* 原语。',
};

const dbImportPatterns = {
  group: ['pg', 'pg/*', '@/server/db', '**/server/db'],
  message: '禁止在路由或 UI 层直接访问数据库；请在 src/server/* 中封装领域查询或事务操作后调用。',
};

const cssImportPatterns = {
  group: ['*.css', './*.css', '../*.css', '**/*.css'],
  message:
    '禁止在页面或组件中零散导入 CSS；请使用 Tailwind v4 工具类，既有样式仅允许在 src/app/globals.css 的 @layer legacy 中集中导入。',
};

function restrictedImportsRule(patterns) {
  return {
    'no-restricted-imports': ['error', { patterns }],
  };
}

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
  {
    files: ['src/server/**/*.{ts,tsx}', 'src/lib/**/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns]),
  },
  {
    files: ['src/app/layout.tsx'],
    rules: restrictedImportsRule([bannedLibraryPatterns, dbImportPatterns]),
  },
  {
    files: ['src/app/**/*.{ts,tsx}', 'src/ui/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}'],
    ignores: ['src/app/layout.tsx'],
    rules: restrictedImportsRule([bannedLibraryPatterns, dbImportPatterns, cssImportPatterns]),
  },
  prettier,
]);
