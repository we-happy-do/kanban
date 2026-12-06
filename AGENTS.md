# AGENTS.md

## 构建、校验、格式化与 CI 门禁

- 构建：`npm run build`（`output: 'standalone'`）
- Lint：`npm run lint`（ESLint + `eslint-config-next`，保留现有 Next.js/TS 规则）
- 类型检查：`npm run typecheck`（执行 `next typegen && tsc --noEmit`，勿裸跑 `tsc`）
- 数据库迁移：`npm run db:migrate`（用 `DATABASE_URL` 执行 `db/migrations/*.sql`）
- 格式化（Prettier + `eslint-config-prettier`）：`npm run format` / `npm run format:check`
- CI 与门禁：
  - GitHub Actions（`.github/workflows/ci.yml`）：PR/Push 执行 `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`
  - 本地 Git Hook（Husky + `lint-staged`）：`npm ci` 安装 hook，提交前用 Prettier 格式化暂存的受支持文件，并用 ESLint 检查暂存的 JavaScript 和 TypeScript 文件。
  - 部署/备份/鉴权改动专项演练：`tests/ops/restore-credentials.sh kanban-restore-test-source-<id> kanban-restore-test-target-<id>`

## 测试命令（单文件 / 单用例）

集成与 E2E 前须用 `docker compose -f compose.dev.yaml up -d --wait postgres-test` 启动测试库并等待健康检查通过，再用 `set -a; . ./.env.example; set +a` 加载环境。

- 单元测试（无 DB 依赖）：
  - 单文件：`npm run test:unit -- tests/unit/<file>.test.ts`
  - 单用例：`npm run test:unit -- tests/unit/<file>.test.ts -t "<name>"`
- 集成测试（串行，连 `kanban_test`）：
  - 单文件：`npm run test:integration -- tests/integration/<file>.test.ts`
  - 单用例：`npm run test:integration -- tests/integration/<file>.test.ts -t "<name>"`
- E2E 测试（Chromium，`workers: 1`，每用例自启 `next dev`）：
  - 单文件：`npm run test:e2e -- tests/e2e/<file>.spec.ts`
  - 单用例：`npm run test:e2e -- tests/e2e/<file>.spec.ts -g "<name>"`

## 非显性环境依赖与运行陷阱

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`，`setup.fish` 强校验 `v24.`）；E2E 需先执行 `npx playwright install chromium`。
- `tests/support/setup-db.ts` 强校验 `TEST_DATABASE_URL` 仅能指向本地 `127.0.0.1:55433/kanban_test`（`kanban_test` 角色），每次测试 `DROP SCHEMA public CASCADE` 并持 advisory lock `821445`；禁止指向业务库或并发运行集成/E2E。
- E2E 内部启动 `next dev` 共享 `.next/dev` 锁；运行 E2E 前须停止本地 `npm run dev`。
- `APP_BASE_URL` 须为纯 origin；非 `development`/`test` 或非环回地址强制要求 `https://`（决定 `Secure` Cookie 与来源链接）。
- `npm run admin:bootstrap` / `admin:reset-password` 拒绝 TTY，密码仅通过 stdin 重定向传入，勿放命令行参数。

## 语言、生成产物与红线

- 语言约定：UI 文案（`lang="zh-CN"`）、文档与规范统一使用中文。
- 禁止手改或提交：`.next*/`、`next-env.d.ts`、`*.tsbuildinfo`、`playwright-report/`、`test-results/`、`.env`（仅 `.env.example` 入库）。
- `db/migrations/` 已提交 SQL 只增不改（按序号递增，如 `006_*.sql`），生产升级不靠回滚表结构。
- 样式与 UI 底座边界：采用 **Tailwind CSS v4**（`@tailwindcss/postcss`）与 **`shadcn/ui`（`@base-ui/react` 底座，组件源码归属 `src/components/ui/`）**，严格沿用 `--ws-*` 浅色视觉令牌为唯一色板来源；**禁止引入带预设视觉体系的通用组件库**（如 Ant Design、MUI、Chakra UI、Arco、Semi）或运行时 CSS-in-JS 库。
- 新旧样式红线：既有 10 个 `src/ui/**/*.css` 文件统一在 `src/app/globals.css` 以 `@layer legacy` 导入，**禁止在组件/页面 TSX 中新增或保留零散全局 CSS 导入**；新页面与重构组件优先使用 Tailwind v4 工具类与 `src/components/ui/` 原语，禁止新增百行内联 `CSSProperties` 样式对象。
- 允许的原子工具包：图标 `lucide-react`、轻提示 `sonner`、拖拽 `@dnd-kit/{core,sortable,utilities}`、图表 `echarts/core + SVGRenderer`、日历/日期 `react-day-picker` + `date-fns`、URL 状态 `nuqs`、安全 Markdown `react-markdown` + `remark-gfm`、离线字体 `@fontsource-variable/inter`、无障碍测试 `@axe-core/playwright`（devDep）。
- 领域与安全红线：`statuses.category` 仅允许 `unstarted | started | completed`；受保护写操作须经 `requireBusinessActor` + `requireSameOrigin()` 并在事务内加锁；禁止移除/停用工作区或项目最后一位有效管理员；`/api/v1/*` 与 `/api/mcp` 保持只读兼容且禁返邮箱、登录名、任务描述与凭据。

## 关键文档索引

- `docs/superpowers/specs/2026-11-30-team-project-management-p0-design.md`：P0 核心领域规则、权限边界、统计与变更审计口径。
- `docs/superpowers/specs/2026-11-30-p1-project-workspace-style-design.md`：P1 项目工作台双行页头、工具栏与表格/看板交互规范。
- `docs/superpowers/specs/2026-12-03-p2-app-pages-style-design.md`：P2 全站页面壳层与 `--ws-*` 浅色视觉令牌规范。
- `docs/api/openapi.yaml`：`/api/v1/*` 只读 JSON API 契约与返回字段白名单。
- `docs/ai-integration.md`：项目只读令牌与 `/api/mcp`（Streamable HTTP，仅 POST、无 SSE）接入约束。
- `docs/deployment.md`：单机 Docker Compose + Caddy HTTPS 部署、升级与备份恢复演练规程。
