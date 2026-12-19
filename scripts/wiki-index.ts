import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CATEGORY_ORDER: readonly string[] = ['产品与领域', '工作台与视图', '分析与负荷', '工程与运维'];

export const FORBIDDEN_FRONTMATTER_KEYS: ReadonlySet<string> = new Set([
  'updated',
  'last_modified',
  'date',
  'commits',
  'sources',
]);

export interface WikiFrontmatter {
  title: string;
  category: string;
  summary: string;
  rawKeys: string[];
  extra: Record<string, string>;
  body: string;
}

export interface WikiPageEntry {
  fileName: string;
  title: string;
  category: string;
  summary: string;
}

const REQUIRED_FRONTMATTER_KEYS = ['title', 'category', 'summary'] as const;
const REQUIRED_KEY_SET = new Set<string>(REQUIRED_FRONTMATTER_KEYS);

const EVERGREEN_DOCS: readonly { label: string; href: string; description: string }[] = [
  { label: '网页配色规范', href: '../../DESIGN.md', description: '全站可选颜色与用途令牌' },
  { label: '只读 JSON API 契约', href: '../api/openapi.yaml', description: 'OpenAPI 只读端点与字段白名单' },
  { label: 'AI 集成与只读 API 说明', href: '../ai-integration.md', description: '只读令牌与外部消费规范' },
  { label: '生产部署与恢复手册', href: '../deployment.md', description: 'Docker Compose + Caddy HTTPS 与恢复演练' },
  { label: '风险分级验证工作流', href: '../verification-workflow.md', description: '内循环门禁与 Verifier 验收模板' },
  {
    label: 'TypeScript AI 工程指南',
    href: '../ts_ai_engineering_guide.md',
    description: '信任倒金字塔与机器守卫设计原则',
  },
];

export interface RawFrontmatterResult {
  fields: Record<string, string>;
  rawKeys: string[];
  body: string;
}

export function stripMatchingQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

export function parseRawFrontmatterFields(
  content: string,
  options?: { strict?: boolean },
): { ok: true; data: RawFrontmatterResult } | { ok: false; error: string } {
  const strict = options?.strict ?? true;
  const withoutBom = content.startsWith('\uFEFF') ? content.slice(1) : content;
  const normalized = withoutBom.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  if (lines[0]?.trimEnd() !== '---') {
    return { ok: false, error: 'Frontmatter 必须以首行 `---` 开头。' };
  }

  let closingIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trimEnd() === '---') {
      closingIndex = i;
      break;
    }
  }
  if (closingIndex === -1) {
    return { ok: false, error: 'Frontmatter 缺少结束分隔符 `---`。' };
  }

  const rawKeys: string[] = [];
  const fields: Record<string, string> = {};

  for (const line of lines.slice(1, closingIndex)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (/^\s/.test(line)) {
      if (strict) {
        return { ok: false, error: `Frontmatter 不支持缩进嵌套字段：${trimmed}` };
      }
      continue;
    }
    const colonIndex = line.indexOf(':');
    if (colonIndex <= 0) {
      if (strict) {
        return { ok: false, error: `Frontmatter 行格式无效（缺少键或冒号）：${trimmed}` };
      }
      continue;
    }
    const key = line.slice(0, colonIndex).trim();
    if (!key) {
      if (strict) {
        return { ok: false, error: `Frontmatter 行缺少字段名：${trimmed}` };
      }
      continue;
    }
    const value = stripMatchingQuotes(line.slice(colonIndex + 1).trim());
    rawKeys.push(key);
    fields[key] = value;
  }

  return {
    ok: true,
    data: {
      fields,
      rawKeys,
      body: lines.slice(closingIndex + 1).join('\n'),
    },
  };
}

export function parseWikiFrontmatter(
  content: string,
): { ok: true; data: WikiFrontmatter } | { ok: false; error: string } {
  const rawParsed = parseRawFrontmatterFields(content, { strict: true });
  if (!rawParsed.ok) {
    return rawParsed;
  }

  const { fields: parsedFields, rawKeys, body } = rawParsed.data;
  const missingFields = REQUIRED_FRONTMATTER_KEYS.filter((key) => !parsedFields[key]?.trim());
  if (missingFields.length > 0) {
    return { ok: false, error: `Frontmatter 缺少或存在空的必填字段：${missingFields.join('、')}` };
  }

  const extra: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsedFields)) {
    if (!REQUIRED_KEY_SET.has(key)) {
      extra[key] = value;
    }
  }

  return {
    ok: true,
    data: {
      title: parsedFields.title,
      category: parsedFields.category,
      summary: parsedFields.summary,
      rawKeys,
      extra,
      body,
    },
  };
}

function compareCategories(a: string, b: string): number {
  const indexA = CATEGORY_ORDER.indexOf(a);
  const indexB = CATEGORY_ORDER.indexOf(b);
  if (indexA !== -1 && indexB !== -1) {
    return indexA - indexB;
  }
  if (indexA !== -1) {
    return -1;
  }
  if (indexB !== -1) {
    return 1;
  }
  return a.localeCompare(b, 'en');
}

export function renderWikiIndex(pages: readonly WikiPageEntry[]): string {
  const grouped = new Map<string, WikiPageEntry[]>();
  for (const page of pages) {
    const list = grouped.get(page.category);
    if (list) {
      list.push(page);
    } else {
      grouped.set(page.category, [page]);
    }
  }

  const lines: string[] = [
    '<!-- 由 npm run wiki:index 自动生成，勿手改；不收录日期与统计数以消除多人 PR 冲突 -->',
    '',
    '# TraceBoard 项目知识索引',
    '',
  ];

  const sortedCategories = [...grouped.keys()].sort(compareCategories);
  for (const category of sortedCategories) {
    const categoryPages = [...(grouped.get(category) ?? [])].sort((a, b) => a.fileName.localeCompare(b.fileName, 'en'));
    lines.push(`## ${category}`, '');
    for (const page of categoryPages) {
      lines.push(`- [${page.title}](./${page.fileName})：${page.summary}`);
    }
    lines.push('');
  }

  lines.push('## 常青契约与操作手册', '');
  for (const doc of EVERGREEN_DOCS) {
    lines.push(`- [${doc.label}](${doc.href})：${doc.description}`);
  }

  return `${lines.join('\n')}\n`;
}

export function syncWikiIndex(
  wikiDir: string,
  options?: { check?: boolean },
): { ok: true; changed: boolean; content: string } | { ok: false; errors: string[] } {
  if (!existsSync(wikiDir) || !statSync(wikiDir).isDirectory()) {
    return { ok: false, errors: [`知识库目录不存在或不是有效目录：${wikiDir}`] };
  }

  const entries = readdirSync(wikiDir, { withFileTypes: true });
  const pageFiles = entries
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'index.md' && entry.name !== 'log.md',
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));

  const pages: WikiPageEntry[] = [];
  const errors: string[] = [];

  for (const fileName of pageFiles) {
    const raw = readFileSync(path.join(wikiDir, fileName), 'utf8');
    const parsed = parseWikiFrontmatter(raw);
    if (!parsed.ok) {
      errors.push(`${fileName}：${parsed.error}`);
      continue;
    }
    pages.push({
      fileName,
      title: parsed.data.title,
      category: parsed.data.category,
      summary: parsed.data.summary,
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const content = renderWikiIndex(pages);
  const indexPath = path.join(wikiDir, 'index.md');
  const existingContent = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : null;
  const changed = existingContent !== content;

  if (options?.check) {
    if (changed) {
      return {
        ok: false,
        errors: [`${indexPath} 与当前知识页不同步，请运行 \`npm run wiki:index\` 更新目录。`],
      };
    }
    return { ok: true, changed: false, content };
  }

  if (changed) {
    writeFileSync(indexPath, content, 'utf8');
  }
  return { ok: true, changed, content };
}

function parseCliArgs(argv: readonly string[]): { check: boolean; dir: string } {
  let check = false;
  let dir = 'docs/wiki';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      check = true;
    } else if (arg === '--dir') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) {
        throw new Error('--dir 需要提供有效的目录路径');
      }
      dir = value;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：tsx scripts/wiki-index.ts [--check] [--dir <path>]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return { check, dir };
}

function runCli(): void {
  const { check, dir } = parseCliArgs(process.argv.slice(2));
  const result = syncWikiIndex(dir, { check });
  if (!result.ok) {
    console.error('Wiki 目录索引处理失败：');
    for (const error of result.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }
  if (check) {
    console.log(`Wiki 目录索引检查通过（${path.join(dir, 'index.md')}）。`);
  } else if (result.changed) {
    console.log(`已更新 Wiki 目录索引：${path.join(dir, 'index.md')}。`);
  } else {
    console.log(`Wiki 目录索引已是最新：${path.join(dir, 'index.md')}。`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
