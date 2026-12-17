# 多 Worktree 测试验证跨仓库排队锁实现计划

> **执行指引**：按任务顺序使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐项落地，并用复选框（`- [ ]`）追踪步骤状态。

**目标**：为跨 Git worktree 共享测试库与浏览器的测试和验证入口增加可重入 `flock` 排队锁，防止多 worktree 并行跑用例时因资源挤兑超时失败，同时保持 `check`、`test:unit` 与 `build` 无锁并发。

**架构**：新增独立可重入锁包装脚本 `scripts/with-test-lock.sh`，基于 `flock` 锁住同一仓库所有 worktree 共享的 `<git-common-dir>/test-runtime.lock` 并通过 `TEAM_KANBAN_TEST_LOCK_HELD=1` 支持嵌套重入。随后将该脚本接入 `package.json` 的数据库/E2E 命令及 `scripts/verify.sh` 的数据库启动与集成/E2E 阶段，保持 `compose.dev.yaml`、`tests/support/setup-db.ts` 与既有测试零改动。

**技术栈**：Bash、`util-linux` `flock`、Git worktree（`git rev-parse --git-common-dir`）、Node.js 24、Vitest。

**对应设计文档**：[2026-12-17-worktree-test-lock-design.md](../specs/2026-12-17-worktree-test-lock-design.md)

## 全局约束

- Node.js 24 LTS（`engines.node: 24.x`），所有文档与提示文案使用中文。
- 严禁修改 `compose.dev.yaml`、`tests/support/setup-db.ts`、`vitest.config.ts`、`playwright.config.ts` 及 `tests/arch/ratchet-baseline.json`。
- `package.json` 的 `build` 脚本不得依赖 `scripts/` 文件（架构守卫要求 Dockerfile build 阶段仅拷贝 `src/`）。
- 遵循 `scripts/check-pr-commits.ts` 卫生规则：按独立职责提交，不产生自我修复或临时提交。

## 审查关注点

- **带空格参数透传**：如 `npm run test:integration -- tests/integration/a.test.ts -t "foo bar"`，包装脚本不得拆词或丢失退出码（任务 1 测试覆盖）。
- **无子命令调用**：直接执行 `bash scripts/with-test-lock.sh` 应以退出码 `2` 报中文用法错误，不阻塞或空跑（任务 1 测试覆盖）。
- **主仓库相对 `.git` 与联动 worktree 绝对 `.git` 解析一致**：主仓 `git rev-parse --git-common-dir` 返回相对路径 `.git`，必须规范化为绝对路径，确保与 linked worktree 锁住同一文件（任务 1 测试覆盖）。
- **缺少 `flock` 命令的降级**：受限环境无 `flock` 时，向 `stderr` 输出一次性警告并正常执行命令且透传退出码，不阻断测试（任务 1 测试覆盖）。
- **取消信号与强杀释放**：收到 `SIGINT`/`SIGTERM` 时转发给整个子进程组并持续持锁直到子进程与孙进程完成清理；包装进程被 `SIGKILL` 强杀时，因锁 FD 已在子进程侧关闭，内核立即释放锁且无残留死锁（任务 1 测试覆盖）。

---

### 任务 1：实现跨 Worktree 可重入排队锁脚本 `scripts/with-test-lock.sh`

**涉及文件**：

- 新增：`scripts/with-test-lock.sh`
- 测试：`tests/unit/with-test-lock.test.ts`

**接口约定**：

- 依赖：无（仅依赖 POSIX/Bash、`git` 与可选 `flock`）。
- 产出：
  - 可执行脚本 `bash scripts/with-test-lock.sh <command> [args...]`
  - 环境变量约定：
    - `TEAM_KANBAN_TEST_LOCK_HELD=1`：嵌套调用检测到该值时直接 `exec "$@"` 不重复加锁。
    - `TEAM_KANBAN_TEST_LOCK_FILE`：可选覆盖锁文件路径（默认 `<resolved-git-common-dir>/test-runtime.lock`，非 Git 目录回退 `/tmp/team-kanban-test-runtime.lock`）。
    - `TEAM_KANBAN_TEST_LOCK_LABEL`：可选单行命令展示标签（默认自动折叠并截断命令参数为单行）。
  - 同目录伴随元信息文件 `<lock-file>.holder`，记录占锁者 `pid`、`worktree`、`started`、`cmd`，仅用于等待方提示，进程退出前校验归属后自动清理。

- [ ] **步骤 1：编写失败的单元测试 `tests/unit/with-test-lock.test.ts`**

在 `tests/unit/with-test-lock.test.ts` 编写 10 个用例覆盖全部行为与审查关注点（宿主无 `flock` 时自动校验降级分支）：

- `rejects_missing_command_with_usage_error`：无参数调用返回退出码 `2`，`stderr` 含 `用法`。
- `preserves_arguments_with_spaces_and_exit_code`：透传带空格参数并原样返回子进程退出码 `7`。
- `serializes_concurrent_processes_and_prints_holder_hint`：使用临时 `TEAM_KANBAN_TEST_LOCK_FILE`，并发启动两个子进程并记录事件时间戳，断言第一个进程结束后第二个进程才开始，且第二个进程 `stderr` 包含等待提示及第一个进程的工作目录或 PID。
- `allows_reentrant_nested_invocation_without_deadlock`：在外层持锁命令内再次调用 `bash scripts/with-test-lock.sh`，断言内层立即完成且观测到 `TEAM_KANBAN_TEST_LOCK_HELD=1`。
- `releases_lock_immediately_after_sigkill`：启动持锁子进程后强杀包装进程，断言等待中的第二个进程在短时间内自动获取锁并退出 `0`。
- `shares_lock_across_git_main_repo_and_linked_worktree`：在临时目录 `git init` 并 `git worktree add` 创建联动 worktree，不设 `TEAM_KANBAN_TEST_LOCK_FILE`，同时在主仓与 linked worktree 启动持锁进程，断言两者严格串行且锁文件位于主仓 `.git/test-runtime.lock`。
- `falls_back_with_warning_when_flock_is_missing`：构造不含 `flock` 的临时 `PATH`，断言 `stderr` 输出未找到 `flock` 的中文警告、命令照常执行并透传退出码 `0`。
- `holds_lock_until_child_finishes_graceful_teardown_on_sigterm`：持锁子进程捕获 `SIGTERM` 延迟清理，断言等待方必须等清理结束后才拿锁。
- `holds_lock_until_grandchild_workers_finish_teardown_behind_shell_on_sigterm`：多语句 `bash -c` 包裹延迟清理的工作进程，收到 `SIGTERM` 时断言包装脚本等整个子进程组退出后再释放锁。
- `formats_multiline_command_as_single_line_holder_hint`：传入多行命令时，等待方收到的占锁提示保持为单行。

- [ ] **步骤 2：运行单测确认失败**

执行：`npm run test:unit -- tests/unit/with-test-lock.test.ts`
预期：失败（`scripts/with-test-lock.sh` 尚不存在）

- [ ] **步骤 3：实现 `scripts/with-test-lock.sh` 并赋予可执行权限**

在 `scripts/with-test-lock.sh` 实现：

1. 参数校验：`$# -eq 0` 时打印中文用法到 `stderr` 并 `exit 2`。
2. 重入短路：`[[ "${TEAM_KANBAN_TEST_LOCK_HELD:-0}" == "1" ]]` 时直接 `exec "$@"`。
3. `flock` 探测：`command -v flock` 不存在时向 `stderr` 打印中文警告并直接 `exec "$@"`。
4. 锁路径解析：优先 `TEAM_KANBAN_TEST_LOCK_FILE`；否则通过 `git rev-parse --git-common-dir` 并用 `(cd "$common_dir" && pwd -P)` 规范化为绝对路径得到 `<common_dir>/test-runtime.lock`；非 Git 环境回退 `/tmp/team-kanban-test-runtime.lock`；确保父目录存在。
5. 加锁与生命周期管理：
   - 打开专用文件描述符 `exec {lock_fd}>>"$lock_file"`，先用 `flock -n "$lock_fd"` 探测，若已被占用则读取 `<lock-file>.holder` 打印等待提示后再阻塞执行 `flock "$lock_fd"`；
   - 以临时文件原子替换写入单行元信息到 `<lock-file>.holder`，退出时仅清理归属自身 PID 的元信息文件；
   - 开启 `set -m` 让子命令在独立进程组中运行并在子进程侧关闭 `$lock_fd`（`eval "exec ${lock_fd}>&-"`），父进程捕获 `INT`/`TERM` 后转发给整个子进程组，待直接子进程与整个子进程组全部退出后再释放锁并透传退出码。
6. 执行 `chmod +x scripts/with-test-lock.sh`。

- [ ] **步骤 4：运行单测与语法检查确认通过**

执行：`bash -n scripts/with-test-lock.sh && npm run test:unit -- tests/unit/with-test-lock.test.ts`
预期：全部通过（10/10）

- [ ] **步骤 5：提交任务 1**

```bash
git add scripts/with-test-lock.sh tests/unit/with-test-lock.test.ts
git commit -m "chore(test-lock): add reentrant cross-worktree flock wrapper"
```

---

### 任务 2：将排队锁接入 `package.json` 与 `scripts/verify.sh`

**涉及文件**：

- 修改：`package.json:20,30-34`
- 修改：`scripts/verify.sh:91-135`
- 测试：`tests/unit/verify-lock-wiring.test.ts`

**接口约定**：

- 依赖：任务 1 产出的 `bash scripts/with-test-lock.sh <command> [args...]` 及 `TEAM_KANBAN_TEST_LOCK_HELD=1` 重入契约。
- 产出：
  - `package.json` 中以下脚本统一经 `bash scripts/with-test-lock.sh` 包装：
    - `check:perf`：`bash scripts/with-test-lock.sh tsx scripts/check-perf-budget.ts`
    - `test:integration`：`bash scripts/with-test-lock.sh vitest run --project integration`
    - `test:e2e`：`bash scripts/with-test-lock.sh playwright test`
    - `verify:evidence`：`bash scripts/with-test-lock.sh tsx scripts/verify-evidence.ts`
  - `package.json` 中 `check`、`test:unit`、`build` 保持无锁（且 `build` 不引用 `scripts/`）。
  - `scripts/verify.sh` 先无锁执行 `npm run check`（及非 `--skip-build` 时的 `npm run build`），再通过单次 `TEAM_KANBAN_TEST_LOCK_LABEL="npm run verify" bash scripts/with-test-lock.sh` 持锁执行 `docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test`、`test:integration` 与 `test:e2e`，最后写入当前 worktree 的 `verify-pass-tree`。

- [ ] **步骤 1：编写失败的接入校验单测 `tests/unit/verify-lock-wiring.test.ts`**

编写 3 个用例：

- `wraps_db_and_e2e_package_scripts_while_leaving_check_unit_and_build_unlocked`：读取 `package.json`，断言 `test:integration`、`test:e2e`、`verify:evidence`、`check:perf` 均以 `bash scripts/with-test-lock.sh ` 开头且保留原执行命令；断言 `check`、`test:unit`、`build` 不包含 `with-test-lock.sh`。
- `verify_sh_runs_check_and_build_before_acquiring_lock_for_db_and_tests`：读取 `scripts/verify.sh`，断言 `npm run check` 与 `npm run build` 出现在 `bash scripts/with-test-lock.sh` 之前，而 `postgres-test` 启动、`npm run test:integration`、`npm run test:e2e` 均出现在 `bash scripts/with-test-lock.sh` 持锁块内。
- `verify_sh_passes_syntax_check_and_help`：执行 `bash -n scripts/verify.sh` 与 `bash scripts/verify.sh --help`，断言均以 `0` 退出且输出包含 `--skip-build`。

- [ ] **步骤 2：运行单测确认失败**

执行：`npm run test:unit -- tests/unit/verify-lock-wiring.test.ts`
预期：失败（`package.json` 与 `scripts/verify.sh` 尚未接入 `with-test-lock.sh`）

- [ ] **步骤 3：更新 `package.json` 与 `scripts/verify.sh`**

1. 修改 `package.json`：仅更新 `check:perf`、`test:integration`、`test:e2e`、`verify:evidence` 4 条脚本前缀为 `bash scripts/with-test-lock.sh `，不动 `check`、`test:unit`、`build` 及其他脚本。
2. 修改 `scripts/verify.sh`：
   - 保留 Node 24 探测、`.next/dev/lock` 冲突检测、`.env.example` 加载；
   - 在加锁前执行 `npm run check`（`skip_build -eq 0` 时紧接执行 `npm run build`）；
   - 通过 `TEAM_KANBAN_TEST_LOCK_LABEL="npm run verify" bash scripts/with-test-lock.sh bash -euo pipefail -c '...' _ "$skip_build"` 单次持锁执行 `docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test`、`test:integration`（prod/default）与 `test:e2e`（prod/default）；
   - 锁释放后，若 `skip_build -eq 0` 写入 `git rev-parse --git-path verify-pass-tree` 印章。

- [ ] **步骤 4：运行单测与全量 `npm run check` 验证**

执行：`npm run test:unit -- tests/unit/verify-lock-wiring.test.ts && npm run check`
预期：全部通过（`format:check`、`lint`、`typecheck`、`test:unit` 全绿，包含架构守卫 `architecture-guards.test.ts`）

- [ ] **步骤 5：提交任务 2 与设计/计划文档**

```bash
git add package.json scripts/verify.sh tests/unit/verify-lock-wiring.test.ts docs/superpowers/specs/2026-12-17-worktree-test-lock-design.md docs/superpowers/plans/2026-12-17-worktree-test-lock.md
git commit -m "chore(verify): serialize cross-worktree db and e2e test runs"
```
