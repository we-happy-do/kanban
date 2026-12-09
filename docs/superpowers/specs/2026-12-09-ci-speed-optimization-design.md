# CI 提速与预构建测试底座设计

## 1. 背景与意图（Why）

以最近一次成功 CI（run `48274567343`，总墙钟 **10m 26s**）为基线，当前瓶颈集中在三处：

1. **E2E 耗时占 65%（6m 44s）**：[playwright.config.ts](../../../playwright.config.ts) 单 worker 串行执行 65 条用例；[tests/support/fixtures.ts](../../../tests/support/fixtures.ts) 的 `startTestWeb()` 在测试中反复冷启 `next dev` 并按需编译路由。
2. **重复 `next build` 与单 Job 串行**：[.github/workflows/ci.yml](../../../.github/workflows/ci.yml) 将静态检查、单测、Playwright 安装（37s，无缓存）、起库（13s）、集成测试（1m 46s）、E2E 与末尾 `npm run build`（12s）全部串行在单个 `checks` Job 中；且集成测试执行时 `.next/standalone` 尚未产出，导致 [tests/integration/cli.test.ts](../../../tests/integration/cli.test.ts)（37.7s）额外触发一次 `npm run build`。
3. **重复触发浪费**：`on: [push, pull_request]` 且未配置 `concurrency`，PR 分支每次 push 会同时运行两份完全相同的 CI，新提交也不会取消旧运行。

核心意图：**在不减少任何检查项、不削弱任何测试用例与断言的前提下**，通过 CI 并行编排与预构建服务复用，把 PR CI 墙钟时间压缩至约 **2–3 分钟**，并顺带加速本地 `npm run verify`。

## 2. 目标、非目标与反目标

### 目标（Goals）

- 保持现有全部门禁 100% 完整执行：`format:check`、`lint`、`typecheck`、`test:unit`、`test:integration`（全部 29 文件）、`test:e2e`（全部 65 用例）、`npm run build` 与失败证据归档。
- 消除重复触发、重复 `next build`、重复下载 Playwright 浏览器与 E2E 反复冷启 `next dev` 编译。
- 通过 `build` → 并行 `integration` + 分片 `e2e` 的 DAG 缩短端到端墙钟时间。
- 同步优化 [scripts/verify.sh](../../../scripts/verify.sh) 的默认顺序（非 `--skip-build` 时先构建再以预构建模式跑集成与 E2E），使本地全量验证同样受益。

### 非目标（Non-Goals）

- 不改造 [tests/support/setup-db.ts](../../../tests/support/setup-db.ts) 的 `drop schema` + 12 迁移重置策略（避免引入测试状态串扰、连接池/序列残留与 `bootstrap.test.ts` 冲突）。
- 不做跨用例常驻 Web 进程复用，仍保持每个 `startTestWeb()` 独立端口与清晰生命周期。
- 不改变本地单条 E2E 迭代开发体验（默认仍走 `next dev`，无需手工先 `build`）。
- 不引入路径过滤跳过测试（所有 PR 仍跑全量门禁，零质量折损）。

### 反目标（Anti-Goals）

- 本地开发者修改 `src/` 后直接跑单条 E2E，绝不能误用到盘上过期的 `.next/standalone` 产物。
- CI 在 `TEST_WEB_MODE=prod` 下若 `.next/standalone` 缺失或损坏，绝不能静默回退到 `next dev`（必须显式 fail-fast）。
- 拆分 Job 后不得丢失失败时的 Playwright `test-results/` 与 `playwright-report/` 证据上传，且多 shard 上传不得重名覆盖。
- 不降低 GitHub Actions 安全规范：所有第三方 `uses:` Action 保持完整 40 位 commit SHA 锁定与最小 `permissions: contents: read`。

## 3. 约束条件

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）。
- 遵守 [AGENTS.md](../../../AGENTS.md) 机器守卫与分层红线；`tests/support/fixtures.ts` 可复用 `scripts/cli/server.ts` 的 standalone 产物检查/静态资源同步逻辑（与 `tests/support/setup-db.ts` 引用 `scripts/db-migrate.ts` 一致）。
- `src/server/accounts/auth.ts` 仅在 `NODE_ENV=production` 且显式设置 `ALLOW_INSECURE_LAN_HTTP=1` 时允许环回 HTTP `APP_BASE_URL`（`http://127.0.0.1:<port>`），此时 `sessionCookieOptions` 返回 `secure: false`，与现有 E2E Cookie 断言完全兼容。
- 每个独立 Runner 仍独占本地 `127.0.0.1:55433/kanban_test`（`postgres-test`）及 `workers: 1`，保持现有数据库隔离模型不变。

## 4. 方案对比与选定

| 方案                                                | 做法摘要                                                                                                                                                | 权衡                                                                                                                                                         | 结论     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 方案 A：纯 CI 编排优化                              | 仅改 `ci.yml`：去重触发 + `concurrency` + 拆并行 Job + E2E 4 分片 + 缓存 Playwright + 共享 `.next`                                                      | 零改测试代码、风险最低；但每个分片仍反复冷启 `next dev`，预计 3.5–4 分钟，总 runner 分钟数偏高且本地 `verify` 不受益                                         | 未选     |
| **方案 B：CI 并行编排 + `startTestWeb` 预构建复用** | 在方案 A 基础上，为 `startTestWeb()` 增加 `TEST_WEB_MODE=prod` 支持，直接拉起预构建 `.next/standalone/server.js`；E2E 拆为 3 分片；同步优化 `verify.sh` | 改动克制（`ci.yml` + `fixtures.ts` + `verify.sh`）；预计压至 **~2–2.5 分钟**且降低总 runner 耗时；E2E 直接测生产构建产物，真实度更高，本地 `verify` 同步受益 | **已选** |
| 方案 C：方案 B + DB 重置与常驻进程深度改造          | 额外用 `TRUNCATE`/模板库替代 `drop schema` + 迁移，并复用常驻 Web 进程                                                                                  | 仅再省 ~20–30s，但显著增加测试状态串扰风险与维护复杂度，违背反过设计原则                                                                                     | 未选     |

## 5. 具体设计（方案 B）

### 5.1 测试服务底座：`tests/support/fixtures.ts`

- 新增 `TEST_WEB_MODE` 环境变量支持（解析为 `'dev' | 'prod'`，未设置时默认 `'dev'`；非法值直接抛错）：
  - `dev`（默认）：维持现有 `next dev` 启动逻辑不变，保证本地改完代码直跑单条 E2E/集成测试永远测到最新源码。
  - `prod`：
    1. 校验 `.next/standalone/server.js` 与 `.next/BUILD_ID` 均存在（复用 `hasStandaloneBuild(process.cwd())`），缺失则立即抛明确中文/英文错误，绝不静默回退 `next dev`。
    2. 按需确保 `.next/standalone/.next/static`（及可选 `public/`）已同步（复用 `syncStandaloneAssets(process.cwd())`，同一进程内以 `BUILD_ID` 或同步标记避免重复拷贝）。
    3. 以 `process.execPath` 启动 `.next/standalone/server.js`，注入：
       - `NODE_ENV: 'production'`
       - `HOSTNAME: '127.0.0.1'`
       - `PORT: String(listener.port)`
       - `DATABASE_URL: unavailable ? missing.toString() : databaseUrl`
       - `APP_BASE_URL: url`
       - `ALLOW_INSECURE_LAN_HTTP: '1'`
       - `NEXT_TELEMETRY_DISABLED: '1'`
    4. 复用现有的进程组关闭（`SIGTERM` → 3s 兜底 `SIGKILL`）与 HTTP readiness 探测逻辑。
- 将模式解析与启动参数构造抽为纯函数，补充单元测试验证默认值、`prod` 模式校验、环境变量隔离与非法值拒止。

### 5.2 CI 编排重构：`.github/workflows/ci.yml`

1. **触发与并发取消**：
   - `on`: `push` 仅监听 `branches: [main]`；`pull_request` 监听所有 PR（消除 PR 分支双倍运行）。
   - `concurrency`: `group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}`，`cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}`（PR 新提交自动取消旧运行，`main` 分支完整保留每次构建）。
2. **Job DAG 拆分**（均锁定 `ubuntu-24.04`、Node 24、`cache: npm`、SHA 锁定 Actions）：
   - **`static-and-unit`**（无依赖）：`npm ci` → `format:check` → `lint` → `typecheck` → `test:unit`。不安装 Playwright、不启动 Postgres，约 1 分钟给出快速反馈。
   - **`build`**（无依赖，与 `static-and-unit` 并行）：`npm ci` → `npm run build` → 同步 `.next/static` 与可选 `public/` 至 `.next/standalone` → 将 `.next/BUILD_ID`、`.next/static`、`.next/standalone` 打包为单个 tar 包（如 `tar -cf /tmp/next-build.tar .next/BUILD_ID .next/static .next/standalone`，避免 `actions/upload-artifact` 默认跳过 `.next` 隐藏子目录或破坏符号链接/大量小文件慢速打包，同时排除 `.next/cache`）→ 上传 artifact `next-build`（保留 1 天）。
   - **`integration`**（`needs: [build]`）：`npm ci` → 下载并解压 `next-build`（`tar -xmf /tmp/next-build.tar`，`-m` 将解压文件 mtime 置为当前时间，避免保留构建时间导致 `cli.test.ts` 的 `needsStandaloneRebuild()` 误判源码更新而重跑 `npm run build`）→ 缓存 `~/.cache/ms-playwright`（按 `runner.os` + `@playwright/test` 版本）并安装 Chromium / 系统依赖 → 启动 `postgres-test` → 在 `.env.example` 与 `TEST_WEB_MODE=prod` 下运行 `npm run test:integration`。
   - **`e2e`**（`needs: [build]`，`strategy.fail-fast: false`，`matrix.shard: [1, 2, 3]`，总量 `3`）：`npm ci` → 下载并解压 `next-build`（`tar -xmf /tmp/next-build.tar`）→ 缓存 `~/.cache/ms-playwright` 并安装 Chromium / 系统依赖 → 启动 `postgres-test` → 在 `.env.example` 与 `TEST_WEB_MODE=prod` 下运行 `npx playwright test --shard=${{ matrix.shard }}/3`；失败时上传 `playwright-failure-artifacts-shard-${{ matrix.shard }}`（含 `test-results/` 与 `playwright-report/`，保留 7 天）。
   - **`checks`**（轻量汇总门禁，`needs: [static-and-unit, build, integration, e2e]`，`if: always()`）：校验 4 个上游 Job 结果全部为 `success`，否则非零退出，保留原有单一名为 `checks` 的统一状态检查入口。

### 5.3 本地全量验证协同：`scripts/verify.sh`

- 默认模式（未传 `--skip-build`）：将步骤调整为
  1. `npm run check`（静态检查与单元测试）
  2. `npm run build`（生产构建）
  3. `TEST_WEB_MODE=prod npm run test:integration`（复用刚构建的 `.next/standalone`）
  4. `TEST_WEB_MODE=prod npm run test:e2e`（在刚构建的产物上跑全量 E2E）
- 传入 `--skip-build` 时：跳过构建并保持默认 `dev` 模式（或尊重调用方显式设置的 `TEST_WEB_MODE`），不破坏现有参数语义。

## 6. 留给实现者裁决的细节

- `actions/cache`、`actions/download-artifact`（以及是否复用现有 `actions/upload-artifact` v4.6.2 SHA）的确切 40 位 commit SHA 锁定与 Playwright 版本提取命令写法。
- `TEST_WEB_MODE=prod` 下实测全量 `test:integration` 与 `test:e2e`（含 `tests/integration/api.test.ts`、`mcp.test.ts`、`bootstrap.test.ts`、`cli.test.ts` 及 65 条 E2E）后的微调：若发现个别用例因 `next start`/standalone 特性出现超时或路径差异，须查明根因并在不弱化断言前提下修复。
- 实测 3 分片耗时分布后，如某分片明显不均（如 `p2-pages-style` + `p3-*` 集中在一个分片），可微调分片数为 3 或 4（保持改动最小）。
- 检查 `docs/verification-workflow.md` 或 `AGENTS.md` 中对 `verify.sh` 步骤顺序的描述，如存在过时表述则同步更新。
