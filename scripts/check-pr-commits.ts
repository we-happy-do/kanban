import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type PrCommit = {
  sha: string;
  subject: string;
  parentCount: number;
  files: string[];
};

export type PrCommitPolicy = {
  maxCommits: number;
  maxNonIndependentCommits: number;
};

export type PrCommitViolationCode =
  'process_prefix' | 'merge_commit' | 'self_fix_commit' | 'non_independent_commits' | 'too_many_commits';

export type PrCommitViolation = {
  code: PrCommitViolationCode;
  message: string;
  commits: string[];
};

export type PrCommitAnalysis = {
  ok: boolean;
  commits: PrCommit[];
  nonIndependentCount: number;
  violations: PrCommitViolation[];
};

export const DEFAULT_PR_COMMIT_POLICY: PrCommitPolicy = {
  maxCommits: 5,
  maxNonIndependentCommits: 2,
};

const PROCESS_PREFIX_PATTERN = /^(?:(?:wip|tmp|temp)(?=$|[:\s(-])|(?:fixup!|squash!|amend!)(?=$|\s))/i;
const MERGE_SUBJECT_PATTERN = /^Merge\s+(?:branch|remote-tracking branch|pull request)\b/i;
const FIX_SUBJECT_PATTERN = /^fix(?:\([^)]*\))?!?:/i;
const CONVENTIONAL_SCOPE_PATTERN = /^[a-z]+\(([^)]+)\)!?:/i;

function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

function formatCommitRef(commit: PrCommit): string {
  return `${shortSha(commit.sha)} ${commit.subject}`;
}

export function extractCommitScope(subject: string): string | null {
  const match = CONVENTIONAL_SCOPE_PATTERN.exec(subject.trim());
  const scope = match?.[1]?.trim().toLowerCase();
  return scope ? scope : null;
}

export function analyzePrCommits(
  commits: readonly PrCommit[],
  policy: PrCommitPolicy = DEFAULT_PR_COMMIT_POLICY,
): PrCommitAnalysis {
  const violations: PrCommitViolation[] = [];
  const touchedEarlier = new Set<string>();

  for (const commit of commits) {
    const subject = commit.subject.trim();
    if (PROCESS_PREFIX_PATTERN.test(subject)) {
      violations.push({
        code: 'process_prefix',
        message: `检测到临时/过程提交：${formatCommitRef(commit)}`,
        commits: [commit.sha],
      });
    }

    if (commit.parentCount > 1 || MERGE_SUBJECT_PATTERN.test(subject)) {
      violations.push({
        code: 'merge_commit',
        message: `检测到特性分支合并提交：${formatCommitRef(commit)}（请用 git rebase 同步主干而非 merge）`,
        commits: [commit.sha],
      });
    }

    if (
      FIX_SUBJECT_PATTERN.test(subject) &&
      commit.files.length > 0 &&
      commit.files.every((file) => touchedEarlier.has(file))
    ) {
      violations.push({
        code: 'self_fix_commit',
        message: `检测到本 PR 内自我修复提交：${formatCommitRef(commit)}（仅修改了本 PR 前序提交改动过的文件，应合并入对应功能点 commit）`,
        commits: [commit.sha],
      });
    }

    for (const file of commit.files) {
      touchedEarlier.add(file);
    }
  }

  // Group commits connected by shared conventional scope or overlapping changed files.
  const scopes = commits.map((commit) => extractCommitScope(commit.subject));
  const fileSets = commits.map((commit) => new Set(commit.files));
  const adjacency: number[][] = commits.map(() => []);
  const sharedReasons = new Map<string, Set<string>>();

  for (let i = 0; i < commits.length; i++) {
    for (let j = i + 1; j < commits.length; j++) {
      const reasons: string[] = [];
      if (scopes[i] && scopes[i] === scopes[j]) {
        reasons.push(`同 scope(${scopes[i]})`);
      }
      const overlappingFiles: string[] = [];
      for (const file of fileSets[i]) {
        if (fileSets[j].has(file)) {
          overlappingFiles.push(file);
        }
      }
      if (overlappingFiles.length > 0) {
        reasons.push(`重叠文件(${overlappingFiles.slice(0, 2).join(', ')})`);
      }
      if (reasons.length > 0) {
        adjacency[i].push(j);
        adjacency[j].push(i);
        const key = `${i}:${j}`;
        sharedReasons.set(key, new Set(reasons));
      }
    }
  }

  const visited = new Set<number>();
  const nonIndependentIndices: number[] = [];
  const clusterSummaries: string[] = [];

  for (let i = 0; i < commits.length; i++) {
    if (visited.has(i)) continue;
    const queue = [i];
    const component: number[] = [];
    visited.add(i);

    while (queue.length > 0) {
      const current = queue.shift()!;
      component.push(current);
      for (const next of adjacency[current]) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    if (component.length >= 2) {
      component.sort((a, b) => a - b);
      nonIndependentIndices.push(...component);
      const reasons = new Set<string>();
      for (let a = 0; a < component.length; a++) {
        for (let b = a + 1; b < component.length; b++) {
          const pairReasons = sharedReasons.get(`${component[a]}:${component[b]}`);
          if (pairReasons) {
            for (const reason of pairReasons) reasons.add(reason);
          }
        }
      }
      const refs = component.map((idx) => shortSha(commits[idx].sha)).join(' / ');
      clusterSummaries.push(`[${refs}]（${[...reasons].slice(0, 3).join('，')}）`);
    }
  }

  if (nonIndependentIndices.length > policy.maxNonIndependentCommits) {
    violations.push({
      code: 'non_independent_commits',
      message: `单 PR 内存在 ${nonIndependentIndices.length} 个非独立提交（阈值：最多允许 ${policy.maxNonIndependentCommits} 个，≥ ${policy.maxNonIndependentCommits + 1} 个须按功能点合并）：${clusterSummaries.join('；')}`,
      commits: nonIndependentIndices.map((idx) => commits[idx].sha),
    });
  }

  if (commits.length > policy.maxCommits) {
    violations.push({
      code: 'too_many_commits',
      message: `单 PR 共 ${commits.length} 个提交，超出上限 ${policy.maxCommits} 个；请按功能点整合 commit 后再推送。`,
      commits: commits.map((commit) => commit.sha),
    });
  }

  return {
    ok: violations.length === 0,
    commits: [...commits],
    nonIndependentCount: nonIndependentIndices.length,
    violations,
  };
}

export function formatCommitSummaryTable(commits: readonly PrCommit[]): string {
  if (commits.length === 0) {
    return '当前分支相对基线无新增提交。';
  }
  const lines = ['| Commit | 提交说明 | 改动文件数 |', '| :--- | :--- | ---: |'];
  for (const commit of commits) {
    const safeSubject = commit.subject.replace(/\|/g, '\\|');
    lines.push(`| \`${shortSha(commit.sha)}\` | ${safeSubject} | ${commit.files.length} |`);
  }
  return lines.join('\n');
}

export function formatViolationReport(analysis: PrCommitAnalysis, baseRef: string): string {
  const lines = [
    'PR Commit 卫生检查未通过（存在未按功能点整理的细碎或过程提交）：',
    '',
    ...analysis.violations.map((v, idx) => `${idx + 1}. [${v.code}] ${v.message}`),
    '',
    '当前提交列表：',
    ...analysis.commits.map((c) => `  - ${formatCommitRef(c)} (${c.files.length} 个文件)`),
    '',
    '修复指引：',
    `  1. 执行 git rebase -i ${baseRef}，将同功能点或过程 fix 提交以 squash / fixup 合并为清晰的功能点 commit`,
    '  2. 重新运行 npm run check:pr-commits 确认通过',
    '  3. 如分支已推过远端，使用 git push --force-with-lease 更新（禁止对 main 强推）',
  ];
  return lines.join('\n');
}

function runGit(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function gitRefExists(ref: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function resolveDefaultBaseRef(): string {
  if (gitRefExists('origin/main')) return 'origin/main';
  if (gitRefExists('main')) return 'main';
  throw new Error('无法找到基线分支 origin/main 或 main，请通过 --base <ref> 显式指定。');
}

function readGitCommits(baseRef: string, headRef: string): PrCommit[] {
  const range = `${baseRef}..${headRef}`;
  const raw = runGit(['log', '--reverse', '--format=%H%x1f%P%x1f%s', range]);
  if (!raw) return [];

  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, parentsRaw, subject] = line.split('\x1f');
      const parentCount = parentsRaw ? parentsRaw.trim().split(/\s+/).filter(Boolean).length : 0;
      const filesRaw = runGit(['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', sha]);
      const files = filesRaw ? filesRaw.split('\n').filter(Boolean) : [];
      return { sha, subject: subject ?? '', parentCount, files };
    });
}

function parseCliArgs(argv: string[]): { base?: string; head: string; json: boolean } {
  let base: string | undefined;
  let head = 'HEAD';
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base') {
      base = argv[++i];
      if (!base) throw new Error('--base 需要提供分支或提交引用');
    } else if (arg === '--head') {
      head = argv[++i];
      if (!head) throw new Error('--head 需要提供分支或提交引用');
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：tsx scripts/check-pr-commits.ts [--base <ref>] [--head <ref>] [--json]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return { base, head, json };
}

function runCli(): void {
  const { base, head, json } = parseCliArgs(process.argv.slice(2));

  if (!base && head === 'HEAD') {
    const currentBranch = runGit(['branch', '--show-current']);
    if (currentBranch === 'main') {
      if (json) {
        console.log(JSON.stringify({ ok: true, skipped: 'on_main_branch' }));
      } else {
        console.log('当前位于 main 分支，跳过特性分支 PR Commit 卫生检查。');
      }
      return;
    }
  }

  const baseRef = base ?? resolveDefaultBaseRef();
  const commits = readGitCommits(baseRef, head);
  const analysis = analyzePrCommits(commits);

  if (json) {
    console.log(JSON.stringify({ baseRef, headRef: head, ...analysis }, null, 2));
  } else if (analysis.ok) {
    console.log(`PR Commit 卫生检查通过（基线 ${baseRef}，共 ${commits.length} 个功能点提交）：\n`);
    console.log(formatCommitSummaryTable(commits));
  } else {
    console.error(formatViolationReport(analysis, baseRef));
  }

  if (!analysis.ok) {
    process.exit(1);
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
