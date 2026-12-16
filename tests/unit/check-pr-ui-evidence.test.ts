import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { evaluatePrUiEvidence, isUiEvidenceFile } from '../../scripts/check-pr-ui-evidence';

describe('check-pr-ui-evidence', () => {
  test('classifies UI, page TSX, and CSS files accurately', () => {
    expect(isUiEvidenceFile('src/ui/table/work-table.tsx')).toBe(true);
    expect(isUiEvidenceFile('src/components/ui/dialog.tsx')).toBe(true);
    expect(isUiEvidenceFile('src/app/globals.css')).toBe(true);
    expect(isUiEvidenceFile('src/app/projects/[projectId]/settings/page.tsx')).toBe(true);
    expect(isUiEvidenceFile('src/app/layout.tsx')).toBe(true);
    expect(isUiEvidenceFile('src/ui/table/table.css')).toBe(true);
    expect(isUiEvidenceFile('src/app/api/tb/route.ts')).toBe(false);
    expect(isUiEvidenceFile('src/server/work-items/commands.ts')).toBe(false);
    expect(isUiEvidenceFile('docs/ts_ai_engineering_guide.md')).toBe(false);
  });

  test('passes when no UI files changed even if PR body has no images', () => {
    const result = evaluatePrUiEvidence(['src/server/work-items/commands.ts', 'AGENTS.md'], '纯后端改动');
    expect(result.ok).toBe(true);
    expect(result.uiFiles).toEqual([]);
  });

  test('fails when UI files changed and PR body only contains template HTML comment or local relative image', () => {
    const templateBody = `
## 变更效果
更新了表格样式
## 验收证据
<!-- 经 gh gist create 上传后以 <img src="https://..."> 嵌入 -->
`;
    const result = evaluatePrUiEvidence(['src/ui/table/bulk-action-bar.tsx'], templateBody);
    expect(result.ok).toBe(false);
    expect(result.uiFiles).toEqual(['src/ui/table/bulk-action-bar.tsx']);
    if (!result.ok) {
      expect(result.reason).toContain('verify:evidence -- --screenshots-only');
    }

    const localRelativeImg = '![本地截图](test-results/evidence/screenshots/12-settings-1280x800.png)';
    expect(evaluatePrUiEvidence(['src/app/projects/[projectId]/settings/page.tsx'], localRelativeImg).ok).toBe(false);
  });

  test('passes when UI files changed and PR body embeds HTTP(S) HTML img or Markdown image', () => {
    const htmlImgBody = '<img src="https://gist.githubusercontent.com/u/id/raw/03-project-table-1280x800.png" />';
    expect(evaluatePrUiEvidence(['src/ui/table/work-table.tsx'], htmlImgBody).ok).toBe(true);

    const mdImgBody = '![表格](https://gist.githubusercontent.com/u/id/raw/03-project-table-1280x800.png)';
    expect(evaluatePrUiEvidence(['src/components/ui/button.tsx'], mdImgBody).ok).toBe(true);
  });

  test('keeps local script and GitHub Actions workflows on the same single source of truth', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const prUiWorkflow = readFileSync(path.join(repoRoot, '.github/workflows/pr-ui-evidence.yml'), 'utf8');
    const ciWorkflow = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');

    expect(prUiWorkflow).toContain('scripts/check-pr-ui-evidence.ts');
    expect(prUiWorkflow).not.toMatch(/\buiPattern\b/);
    expect(ciWorkflow).toContain('check:pr-ui-evidence');
  });
});
