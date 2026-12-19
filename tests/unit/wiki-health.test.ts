import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateWikiHealth, loadWorkingTreeWikiInput } from '../../scripts/check-pr-docs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('docs/wiki 仓库级健康检查', () => {
  it('passes_evaluateWikiHealth_for_real_repository_wiki', () => {
    const input = loadWorkingTreeWikiInput(REPO_ROOT);

    expect(input.wikiFiles.has('index.md')).toBe(true);
    expect(input.wikiFiles.size).toBeGreaterThan(1);

    const result = evaluateWikiHealth(input);
    expect(result, result.ok ? '' : result.violations.join('\n')).toEqual({ ok: true });
  });
});
