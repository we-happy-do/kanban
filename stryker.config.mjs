const config = {
  packageManager: 'npm',
  mutate: ['src/shared/**/*.ts', 'src/lib/**/*.ts'],
  testRunner: 'vitest',
  testFiles: ['tests/unit/**/*.test.{ts,tsx}'],
  checkers: [],
  coverageAnalysis: 'perTest',
  incremental: true,
  incrementalFile: '.stryker-tmp/incremental.json',
  tempDirName: '.stryker-tmp',
  reporters: ['clear-text', 'json'],
  jsonReporter: {
    fileName: 'test-results/mutation-report.json',
  },
  vitest: {
    configFile: 'vitest.config.ts',
    related: true,
  },
  ignorePatterns: [
    '.worktrees',
    '.next*',
    '.agents',
    '.codex',
    '.stitch',
    '.superpowers',
    '.vscode',
    'coverage',
    'playwright-report',
    'reports',
    'test-results',
    'tests/unit/architecture-guards.test.ts',
    'tests/unit/css-layers.test.ts',
  ],
};

export default config;
