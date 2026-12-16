import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const UI_FILE_PATTERNS = [/^src\/ui\//, /^src\/components\/ui\//, /^src\/app\/.*\.(?:tsx|css)$/, /\.css$/];
const IMAGE_EVIDENCE_PATTERN = /!\[[^\]]*\]\(https?:\/\/[^)\s]+\)|<img\b[^>]*\bsrc\s*=\s*["']https?:\/\/[^"'\s]+["']/i;

export function isUiEvidenceFile(filePath: string): boolean {
  return UI_FILE_PATTERNS.some((pattern) => pattern.test(filePath));
}

export function evaluatePrUiEvidence(
  changedFiles: readonly string[],
  prBody: string,
): { ok: true; uiFiles: string[] } | { ok: false; uiFiles: string[]; reason: string } {
  const uiFiles = changedFiles.filter(isUiEvidenceFile);
  if (uiFiles.length === 0) {
    return { ok: true, uiFiles: [] };
  }
  const strippedBody = prBody.replace(/<!--[\s\S]*?-->/g, '');
  if (IMAGE_EVIDENCE_PATTERN.test(strippedBody)) {
    return { ok: true, uiFiles };
  }
  return {
    ok: false,
    uiFiles,
    reason:
      '本次 PR 改动了 UI / 样式文件，但 PR 正文未附双视口验证截图。请在 Node 24（fnm use 24）下运行 `npm run verify:evidence -- --screenshots-only` 采集并逐张视觉巡检截图，经 `gh gist create` 上传后以 `<img>` 嵌入 PR 正文。',
  };
}

function parseCliArgs(argv: readonly string[]): { base: string; head: string } {
  let base = 'origin/main';
  let head = 'HEAD';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base' && argv[i + 1]) {
      base = argv[++i];
    } else if (arg === '--head' && argv[i + 1]) {
      head = argv[++i];
    }
  }
  return { base, head };
}

function readChangedFiles(base: string, head: string): string[] {
  let diffArgs: string[];
  try {
    const mergeBase = execFileSync('git', ['merge-base', base, head], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    diffArgs = mergeBase ? ['diff', '--name-only', mergeBase, head] : ['diff', '--name-only', base, head];
  } catch {
    diffArgs = ['diff', '--name-only', base, head];
  }
  const raw = execFileSync('git', diffArgs, { encoding: 'utf8' });
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function runCli(): void {
  const { base, head } = parseCliArgs(process.argv.slice(2));
  const changedFiles = readChangedFiles(base, head);
  const prBody = process.env.PR_BODY ?? '';
  const result = evaluatePrUiEvidence(changedFiles, prBody);
  if (!result.ok) {
    console.error(`PR UI 截图证据校验失败（命中 ${result.uiFiles.length} 个 UI 文件）：`);
    for (const file of result.uiFiles.slice(0, 10)) {
      console.error(`  - ${file}`);
    }
    console.error(result.reason);
    process.exit(1);
  }
  if (result.uiFiles.length === 0) {
    console.log('PR 未涉及 UI / 样式改动，跳过双视口截图证据检查。');
  } else {
    console.log(`PR UI 截图证据校验通过（命中 ${result.uiFiles.length} 个 UI 文件，正文已附嵌入图片）。`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
