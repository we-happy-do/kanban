# CI 提速与预构建测试底座实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不减少任何门禁检查项和测试用例的前提下，通过 `startTestWeb` 预构建生产模式复用、本地 `verify.sh` 顺序协同与 GitHub Actions 并行分片/缓存重构，将 CI 墙钟耗时从 ~10.5 分钟压缩至 ~2–3 分钟。

**Architecture:** 先为 `tests/support/fixtures.ts` 引入显式 `TEST_WEB_MODE`（默认 `dev`，可选 `prod`）启动规划纯函数并复用 `scripts/cli/server.ts` 的 standalone 产物检查与静态资源同步能力；再调整 `scripts/verify.sh` 默认流程为 `check` → `build` → `TEST_WEB_MODE=prod` 集成与 E2E 并实测全量回归；最后将 `.github/workflows/ci.yml` 拆分为 `static-and-unit`、`build`（tar 打包共享 `.next`）、`integration`、`e2e`（3 分片并行）与统一门禁汇总 `checks`。

**Tech Stack:** Node.js 24 LTS, TypeScript 5.9, Next.js 16 standalone, Vitest 5, Playwright 1.58, Bash, GitHub Actions

**Spec:** `docs/superpowers/specs/2026-12-09-ci-speed-optimization-design.md`

## Global Constraints

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`），所有用户可见报错、脚本输出与文档统一使用中文。
- 零用例缩减、零断言弱化、零架构守卫放宽；所有现有 29 个单元测试文件、29 个集成测试文件与 65 条 E2E 用例必须全量通过。
- 本地默认开发迭代（未设置 `TEST_WEB_MODE`）必须保持 `next dev` 行为，杜绝误测过期 `.next/standalone` 产物。
- `TEST_WEB_MODE=prod` 下若 `.next/standalone/server.js` 或 `.next/BUILD_ID` 缺失，必须显式 fail-fast，绝不静默回退 `next dev`。
- GitHub Actions 维持 `permissions: contents: read`，所有第三方 `uses:` Action 严格锁定 40 位 commit SHA。
- 禁改或提交 `.next*/`、`test-results/`、`playwright-report/` 等构建与测试产物。

## Review Focus

1. **非法 `TEST_WEB_MODE` 值**（如 `TEST_WEB_MODE=production` 或 `staging`）：必须立即抛错并列出允许值（`dev` / `prod`），绝不能静默降级为 `dev`。（固定于 Task 1 单测）
2. **`TEST_WEB_MODE=prod` 缺失 standalone 构建产物**：必须在拉起子进程前立刻报错且不泄露监听端口，绝不静默回退 `next dev`。（固定于 Task 1 单测）
3. **`TEST_WEB_MODE=prod` 搭配 `{ unavailable: true }` 探针**（`tests/integration/bootstrap.test.ts`）：必须仍将 `DATABASE_URL` 指向 `/kanban_unavailable_bootstrap_probe`，同时注入 `NODE_ENV=production`、`ALLOW_INSECURE_LAN_HTTP=1`、`HOSTNAME=127.0.0.1`、`PORT` 且清理 `ALLOW_INSECURE_DEV_ORIGIN` / `ALLOWED_DEV_ORIGINS`。（固定于 Task 1 单测 + Task 2 全量集成验证）
4. **`.next/standalone/.next/static` 首次缺失与同进程重复调用**：`TEST_WEB_MODE=prod` 首次启动须确保静态资源同步到 `.next/standalone`，同一 `BUILD_ID` 在同进程后续调用不重复全量拷贝。（固定于 Task 1 单测 + Task 2 全量 E2E 验证）
5. **`scripts/verify.sh --skip-build` 语义与 CI `checks` 汇总门禁**：`--skip-build` 跳过构建且不得强制设置 `TEST_WEB_MODE=prod`；CI 任一上游 Job（`static-and-unit`/`build`/`integration`/`e2e`）非 `success` 时 `checks` 必须失败，且 `e2e` 开启 `fail-fast: false` 与按分片命名的失败证据上传。（固定于 Task 2 脚本校验与 Task 3 工作流结构校验）

---

## File Structure

- Modify: `tests/support/fixtures.ts` — 新增 `TestWebMode`、`resolveTestWebMode`、`prepareTestWebLaunch` 与 `startTestWeb` 的 `prod` 模式支持（复用 `hasStandaloneBuild` / `syncStandaloneAssets`）。
- Create: `tests/unit/test-web-launch.test.ts` — 覆盖 `resolveTestWebMode`、`prepareTestWebLaunch` 与静态资源幂等同步的单元测试。
- Modify: `scripts/verify.sh` — 默认顺序改为 `check` → `build` → `TEST_WEB_MODE=prod test:integration` → `TEST_WEB_MODE=prod test:e2e`，保持 `--skip-build` 原语义。
- Modify: `AGENTS.md`、`docs/verification-workflow.md` — 同步 `npm run verify` 执行顺序的单行描述。
- Modify: `.github/workflows/ci.yml` — 重构为触发去重 + `concurrency` + 并行 Job DAG（`static-and-unit`、`build`、`integration`、`e2e` 3 分片、`checks` 汇总）+ Playwright 缓存 + tar 打包传递 `.next`。

---

### Task 1: `startTestWeb` 预构建生产模式支持与单元测试

**Files:**

- Modify: `tests/support/fixtures.ts:72-139`
- Create: `tests/unit/test-web-launch.test.ts`

**Interfaces:**

- Consumes: `hasStandaloneBuild(cwd: string): boolean`, `syncStandaloneAssets(cwd: string): void` from `scripts/cli/server.ts`
- Produces:
  - `export type TestWebMode = 'dev' | 'prod'`
  - `export type TestWebLaunchPlan = { mode: TestWebMode; command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }`
  - `export function resolveTestWebMode(raw: string | undefined): TestWebMode`
  - `export function prepareTestWebLaunch(input: { mode: TestWebMode; cwd: string; port: number; url: string; databaseUrl: string; unavailable?: boolean; baseEnv?: NodeJS.ProcessEnv; hasBuild?: (cwd: string) => boolean }): TestWebLaunchPlan`
  - `export function ensureStandaloneAssetsSynced(cwd: string, options?: { syncedBuildIds?: Set<string>; readBuildId?: (cwd: string) => string; sync?: (cwd: string) => void }): boolean`
  - `export async function startTestWeb({ unavailable = false }?: { unavailable?: boolean }): Promise<{ url: string; close: () => Promise<void> }>`

- [ ] **Step 1: 提交已批准的设计文档与实现计划（保持提交历史清晰）**

```bash
git add docs/superpowers/specs/2026-12-09-ci-speed-optimization-design.md docs/superpowers/plans/2026-12-09-ci-speed-optimization.md
git commit -m "docs: add CI speed optimization spec and plan"
```

- [ ] **Step 2: 编写失败的单元测试 `tests/unit/test-web-launch.test.ts`**

测试名与断言覆盖以下 6 个场景（对应 Review Focus #1–#4）：

1. `defaults_to_dev_mode_when_env_is_unset_or_blank`：`resolveTestWebMode(undefined)`、`resolveTestWebMode('')`、`resolveTestWebMode('  ')` 均返回 `'dev'`；`resolveTestWebMode('dev')` 返回 `'dev'`；`resolveTestWebMode('prod')` / `resolveTestWebMode(' PROD ')` 返回 `'prod'`。
2. `rejects_unknown_test_web_mode`：`resolveTestWebMode('production')` 与 `resolveTestWebMode('staging')` 抛错且错误信息包含 `TEST_WEB_MODE`、`dev`、`prod`。
3. `prepares_next_dev_launch_plan_in_dev_mode`：`mode: 'dev'` 返回 `args: ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '41234']`，`env.NODE_ENV === 'development'`，`env.DATABASE_URL === databaseUrl`，`env.APP_BASE_URL === url`，`env.NEXT_TELEMETRY_DISABLED === '1'`。
4. `prepares_standalone_prod_launch_plan_and_cleans_dev_only_env`：`mode: 'prod'` 且 `hasBuild: () => true` 返回 `args: [path.join(cwd, '.next', 'standalone', 'server.js')]`，`env.NODE_ENV === 'production'`，`env.HOSTNAME === '127.0.0.1'`，`env.PORT === '41234'`，`env.ALLOW_INSECURE_LAN_HTTP === '1'`，`env.APP_BASE_URL === url`，`env.NEXT_TELEMETRY_DISABLED === '1'`，且清除传入 `baseEnv` 中的 `ALLOW_INSECURE_DEV_ORIGIN` 与 `ALLOWED_DEV_ORIGINS`。
5. `overrides_database_url_for_unavailable_probe_in_prod_mode`：`mode: 'prod'` 且 `unavailable: true` 时，`env.DATABASE_URL` 路径为 `/kanban_unavailable_bootstrap_probe`，其余 `prod` 环境变量不变。
6. `fails_fast_in_prod_mode_when_standalone_build_is_missing`：`mode: 'prod'` 且 `hasBuild: () => false` 直接抛错，错误信息包含 `npm run build` 且不返回启动计划。
7. `syncs_standalone_assets_once_per_build_id_and_resyncs_when_build_id_changes`：使用共享 `Set<string>` 连续调用两次同一 `BUILD_ID` 时 `sync` 仅被调用 1 次（返回值依次为 `true`、`false`）；`BUILD_ID` 变更后再次调用触发第 2 次 `sync`（返回 `true`）。

- [ ] **Step 3: 运行单测确认红灯失败**

Run: `npm run test:unit -- tests/unit/test-web-launch.test.ts`
Expected: FAIL（`resolveTestWebMode` / `prepareTestWebLaunch` / `ensureStandaloneAssetsSynced` 尚未导出）

- [ ] **Step 4: 在 `tests/support/fixtures.ts` 实现 `resolveTestWebMode`、`prepareTestWebLaunch`、`ensureStandaloneAssetsSynced` 并接入 `startTestWeb`**

要点：

- 从 `../../scripts/cli/server` 导入 `hasStandaloneBuild` 与 `syncStandaloneAssets`。
- `resolveTestWebMode(raw)` 忽略首尾空白并转小写；空值返回 `'dev'`；仅接受 `'dev' | 'prod'`，否则抛中文错提示有效值为 `dev` 或 `prod`。
- `prepareTestWebLaunch(input)` 校验 `mode === 'prod'` 时 `hasBuild(cwd)` 为真（默认 `hasStandaloneBuild`），否则抛出明确中文错误（提示先执行 `npm run build` 或切回 `TEST_WEB_MODE=dev`）；构造 `dev` 或 `prod` 的 `command` / `args` / `cwd` / `env`（`prod` 下清理 `ALLOW_INSECURE_DEV_ORIGIN` 与 `ALLOWED_DEV_ORIGINS`）。
- `ensureStandaloneAssetsSynced(cwd, options)` 读取 `.next/BUILD_ID` 内容作为 key（模块级 `Set<string>` 缓存 `cwd + ':' + buildId`），若未同步或 `.next/standalone/.next/static` 不存在（当未注入自定义 `sync` 时一并检查 `existsSync`）则调用 `sync(cwd)` 并记录 key。
- `startTestWeb` 先校验 `TEST_DATABASE_URL` / `DATABASE_URL` 匹配并调用 `resolveTestWebMode(process.env.TEST_WEB_MODE)`；在 `reservePort()` 与 `listener.close()` 后调用 `prepareTestWebLaunch`（端口释放后再构建计划，杜绝任何异常导致端口泄露），`prod` 模式调用 `ensureStandaloneAssetsSynced(cwd)`，然后以计划中的 `command`/`args`/`cwd`/`env` 启动子进程，保留原有日志采集、HTTP readiness 探测与进程组清理逻辑。

- [ ] **Step 5: 运行单测与 `npm run check` 确认全绿**

Run: `npm run test:unit -- tests/unit/test-web-launch.test.ts && npm run check`
Expected: PASS（新增单测与全套静态检查、架构守卫、原有单测全部通过）

- [ ] **Step 6: 提交 Task 1**

```bash
git add tests/support/fixtures.ts tests/unit/test-web-launch.test.ts
git commit -m "test: support prebuilt standalone mode in startTestWeb"
```

---

### Task 2: `scripts/verify.sh` 顺序协同、文档同步与全量 `prod` 模式实测验证

**Files:**

- Modify: `scripts/verify.sh:4-117`
- Modify: `AGENTS.md`（仅更新 `npm run verify` 步骤顺序表述）
- Modify: `docs/verification-workflow.md:91`（仅更新 `npm run verify` 步骤顺序表述）

**Interfaces:**

- Consumes: `TEST_WEB_MODE=prod` 协议（来自 Task 1 `tests/support/fixtures.ts`）
- Produces: 更新后的 `scripts/verify.sh`（默认顺序 `check` → `build` → `TEST_WEB_MODE=prod` 集成 → `TEST_WEB_MODE=prod` E2E；`--skip-build` 跳过构建且不强制 `TEST_WEB_MODE=prod`）

- [ ] **Step 1: 更新 `scripts/verify.sh`**

精确调整要点：

- `usage()` 说明更新为：默认依次执行静态检查、生产构建、集成测试与端到端测试；`--skip-build` 跳过生产构建并以默认开发测试服务模式执行测试。
- 当 `skip_build -eq 0`（默认，4 步）：
  1. `[1/4] 静态检查与单元测试 (npm run check)` → `npm run check`
  2. `[2/4] 生产构建 (npm run build)` → `npm run build`
  3. `[3/4] 集成测试 (TEST_WEB_MODE=prod npm run test:integration)` → `TEST_WEB_MODE=prod npm run test:integration`
  4. `[4/4] 端到端测试 (TEST_WEB_MODE=prod npm run test:e2e)` → `TEST_WEB_MODE=prod npm run test:e2e`
- 当 `skip_build -eq 1`（3 步）：
  1. `[1/3] 静态检查与单元测试 (npm run check)` → `npm run check`
  2. `[2/3] 集成测试 (npm run test:integration)` → `npm run test:integration`
  3. `[3/3] 端到端测试 (npm run test:e2e)` → `npm run test:e2e`
     （不强制覆盖 `TEST_WEB_MODE`，保留默认 `dev` 或调用方自定义值）
- 保留现有的 Node 24 探测、`.next/dev/lock` 活跃进程检查、`.env.example` 检查与 `postgres-test` 启动逻辑不变。

- [ ] **Step 2: 校验脚本语法与帮助输出**

Run: `bash -n scripts/verify.sh && bash scripts/verify.sh --help`
Expected: 退出码 0，输出更新后的中文用法说明

- [ ] **Step 3: 同步更新 `AGENTS.md` 与 `docs/verification-workflow.md` 中 `npm run verify` 的顺序表述**

将两处对 `npm run verify` 流程的描述从 `check → 集成 → E2E → build` 更新为 `check → build → 集成 → E2E`（保持其余表述不变）。

- [ ] **Step 4: 执行本地全量 `npm run verify`，端到端验证 `TEST_WEB_MODE=prod` 下全部集成与 E2E 用例**

Run: `npm run verify`
Expected:

- `npm run check` PASS
- `npm run build` PASS
- `TEST_WEB_MODE=prod npm run test:integration` 全部 29 文件 PASS（重点观察 `cli.test.ts` 跳过二次构建且 `api.test.ts`、`mcp.test.ts`、`bootstrap.test.ts` 全绿）
- `TEST_WEB_MODE=prod npm run test:e2e` 全部 65 用例 PASS（记录新耗时作为对比基准）

> 注：若实测中发现任何用例在 `prod` 模式下失败，先查明根因并在不弱化断言前提下修复，再重跑 `npm run verify` 直到 100% 全绿。

- [ ] **Step 5: 提交 Task 2**

```bash
git add scripts/verify.sh AGENTS.md docs/verification-workflow.md
git commit -m "chore: run build before integration and e2e in verify.sh"
```

---

### Task 3: `.github/workflows/ci.yml` 并行编排、产物共享、Playwright 缓存与 E2E 分片

**Files:**

- Modify: `.github/workflows/ci.yml:1-43`

**Interfaces:**

- Consumes: `TEST_WEB_MODE=prod` 协议（Task 1），`scripts/cli/server.ts` 或直接命令同步 `.next/static` 与可选 `public/`，锁定 SHA 的 GitHub Actions：
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`
  - `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`
  - `actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0`
  - `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`
  - `actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2`
- Produces: 并行化 CI 工作流（保留顶层统一汇总 Job 名称 `checks`）

- [ ] **Step 1: 重构 `.github/workflows/ci.yml`**

精确结构要求：

1. **顶层配置**：
   - `name: CI`
   - `on`: `push: { branches: [main] }` 与 `pull_request:`
   - `concurrency`: `group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}`，`cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}`
   - `permissions: { contents: read }`
   - 顶层 `env`: `HUSKY: '0'`、`NEXT_TELEMETRY_DISABLED: '1'`
2. **Job `static-and-unit`**（`runs-on: ubuntu-24.04`，`timeout-minutes: 15`）：
   - `checkout`（`persist-credentials: false`）→ `setup-node`（`24`，`cache: npm`）→ `npm ci` → `npm run format:check` → `npm run lint` → `npm run typecheck` → `npm run test:unit`。
3. **Job `build`**（`runs-on: ubuntu-24.04`，`timeout-minutes: 15`）：
   - `checkout` → `setup-node` → `npm ci` → `npm run build`
   - 同步 `.next/static` 与可选 `public/` 至 `.next/standalone/`，然后 `tar -cf /tmp/next-build.tar .next/BUILD_ID .next/static .next/standalone`
   - `actions/upload-artifact` 上传 `/tmp/next-build.tar`（`name: next-build`，`retention-days: 1`，`if-no-files-found: error`）。
4. **Job `integration`**（`needs: [build]`，`runs-on: ubuntu-24.04`，`timeout-minutes: 15`）：
   - `checkout` → `setup-node` → `npm ci`
   - `actions/download-artifact` 下载 `next-build` 到 `/tmp/next-build` → `tar -xmf /tmp/next-build/next-build.tar`（`-m` 刷新 mtime，确保 `cli.test.ts` 不触发二次构建）
   - 读取 `@playwright/test` 版本（`node -p "require('./node_modules/@playwright/test/package.json').version"`）写入 `$GITHUB_OUTPUT`
   - `actions/cache` 缓存 `~/.cache/ms-playwright`（`key: playwright-${{ runner.os }}-${{ steps.playwright-version.outputs.version }}`）
   - 若缓存命中（`steps.playwright-cache.outputs.cache-hit == 'true'`）仅运行 `npx playwright install-deps chromium`，否则运行 `npx playwright install --with-deps chromium`
   - `docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test`
   - `set -a; source ./.env.example; set +a; TEST_WEB_MODE=prod npm run test:integration`。
5. **Job `e2e`**（`needs: [build]`，`runs-on: ubuntu-24.04`，`timeout-minutes: 20`，`strategy: { fail-fast: false, matrix: { shard: [1, 2, 3] } }`）：
   - 复用与 `integration` 相同的 `checkout`、`setup-node`、`npm ci`、`next-build` 下载与 `tar -xmf` 解压、Playwright 缓存与安装、`postgres-test` 启动步骤
   - 运行 `set -a; source ./.env.example; set +a; TEST_WEB_MODE=prod npx playwright test --shard=${{ matrix.shard }}/3`
   - `if: failure()` 时用 `actions/upload-artifact` 上传 `test-results/` 与 `playwright-report/`，命名为 `playwright-failure-artifacts-shard-${{ matrix.shard }}`（`retention-days: 7`，`if-no-files-found: ignore`）。
6. **Job `checks`**（`needs: [static-and-unit, build, integration, e2e]`，`if: always()`，`runs-on: ubuntu-24.04`，`timeout-minutes: 5`）：
   - 检查 `${{ needs.static-and-unit.result }}`、`${{ needs.build.result }}`、`${{ needs.integration.result }}`、`${{ needs.e2e.result }}` 是否全等于 `success`；任一非 `success` 则输出各 Job 状态并 `exit 1`。

- [ ] **Step 2: 校验 YAML 解析、格式规范与工作流结构断言**

Run:

```bash
node --input-type=module -e "
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
const doc = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
const jobs = Object.keys(doc.jobs);
if (JSON.stringify(jobs) !== JSON.stringify(['static-and-unit', 'build', 'integration', 'e2e', 'checks'])) {
  throw new Error('Unexpected jobs: ' + JSON.stringify(jobs));
}
if (doc.jobs.e2e.strategy['fail-fast'] !== false) throw new Error('e2e fail-fast must be false');
if (JSON.stringify(doc.jobs.e2e.strategy.matrix.shard) !== '[1,2,3]') throw new Error('Unexpected e2e shards');
if (!doc.concurrency?.group) throw new Error('Missing concurrency group');
console.log('CI YAML validated:', jobs);
" && npm run check
```

Expected: 输出 `CI YAML validated: [ 'static-and-unit', 'build', 'integration', 'e2e', 'checks' ]` 且 `npm run check`（含 `format:check`）全绿。

- [ ] **Step 3: 演练 `tar` 打包/解压流程（本地验证不留脏文件）**

Run:

```bash
tmp_tar=$(mktemp /tmp/next-build-check-XXXXXX.tar)
tar -cf "$tmp_tar" .next/BUILD_ID .next/static .next/standalone
tar -tf "$tmp_tar" | grep -E "^\.next/(BUILD_ID|standalone/server\.js|standalone/\.next/static/)" | head -n 10
rm -f "$tmp_tar"
```

Expected: 确认 tar 包内包含 `.next/BUILD_ID`、`.next/standalone/server.js` 以及 `.next/standalone/.next/static/...` 隐藏子目录文件。

- [ ] **Step 4: 提交 Task 3**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: parallelize checks, cache playwright, and shard e2e on prebuilt app"
```
