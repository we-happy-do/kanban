import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORBIDDEN_FRONTMATTER_KEYS,
  parseRawFrontmatterFields,
  parseWikiFrontmatter,
  renderWikiIndex,
  type WikiPageEntry,
} from './wiki-index';

export interface WikiHealthInput {
  wikiFiles: ReadonlyMap<string, string>;
  repoFiles: ReadonlySet<string>;
}

export interface PrDocsInput extends WikiHealthInput {
  allTrackedFiles: readonly string[];
  changedFiles: readonly string[];
  specContents: ReadonlyMap<string, string>;
  allowDraftRfc: boolean;
}

const FENCE_OPEN_PATTERN = /^\s*(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_PATTERN = /^\s*(`{3,}|~{3,})\s*$/;
const FORBIDDEN_HISTORY_HEADING_PATTERN =
  /^##\s+(?:(?:演进史|变更日志|变更记录)(?=$|\s|[:：(\[（-])|(?:Changelog|History)\b)/im;
const INLINE_DATE_PATTERN = /\b20\d{2}-\d{2}-\d{2}\b/;
const RELATIVE_LINK_PATTERN = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+[^)]*)?\)/g;
const REFERENCE_LINK_DEF_PATTERN = /^[ \t]{0,3}\[[^\]]+\]:[ \t]*<?([^>\s]+)>?(?:[ \t]+.*)?$/gm;
const IGNORED_LINK_PREFIX_PATTERN = /^(?:https?:|mailto:|#)/i;
const RESIDUE_DIR_PATTERN = /^docs\/(?:superpowers|research)\//;
const DRAFT_RFC_SPEC_PATH_PATTERN = /^docs\/superpowers\/specs\/.*\.md$/;
const CODE_PATH_PATTERN = /^(?:src|scripts|tests|db)\/|^package(?:-lock)?\.json$|^next\.config\.|^eslint\.config\./;

export function stripFencedCodeBlocks(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let activeFence: { char: '`' | '~'; length: number } | null = null;

  return lines
    .map((line) => {
      if (activeFence) {
        const closeMatch = FENCE_CLOSE_PATTERN.exec(line);
        if (closeMatch && closeMatch[1][0] === activeFence.char && closeMatch[1].length >= activeFence.length) {
          activeFence = null;
        }
        return '';
      }

      const openMatch = FENCE_OPEN_PATTERN.exec(line);
      if (openMatch) {
        const fence = openMatch[1];
        const info = openMatch[2] ?? '';
        if (fence[0] === '~' || !info.includes('`')) {
          activeFence = { char: fence[0] as '`' | '~', length: fence.length };
          return '';
        }
      }
      return line;
    })
    .join('\n');
}

function stripInlineCodeSpans(markdown: string): string {
  return markdown.replace(/(`+)([\s\S]*?)\1/g, (match) => match.replace(/[^\n]/g, ' '));
}

function hasDraftRfcStatus(content: string): boolean {
  const parsed = parseRawFrontmatterFields(content, { strict: false });
  if (!parsed.ok) {
    return false;
  }
  return parsed.data.fields.status === 'draft-rfc';
}

function validateRelativeTarget(
  fileName: string,
  pageDir: string,
  rawTarget: string | undefined,
  repoFiles: ReadonlySet<string>,
  violations: string[],
): void {
  if (!rawTarget || IGNORED_LINK_PREFIX_PATTERN.test(rawTarget)) {
    return;
  }
  const targetPath = rawTarget.split('#')[0];
  if (!targetPath) {
    return;
  }
  const normalized = path.posix.normalize(path.posix.join(pageDir, targetPath));
  if (!repoFiles.has(normalized)) {
    violations.push(
      `docs/wiki/${fileName}：检测到断链 \`${rawTarget}\`（解析路径 \`${normalized}\` 不存在于仓库中），请修复或移除。`,
    );
  }
}

function checkRelativeLinks(
  fileName: string,
  markdownWithoutFences: string,
  repoFiles: ReadonlySet<string>,
  violations: string[],
): void {
  const pageDir = path.posix.dirname(path.posix.join('docs/wiki', fileName));
  const linkScanText = stripInlineCodeSpans(markdownWithoutFences);
  for (const match of linkScanText.matchAll(RELATIVE_LINK_PATTERN)) {
    validateRelativeTarget(fileName, pageDir, match[1], repoFiles, violations);
  }
  for (const match of linkScanText.matchAll(REFERENCE_LINK_DEF_PATTERN)) {
    validateRelativeTarget(fileName, pageDir, match[1], repoFiles, violations);
  }
}

export function evaluateWikiHealth(input: WikiHealthInput): { ok: true } | { ok: false; violations: string[] } {
  const violations: string[] = [];

  if (input.wikiFiles.has('log.md')) {
    violations.push(
      'docs/wiki/log.md：禁止保留 docs/wiki/log.md（Git 提交历史即日志，独立日志文件会引发多人 PR 并发冲突）。',
    );
  }

  const pageFileNames = [...input.wikiFiles.keys()]
    .filter((name) => name.endsWith('.md') && name !== 'index.md' && name !== 'log.md')
    .sort((a, b) => a.localeCompare(b, 'en'));

  const pages: WikiPageEntry[] = [];
  let hasFrontmatterError = false;

  for (const fileName of pageFileNames) {
    if (fileName.includes('/')) {
      violations.push(
        `docs/wiki/${fileName}：docs/wiki/ 须保持扁平单层结构，禁止嵌套子目录文件，请将知识页直接置于 docs/wiki/*.md。`,
      );
      hasFrontmatterError = true;
      continue;
    }

    const raw = input.wikiFiles.get(fileName) ?? '';
    const parsed = parseWikiFrontmatter(raw);
    if (!parsed.ok) {
      violations.push(`docs/wiki/${fileName}：${parsed.error}`);
      hasFrontmatterError = true;
      continue;
    }

    const forbiddenKeys = parsed.data.rawKeys.filter((key) => FORBIDDEN_FRONTMATTER_KEYS.has(key.toLowerCase()));
    if (forbiddenKeys.length > 0) {
      violations.push(
        `docs/wiki/${fileName}：Frontmatter 禁止包含易引发 PR 冲突的易变字段（${forbiddenKeys.join('、')}），请改用正文内联 YYYY-MM-DD 日期。`,
      );
    }

    const unknownKeys = Object.keys(parsed.data.extra).filter(
      (key) => !FORBIDDEN_FRONTMATTER_KEYS.has(key.toLowerCase()),
    );
    if (unknownKeys.length > 0) {
      violations.push(
        `docs/wiki/${fileName}：Frontmatter 仅允许 title、category、summary 三个键，发现未允许字段（${unknownKeys.join('、')}），请移除以防多人 PR 冲突。`,
      );
    }

    pages.push({
      fileName,
      title: parsed.data.title,
      category: parsed.data.category,
      summary: parsed.data.summary,
    });

    const strippedBody = stripFencedCodeBlocks(parsed.data.body);

    if (FORBIDDEN_HISTORY_HEADING_PATTERN.test(strippedBody)) {
      violations.push(
        `docs/wiki/${fileName}：正文禁止包含集中式历史小节（如 "## 演进史" / "## 变更日志" / "## History"），请将旧口径折叠为所属 \`##\` 子节内的 1 行 \`> 演进：...\` 指针。`,
      );
    }

    if (!INLINE_DATE_PATTERN.test(strippedBody)) {
      violations.push(
        `docs/wiki/${fileName}：正文必须包含至少一处内联日期标记（YYYY-MM-DD，例如 \`[2026-12-19 @sha]\`），以标注最近核验时间。`,
      );
    }

    checkRelativeLinks(fileName, strippedBody, input.repoFiles, violations);
  }

  const actualIndex = input.wikiFiles.get('index.md');
  if (actualIndex !== undefined) {
    checkRelativeLinks('index.md', stripFencedCodeBlocks(actualIndex), input.repoFiles, violations);
  }
  if (!hasFrontmatterError) {
    const expectedIndex = renderWikiIndex(pages);
    if (actualIndex !== expectedIndex) {
      violations.push('docs/wiki/index.md：目录索引不存在或与当前知识页不同步，请运行 `npm run wiki:index` 更新。');
    }
  } else if (actualIndex === undefined) {
    violations.push('docs/wiki/index.md：缺少目录索引文件，请修复 Frontmatter 后运行 `npm run wiki:index` 生成。');
  }

  return violations.length === 0 ? { ok: true } : { ok: false, violations };
}

export function evaluatePrDocs(
  input: PrDocsInput,
): { ok: true; draftRfcs: string[] } | { ok: false; violations: string[] } {
  const violations: string[] = [];
  const wikiHealth = evaluateWikiHealth(input);
  if (!wikiHealth.ok) {
    violations.push(...wikiHealth.violations);
  }

  const residueFiles = input.allTrackedFiles
    .filter((filePath) => RESIDUE_DIR_PATTERN.test(filePath))
    .sort((a, b) => a.localeCompare(b, 'en'));

  if (residueFiles.length === 0) {
    return violations.length === 0 ? { ok: true, draftRfcs: [] } : { ok: false, violations };
  }

  if (!input.allowDraftRfc) {
    for (const filePath of residueFiles) {
      violations.push(
        `残留临时规划/调研文档 \`${filePath}\`：主干仅允许沉淀在 \`docs/wiki/*.md\`。请按 \`skills/project-wiki/SKILL.md\` 执行 \`ingest\` 将结论合入 Wiki 后删除临时文档。`,
      );
    }
    return { ok: false, violations };
  }

  const draftRfcs: string[] = [];
  for (const filePath of residueFiles) {
    if (!DRAFT_RFC_SPEC_PATH_PATTERN.test(filePath)) {
      violations.push(
        `Draft RFC 模式禁止残留非 Spec 文档 \`${filePath}\`：plans 与 research 必须按 \`skills/project-wiki/SKILL.md\` 执行 \`ingest\` 后删除。`,
      );
      continue;
    }

    const content = input.specContents.get(filePath);
    if (content === undefined || !hasDraftRfcStatus(content)) {
      violations.push(
        `Spec 文档 \`${filePath}\` 未在 Frontmatter 中声明 \`status: draft-rfc\`：已进入实现阶段请按 \`skills/project-wiki/SKILL.md\` 执行 \`ingest\` 后删除，纯方案讨论请添加 \`status: draft-rfc\`。`,
      );
      continue;
    }
    draftRfcs.push(filePath);
  }

  const codeChanges = input.changedFiles.filter((filePath) => CODE_PATH_PATTERN.test(filePath));
  if (codeChanges.length > 0) {
    violations.push(
      `Draft RFC 模式禁止同时包含代码或配置改动（命中：${codeChanges.slice(0, 10).join('、')}）：存在代码变更时必须先完成 \`ingest\` 并删除 \`docs/superpowers/specs/*.md\`。`,
    );
  }

  return violations.length === 0 ? { ok: true, draftRfcs } : { ok: false, violations };
}

interface CliOptions {
  wikiOnly: boolean;
  base?: string;
  head: string;
  allowDraftRfc: boolean;
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  let wikiOnly = false;
  let base: string | undefined;
  let head = 'HEAD';
  let allowDraftRfc = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--wiki-only') {
      wikiOnly = true;
    } else if (arg === '--allow-draft-rfc') {
      allowDraftRfc = true;
    } else if (arg === '--base') {
      const value = argv[++i];
      if (!value) throw new Error('--base 需要提供分支或提交引用');
      base = value;
    } else if (arg === '--head') {
      const value = argv[++i];
      if (!value) throw new Error('--head 需要提供分支或提交引用');
      head = value;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：tsx scripts/check-pr-docs.ts [--wiki-only] [--base <ref>] [--head <ref>] [--allow-draft-rfc]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  return { wikiOnly, base, head, allowDraftRfc };
}

function runGit(args: readonly string[], cwd?: string): string {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitRefExists(ref: string, cwd?: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function splitNonEmptyLines(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter(Boolean);
}

function walkFilesRelative(rootDir: string, currentDir = rootDir, prefix = ''): string[] {
  if (!existsSync(currentDir)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') {
      continue;
    }
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFilesRelative(rootDir, abs, rel));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

export function loadWorkingTreeWikiInput(cwd: string): WikiHealthInput {
  const wikiDir = path.join(cwd, 'docs/wiki');
  const wikiFiles = new Map<string, string>();
  for (const relPath of walkFilesRelative(wikiDir)) {
    if (relPath.endsWith('.md')) {
      wikiFiles.set(relPath, readFileSync(path.join(wikiDir, relPath), 'utf8'));
    }
  }

  const repoFiles = new Set<string>();
  try {
    const listed = splitNonEmptyLines(runGit(['ls-files', '--cached', '--others', '--exclude-standard'], cwd));
    for (const relPath of listed) {
      if (existsSync(path.join(cwd, relPath))) {
        repoFiles.add(relPath);
      }
    }
  } catch {
    for (const relPath of walkFilesRelative(cwd)) {
      repoFiles.add(relPath);
    }
  }

  for (const relPath of wikiFiles.keys()) {
    repoFiles.add(`docs/wiki/${relPath}`);
  }

  return { wikiFiles, repoFiles };
}

function readChangedFilesFromGit(base: string | undefined, head: string): string[] {
  let resolvedBase = base;
  if (resolvedBase) {
    if (!gitRefExists(resolvedBase)) {
      throw new Error(`指定的基线引用不存在：${resolvedBase}`);
    }
  } else if (gitRefExists('origin/main')) {
    resolvedBase = 'origin/main';
  } else if (gitRefExists('main')) {
    resolvedBase = 'main';
  }

  if (!resolvedBase) {
    throw new Error(
      'Draft RFC 模式无法解析基线分支（未指定 --base 且不存在 origin/main 或 main），请显式传入 --base <ref>。',
    );
  }

  let diffArgs: string[];
  try {
    const mergeBase = runGit(['merge-base', resolvedBase, head]).trim();
    diffArgs = mergeBase ? ['diff', '--name-only', mergeBase, head] : ['diff', '--name-only', resolvedBase, head];
  } catch {
    diffArgs = ['diff', '--name-only', resolvedBase, head];
  }
  return splitNonEmptyLines(runGit(diffArgs));
}

function loadGitTreePrDocsInput(options: CliOptions): PrDocsInput {
  if (!options.allowDraftRfc && options.base && !gitRefExists(options.base)) {
    throw new Error(`指定的基线引用不存在：${options.base}`);
  }

  const allTrackedFiles = splitNonEmptyLines(runGit(['ls-tree', '-r', '--name-only', options.head]));
  const repoFiles = new Set(allTrackedFiles);
  const wikiFiles = new Map<string, string>();
  const specContents = new Map<string, string>();

  for (const filePath of allTrackedFiles) {
    if (filePath.startsWith('docs/wiki/') && filePath.endsWith('.md')) {
      const relName = filePath.slice('docs/wiki/'.length);
      wikiFiles.set(relName, runGit(['show', `${options.head}:${filePath}`]));
    } else if (DRAFT_RFC_SPEC_PATH_PATTERN.test(filePath)) {
      specContents.set(filePath, runGit(['show', `${options.head}:${filePath}`]));
    }
  }

  const changedFiles = options.allowDraftRfc ? readChangedFilesFromGit(options.base, options.head) : [];
  return {
    wikiFiles,
    repoFiles,
    allTrackedFiles,
    changedFiles,
    specContents,
    allowDraftRfc: options.allowDraftRfc,
  };
}

function printFailure(title: string, violations: readonly string[]): never {
  console.error(title);
  for (const violation of violations) {
    console.error(`  - ${violation}`);
  }
  process.exit(1);
}

function runCli(): void {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.wikiOnly) {
    const result = evaluateWikiHealth(loadWorkingTreeWikiInput(process.cwd()));
    if (!result.ok) {
      printFailure(`Wiki 健康检查未通过（共 ${result.violations.length} 项违规）：`, result.violations);
    }
    console.log('Wiki 健康检查通过（docs/wiki/）。');
    return;
  }

  const result = evaluatePrDocs(loadGitTreePrDocsInput(options));
  if (!result.ok) {
    printFailure(`PR 文档与 Wiki 零残留门禁未通过（共 ${result.violations.length} 项违规）：`, result.violations);
  }
  if (result.draftRfcs.length > 0) {
    console.log(`PR 文档门禁通过（Draft RFC 模式，放行 ${result.draftRfcs.length} 份草案 Spec）。`);
  } else {
    console.log('PR 文档与 Wiki 零残留门禁通过。');
  }
}

const isMainModule =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
