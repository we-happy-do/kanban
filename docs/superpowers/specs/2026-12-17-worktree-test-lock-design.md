# 多 Worktree 测试验证跨仓库排队锁设计

## 意图与背景

多个 Git worktree 并行开发并执行集成测试、E2E、视觉证据采集或 `npm run verify` 时，会共享同一个测试库容器（`compose.dev.yaml` 的 `postgres-test` / `127.0.0.1:55433/kanban_test`）及库级锁 `pg_advisory_lock(821445)`。后进入的 worktree 会在用例内部长时间等锁并触发 Vitest（60s）或 Playwright（90s）超时失败，或被并发 `docker compose up` 打断连接。

本改动通过极简的跨 worktree 排他排队锁，确保多 worktree 并行运行验证与测试时自动排队通过，不因资源挤兑失败。

## 目标、非目标与红线

- **目标**：多 worktree 同时执行 `npm run verify`、`npm run test:integration`、`npm run test:e2e`、`npm run verify:evidence`、`npm run check:perf` 时互不踩踏、不假超时；静态检查、单元测试与 `npm run build` 保持无锁并行。
- **非目标**：不实现多测试库容器并行调度，不改变 `postgres-test` 端口/库名/角色约定，不修改 `npm run cli` 通用命令行为。
- **红线**：不修改 `tests/support/setup-db.ts` 隔离守卫，不放宽 Vitest/Playwright 超时或 `tests/arch/ratchet-baseline.json` 基线，不引入进程异常退出后残留死锁的机制。

## 方案取舍

| 方案                                           | 权衡                                                                                                                                    | 结论                       |
| :--------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :------------------------- |
| **外层可重入 `flock` 排队锁（仅锁 DB + E2E）** | 约 40 行脚本改动，零改动测试与 DB 隔离守卫；`check` 与 `build` 仍并行，仅在碰 `postgres-test`/Chromium 时串行排队                       | **采用**                   |
| **外层 `flock` 连 `build` 一起锁**             | 进一步压低宿主机内存峰值，但多 worktree 排队耗时多出一次完整 `next build`                                                               | 不采用（当前优先并行吞吐） |
| **按 Worktree 启临时 PG 容器 + 随机端口**      | 需联动改造 `scripts/cli/db.ts` 及显式断言 `55433` 的 `tests/integration/cli.test.ts`，还需另建并发槽位防 CPU/内存过载，超出最小改动范围 | 不采用                     |

## 设计要点

1. **新增 `scripts/with-test-lock.sh`**
   - **可重入**：检测到 `TEAM_KANBAN_TEST_LOCK_HELD=1` 时直接 `exec "$@"`，确保 `verify.sh` 或 `verify:evidence` 调用内层 `npm run test:integration` / `test:e2e` 不会自死锁。
   - **共享锁路径**：默认解析 `git rev-parse --git-common-dir` 的规范绝对路径，使用 `<common-dir>/test-runtime.lock`（同一仓库所有 worktree 共享）；支持环境变量 `TEAM_KANBAN_TEST_LOCK_FILE` 覆盖以便单元测试隔离验证；非 Git 环境回退 `/tmp/team-kanban-test-runtime.lock`。
   - **防句柄泄漏与自动释放**：使用 `flock -o`（`--close`）在执行子命令前关闭子进程侧锁 FD，父进程 `flock` 持有锁直至命令结束或进程被杀，由内核自动释放。若当前系统无 `flock` 命令，打印一次性警告并直接执行命令以保证兼容性。
   - **等待提示**：加锁前以非阻塞探测 `flock -n` 判断是否已被占用，若被占用则读取同目录 `.holder` 记录向 `stderr` 打印占锁 worktree 路径与 PID 后进入阻塞等待；持锁期间写入自身 PID、worktree 路径、命令与启动时间并在退出时清理。
2. **接入 `package.json`**
   - 用 `bash scripts/with-test-lock.sh` 包装 `test:integration`、`test:e2e`、`verify:evidence`、`check:perf`；保留 `npm run <script> -- <args>` 参数透传语义。
   - `check`、`test:unit`、`build` 等不碰共享测试库的命令保持无锁。
3. **调整 `scripts/verify.sh` 阶段顺序与持锁边界**
   - 先无锁执行 `npm run check` 与 `npm run build`（`--skip-build` 时仅执行 `npm run check`）。
   - 随后通过 `bash scripts/with-test-lock.sh` 单次持锁执行 `docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test`、集成测试与端到端测试，防止不同 worktree 在集成与 E2E 之间互相插队切库或重建容器。
   - 验证通过后仍在各 worktree 独立路径（`git rev-parse --git-path verify-pass-tree`）写入验证印章。
4. **单元测试覆盖**
   - 新增 `tests/unit/with-test-lock.test.ts`，在临时锁文件下验证：两个并发进程严格串行、等待方输出占锁提示、嵌套调用（`TEAM_KANBAN_TEST_LOCK_HELD=1`）不死锁、子进程退出码原样透传、异常终止后锁立即释放。

## 留待实现阶段确认的细节

- CI（GitHub Actions `ubuntu-24.04`）下每任务独立 VM，`flock` 零竞争直接通过，确保 `npm run test:integration -- --shard=1/2` 等透传参数与现状完全一致。
- 涉及文件变更量小，最终按单次逻辑提交整理，并通过 `npm run check` 与多进程并发实测验收。
