import { describe, expect, it } from 'vitest';
import {
  analyzePrCommits,
  extractCommitScope,
  formatCommitSummaryTable,
  formatViolationReport,
  type PrCommit,
} from '../../scripts/check-pr-commits';

function makeCommit(sha: string, subject: string, files: string[], parentCount = 1): PrCommit {
  return { sha, subject, parentCount, files };
}

describe('check-pr-commits 规则校验器', () => {
  it('passes_single_clean_feature_commit_and_formats_summary_table', () => {
    const commits = [makeCommit('1111111aaa', 'feat(p7a): add work item attachments', ['src/a.ts', 'src/b.ts'])];
    const result = analyzePrCommits(commits);

    expect(result.ok).toBe(true);
    expect(result.nonIndependentCount).toBe(0);
    expect(result.violations).toEqual([]);

    const table = formatCommitSummaryTable(commits);
    expect(table).toContain('`1111111`');
    expect(table).toContain('feat(p7a): add work item attachments');
    expect(table).toContain('| 2 |');
  });

  it('passes_independent_commits_like_pr20_without_false_positive', () => {
    const commits = [
      makeCommit('c949470aaa', 'ci: decouple integration from Playwright and enforce CI guards', [
        '.github/workflows/ci.yml',
        'tests/e2e/cli-prod-lan.spec.ts',
        'tests/integration/cli.test.ts',
      ]),
      makeCommit('2484f13bbb', 'fix(e2e): wait for grouping popover to close before opening columns popover', [
        'tests/e2e/table.spec.ts',
      ]),
    ];
    const result = analyzePrCommits(commits);

    expect(result.ok).toBe(true);
    expect(result.nonIndependentCount).toBe(0);
    expect(result.violations).toEqual([]);
  });

  it('passes_three_genuinely_independent_commits_and_two_non_independent_commits', () => {
    const threeIndependent = [
      makeCommit('aaaaaaa1', 'feat(auth): support passkey', ['src/server/accounts/passkey.ts']),
      makeCommit('bbbbbbb2', 'feat(board): add WIP indicator', ['src/ui/board/wip.tsx']),
      makeCommit('ccccccc3', 'fix(table): preserve scroll on refresh', ['src/ui/table/work-table.tsx']),
    ];
    expect(analyzePrCommits(threeIndependent).ok).toBe(true);

    const twoRelated = [
      makeCommit('aaaaaaa1', 'feat(attachments): add blob service', ['src/server/work-items/attachments.ts']),
      makeCommit('bbbbbbb2', 'test(attachments): add attachment integration tests', [
        'tests/integration/attachments.test.ts',
      ]),
    ];
    const twoRelatedResult = analyzePrCommits(twoRelated);
    expect(twoRelatedResult.ok).toBe(true);
    expect(twoRelatedResult.nonIndependentCount).toBe(2);
  });

  it('blocks_pr19_style_fragmented_and_self_fix_commits_with_rebase_guidance', () => {
    const pr19Replay: PrCommit[] = [
      makeCommit('f4927a7000', 'docs(p7): add work item attachments design spec and plan', [
        'docs/superpowers/specs/2026-12-09-p7-attachments-design.md',
      ]),
      makeCommit('bfe718a000', 'feat(attachments): add shared contract and magic-byte validation', [
        'src/shared/attachments.ts',
        'src/server/work-items/attachment-validation.ts',
      ]),
      makeCommit('abb2a9f000', 'feat(attachments): add migration, PG blob service, and project delete cascade', [
        'db/migrations/013_work_item_attachments.sql',
        'src/server/work-items/attachments.ts',
      ]),
      makeCommit('8e90314000', 'feat(attachments): add attachment panel, lightbox, and paste-to-upload', [
        'src/ui/item-detail/attachments-section.tsx',
        'src/ui/item-detail/description-field.tsx',
      ]),
      makeCommit('102c20a000', 'fix(attachments): guard concurrent uploads and merge attachment state functionally', [
        'src/ui/item-detail/attachments-section.tsx',
        'src/ui/item-detail/description-field.tsx',
      ]),
      makeCommit('8fac8c4000', 'fix(attachments): allow .xlsx and .pptx OpenXML formats', [
        'src/server/work-items/attachment-validation.ts',
      ]),
    ];

    const result = analyzePrCommits(pr19Replay);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.code === 'self_fix_commit')).toBe(true);
    expect(result.violations.some((v) => v.code === 'non_independent_commits')).toBe(true);
    expect(result.violations.some((v) => v.code === 'too_many_commits')).toBe(true);

    const report = formatViolationReport(result, 'origin/main');
    expect(report).toContain('git rebase -i origin/main');
    expect(report).toContain('102c20a');
    expect(report).toContain('8fac8c4');
  });

  it('blocks_three_non_independent_commits_even_without_conventional_scopes', () => {
    const commits = [
      makeCommit('1111111a', 'feat: add attachment upload helper', ['src/ui/upload.ts']),
      makeCommit('2222222b', 'feat: wire upload helper to editor', ['src/ui/upload.ts', 'src/ui/editor.tsx']),
      makeCommit('3333333c', 'refactor: tweak editor layout', ['src/ui/editor.tsx']),
    ];

    const result = analyzePrCommits(commits);
    expect(result.ok).toBe(false);
    expect(result.nonIndependentCount).toBe(3);
    expect(result.violations.map((v) => v.code)).toContain('non_independent_commits');
  });

  it('blocks_process_prefixes_and_merge_commits', () => {
    const commits = [
      makeCommit('aaaa1111', 'wip: temp work', ['src/a.ts']),
      makeCommit('bbbb2222', 'fixup! feat(x): something', ['src/b.ts']),
      makeCommit('cccc3333', "Merge branch 'main' into feat/demo", ['src/c.ts'], 2),
    ];

    const result = analyzePrCommits(commits);
    expect(result.ok).toBe(false);
    expect(result.violations.filter((v) => v.code === 'process_prefix')).toHaveLength(2);
    expect(result.violations.filter((v) => v.code === 'merge_commit')).toHaveLength(1);
  });

  it('blocks_more_than_five_independent_commits', () => {
    const commits = Array.from({ length: 6 }, (_, idx) =>
      makeCommit(`000000${idx}a`, `feat(mod${idx}): independent change ${idx}`, [`src/mod${idx}.ts`]),
    );
    const result = analyzePrCommits(commits);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(['too_many_commits']);
  });

  it('extracts_normalized_conventional_commit_scopes', () => {
    expect(extractCommitScope('feat(Attachments): add upload')).toBe('attachments');
    expect(extractCommitScope('fix(e2e)!: breaking test update')).toBe('e2e');
    expect(extractCommitScope('chore: bump config')).toBeNull();
  });
});
