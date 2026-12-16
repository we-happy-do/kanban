# TraceBoard 本地管理员 CLI（`npm run tb`）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建面向 OpenCode 等本机 AI Agent 的本地管理员业务 CLI（`npm run tb`），复用 `src/server/` 实现表格全量增删改查、JSON/CSV 单事务批量导入导出、项目设置全部 8 板块管理及配套 `SKILL.md`。

**Architecture:** 保留现有 `npm run cli` 负责服务/数据库/TUI 运维，在 `scripts/tb.ts` 与 `scripts/tb/*` 下新增按资源拆分的模块化业务 CLI，仅在 `src/server/db.ts`（导出 `closeDb()`）与 `src/server/work-items/commands.ts`（抽出 `createItemInTx` / `editItemInTx`）做极小增量改造。所有业务写入经由 `Actor` 复用 `src/server/` 事务、权限与校验，支持 `--json`、`--dry-run` 与人类可读名解析。

**Tech Stack:** TypeScript (ESM, Node 24), `tsx`, `pg` (经 `src/server/`), `zod`, Vitest (unit & integration against `kanban_test`), 零新增第三方依赖。

**Spec:** `docs/superpowers/specs/2026-12-16-local-admin-cli-design.md`

## Global Constraints

- Node 24 (`engines.node: 24.x`)，零新增第三方运行时依赖（不引入 `xlsx`/`commander`/`yargs` 等）。
- 6 层单向架构与 `tests/unit/architecture-guards.test.ts` 全部通过；单文件保持精简（< 500 行）。
- 严禁绕过 `src/server/` 手写业务写 SQL（仅 `runtime.ts` 启动时允许只读查询 `accounts` 解析 `Actor`）。
- `--target test` 永远优先于 `DATABASE_URL` 并强校验 `127.0.0.1:55433/kanban_test` 白名单；默认业务库模式优先 `DATABASE_URL` → `.env` → `.env.example`。
- 统一 JSON 输出契约：成功 `{ ok: true, command, dryRun, data }`（退出码 `0`）；失败 `{ ok: false, error: { code, message, details? } }`（退出码 `1`）。
- 禁止对重名状态/迭代/成员/自定义字段做静默猜测，重名必须抛出 `AMBIGUOUS` 错误并列出候选 ID。
- 不涉及前端 UI/样式改动，无需双视口截图；集成测试在 `kanban_test` 上串行运行。

## Review Focus

1. **`--target test` 隔离防穿透**：当 Shell 已导出指向业务库的 `DATABASE_URL` 时，传入 `--target test` 仍必须强制连接 `kanban_test` 并在非法 `TEST_DATABASE_URL` 时报错拒绝，绝不能误写业务库。（由 Task 1 单元测试锁定）
2. **CSV 导出回灌对称性**：带 UTF-8 BOM、多行引号描述、逗号以及防公式注入前导单引号（如 `'=SUM(A1)`、`'+123`）的 CSV 导出文件重新导入时，必须准确还原原值且不误伤普通单引号文本（如 `'hello'`）。（由 Task 4 单元测试锁定）
3. **批量导入单事务真实回滚**：当批量导入第 1 行合法、第 2 行在服务端触发领域规则失败（如严格工作流流转拦截或父任务工时冲突）时，默认原子模式必须整体回滚，第 1 行不得落库。（由 Task 4 集成测试锁定）
4. **父子引用环与未知 `parentRef` 拦截**：同一批导入中存在 `A -> B -> A` 环或引用不存在的 `parentRef` 时，预检阶段必须报错且零写入。（由 Task 4 单元测试与集成测试锁定）
5. **非成员项目的工作区管理员接管与安全底线**：默认工作区管理员 `admin` 对非成员项目调用 `tb settings members supplement-admin` 后即可管理该项目设置；同时停用账号无法作为 `--as` 执行，且无法移除最后一位项目管理员。（由 Task 5 集成测试锁定）

---

### Task 1: 服务端最小基座（`closeDb` + `*InTx`）与 CLI 运行时核心

**Files:**

- Modify: `src/server/db.ts:35-55`
- Modify: `src/server/work-items/commands.ts:128-279`
- Create: `scripts/tb/types.ts`
- Create: `scripts/tb/runtime.ts`
- Create: `scripts/tb/resolve.ts`
- Test: `tests/unit/tb-runtime.test.ts`

**Interfaces:**

- Consumes: `src/server/db.ts`, `src/server/projects/access.ts`, `src/server/work-items/settings.ts`, `src/server/work-items/custom-fields.ts`
- Produces:
  - `src/server/db.ts`: `export async function closeDb(): Promise<void>`
  - `src/server/work-items/commands.ts`: `export async function createItemInTx(client: PoolClient, actor: Actor, projectId: Id, raw: CreateItemRaw): Promise<WorkItem>`, `export async function editItemInTx(client: PoolClient, actor: Actor, projectId: Id, id: Id, version: number, rawPatch: WorkItemEditPatch, options?: { enforceRequired?: boolean }): Promise<WorkItem>`
  - `scripts/tb/types.ts`: `TbErrorCode`, `TbError`, `TbRunContext`, `TbGlobalOptions`, `TbCommandResult`, `parseArgs(argv: string[])`
  - `scripts/tb/runtime.ts`: `resolveDatabaseUrl(target: 'dev' | 'test', options?: { repoRoot?: string; env?: Record<string, string | undefined> }): string`, `resolveActor(asLogin?: string, env?: Record<string, string | undefined>): Promise<Extract<Actor, { kind: 'user' }>>`, `readTextInput(source: string, stdinText: () => Promise<string>): Promise<string>`, `readJsonInput<T = unknown>(source: string, stdinText: () => Promise<string>): Promise<T>`
  - `scripts/tb/resolve.ts`: `resolveProjectRef(actor, ref)`, `resolveItemRef(actor, projectId, ref)`, `resolveScopeRef(actor, projectId, ref)`, `resolveStatusRef(actor, projectId, ref, opts?)`, `resolveAssigneeRef(actor, projectId, ref)`, `resolveMemberOrAccountRef(actor, projectId, ref)`, `resolveCustomFieldRef(actor, projectId, ref)`, `resolveCustomFieldPatch(defs, rawFields)`

- [ ] **Step 1: Write failing unit tests for DB target resolution, arg parsing, and disambiguation**

Create `tests/unit/tb-runtime.test.ts` testing:

1. `resolveDatabaseUrl('test', { env: { DATABASE_URL: 'postgresql://prod:pw@10.0.0.5:5432/prod', TEST_DATABASE_URL: 'postgresql://kanban_test:kanban_test@127.0.0.1:55433/kanban_test' } })` returns the `kanban_test` URL (never `DATABASE_URL`).
2. `resolveDatabaseUrl('test', { env: { TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1:55432/kanban_dev' } })` throws `TbError` with code `'INVALID_INPUT'`.
3. `resolveDatabaseUrl('dev', { repoRoot: tmpDirWithDotEnv, env: {} })` reads `DATABASE_URL` from `.env` even when host/db is custom (e.g. `postgresql://team:secret@db.lan:5432/traceboard`).
4. `parseArgs(['items', 'list', '--project', 'PROJ', '--json', '--dry-run', '--limit=20'])` parses positionals and flags cleanly.
5. `resolveFromCandidates` throws `TbError('AMBIGUOUS', ..., { candidates })` when two entries share the same name.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/tb-runtime.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `closeDb()`, `createItemInTx()` / `editItemInTx()`, and `scripts/tb/{types,runtime,resolve}.ts`**

- `src/server/db.ts`: export `closeDb()` calling `await pool.end()` and resetting `pool = undefined`.
- `src/server/work-items/commands.ts`: extract the transaction body of `createItem` and `editItem` into `createItemInTx` and `editItemInTx`, having `createItem` and `editItem` delegate to them inside `withProjectWriteTx` with zero behavior change.
- `scripts/tb/types.ts`: define `TbError` (mapping `DomainError` codes to `TbErrorCode`), `TbRunContext`, and lightweight `parseArgs` supporting `--flag value`, `--flag=value`, boolean flags, and repeatable flags.
- `scripts/tb/runtime.ts`: implement `.env` parser + `resolveDatabaseUrl` + `resolveActor` (priority: `--as` → `TB_ACTOR` → active `admin` → sole active workspace admin) + `readTextInput`/`readJsonInput`.
- `scripts/tb/resolve.ts`: implement human-readable reference resolvers for project (`id` or case-insensitive `code`), work item (`id`, `CODE-N`, or `N`), scope (`backlog`, iteration `id`, or exact iteration `name`), status (`id`, Chinese name, or localized English alias), assignee (`none`/`unassigned`/`""` → `null`, `id`, `login`, or `name`), and custom fields (`id`, `name`, plus option label/id resolution for select/multi_select/user fields).

- [ ] **Step 4: Run unit tests and architecture guards**

Run: `npm run test:unit -- tests/unit/tb-runtime.test.ts tests/unit/architecture-guards.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/db.ts src/server/work-items/commands.ts scripts/tb/types.ts scripts/tb/runtime.ts scripts/tb/resolve.ts tests/unit/tb-runtime.test.ts
git commit -m "feat(tb): add server tx helpers, closeDb, and CLI runtime/resolvers"
```

---

### Task 2: 主入口骨架（`scripts/tb.ts`）与账号/项目生命周期命令

**Files:**

- Create: `scripts/tb/cmd-accounts.ts`
- Create: `scripts/tb/cmd-projects.ts`
- Create: `scripts/tb.ts`
- Modify: `package.json:20-30`
- Test: `tests/integration/tb-projects.test.ts`

**Interfaces:**

- Consumes: Task 1 (`types.ts`, `runtime.ts`, `resolve.ts`, `closeDb`), `src/server/accounts/admin.ts`, `src/server/projects/{access,lifecycle,workspace-meta}.ts`
- Produces:
  - `scripts/tb.ts`: `export async function runTb(argv: string[], ctx?: TbRunContext): Promise<number>`
  - `package.json`: `"tb": "tsx scripts/tb.ts"`
  - Commands: `tb accounts list|create`, `tb projects list|get|create|update|set-admin|archive|unarchive|delete`

- [ ] **Step 1: Write failing integration test for `tb accounts` and `tb projects`**

Create `tests/integration/tb-projects.test.ts` calling `runTb([...], { stdout, stderr })` against `--target test`:

1. `accounts list --json` lists seeded accounts; `accounts create --login cli_member --name "CLI 成员" --json` creates account and returns initial password.
2. `projects create --code CLIT --name "CLI 项目" --json` creates project; `projects list --json` and `projects get --project CLIT --json` resolve by code.
3. `projects update --project CLIT --name "CLI 项目新名" --description "简介" --json` updates profile; passing `--code` is rejected as unknown/unsupported flag.
4. `projects create --code CLIT2 --name "克隆项目" --clone-from CLIT --json` clones configuration.
5. `projects archive --project CLIT2 --json` and `projects unarchive --project CLIT2 --json` toggle archived state.
6. `projects delete --project CLIT2 --dry-run --json` returns deletion summary without deleting; `projects delete --project CLIT2 --confirm-code CLIT2 --json` deletes it.

- [ ] **Step 2: Run integration test to verify it fails**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/tb-projects.test.ts`
Expected: FAIL (`scripts/tb.ts` not found).

- [ ] **Step 3: Implement `cmd-accounts.ts`, `cmd-projects.ts`, `scripts/tb.ts`, and `package.json` script**

- `scripts/tb/cmd-accounts.ts`: `list`, `create`.
- `scripts/tb/cmd-projects.ts`: `list`, `get`, `create` (with `--admin`, `--template`, `--clone-from`, `--clone-options`), `update` (name/description/color only), `set-admin`, `archive`, `unarchive`, `delete` (`--dry-run` / `--confirm-code`).
- `scripts/tb.ts`: route `<resource> <action>`, enforce `DATABASE_URL` assignment from `resolveDatabaseUrl`, format JSON / human output, catch `TbError` / `DomainError` into structured `{ ok: false, error }`, call `closeDb()` in `finally` when running as CLI entrypoint.
- `package.json`: add `"tb": "tsx scripts/tb.ts"`.

- [ ] **Step 4: Run integration test to verify it passes**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/tb-projects.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/tb.ts scripts/tb/cmd-accounts.ts scripts/tb/cmd-projects.ts package.json tests/integration/tb-projects.test.ts
git commit -m "feat(tb): add tb CLI entrypoint with accounts and projects commands"
```

---

### Task 3: 表格工作项、关联依赖与视图全量 CRUD（`cmd-items.ts`）

**Files:**

- Create: `scripts/tb/cmd-items.ts`
- Modify: `scripts/tb.ts`
- Test: `tests/integration/tb-items.test.ts`

**Interfaces:**

- Consumes: Task 1 & 2, `src/server/work-items/{commands,bulk-commands,detail,links}.ts`, `src/server/views/{queries,csv,preferences}.ts`
- Produces:
  - Commands: `tb items list|get|create|update|bulk-update|move|reparent|archive|restore|export`, `tb links list|create|delete`, `tb views list|save|delete`

- [ ] **Step 1: Write failing integration test for `tb items`, `tb links`, and `tb views`**

Create `tests/integration/tb-items.test.ts` verifying:

1. `items create` creates parent & child work items using readable `--status`, `--assignee`, `--parent CODE-1`, and `--fields '{"模块":"核心"}'` JSON.
2. `items list --project ... --scope backlog --search ... --json` returns hydrated rows with custom fields; `items get --item CODE-1 --json` returns full detail with children and links.
3. `items update --item CODE-1 --title "..." --priority high --assignee none --json` auto-fetches version and updates.
4. `items bulk-update --items CODE-1,CODE-2 --op '{"kind":"priority","priority":"urgent"}' --dry-run` previews, then without `--dry-run` updates both.
5. `items move`, `items reparent`, `items archive`, `items restore` all succeed and reflect in subsequent `items get`.
6. `links create --from CODE-1 --to CODE-2 --type blocks`, `links list`, `links delete` work end-to-end.
7. `views save`, `views list`, `views delete` work end-to-end.
8. `items export --format csv` produces valid CSV matching `exportTableCsv` headers; `--format json` produces JSON array.

- [ ] **Step 2: Run integration test to verify it fails**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/tb-items.test.ts`
Expected: FAIL (unimplemented resource `items`/`links`/`views`).

- [ ] **Step 3: Implement `scripts/tb/cmd-items.ts` and register in `scripts/tb.ts`**

- Implement `runItemsCommand`, `runLinksCommand`, `runViewsCommand`.
- Support `--input <path|->` for `items create`, `items update`, `items bulk-update` (`--op`), and `views save`.
- Resolve readable names inside `bulk-update` operations (e.g. `status` name → `statusId`, `assignee` login/name → `assigneeId`, `field` name → `fieldId`).
- Wire `items`, `links`, `views` in `scripts/tb.ts`.

- [ ] **Step 4: Run integration test to verify it passes**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/tb-items.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/tb/cmd-items.ts scripts/tb.ts tests/integration/tb-items.test.ts
git commit -m "feat(tb): add full table items, links, views CRUD and export commands"
```

---

### Task 4: 零依赖 CSV 解析器与单事务原子批量导入（`tb items import`）

**Files:**

- Create: `scripts/tb/csv.ts`
- Create: `scripts/tb/import-items.ts`
- Modify: `scripts/tb/cmd-items.ts`
- Test: `tests/unit/tb-import.test.ts`
- Test: `tests/integration/tb-import.test.ts`

**Interfaces:**

- Consumes: Task 1 (`createItemInTx`, `editItemInTx`, `resolve.ts`), `src/server/work-items/commands.ts` (`moveItemsInTx`), `src/server/projects/access.ts` (`withProjectWriteTx`)
- Produces:
  - `scripts/tb/csv.ts`: `parseCsv(text: string): Record<string, string>[]`, `stripFormulaGuard(value: string): string`
  - `scripts/tb/import-items.ts`: `planImportOrder(rows)`, `runItemsImport(actor, projectId, options)`
  - Command: `tb items import --project <p> [--scope <backlog|iter>] --file <path|-> [--format auto|json|csv] [--mode upsert|create-only|update-only] [--dry-run] [--continue-on-error]`

- [ ] **Step 1: Write failing unit tests for CSV parsing and import topology/cycle detection**

Create `tests/unit/tb-import.test.ts`:

1. `parseCsv` handles UTF-8 BOM, quoted commas, embedded newlines, escaped `""`, and strips leading `'` only when followed by formula triggers (`=`, `+`, `-`, `@`, `＝`, `＋`, `－`, `＠`) while preserving `'hello'`.
2. `planImportOrder` orders parent `ref` before child `parentRef` regardless of input row order.
3. `planImportOrder` rejects cycles (`a -> b -> a`) and unknown `parentRef` with structured row errors.

- [ ] **Step 2: Write failing integration tests for `tb items import`**

Create `tests/integration/tb-import.test.ts`:

1. JSON import with `ref` + `parentRef` (child listed before parent) in `--dry-run` returns `{ total: 2, toCreate: 2, toUpdate: 0, errors: [] }` and writes 0 rows; real run creates parent then child with linked `parentId`.
2. CSV round-trip: export project table via `items export --format csv` (including formula-like title `=SUM(A1)` and custom field), modify a row and add a new row, re-import via `items import --mode upsert` → updates existing item by `CODE-N` and creates new item with exact uncorrupted title `=SUM(A1)`.
3. **Atomicity rollback**: configure strict workflow transitions on project, import 2 rows where row 1 is valid and row 2 violates workflow transition → command exits `1` and row 1 is rolled back (zero rows created/modified).
4. `--continue-on-error` mode commits valid row 1 and reports failed row 2 in `failed` array.

- [ ] **Step 3: Run unit & integration tests to verify they fail**

Run: `set -a && . ./.env.example && set +a && npm run test:unit -- tests/unit/tb-import.test.ts && npm run test:integration -- tests/integration/tb-import.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement `scripts/tb/csv.ts`, `scripts/tb/import-items.ts`, and wire `import` in `cmd-items.ts`**

- `scripts/tb/csv.ts`: pure RFC 4180 parser + Chinese/English header alias map matching `src/server/views/csv.ts` + custom field header pass-through.
- `scripts/tb/import-items.ts`:
  - Stage 1 (preflight, zero writes): normalize JSON/CSV rows, resolve readable names, validate required fields and modes (`upsert` / `create-only` / `update-only`), topological sort `ref`/`parentRef` with cycle detection.
  - Stage 2 (execution): default mode runs inside a single `withProjectWriteTx(actor, projectId, 'write', ...)` calling `createItemInTx` / `editItemInTx` / `moveItemsInTx`; `--continue-on-error` runs row-by-row with independent transactions.

- [ ] **Step 5: Run unit & integration tests to verify they pass**

Run: `set -a && . ./.env.example && set +a && npm run test:unit -- tests/unit/tb-import.test.ts && npm run test:integration -- tests/integration/tb-import.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add scripts/tb/csv.ts scripts/tb/import-items.ts scripts/tb/cmd-items.ts tests/unit/tb-import.test.ts tests/integration/tb-import.test.ts
git commit -m "feat(tb): add zero-dep CSV parser and atomic transactional items import"
```

---

### Task 5: 项目设置全量 8 板块命令（`cmd-settings-core.ts` & `cmd-settings-advanced.ts`）

**Files:**

- Create: `scripts/tb/cmd-settings-core.ts`
- Create: `scripts/tb/cmd-settings-advanced.ts`
- Modify: `scripts/tb.ts`
- Test: `tests/integration/tb-settings.test.ts`

**Interfaces:**

- Consumes: Task 1 & 2, `src/server/projects/{workspace-meta,item-templates}.ts`, `src/server/work-items/{settings,rollover,workflows,templates,custom-fields}.ts`, `src/server/accounts/admin.ts`, `src/server/integrations/tokens.ts`
- Produces:
  - `tb settings show`
  - `tb settings iterations list|save|archive|unarchive|rollover`
  - `tb settings statuses list|save|enable|disable|set-default|reorder`
  - `tb settings members list|add|set-role|remove|supplement-admin`
  - `tb settings workflow show|set-default|save-rules` & `tb settings workflow templates list|create|update|delete|apply`
  - `tb settings fields list|save|reorder|set-required-builtins`
  - `tb settings templates list|set`
  - `tb settings tokens list|create|revoke`

- [ ] **Step 1: Write failing integration test covering all 8 settings sections and guardrails**

Create `tests/integration/tb-settings.test.ts` verifying:

1. `settings show --project <p> --json` returns full snapshot (project, iterations, statuses, members, workflow, customFields, itemTemplates, workflowTemplates, tokens).
2. `iterations`: `save` (create & update), `archive`/`unarchive`, `rollover --dry-run` preview and real rollover with `--archive-source` and `--to-new-name`.
3. `statuses`: `save`, `disable`/`enable`, `set-default`, `reorder`.
4. `members`: `add`, `set-role`, `remove`, plus **workspace-admin recovery**: project owned by another user → default `admin` runs `members supplement-admin` → succeeds and can then modify project settings; attempting to remove last project admin fails with `CONFLICT`/`INVALID_INPUT`; disabled account passed to `--as` fails with `AUTH_ERROR`.
5. `workflow`: `show`, `set-default`, `save-rules`, `templates create|list|update|apply --dry-run|apply|delete`.
6. `fields`: `save` (text & single_select), `reorder`, `set-required-builtins`, `list`.
7. `templates`: `set --type task --body "## 验收标准"` and `list`.
8. `tokens`: `create`, `list`, `revoke`.

- [ ] **Step 2: Run integration test to verify it fails**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/tb-settings.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `cmd-settings-core.ts`, `cmd-settings-advanced.ts`, and wire `settings` in `scripts/tb.ts`**

- `scripts/tb/cmd-settings-core.ts`: `show`, `iterations` (including `rollover` with `--archive-source` default `false` and `--to-new-*`), `statuses`, `members` (including `supplement-admin`), `tokens`.
- `scripts/tb/cmd-settings-advanced.ts`: `workflow` (and `workflow templates`), `fields`, `templates`.
- Register `settings` dispatcher in `scripts/tb.ts`.

- [ ] **Step 4: Run integration test to verify it passes**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/tb-settings.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/tb/cmd-settings-core.ts scripts/tb/cmd-settings-advanced.ts scripts/tb.ts tests/integration/tb-settings.test.ts
git commit -m "feat(tb): add complete project settings CLI commands across all 8 panels"
```

---

### Task 6: OpenCode 技能文档（`SKILL.md`）、README 同步与全量门禁复验

**Files:**

- Create: `docs/skills/traceboard-cli/SKILL.md`
- Modify: `README.zh-CN.md`
- Modify: `README.md`

- [ ] **Step 1: Write `docs/skills/traceboard-cli/SKILL.md`**

Include concise, OpenCode-ready instructions:

- Standard invocation pattern (`npm run tb -- <resource> <action> ... --json`), `--as` / `--target test` rules.
- Recommended agent workflow: inspect (`projects list` / `settings show`) → preview (`--dry-run`) → execute → verify.
- Complete command quick-reference table (accounts, projects, items, links, views, settings).
- JSON & CSV import schema examples including `ref`/`parentRef` hierarchy and custom fields.

- [ ] **Step 2: Update `README.zh-CN.md` and `README.md`**

Add a brief section/bullet pointing to `npm run tb` (local admin CLI for table CRUD, batch import, and project settings) and `docs/skills/traceboard-cli/SKILL.md`, keeping `npm run cli` clearly described as the server/DB/TUI operations console.

- [ ] **Step 3: Run full verification suite**

Run:

```bash
npm run format && set -a && . ./.env.example && set +a && npm run check && npm run test:integration -- tests/integration/tb-projects.test.ts tests/integration/tb-items.test.ts tests/integration/tb-import.test.ts tests/integration/tb-settings.test.ts
```

Expected: All format, lint, typecheck, unit tests (including `architecture-guards.test.ts`), and all 4 new integration test suites PASS.

- [ ] **Step 4: Commit**

```bash
git add docs/skills/traceboard-cli/SKILL.md README.zh-CN.md README.md
git commit -m "docs(tb): add OpenCode CLI skill handbook and README references"
```
