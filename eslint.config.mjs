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

const sharedLayerPatterns = {
  group: [
    '@/server/*',
    '@/actions/*',
    '@/ui/*',
    '@/app/*',
    '@/components/*',
    'next',
    'next/*',
    'react',
    'react/*',
    'react-dom',
    'react-dom/*',
    'pg',
    'pg/*',
  ],
  message:
    'src/shared 层必须保持框架与数据库无关的纯共享契约，禁止依赖上层目录或 next/react/pg；请移除逆向依赖或将框架相关逻辑移至上层。',
};

const libLayerPatterns = {
  group: [
    '@/server/*',
    '@/actions/*',
    '@/ui/*',
    '@/app/*',
    '@/components/*',
    '@/shared/*',
    'next',
    'next/*',
    'react',
    'react/*',
    'react-dom',
    'react-dom/*',
    'pg',
    'pg/*',
  ],
  message:
    'src/lib 层为底层基础工具层，禁止依赖其他业务或 UI 层目录及 next/react/pg；请保持工具函数无框架/业务耦合，或将共享领域逻辑放入 src/shared/*。',
};

const serverLayerPatterns = {
  group: [
    '@/ui/*',
    '@/app/*',
    '@/actions/*',
    '@/components/*',
    'next',
    'next/*',
    'react',
    'react/*',
    'react-dom',
    'react-dom/*',
  ],
  message:
    'src/server 层为纯服务端领域层，禁止依赖 ui/app/actions/components 或 next/react；请将路由、渲染与 Server Action 胶水保留在 src/actions/* 或 src/app/*。',
};

const actionsLayerPatterns = {
  group: ['@/ui/*', '@/app/*', '@/components/*'],
  message:
    'src/actions 层仅允许调用 src/server/* 与 src/shared/*，禁止逆向依赖 ui/app/components；请将共享类型下沉至 src/shared/*。',
};

const uiLayerPatterns = {
  group: ['@/app/*'],
  message:
    'src/ui 层禁止逆向依赖 src/app/*；请将 Server Action 放在 src/actions/*，共享契约放在 src/shared/*，由 src/app/* 组合页面。',
};

const componentsLayerPatterns = {
  group: ['@/server/*', '@/actions/*', '@/ui/*', '@/app/*'],
  message:
    'src/components 层为通用基础组件原语层，仅允许依赖 src/lib/*，禁止依赖 server/actions/ui/app；请通过 props 注入数据与回调。',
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
    'reports/',
    '.stryker-tmp/',
    'test-results/',
    'private/',
  ]),
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns, sharedLayerPatterns, cssImportPatterns]),
  },
  {
    files: ['src/lib/**/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns, libLayerPatterns, cssImportPatterns]),
  },
  {
    files: ['src/server/**/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns, serverLayerPatterns, cssImportPatterns]),
  },
  {
    files: ['src/actions/**/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns, dbImportPatterns, cssImportPatterns, actionsLayerPatterns]),
  },
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns, dbImportPatterns, cssImportPatterns, uiLayerPatterns]),
  },
  {
    files: ['src/components/**/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns, dbImportPatterns, cssImportPatterns, componentsLayerPatterns]),
  },
  {
    files: ['src/app/layout.tsx'],
    rules: restrictedImportsRule([bannedLibraryPatterns, dbImportPatterns]),
  },
  {
    files: ['src/app/**/*.{ts,tsx}'],
    ignores: ['src/app/layout.tsx'],
    rules: restrictedImportsRule([bannedLibraryPatterns, dbImportPatterns, cssImportPatterns]),
  },
  {
    files: ['src/*.{ts,tsx}'],
    rules: restrictedImportsRule([bannedLibraryPatterns]),
  },
  prettier,
]);
