import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluatePrDocs,
  evaluateWikiHealth,
  stripFencedCodeBlocks,
  type PrDocsInput,
  type WikiHealthInput,
} from '../../scripts/check-pr-docs';
import { renderWikiIndex } from '../../scripts/wiki-index';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const CHECK_PR_DOCS_SCRIPT = path.join(REPO_ROOT, 'scripts/check-pr-docs.ts');

const EVERGREEN_REPO_FILES = [
  'DESIGN.md',
  'docs/api/openapi.yaml',
  'docs/ai-integration.md',
  'docs/deployment.md',
  'docs/verification-workflow.md',
  'docs/ts_ai_engineering_guide.md',
] as const;

function createHealthyWikiFixture(): {
  wikiFiles: Map<string, string>;
  repoFiles: Set<string>;
  allTrackedFiles: string[];
} {
  const domainMd = [
    '---',
    'title: 领域模型与权限',
    'category: 产品与领域',
    'summary: 核心实体与管理员边界',
    '---',
    '',
    '# 领域模型与权限',
    '',
    '仅项目管理员可修改项目设置（`[2026-12-19 @7a131c2]`）。行内代码示例 `[示例](./inline-not-real.md)` 应被忽略。',
    '',
    '详见 [其他页](./other.md#子节 "说明")、[引用页][ref-other] 与 [配色规范](../../DESIGN.md)。',
    '',
    '[ref-other]: ./other.md#子节',
    '',
    '```markdown',
    '## 演进史',
    '代码示例中的 [示例坏链](./nonexistent.md) 应被忽略。',
    '```',
    '',
    '~~~markdown',
    '波浪线围栏中的 [另一坏链](./also-missing.md) 也应被忽略。',
    '~~~',
    '',
  ].join('\n');

  const otherMd = [
    '---',
    'title: 其他说明',
    'category: 工程与运维',
    'summary: 补充链接目标页',
    '---',
    '',
    '# 其他说明',
    '',
    '## 子节',
    '',
    '该小节作为跨页锚点目标（2026-12-19）。',
    '',
  ].join('\n');

  const indexMd = renderWikiIndex([
    { fileName: 'domain.md', title: '领域模型与权限', category: '产品与领域', summary: '核心实体与管理员边界' },
    { fileName: 'other.md', title: '其他说明', category: '工程与运维', summary: '补充链接目标页' },
  ]);

  const wikiFiles = new Map<string, string>([
    ['domain.md', domainMd],
    ['other.md', otherMd],
    ['index.md', indexMd],
  ]);

  const repoFiles = new Set<string>([
    ...EVERGREEN_REPO_FILES,
    'docs/wiki/domain.md',
    'docs/wiki/other.md',
    'docs/wiki/index.md',
  ]);

  return {
    wikiFiles,
    repoFiles,
    allTrackedFiles: [...repoFiles],
  };
}

describe('check-pr-docs Wiki 健康与零残留门禁', () => {
  it('passes_healthy_wiki_and_ignores_broken_links_inside_fenced_code_blocks', () => {
    const fixture = createHealthyWikiFixture();
    const input: WikiHealthInput = {
      wikiFiles: fixture.wikiFiles,
      repoFiles: fixture.repoFiles,
    };

    const stripped = stripFencedCodeBlocks(fixture.wikiFiles.get('domain.md') ?? '');
    expect(stripped.split('\n')).toHaveLength((fixture.wikiFiles.get('domain.md') ?? '').split('\n').length);
    expect(stripped).not.toContain('./nonexistent.md');
    expect(stripped).not.toContain('./also-missing.md');
    expect(stripped).toContain('./other.md#子节');

    expect(evaluateWikiHealth(input)).toEqual({ ok: true });
  });

  it('blocks_log_md_forbidden_frontmatter_shared_footer_missing_date_broken_link_and_index_drift', () => {
    const base = createHealthyWikiFixture();

    const withLog = new Map(base.wikiFiles);
    withLog.set('log.md', '# 日志\n');
    const logRes = evaluateWikiHealth({ wikiFiles: withLog, repoFiles: base.repoFiles });
    expect(logRes.ok).toBe(false);
    if (!logRes.ok) {
      expect(logRes.violations.some((v) => v.includes('log.md'))).toBe(true);
    }

    const withForbiddenKey = new Map(base.wikiFiles);
    withForbiddenKey.set(
      'other.md',
      [
        '---',
        'title: 其他说明',
        'category: 工程与运维',
        'summary: 补充链接目标页',
        'updated: 2026-12-19',
        '---',
        '',
        '内容（2026-12-19）。',
      ].join('\n'),
    );
    const keyRes = evaluateWikiHealth({ wikiFiles: withForbiddenKey, repoFiles: base.repoFiles });
    expect(keyRes.ok).toBe(false);
    if (!keyRes.ok) {
      expect(keyRes.violations.some((v) => v.includes('updated'))).toBe(true);
    }

    const withUnknownKey = new Map(base.wikiFiles);
    withUnknownKey.set(
      'other.md',
      [
        '---',
        'title: 其他说明',
        'category: 工程与运维',
        'summary: 补充链接目标页',
        'last_updated: 2026-12-19',
        '---',
        '',
        '内容（2026-12-19）。',
      ].join('\n'),
    );
    const unknownKeyRes = evaluateWikiHealth({ wikiFiles: withUnknownKey, repoFiles: base.repoFiles });
    expect(unknownKeyRes.ok).toBe(false);
    if (!unknownKeyRes.ok) {
      expect(unknownKeyRes.violations.some((v) => v.includes('last_updated') && v.includes('仅允许'))).toBe(true);
    }

    for (const heading of ['## 演进史', '## 变更日志', '## History']) {
      const withFooter = new Map(base.wikiFiles);
      withFooter.set(
        'other.md',
        [
          '---',
          'title: 其他说明',
          'category: 工程与运维',
          'summary: 补充链接目标页',
          '---',
          '',
          '内容（2026-12-19）。',
          '',
          heading,
          '- 2026-12-19 变更',
        ].join('\n'),
      );
      const footerRes = evaluateWikiHealth({ wikiFiles: withFooter, repoFiles: base.repoFiles });
      expect(footerRes.ok).toBe(false);
      if (!footerRes.ok) {
        expect(footerRes.violations.some((v) => v.includes('历史小节'))).toBe(true);
      }
    }

    const withoutDate = new Map(base.wikiFiles);
    withoutDate.set(
      'other.md',
      [
        '---',
        'title: 其他说明',
        'category: 工程与运维',
        'summary: 补充链接目标页',
        '---',
        '',
        '# 其他说明',
        '',
        '这段正文没有写任何内联日期。',
        '',
        '```txt',
        '2026-12-19 只写在代码块里不算数',
        '```',
      ].join('\n'),
    );
    const dateRes = evaluateWikiHealth({ wikiFiles: withoutDate, repoFiles: base.repoFiles });
    expect(dateRes.ok).toBe(false);
    if (!dateRes.ok) {
      expect(dateRes.violations.some((v) => v.includes('YYYY-MM-DD'))).toBe(true);
    }

    const withBrokenLink = new Map(base.wikiFiles);
    withBrokenLink.set(
      'other.md',
      [
        '---',
        'title: 其他说明',
        'category: 工程与运维',
        'summary: 补充链接目标页',
        '---',
        '',
        '参考 [坏链](./missing.md#sec)、[带标题坏链](./titled-missing.md "标题")、![坏图](./missing-diagram.png) 与 [引用坏链][bad-ref]（2026-12-19）。',
        '',
        '[bad-ref]: ./missing-ref.md',
      ].join('\n'),
    );
    const linkRes = evaluateWikiHealth({ wikiFiles: withBrokenLink, repoFiles: base.repoFiles });
    expect(linkRes.ok).toBe(false);
    if (!linkRes.ok) {
      expect(linkRes.violations.some((v) => v.includes('missing.md'))).toBe(true);
      expect(linkRes.violations.some((v) => v.includes('titled-missing.md'))).toBe(true);
      expect(linkRes.violations.some((v) => v.includes('missing-diagram.png'))).toBe(true);
      expect(linkRes.violations.some((v) => v.includes('missing-ref.md'))).toBe(true);
    }

    const withNestedPage = new Map(base.wikiFiles);
    withNestedPage.set(
      'sub/nested.md',
      '---\ntitle: 嵌套页\ncategory: 工程与运维\nsummary: 禁止嵌套\n---\n\n内容（2026-12-19）。\n',
    );
    const nestedRes = evaluateWikiHealth({
      wikiFiles: withNestedPage,
      repoFiles: new Set([...base.repoFiles, 'docs/wiki/sub/nested.md']),
    });
    expect(nestedRes.ok).toBe(false);
    if (!nestedRes.ok) {
      expect(nestedRes.violations.some((v) => v.includes('扁平单层结构'))).toBe(true);
    }

    const repoMissingEvergreen = new Set(base.repoFiles);
    repoMissingEvergreen.delete('docs/deployment.md');
    const evergreenRes = evaluateWikiHealth({ wikiFiles: base.wikiFiles, repoFiles: repoMissingEvergreen });
    expect(evergreenRes.ok).toBe(false);
    if (!evergreenRes.ok) {
      expect(evergreenRes.violations.some((v) => v.includes('docs/wiki/index.md') && v.includes('deployment.md'))).toBe(
        true,
      );
    }

    const withIndexDrift = new Map(base.wikiFiles);
    withIndexDrift.set('index.md', '# 手写过期目录\n');
    const driftRes = evaluateWikiHealth({ wikiFiles: withIndexDrift, repoFiles: base.repoFiles });
    expect(driftRes.ok).toBe(false);
    if (!driftRes.ok) {
      expect(driftRes.violations.some((v) => v.includes('npm run wiki:index'))).toBe(true);
    }
  });

  it('strict_mode_blocks_any_residue_under_superpowers_or_research_even_if_draft_rfc', () => {
    const base = createHealthyWikiFixture();
    const specPath = 'docs/superpowers/specs/2026-12-20-demo-design.md';
    const res = evaluatePrDocs({
      wikiFiles: base.wikiFiles,
      repoFiles: new Set([...base.repoFiles, specPath]),
      allTrackedFiles: [...base.allTrackedFiles, specPath],
      changedFiles: [specPath],
      specContents: new Map([[specPath, '---\nstatus: draft-rfc\n---\n# Demo\n']]),
      allowDraftRfc: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.violations.some((v) => v.includes(specPath) && v.includes('ingest'))).toBe(true);
    }
  });

  it('allow_draft_rfc_permits_pure_draft_rfc_spec_only_and_blocks_plans_research_or_code_changes', () => {
    const base = createHealthyWikiFixture();
    const specPath = 'docs/superpowers/specs/2026-12-20-demo-design.md';
    const makeInput = (overrides: Partial<PrDocsInput>): PrDocsInput => ({
      wikiFiles: base.wikiFiles,
      repoFiles: base.repoFiles,
      allTrackedFiles: [...base.allTrackedFiles, specPath],
      changedFiles: [specPath],
      specContents: new Map([[specPath, '---\r\nstatus: "draft-rfc"\r\n---\r\n# Demo\r\n']]),
      allowDraftRfc: true,
      ...overrides,
    });

    const okRes = evaluatePrDocs(makeInput({}));
    expect(okRes).toEqual({ ok: true, draftRfcs: [specPath] });

    const codeMixRes = evaluatePrDocs(makeInput({ changedFiles: [specPath, 'src/ui/foo.tsx'] }));
    expect(codeMixRes.ok).toBe(false);

    const planRes = evaluatePrDocs(
      makeInput({
        allTrackedFiles: [...base.allTrackedFiles, 'docs/superpowers/plans/x.md'],
        changedFiles: ['docs/superpowers/plans/x.md'],
      }),
    );
    expect(planRes.ok).toBe(false);

    const researchRes = evaluatePrDocs(
      makeInput({
        allTrackedFiles: [...base.allTrackedFiles, 'docs/research/x.md'],
        changedFiles: ['docs/research/x.md'],
      }),
    );
    expect(researchRes.ok).toBe(false);

    const missingStatusRes = evaluatePrDocs(
      makeInput({
        specContents: new Map([[specPath, '---\ntitle: 无状态字段\n---\n# Demo\n']]),
      }),
    );
    expect(missingStatusRes.ok).toBe(false);

    const overriddenStatusRes = evaluatePrDocs(
      makeInput({
        specContents: new Map([[specPath, '---\nstatus: draft-rfc\nstatus: implemented\n---\n# Demo\n']]),
      }),
    );
    expect(overriddenStatusRes.ok).toBe(false);

    const indentedStatusRes = evaluatePrDocs(
      makeInput({
        specContents: new Map([[specPath, '---\nmeta:\n  status: draft-rfc\n---\n# Demo\n']]),
      }),
    );
    expect(indentedStatusRes.ok).toBe(false);
  });

  it('cli_inspects_target_git_head_tree_without_leaking_untracked_working_tree_files', () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'check-pr-docs-cli-'));
    try {
      const fixture = createHealthyWikiFixture();
      mkdirSync(path.join(tempDir, 'docs/wiki'), { recursive: true });
      mkdirSync(path.join(tempDir, 'docs/api'), { recursive: true });
      for (const evergreen of EVERGREEN_REPO_FILES) {
        writeFileSync(path.join(tempDir, evergreen), '# doc\n', 'utf8');
      }
      for (const [name, content] of fixture.wikiFiles.entries()) {
        writeFileSync(path.join(tempDir, 'docs/wiki', name), content, 'utf8');
      }

      execFileSync('git', ['init', '-b', 'feature-only'], { cwd: tempDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tempDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir, stdio: 'ignore' });
      execFileSync('git', ['add', '.'], { cwd: tempDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'chore: init clean wiki'], { cwd: tempDir, stdio: 'ignore' });

      // 工作区放入未跟踪的临时规划与禁止文件，不得污染 --head HEAD 树检查；且无 main/origin/main 时严格模式仍正常通过
      mkdirSync(path.join(tempDir, 'docs/superpowers/plans'), { recursive: true });
      writeFileSync(path.join(tempDir, 'docs/superpowers/plans/wip.md'), '# WIP\n', 'utf8');
      writeFileSync(path.join(tempDir, 'docs/wiki/log.md'), '# Local scratch log\n', 'utf8');

      const tsxBin = path.join(REPO_ROOT, 'node_modules/.bin/tsx');
      const headRun = spawnSync(tsxBin, [CHECK_PR_DOCS_SCRIPT, '--head', 'HEAD'], {
        cwd: tempDir,
        encoding: 'utf8',
      });
      expect(headRun.status, headRun.stderr || headRun.stdout).toBe(0);

      // --allow-draft-rfc 在无法解析基线引用时必须报错（退出码 2），不可静默回退单提交 diff
      const missingBaseRun = spawnSync(tsxBin, [CHECK_PR_DOCS_SCRIPT, '--head', 'HEAD', '--allow-draft-rfc'], {
        cwd: tempDir,
        encoding: 'utf8',
      });
      expect(missingBaseRun.status).toBe(2);
      expect(missingBaseRun.stderr).toContain('--base');

      // 多提交分支：先改代码，再补 draft-rfc spec，--allow-draft-rfc --base base-tag 必须检出前序代码改动并拦截
      execFileSync('git', ['tag', 'base-tag'], { cwd: tempDir, stdio: 'ignore' });
      rmSync(path.join(tempDir, 'docs/wiki/log.md'));
      rmSync(path.join(tempDir, 'docs/superpowers'), { recursive: true, force: true });
      mkdirSync(path.join(tempDir, 'src'), { recursive: true });
      writeFileSync(path.join(tempDir, 'src/demo.ts'), 'export const x = 1;\n', 'utf8');
      execFileSync('git', ['add', 'src/demo.ts'], { cwd: tempDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'feat: add demo code'], { cwd: tempDir, stdio: 'ignore' });

      mkdirSync(path.join(tempDir, 'docs/superpowers/specs'), { recursive: true });
      writeFileSync(
        path.join(tempDir, 'docs/superpowers/specs/2026-12-20-rfc.md'),
        '---\nstatus: draft-rfc\n---\n# RFC\n',
        'utf8',
      );
      execFileSync('git', ['add', 'docs/superpowers/specs/2026-12-20-rfc.md'], { cwd: tempDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'docs: add draft rfc'], { cwd: tempDir, stdio: 'ignore' });

      const multiCommitRun = spawnSync(
        tsxBin,
        [CHECK_PR_DOCS_SCRIPT, '--base', 'base-tag', '--head', 'HEAD', '--allow-draft-rfc'],
        { cwd: tempDir, encoding: 'utf8' },
      );
      expect(multiCommitRun.status).toBe(1);
      expect(multiCommitRun.stderr).toContain('src/demo.ts');

      // --wiki-only 直接检查本地工作区 docs/wiki/，应拦截未提交的 log.md
      writeFileSync(path.join(tempDir, 'docs/wiki/log.md'), '# Local scratch log\n', 'utf8');
      const wikiOnlyRun = spawnSync(tsxBin, [CHECK_PR_DOCS_SCRIPT, '--wiki-only'], {
        cwd: tempDir,
        encoding: 'utf8',
      });
      expect(wikiOnlyRun.status).not.toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
