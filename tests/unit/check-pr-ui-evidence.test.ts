import { describe, expect, test } from 'vitest';
import { evaluatePrUiEvidence, isUiEvidenceFile } from '../../scripts/check-pr-ui-evidence';

describe('check-pr-ui-evidence', () => {
  test('classifies UI and style files accurately', () => {
    expect(isUiEvidenceFile('src/ui/table/work-table.tsx')).toBe(true);
    expect(isUiEvidenceFile('src/components/ui/dialog.tsx')).toBe(true);
    expect(isUiEvidenceFile('src/app/globals.css')).toBe(true);
    expect(isUiEvidenceFile('src/server/work-items/commands.ts')).toBe(false);
    expect(isUiEvidenceFile('docs/ts_ai_engineering_guide.md')).toBe(false);
  });

  test('passes when no UI files changed even if PR body has no images', () => {
    const result = evaluatePrUiEvidence(['src/server/work-items/commands.ts', 'AGENTS.md'], '纯后端改动');
    expect(result.ok).toBe(true);
    expect(result.uiFiles).toEqual([]);
  });

  test('fails when UI files changed and PR body only contains template HTML comment', () => {
    const templateBody = `
## 变更效果
更新了表格样式
## 验收证据
<!-- 经 gh gist create 上传后以 <img src="..."> 嵌入 -->
`;
    const result = evaluatePrUiEvidence(['src/ui/table/bulk-action-bar.tsx'], templateBody);
    expect(result.ok).toBe(false);
    expect(result.uiFiles).toEqual(['src/ui/table/bulk-action-bar.tsx']);
    if (!result.ok) {
      expect(result.reason).toContain('verify:evidence -- --screenshots-only');
    }
  });

  test('passes when UI files changed and PR body embeds HTML img or Markdown image', () => {
    const htmlImgBody = '<img src="https://gist.githubusercontent.com/u/id/raw/03-project-table-1280x800.png" />';
    expect(evaluatePrUiEvidence(['src/ui/table/work-table.tsx'], htmlImgBody).ok).toBe(true);

    const mdImgBody = '![表格](https://gist.githubusercontent.com/u/id/raw/03-project-table-1280x800.png)';
    expect(evaluatePrUiEvidence(['src/components/ui/button.tsx'], mdImgBody).ok).toBe(true);
  });
});
