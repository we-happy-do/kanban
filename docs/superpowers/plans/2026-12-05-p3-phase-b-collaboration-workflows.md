# P3 阶段 B · 协作与流程深度 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 P3 阶段 B 全部协作与流程深度能力：工作项安全 Markdown 描述预览、验收清单、评论与 `@成员`、单项操作动态时间线、令牌可选 `allow_comments` 只读评论 API/MCP，以及按类型独立状态、分类型默认态、轻量流转规则、表格行内跨类型选态确认、3 套内置流程模板安全套用与配置审计。

**Architecture:** 新增迁移 `007_collaboration_workflows.sql`，沿用 PostgreSQL 原生 SQL（`pg`）+ Zod 4 + 事务级 `lockProject` + Next.js App Router Server Actions + 零外部 UI 依赖原生 CSS 变量（`.ws-*` / `.app-*`）架构。协作写操作（评论与清单）独立持久化，不递增 `work_items.version` 也不写入 `work_item_events`；分类型流程引擎集中在 `src/server/work-items/workflows.ts` 与 `templates.ts`，统一约束建单、编辑、批量更新、看板拖拽与模板安全套用。

**Tech Stack:** Next.js 16 (App Router) / React 19 / TypeScript 5.9 / PostgreSQL (`pg` + `node-pg-migrate`) / Zod 4 / `@modelcontextprotocol/sdk` / `@dnd-kit/core` / Vitest 5 / Playwright

**Spec:** [`docs/superpowers/specs/2026-12-04-p3-feishu-alignment-design.md`](../specs/2026-12-04-p3-feishu-alignment-design.md)（本计划覆盖阶段 B；阶段 C 在阶段 B 全量门禁通过后单独起草实施计划）

## Global Constraints

- 零新增外部 UI、Markdown 或样式依赖，严格复用 `src/ui/workspace/workspace.css` 的 `.ws-page` / `--ws-*` 浅色令牌，唯一主操作色 `--ws-primary: #2563eb`。
- `statuses.category` 严格保持 `unstarted | started | completed` 三类固定语义；所有状态显示均保留完整中文名称。
- 所有写操作 Server Action 均须校验 `requirePageActor()`、`requireSameOrigin()` 与项目/工作区角色，并在事务内加锁（`lockProject` / `lockWorkspace`）。
- 评论与验收清单增删改不得递增 `work_items.version`，也不得写入 `work_item_events`。
- `/api/v1/*` 与 `/api/mcp` 保持只读向后兼容，严格禁返账户邮箱、登录名、任务描述与凭据；`list_item_comments` 仅对 `allow_comments = true` 的项目令牌开放。
- 桌面端 `1280×800` 与窄屏 `390×844` 下所有改造与新增界面均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- `db/migrations/` 只增不改（仅新增 `007_collaboration_workflows.sql`）；不手改 `.next*/`、`next-env.d.ts`、`*.tsbuildinfo`。
- 阶段 B 结束须全量通过 `npm run format:check && npm run lint && npm run typecheck && npm run build && npm run test:unit && npm run test:integration && npm run test:e2e`。

## Review Focus

1. **恶意 Markdown 与危险链接防御**：描述或预览文本包含 `<script>`、`<img onerror=...>`、`[x](javascript:alert(1))`、`[x](data:text/html,...)` 或未闭合代码块时，必须全部按纯文本安全转义渲染，不得生成危险 `href` 或原始 HTML。→ 见 Task 1。
2. **评论/清单并发隔离与归档只读锁**：对活跃工作项发表/编辑评论或增改勾选清单时，`work_items.version` 必须保持不变且不写入 `work_item_events`；`@mention` 传入已退出/非成员/他项目 ID 时必须被服务端剔除；已归档工作项允许只读查看但拒绝一切评论/清单写操作（`conflict`）。→ 见 Task 2。
3. **AI 令牌评论权限隔离**：既有令牌与默认签发令牌（`allow_comments = false`）调用 `/api/v1/.../comments` 或 MCP `list_item_comments` 必须返回 HTTP 403 / `forbidden`；已开启 `allow_comments = true` 的令牌访问他项目或不存在的 `itemId` 必须返回 404 / `not_found`，且绝不返回已软删除评论、邮箱、登录名或工作项描述。→ 见 Task 3。
4. **混合类型批量改状态原子回滚与跨类型转换豁免**：多选 `task` + `requirement` 批量改到仅适用 `task` 的状态或任一项违反流转规则时，整批必须原子回滚且零事件写入；在 `enforce_transitions = true` 下，同次 `editItem` 同时变更 `type` 与 `statusId` 时必须绕过 `status_transitions` 检查，但若新 `statusId` 不适用于新 `type` 仍须拒绝（`invalid`）。→ 见 Task 5。
5. **活跃 P0–P2 项目套用分类型模板防死锁**：项目内已有未归档 `requirement` / `defect` 停留在 `未开始`/`进行中` 时，套用内置「产研分类型流」（同名命中但收窄为仅 `task`）不得报错死锁——必须按 `(status, type)` 保留被占用的类型并自动补齐通往该类型全部模板状态的单向迁出边；而同名但 `category` 不同的冲突必须拒绝（`conflict`）。→ 见 Task 6。

---

## File Structure

- **Create**
  - `db/migrations/007_collaboration_workflows.sql` — 阶段 B 全量表结构、列扩展、外键/索引、现有项目 `project_type_defaults` 回填与 3 套内置流程模板种子
  - `src/ui/item-detail/safe-markdown.tsx` — 零依赖纯 React 元素树安全 Markdown 渲染器
  - `src/server/work-items/comments.ts` — 评论（`@成员`、分页查询、软删）、验收清单与富化单项操作动态服务
  - `src/ui/item-detail/collaboration-actions.ts` — 评论与验收清单 Server Actions
  - `src/ui/item-detail/checklist-section.tsx` — 详情内验收清单与进度条交互组件
  - `src/ui/item-detail/activity-section.tsx` — 详情内评论（含 `@` 成员选择浮层）与操作记录混排时间线组件
  - `src/ui/workspace/workflow-helpers.ts` — 前后端共用的纯函数流程工具（`ProjectWorkflowConfig` 类型、允许状态过滤、快建类型推导、跨类型同语义选态）
  - `src/server/work-items/workflows.ts` — 分类型默认态、流转规则校验与数据库事务不变量检查
  - `src/server/work-items/templates.ts` — 流程模板读写、安全套用预览与事务套用、项目配置审计查询
  - `src/app/projects/[projectId]/settings/workflow-actions.ts` — 设置页分类型默认、流转规则、模板预览/套用/保存/删除 Server Actions
  - `src/ui/settings/workflow-settings-panel.tsx` — 设置页分类型状态视图、流转规则矩阵、模板管理与套用预览弹窗、最近配置变更区
  - `tests/unit/safe-markdown.test.ts` — 安全 Markdown 与 XSS 防御单测
  - `tests/unit/workflows.test.ts` — 流转选项过滤、快建类型推导、跨类型同语义选态纯函数单测
  - `tests/integration/comments-checklists.test.ts` — 评论、清单、动态时间线与归档/锁隔离集成测试
  - `tests/integration/workflows.test.ts` — 分类型状态不变量、流转规则、混合批量更新、模板安全套用与 `/admin` 选模板建项目集成测试
  - `tests/e2e/p3-phase-b.spec.ts` — 阶段 B 全链路端到端与 `1280×800` / `390×844` 响应式验收测试
- **Modify**
  - `src/server/contracts.ts` — `Actor` 令牌分支新增 `allowComments: boolean`
  - `src/server/integrations/tokens.ts` — `issueToken` / `listTokens` / `authenticateToken` 接入 `allowComments`
  - `src/server/integrations/read-model.ts` & `src/server/integrations/mcp.ts` & `src/app/api/v1/[...path]/route.ts` — 新增只读评论分页端点与 MCP 工具 `list_item_comments`
  - `src/app/projects/[projectId]/settings/tokens/{actions,form,page}.tsx` — 签发表单增加「允许读取评论」勾选与令牌表权限标记
  - `docs/api/openapi.yaml` & `docs/ai-integration.md` — 补充评论只读接口契约、403 权限说明与 `list_item_comments` 文档
  - `src/server/work-items/types.ts` — `Status` 新增 `applicableTypes: ItemType[]`
  - `src/server/work-items/settings.ts` — `statusColumns` / `saveStatus` / `setStatusEnabled` / `setDefaultStatus` 接入 `applicableTypes` 与 `project_type_defaults` 强不变量
  - `src/server/work-items/commands.ts` — `createItem` / `editItem` / `restoreItem` / `bulkUpdateItems` 接入分类型默认态、适用类型与流转规则校验
  - `src/server/projects/access.ts` & `src/app/admin/{page,actions}.ts` — `createProject` 支持按内置/共享 `templateId` 初始化流程
  - `src/server/views/board.ts` & `src/ui/board/model.ts` — 看板按单一类型筛选时过滤适用状态列
  - `src/app/projects/[projectId]/actions.ts` — `ItemDetailPayload` 附带协作数据与流程配置，`manageProjectStatus` 支持 `applicableTypes`，透传流转拦截错误文案
  - `src/app/projects/[projectId]/page.tsx` & `src/app/projects/[projectId]/items/[itemId]/page.tsx` — 加载工作流配置与详情协作数据
  - `src/app/projects/[projectId]/settings/page.tsx` & `src/ui/management/management.css` — 集成 `WorkflowSettingsPanel`
  - `src/ui/item-detail/item-detail-editor.tsx` & `item-detail-drawer.tsx` & `item-detail.css` — 接入 Markdown 编辑/预览、清单区、评论/动态区与分类型状态联动
  - `src/ui/workspace/create-item-dialog.tsx` — 切换类型时同步适用状态与默认状态
  - `src/ui/board/board.tsx` & `src/ui/board/status-manager-dialog.tsx` — 卡片状态下拉按流转过滤、列底快建自动选适用类型、状态弹窗支持 `applicableTypes`
  - `src/ui/table/actions.ts` & `src/ui/table/work-table.tsx` & `src/ui/table/table.css` — 表格状态下拉按类型/流转过滤、组尾快建自动选适用类型、行内不兼容类型切换弹轻量选态确认浮层
  - `tests/unit/board.test.ts` & `tests/integration/{tokens,api,mcp,work-items}.test.ts` — 适配 `Status.applicableTypes` 与新增评论接口用例

---

### Task 1: Migration `007_collaboration_workflows.sql` + Safe Markdown Renderer

**Files:**

- Create: `db/migrations/007_collaboration_workflows.sql`, `src/ui/item-detail/safe-markdown.tsx`, `tests/unit/safe-markdown.test.ts`
- Test: `tests/unit/safe-markdown.test.ts`, `tests/integration/bootstrap.test.ts`

**Interfaces:**

- Produces:
  - DB schema objects in `007_collaboration_workflows.sql`:
    - `work_item_comments(id, project_id, item_id, author_id, body, mentioned_user_ids, created_at, updated_at, deleted_at)`
    - `work_item_checklists(id, project_id, item_id, title, completed, position, created_at)`
    - `project_tokens.allow_comments boolean NOT NULL DEFAULT false`
    - `statuses.applicable_types text[] NOT NULL DEFAULT ARRAY['task','requirement','defect']`
    - `project_type_defaults(project_id, item_type, status_id)` (backfilled for existing projects)
    - `project_workflow_rules(project_id, item_type, enforce_transitions)`
    - `status_transitions(project_id, item_type, from_status_id, to_status_id)`
    - `workflow_templates(id, project_id, created_by, name, description, is_builtin, definition, created_at)` seeded with 3 built-in templates (`精简三态（默认）`, `标准产研流`, `产研分类型流`)
    - `project_audit_events(id, project_id, actor_id, kind, payload, occurred_at)`
  - `SafeMarkdown({ source, className }: { source: string; className?: string }): ReactElement` and `isSafeMarkdownHref(raw: string): boolean` in `src/ui/item-detail/safe-markdown.tsx`

- [ ] **Step 1: Write failing unit tests for `SafeMarkdown` (including Review Focus #1)**

In `tests/unit/safe-markdown.test.ts`, render `SafeMarkdown` via `renderToStaticMarkup` from `react-dom/server` and assert:

- `renders_headings_lists_code_blockquote_and_inline_emphasis`: headings (`#`, `##`, `###`), bold/italic/strikethrough, inline `` `code` ``, fenced ` ``` ` code blocks, `- ` unordered lists, `1. ` ordered lists, `> ` blockquotes, and `https://example.com` links (`target="_blank" rel="noopener noreferrer"`).
- `neutralizes_raw_html_and_dangerous_link_protocols`: `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `[click](javascript:alert(1))`, `[x](data:text/html,<script>)`, and unclosed fenced code blocks produce escaped literal text with zero `<script>`, `<img`, `onerror=`, `javascript:`, or `data:` attributes in output HTML.
- `isSafeMarkdownHref` returns `true` only for `http://` and `https://` URLs and `false` for `javascript:`, `data:`, `vbscript:`, protocol-relative `//evil.com`, and malformed strings.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/safe-markdown.test.ts`
Expected: FAIL because `src/ui/item-detail/safe-markdown.tsx` does not exist yet.

- [ ] **Step 3: Create `db/migrations/007_collaboration_workflows.sql` and implement `src/ui/item-detail/safe-markdown.tsx`**

- Write `db/migrations/007_collaboration_workflows.sql` with Up and Down sections:
  - Add `work_item_comments` (composite FK `(project_id, item_id) REFERENCES work_items(project_id, id)`, `body` trimmed non-empty `<= 10000`, index `(project_id, item_id, created_at ASC, id ASC)`).
  - Add `work_item_checklists` (composite FK `(project_id, item_id)`, `title` trimmed non-empty `<= 240`, `position > 0`, index `(project_id, item_id, position, id)`).
  - Alter `project_tokens ADD COLUMN allow_comments boolean NOT NULL DEFAULT false`.
  - Alter `statuses ADD COLUMN applicable_types text[] NOT NULL DEFAULT ARRAY['task','requirement','defect']` with CHECK (`cardinality(applicable_types) >= 1 AND applicable_types <@ ARRAY['task','requirement','defect']::text[]`).
  - Add `project_type_defaults`, `project_workflow_rules`, `status_transitions` with composite FKs to `statuses(project_id, id)`.
  - Backfill `project_type_defaults` for every existing project across `('task','requirement','defect')` using each project's `statuses.is_default = true` row.
  - Add `workflow_templates` with `UNIQUE NULLS NOT DISTINCT (project_id, name)` and seed the 3 built-in templates (`is_builtin = true`, `project_id = NULL`) with deterministic fixed UUIDs so tests and docs can reference them stably:
    1. `精简三态（默认）`: `未开始` (`unstarted`, `slate`), `进行中` (`started`, `blue`), `已完成` (`completed`, `emerald`), all applicable to `['task','requirement','defect']`, `enforceTransitions: false`.
    2. `标准产研流`: `待评估` (`unstarted`, `slate`), `待开发` (`unstarted`, `indigo`), `开发中` (`started`, `blue`), `提测中` (`started`, `violet`), `已完成` (`completed`, `emerald`), all applicable to `['task','requirement','defect']`, `enforceTransitions: false`.
    3. `产研分类型流`:
       - `requirement` (5 states, default `待评估`, `enforceTransitions: true`): `待评估` (`unstarted`, `slate`), `待开发` (`unstarted`, `indigo`), `开发中` (`started`, `blue`), `提测中` (`started`, `violet`), `已发布` (`completed`, `emerald`) with forward + return-for-rework transitions.
       - `defect` (4 states, default `待确认`, `enforceTransitions: true`): `待确认` (`unstarted`, `amber`), `修复中` (`started`, `orange`), `待验证` (`started`, `violet`), `已解决` (`completed`, `emerald`) with fix/verify/reopen transitions.
       - `task` (3 states, default `未开始`, `enforceTransitions: false`): `未开始` (`unstarted`, `slate`), `进行中` (`started`, `blue`), `已完成` (`completed`, `emerald`).
  - Add `project_audit_events` (`kind IN ('workflow_template_applied')`, index `(project_id, occurred_at DESC, id DESC)`).
- Implement `src/ui/item-detail/safe-markdown.tsx` using line-level block parsing + inline tokenizer returning pure React nodes (never `dangerouslySetInnerHTML`), validating links via `new URL(raw)` restricted to `http:` and `https:`.

- [ ] **Step 4: Run unit test and migration bootstrap integration test**

Run: `npm run test:unit -- tests/unit/safe-markdown.test.ts && npm run test:integration -- tests/integration/bootstrap.test.ts`
Expected: PASS (all assertions green and `007_collaboration_workflows.sql` applies cleanly on clean DB).

- [ ] **Step 5: Commit**

```bash
git add db/migrations/007_collaboration_workflows.sql src/ui/item-detail/safe-markdown.tsx tests/unit/safe-markdown.test.ts
git commit -m "feat(p3-b): add 007 collaboration/workflows migration and safe markdown renderer"
```

---

### Task 2: Work Item Comments (`@mentions`), Checklists & Rich Activity Service

**Files:**

- Create: `src/server/work-items/comments.ts`, `tests/integration/comments-checklists.test.ts`
- Test: `tests/integration/comments-checklists.test.ts`

**Interfaces:**

- Consumes: `db`, `transaction`, `requireProject`, `lockProject`, `listItemEvents`, `digestScope`, `makeCursor`, `parseCursor`
- Produces in `src/server/work-items/comments.ts`:
  - `type WorkItemComment = { id: Id; projectId: Id; itemId: Id; author: { id: Id; displayName: string }; body: string; mentionedUserIds: Id[]; createdAt: string; updatedAt: string }`
  - `type WorkItemChecklistItem = { id: Id; projectId: Id; itemId: Id; title: string; completed: boolean; position: number; createdAt: string }`
  - `type RichItemEvent = ItemEvent & { actorName: string; beforeStatusName: string | null; afterStatusName: string; beforeAssigneeName: string | null; afterAssigneeName: string | null; beforeIterationName: string | null; afterIterationName: string | null }`
  - `listItemComments(actor: Actor, projectId: Id, itemId: Id, input?: { cursor?: string; limit?: number }): Promise<Page<WorkItemComment>>`
  - `createComment(actor: Actor, projectId: Id, itemId: Id, raw: { body: string; mentionedUserIds?: Id[] }): Promise<WorkItemComment>`
  - `updateComment(actor: Actor, projectId: Id, itemId: Id, commentId: Id, raw: { body: string; mentionedUserIds?: Id[] }): Promise<WorkItemComment>`
  - `deleteComment(actor: Actor, projectId: Id, itemId: Id, commentId: Id): Promise<void>`
  - `listItemChecklists(actor: Actor, projectId: Id, itemId: Id): Promise<WorkItemChecklistItem[]>`
  - `addChecklistItem(actor: Actor, projectId: Id, itemId: Id, raw: { title: string }): Promise<WorkItemChecklistItem>`
  - `updateChecklistItem(actor: Actor, projectId: Id, itemId: Id, checklistId: Id, raw: { title?: string; completed?: boolean }): Promise<WorkItemChecklistItem>`
  - `reorderChecklistItem(actor: Actor, projectId: Id, itemId: Id, checklistId: Id, direction: 'up' | 'down'): Promise<void>`
  - `deleteChecklistItem(actor: Actor, projectId: Id, itemId: Id, checklistId: Id): Promise<void>`
  - `listRichItemEvents(actor: Actor, projectId: Id, itemId: Id): Promise<RichItemEvent[]>`

- [ ] **Step 1: Write failing integration tests for comments, checklists, mentions, authorization & lock isolation (including Review Focus #2)**

In `tests/integration/comments-checklists.test.ts`, add tests:

- `comments_crud_mentions_and_author_or_admin_authorization`: creates comment with `mentionedUserIds` containing `[activeMember, exitedMember, outsider]` and verifies only `activeMember` is persisted; verifies another regular member gets `forbidden` when editing/deleting, author can edit (updating `updatedAt`), and project admin can soft-delete (`listItemComments` omits deleted row).
- `comments_cursor_pagination_orders_asc_and_rejects_mismatched_cursor`: inserts 55 comments, fetches page 1 (50 items + `nextCursor`) and page 2 (5 items + `nextCursor: null`) in `created_at ASC, id ASC` order, and rejects a cursor from another item with `invalid`.
- `checklists_crud_toggle_rename_reorder_and_delete`: adds 3 checklist items, reorders `up`/`down`, renames, toggles `completed`, deletes one, and verifies ordering.
- `mutations_do_not_bump_item_version_or_events_and_archived_item_is_readonly`: captures `item.version` and `listItemEvents(...).length`, executes comment create/update and checklist add/toggle/delete, asserts `version` and event count are unchanged; archives the item, asserts reads (`listItemComments`, `listItemChecklists`, `listRichItemEvents`) succeed while writes (`createComment`, `addChecklistItem`, `updateChecklistItem`) reject with `conflict`.

- [ ] **Step 2: Run integration test to verify it fails**

Run: `npm run test:integration -- tests/integration/comments-checklists.test.ts`
Expected: FAIL because `src/server/work-items/comments.ts` does not exist.

- [ ] **Step 3: Implement `src/server/work-items/comments.ts`**

- Implement comment CRUD inside `transaction` + `lockProject(client, actor, projectId, 'write')`: verify item exists in `projectId` (`not_found`) and `archived_at IS NULL` (`conflict`); filter deduplicated `mentionedUserIds` against active project members (`exited_at IS NULL AND disabled_at IS NULL`); for `updateComment`/`deleteComment`, check `comment.author_id === actor.userId` or project admin role (`forbidden`).
- Implement `listItemComments` with `requireProject(actor, projectId, 'read')`, verify item exists (`not_found`), keyset cursor pagination (`created_at ASC, id ASC`, default page size `50`, max `50`, cursor scoped by `digestScope('comments', projectId, itemId)`), returning only `deleted_at IS NULL`.
- Implement checklist CRUD & `reorderChecklistItem` (swapping `position` with adjacent row, same style as `reorderStatus`) inside `transaction` + `lockProject`.
- Implement `listRichItemEvents` loading `listItemEvents` plus project statuses/members/iterations maps so UI renders human-readable labels for historical snapshots.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/comments-checklists.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/comments.ts tests/integration/comments-checklists.test.ts
git commit -m "feat(comments): add work item comments, checklists, and rich activity services"
```

---

### Task 3: Token `allow_comments` Scope + Read-Only API & MCP `list_item_comments`

**Files:**

- Modify: `src/server/contracts.ts`, `src/server/integrations/tokens.ts`, `src/server/integrations/read-model.ts`, `src/server/integrations/mcp.ts`, `src/app/api/v1/[...path]/route.ts`, `src/app/projects/[projectId]/settings/tokens/actions.ts`, `src/app/projects/[projectId]/settings/tokens/form.tsx`, `src/app/projects/[projectId]/settings/tokens/page.tsx`, `docs/api/openapi.yaml`, `docs/ai-integration.md`
- Test: `tests/integration/tokens.test.ts`, `tests/integration/api.test.ts`, `tests/integration/mcp.test.ts`

**Interfaces:**

- Consumes: `listItemComments` from `src/server/work-items/comments.ts`
- Produces:
  - `Actor` token variant `{ kind: 'token'; tokenId: Id; projectId: Id; allowComments: boolean }` in `src/server/contracts.ts`
  - `issueToken(actor, projectId, raw: { name: string; expiresAt: string; allowComments?: boolean }): Promise<{ id: Id; secret: string }>` in `src/server/integrations/tokens.ts`
  - `list_item_comments` in `readInputs` / `read` (`{ projectId, itemId, cursor? } -> { projectId, itemId, items, nextCursor }`) in `src/server/integrations/read-model.ts` & `src/server/integrations/mcp.ts`
  - `GET /api/v1/projects/:projectId/items/:itemId/comments` in `src/app/api/v1/[...path]/route.ts`

- [ ] **Step 1: Write failing integration tests for `allowComments` token scope across API & MCP (including Review Focus #3)**

- In `tests/integration/tokens.test.ts`: verify `issueToken` defaults `allowComments` to `false`, persists `allowComments: true` when requested, and `authenticateToken` / `listTokens` reflect it.
- In `tests/integration/api.test.ts`: add `enforces_allow_comments_on_item_comments_endpoint`:
  - Default token (`allowComments: false`) gets HTTP `403` (`{ error: 'forbidden' }`) on `GET /api/v1/projects/:p/items/:w/comments`.
  - Opt-in token (`allowComments: true`) reads paginated non-deleted comments (including on an archived item), response keys strictly match `{ id, author: { id, displayName }, body, mentionedUserIds, createdAt, updatedAt }` with zero `email`, `login`, `description`, or token values; cross-project `itemId` returns `404`.
- In `tests/integration/mcp.test.ts`: add `mcp_list_item_comments_respects_token_scope_and_pagination` checking default token receives `isError: true` (`forbidden`), opt-in token returns `structuredContent` matching `/api/v1` with `nextCursor`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/tokens.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`
Expected: FAIL because `allowComments` and `list_item_comments` do not exist yet.

- [ ] **Step 3: Implement token opt-in scope, API/MCP route, `/settings/tokens` UI & docs**

- Update `Actor` in `src/server/contracts.ts` and `issueToken` / `listTokens` / `authenticateToken` in `src/server/integrations/tokens.ts`.
- Add `list_item_comments` to `readInputs` and `read()` in `src/server/integrations/read-model.ts`: check `if (actor.kind === 'token' && !actor.allowComments) throw new DomainError('forbidden')`, then call `listItemComments(actor, projectId, itemId, { cursor })` and return `{ projectId, itemId, items, nextCursor }`.
- Register description for `list_item_comments` in `src/server/integrations/mcp.ts`.
- Add `path.length === 5 && resource === 'items' && report === 'comments'` branch in `src/app/api/v1/[...path]/route.ts`.
- Update `src/app/projects/[projectId]/settings/tokens/{actions,form,page}.tsx`: add checkbox `允许读取评论` (`name="allowComments"`, default unchecked) in `IssueToken`, pass `allowComments: form.get('allowComments') === 'on'` in `issueProjectToken`, and display scope badge (`含评论` / `仅元数据`) in the tokens table.
- Document `GET /projects/{projectId}/items/{itemId}/comments`, `Comment` schema, `403 Forbidden` response in `docs/api/openapi.yaml` and update `docs/ai-integration.md`.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/tokens.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/contracts.ts src/server/integrations/tokens.ts src/server/integrations/read-model.ts src/server/integrations/mcp.ts src/app/api/v1/[...path]/route.ts src/app/projects/[projectId]/settings/tokens/actions.ts src/app/projects/[projectId]/settings/tokens/form.tsx src/app/projects/[projectId]/settings/tokens/page.tsx docs/api/openapi.yaml docs/ai-integration.md tests/integration/tokens.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts
git commit -m "feat(api): add opt-in allow_comments scope and read-only comments API/MCP tool"
```

---

### Task 4: Item Detail Collaboration UI (Markdown Preview, Checklists, Comments `@mention`, Activity Timeline)

**Files:**

- Create: `src/ui/item-detail/collaboration-actions.ts`, `src/ui/item-detail/checklist-section.tsx`, `src/ui/item-detail/activity-section.tsx`
- Modify: `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/page.tsx`, `src/app/projects/[projectId]/items/[itemId]/page.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/item-detail/item-detail-drawer.tsx`, `src/ui/item-detail/item-detail.css`

**Interfaces:**

- Consumes: `SafeMarkdown` (Task 1), comment/checklist/rich-event services (Task 2)
- Produces:
  - Extended `ItemDetailPayload` in `src/app/projects/[projectId]/actions.ts` adding `currentUserId: Id`, `isProjectAdmin: boolean`, `comments: WorkItemComment[]`, `commentsNextCursor: string | null`, `checklists: WorkItemChecklistItem[]`, `activities: RichItemEvent[]`
  - Server Actions in `src/ui/item-detail/collaboration-actions.ts`: `createCommentAction`, `updateCommentAction`, `deleteCommentAction`, `loadMoreCommentsAction`, `addChecklistAction`, `updateChecklistAction`, `reorderChecklistAction`, `deleteChecklistAction`

- [ ] **Step 1: Implement `src/ui/item-detail/collaboration-actions.ts` and extend `ItemDetailPayload` loaders**

- Create Server Actions wrapping `src/server/work-items/comments.ts` (`requirePageActor` + `requireSameOrigin` + clear Chinese error text + `revalidatePath`).
- Add helper `loadItemDetailPayload(actor, projectId, itemId)` in `src/app/projects/[projectId]/actions.ts` (reused by `getItemDetailAction`, `ProjectPage` SSR drawer, and `ItemPage` standalone route) fetching item, project, statuses, members, iterations, comments (first page), checklists, activities, `currentUserId`, and `isProjectAdmin`.

- [ ] **Step 2: Build `ChecklistSection` and `ActivitySection` components**

- `src/ui/item-detail/checklist-section.tsx`: renders header `验收清单（X/Y）` + progress bar, checklist rows with checkbox toggle, inline rename on click/Enter, `上移`/`下移`, `删除`, and bottom `+ 添加检查项` form; hides mutation controls when `readOnly` (archived).
- `src/ui/item-detail/activity-section.tsx`:
  - Filter tabs: `全部` | `评论 (N)` | `操作记录 (M)` merging `comments` and `activities` chronologically (oldest-to-newest or newest-first consistently; use chronological ASC with composer at bottom per `p3-item-drawer.png`, plus `加载更多评论` button when `commentsNextCursor` is non-null).
  - Comment composer (hidden when `readOnly`): typing `@` opens an accessible active-member suggestion list (`role="listbox"`), selecting a member inserts `@显示名 ` and records their `id` in `mentionedUserIds`.
  - Comment item shows author name, timestamp (`LocalTime`), body text with styled `@mentions`, and `编辑` / `删除` actions strictly when `comment.author.id === currentUserId || isProjectAdmin` and `!readOnly`.
  - Event item renders clear Chinese descriptions for `created`, `status`, `assignee`, `type`, `moved`, `archived`, `restored` using the enriched snapshot names.

- [ ] **Step 3: Integrate Markdown `编辑 / 预览`, `ChecklistSection`, and `ActivitySection` into `ItemDetailEditor` & CSS**

- In `src/ui/item-detail/item-detail-editor.tsx`:
  - Add `编辑` / `预览` toggle tabs for `详情描述` in active mode (controlled description draft state initialized from `item.description` so switching to `预览` shows live `SafeMarkdown` and switching back preserves edits; keep `<textarea name="description">` synced and accessible via existing `详情描述` label when in edit mode, or pass draft value in `handleSave`).
  - Render `SafeMarkdown` in archived read-only description card as well.
  - Place `ChecklistSection` and `ActivitySection` as independent cards below the main save `<form>` (strictly zero nested `<form>` elements!) in both active and archived views, and keep `ItemDetailDrawer` & `ItemPage` reusing `ItemDetailEditor`.
- Style Markdown typography, checklist progress bar, `@mention` popover, and timeline cards in `src/ui/item-detail/item-detail.css` using `--ws-*` tokens with zero horizontal overflow at `390px`.

- [ ] **Step 4: Run typecheck, unit, integration, and existing detail/drawer E2E tests**

Run: `npm run typecheck && npm run test:unit && npm run test:integration && npm run test:e2e -- tests/e2e/p2-pages-style.spec.ts tests/e2e/p3-phase-a.spec.ts`
Expected: PASS (all existing P2/P3-A drawer & detail assertions remain green).

- [ ] **Step 5: Commit**

```bash
git add src/ui/item-detail/collaboration-actions.ts src/ui/item-detail/checklist-section.tsx src/ui/item-detail/activity-section.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/item-detail/item-detail-drawer.tsx src/ui/item-detail/item-detail.css src/app/projects/[projectId]/actions.ts src/app/projects/[projectId]/page.tsx src/app/projects/[projectId]/items/[itemId]/page.tsx
git commit -m "feat(detail): add markdown preview, checklists, mentions comments, and activity timeline"
```

---

### Task 5: Per-Type Statuses, Per-Type Defaults & Transition Rules Engine

**Files:**

- Create: `src/ui/workspace/workflow-helpers.ts`, `src/server/work-items/workflows.ts`, `tests/unit/workflows.test.ts`, `tests/integration/workflows.test.ts`
- Modify: `src/server/work-items/types.ts`, `src/server/work-items/settings.ts`, `src/server/work-items/commands.ts`, `tests/unit/board.test.ts`
- Test: `tests/unit/workflows.test.ts`, `tests/integration/workflows.test.ts`, `tests/integration/work-items.test.ts`

**Interfaces:**

- Consumes: `db`, `transaction`, `lockProject`, `requireProject`
- Produces:
  - `Status.applicableTypes: ItemType[]` in `src/server/work-items/types.ts`
  - `saveStatus(actor, projectId, raw: { id?: Id; name: string; category?: StatusCategory; color?: StatusColor | null; applicableTypes?: ItemType[] }): Promise<Status>` in `src/server/work-items/settings.ts`
  - In `src/ui/workspace/workflow-helpers.ts` (zero DB/server imports, shared by server & client):
    - `type ProjectWorkflowConfig = { typeDefaults: Record<ItemType, Id>; rules: Record<ItemType, boolean>; transitions: Array<{ itemType: ItemType; fromStatusId: Id; toStatusId: Id }> }`
    - `allowedStatusOptions(statuses: readonly Status[], workflow: ProjectWorkflowConfig | undefined, itemType: ItemType, currentStatusId?: Id): Status[]`
    - `pickQuickCreateType(status: Pick<Status, 'applicableTypes'>, filteredTypes?: readonly ItemType[]): ItemType`
    - `pickRemappedStatus(statuses: readonly Status[], newType: ItemType, previousCategory: StatusCategory, defaultStatusId?: Id): Id | null`
    - `isTransitionAllowedByConfig(workflow: ProjectWorkflowConfig | undefined, itemType: ItemType, fromStatusId: Id, toStatusId: Id): boolean`
  - In `src/server/work-items/workflows.ts`:
    - `assertWorkflowInvariants(client: PoolClient, projectId: Id): Promise<void>`
    - `getProjectWorkflowConfig(actor: Actor, projectId: Id): Promise<ProjectWorkflowConfig>`
    - `setTypeDefaultStatus(actor: Actor, projectId: Id, itemType: ItemType, statusId: Id): Promise<void>`
    - `saveWorkflowRules(actor: Actor, projectId: Id, itemType: ItemType, raw: { enforceTransitions: boolean; transitions: Array<{ fromStatusId: Id; toStatusId: Id }> }): Promise<void>`

- [ ] **Step 1: Write failing unit & integration tests for workflow helpers and Core Invariants #1–#5 (including Review Focus #4)**

- In `tests/unit/workflows.test.ts`:
  - `pickQuickCreateType` chooses `'task'` if applicable, else single filtered type if applicable, else `applicableTypes[0]`.
  - `pickRemappedStatus` prefers the first enabled status of `newType` matching `previousCategory`, falling back to `defaultStatusId` (or first enabled `unstarted` status of `newType`).
  - `allowedStatusOptions` filters statuses by `applicableTypes`, and when `rules[itemType]` is `true` keeps only `currentStatusId` plus explicit `status_transitions` targets.
- In `tests/integration/workflows.test.ts`:
  - `enforces_per_type_three_category_invariant_and_default_protection`: adding type-scoped statuses, rejecting removal of a type `t` when it is the last enabled status of that category for `t`, when referenced by `project_type_defaults`, or when occupied by an active item of type `t` (`conflict`); `setTypeDefaultStatus('task', id)` syncs `statuses.is_default`.
  - `enforces_transition_rules_on_edit_and_allows_cross_type_remap`: with `enforceTransitions = true`, illegal same-type status change fails with `invalid` (clear message listing allowed targets), legal edge succeeds, `createItem` / `restoreItem` bypass edges (checking applicability only), and `editItem` changing both `type` and `statusId` bypasses `status_transitions` while rejecting an inapplicable `statusId` with `invalid`.
  - `rejects_mixed_type_bulk_status_update_atomically`: bulk-updating `[taskItem, reqItem]` to a `task`-only status (or a status disallowed for one of them) rejects and leaves both rows unchanged with zero events written.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- tests/unit/workflows.test.ts && npm run test:integration -- tests/integration/workflows.test.ts`
Expected: FAIL because `workflow-helpers.ts` and `workflows.ts` do not exist.

- [ ] **Step 3: Implement `workflow-helpers.ts`, `workflows.ts`, and wire into `types.ts`, `settings.ts`, `commands.ts`**

- Create `src/ui/workspace/workflow-helpers.ts` (zero server/DB imports) with `ProjectWorkflowConfig` type + `allowedStatusOptions`, `pickQuickCreateType`, `pickRemappedStatus`, `isTransitionAllowedByConfig`.
- Update `Status` in `src/server/work-items/types.ts` and `statusColumns` in `src/server/work-items/settings.ts` to include `applicable_types as "applicableTypes"`. Update existing `Status` fixtures in `tests/unit/board.test.ts` with `applicableTypes: ['task', 'requirement', 'defect']`.
- Implement `src/server/work-items/workflows.ts` with transactional invariant checker `assertWorkflowInvariants(client, projectId)` (verifying every `type × category` has `>= 1` enabled applicable status and every `project_type_defaults` points to an enabled `unstarted` status applicable to that type), `getProjectWorkflowConfig`, `setTypeDefaultStatus` (syncing `statuses.is_default` when `itemType === 'task'`), and `saveWorkflowRules` (validating all edges belong to enabled statuses applicable to `itemType`).
- Update `saveStatus`, `setStatusEnabled`, and `setDefaultStatus` in `src/server/work-items/settings.ts` to enforce active `(status, type)` occupation checks, `project_type_defaults` protection, and `assertWorkflowInvariants` inside the project lock.
- Update `createItem`, `editItem`, `restoreItem`, and `bulkUpdateItems` in `src/server/work-items/commands.ts`:
  - `createItem` resolves default status from `project_type_defaults` for `input.type` (fallback `statuses.is_default`) and verifies explicit `statusId` is enabled & applicable to `type`.
  - `editItem` verifies `statusId` enabled & applicable to `after.type`; when `type === before.type && statusId !== before.statusId`, enforces `status_transitions` if `enforce_transitions = true`, throwing `DomainError('invalid', '当前流转规则不允许流转至此状态，允许的目标状态：...')`.
  - `restoreItem` verifies target status is enabled & applicable to `before.type`.
  - `bulkUpdateItems` with `operation.kind === 'status'` checks every locked item's `type` against target `applicable_types` and (when `enforce_transitions = true` and `item.statusId !== operation.statusId`) against `status_transitions` before writing anything.

- [ ] **Step 4: Run unit & integration tests to verify they pass**

Run: `npm run test:unit && npm run test:integration -- tests/integration/workflows.test.ts tests/integration/work-items.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ui/workspace/workflow-helpers.ts src/server/work-items/workflows.ts src/server/work-items/types.ts src/server/work-items/settings.ts src/server/work-items/commands.ts tests/unit/workflows.test.ts tests/unit/board.test.ts tests/integration/workflows.test.ts
git commit -m "feat(workflows): implement per-type statuses, type defaults, and transition rules"
```

---

### Task 6: Workflow Templates, Safe Apply (with Escape Edges), Audit Events & `/admin` Project Template Picker

**Files:**

- Create: `src/server/work-items/templates.ts`
- Modify: `src/server/projects/access.ts`, `src/app/admin/actions.ts`, `src/app/admin/page.tsx`, `tests/integration/workflows.test.ts`
- Test: `tests/integration/workflows.test.ts`, `tests/integration/access.test.ts`

**Interfaces:**

- Consumes: `assertWorkflowInvariants` (Task 5), `lockProject`, `lockWorkspace`, `requireWorkspaceAdmin`, `canAdministerWorkspace`
- Produces in `src/server/work-items/templates.ts`:
  - `type WorkflowTemplateDefinition = { statuses: Array<{ name: string; category: StatusCategory; color: StatusColor | null; applicableTypes: ItemType[] }>; typeDefaults: Record<ItemType, string>; rules: Record<ItemType, boolean>; transitions: Array<{ itemType: ItemType; fromName: string; toName: string }> }`
  - `type WorkflowTemplate = { id: Id; projectId: Id | null; name: string; description: string; isBuiltin: boolean; definition: WorkflowTemplateDefinition; createdAt: string }`
  - `type TemplateApplyPreview = { templateId: Id; templateName: string; conflicts: Array<{ name: string; existingCategory: StatusCategory; templateCategory: StatusCategory }>; toAdd: Array<{ name: string; category: StatusCategory; applicableTypes: ItemType[] }>; toDisable: Array<{ id: Id; name: string }>; retainedActive: Array<{ id: Id; name: string; retainedTypes: ItemType[] }>; enforceTypes: ItemType[]; escapeEdgeCount: number }`
  - `type ProjectAuditEvent = { id: Id; projectId: Id; actorId: Id; actorName: string; kind: 'workflow_template_applied'; payload: Record<string, unknown>; occurredAt: string }`
  - `listWorkflowTemplates(actor: Actor, projectId?: Id): Promise<WorkflowTemplate[]>`
  - `saveWorkflowTemplate(actor: Actor, projectId: Id, raw: { name: string; description?: string; shared?: boolean }): Promise<WorkflowTemplate>`
  - `deleteWorkflowTemplate(actor: Actor, templateId: Id, projectId?: Id): Promise<void>`
  - `previewApplyWorkflowTemplate(actor: Actor, projectId: Id, templateId: Id): Promise<TemplateApplyPreview>`
  - `applyWorkflowTemplate(actor: Actor, projectId: Id, templateId: Id): Promise<TemplateApplyPreview>`
  - `listProjectAuditEvents(actor: Actor, projectId: Id): Promise<ProjectAuditEvent[]>`
- Modifies `createProject(actor, raw: { code: string; name: string; adminUserId: Id; templateId?: Id }): Promise<ProjectRef>` in `src/server/projects/access.ts`

- [ ] **Step 1: Write failing integration tests for template visibility, safe apply & `/admin` creation (including Review Focus #5)**

In `tests/integration/workflows.test.ts`, add tests:

- `applies_per_type_builtin_template_to_active_p0_project_without_deadlock`: creates a default project with active `task`, `requirement`, and `defect` items in `未开始` and `进行中`; calls `previewApplyWorkflowTemplate` and `applyWorkflowTemplate` for built-in 「产研分类型流」; verifies:
  - `未开始` / `进行中` retain `requirement` / `defect` in `applicableTypes` while occupied;
  - `status_transitions` includes auto-generated escape edges `(requirement, 未开始 -> 待评估/待开发/开发中/提测中/已发布)` and `(defect, 进行中 -> 待确认/修复中/待验证/已解决)` so the active requirement/defect can immediately transition into the new flow;
  - `project_audit_events` records 1 `workflow_template_applied` entry and `work_item_events` is untouched.
- `rejects_template_apply_on_same_name_different_category_conflict`: renames an `unstarted` status to `开发中`, applies 「标准产研流」 (`开发中` is `started`), asserts `conflict`.
- `isolates_private_vs_shared_templates_and_creates_project_from_template`: project A's private template is invisible to project B (`listWorkflowTemplates` & `applyWorkflowTemplate` -> `not_found`); non-workspace-admin cannot save `shared: true` or delete shared/builtin templates (`forbidden`); `createProject` with `templateId` initializes all template statuses, `project_type_defaults`, `project_workflow_rules`, and `status_transitions`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/workflows.test.ts`
Expected: FAIL because `src/server/work-items/templates.ts` does not exist.

- [ ] **Step 3: Implement `src/server/work-items/templates.ts`, extend `createProject`, and add template picker to `/admin`**

- Implement `templates.ts` validating template definition schema with Zod (`workflowTemplateDefSchema`), computing exact reconciliation plan shared between `previewApplyWorkflowTemplate` (read-only) and `applyWorkflowTemplate` (inside `transaction` + `lockProject(..., 'admin')`):
  1. Load existing project statuses + active `(status_id, type)` occupancy from `work_items WHERE archived_at IS NULL`.
  2. Match template statuses by `(name, category)`; collect any same-name/different-category conflicts (`applyWorkflowTemplate` throws `conflict` if non-empty).
  3. Update matched statuses' `color`, `position`, `enabled = true`, and `applicable_types = union(template.applicableTypes, occupiedTypes[status.id])`; insert missing template statuses.
  4. For non-template statuses: if unoccupied, set `enabled = false` & `is_default = false`; if occupied by active items, keep `enabled = true` with `applicable_types = occupiedTypes[status.id]` and append after template positions.
  5. Upsert `project_type_defaults` and sync `statuses.is_default` to `task`'s default.
  6. Replace `project_workflow_rules` and `status_transitions`, synthesizing outbound escape edges `(t, statusId -> all template statuses applicable to t)` for every `(statusId, t)` retained solely due to active occupancy whenever `rules[t] = true`.
  7. Run `assertWorkflowInvariants` and insert a `project_audit_events` row (`kind = 'workflow_template_applied'`).
- Update `createProject` in `src/server/projects/access.ts` to accept optional `templateId` (must match `project_id IS NULL`), applying that template's statuses/defaults/rules/transitions in the project creation transaction (and when `templateId` is omitted, inserting both the 3 default statuses and matching `project_type_defaults` rows for `task` / `requirement` / `defect` so every new project satisfies `assertWorkflowInvariants`).
- Update `src/app/admin/page.tsx` and `src/app/admin/actions.ts` to pass `listWorkflowTemplates(actor)` (global templates) into a `<select name="templateId">` (`初始流程模板`) in the `创建项目` strip.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/workflows.test.ts tests/integration/access.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/work-items/templates.ts src/server/projects/access.ts src/app/admin/page.tsx src/app/admin/actions.ts tests/integration/workflows.test.ts
git commit -m "feat(templates): add workflow templates, deadlock-free apply with audit, and admin project template selector"
```

---

### Task 7: Workflow Settings UI, Board & Table Per-Type Adaptation + Table Inline Type-Remap Popover

**Files:**

- Create: `src/app/projects/[projectId]/settings/workflow-actions.ts`, `src/ui/settings/workflow-settings-panel.tsx`
- Modify: `src/app/projects/[projectId]/settings/page.tsx`, `src/ui/management/management.css`, `src/server/views/board.ts`, `src/ui/board/model.ts`, `src/ui/board/board.tsx`, `src/ui/board/status-manager-dialog.tsx`, `src/ui/workspace/create-item-dialog.tsx`, `src/ui/item-detail/item-detail-editor.tsx`, `src/ui/table/actions.ts`, `src/ui/table/work-table.tsx`, `src/ui/table/table.css`, `src/app/projects/[projectId]/actions.ts`, `src/app/projects/[projectId]/page.tsx`, `tests/unit/board.test.ts`
- Test: `tests/unit/board.test.ts`

**Interfaces:**

- Consumes: `workflow-helpers.ts`, `workflows.ts`, `templates.ts` (Tasks 5–6)
- Produces:
  - `buildBoard(statuses, items, swimlanes, filteredTypes?: readonly ItemType[]): BoardResult` in `src/ui/board/model.ts` (hides columns inapplicable when `filteredTypes?.length === 1`)
  - `WorkflowSettingsPanel` in `src/ui/settings/workflow-settings-panel.tsx`
  - `workflow-actions.ts` Server Actions: `saveWorkflowRulesAction`, `setTypeDefaultAction`, `previewTemplateAction`, `applyTemplateAction`, `saveTemplateAction`, `deleteTemplateAction`

- [ ] **Step 1: Write failing unit test for single-type board column filtering**

In `tests/unit/board.test.ts`, add `filters_board_columns_when_single_type_filter_is_active`:

- With statuses `[taskOnly, reqOnly, shared]`, `buildBoard(statuses, items, false, ['requirement'])` renders only `[reqOnly, shared]` columns; `buildBoard(statuses, items, false, [])` and `buildBoard(statuses, items, false, ['task', 'requirement'])` render all 3 enabled columns.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/board.test.ts`
Expected: FAIL because `buildBoard` does not yet filter columns by `filteredTypes`.

- [ ] **Step 3: Implement settings workflow panel, board & create-dialog adaptations, detail editor sync, and table inline type-remap popover**

- **Board & StatusManagerDialog**:
  - Update `buildBoard` (`src/ui/board/model.ts`) and `queryBoard` (`src/server/views/board.ts`) to pass `query.filters.types` into `buildBoard`.
  - Pass `workflow: ProjectWorkflowConfig` into `Board`, `WorkTable`, `CreateItemDialog`, and `ItemDetailPayload`.
  - In `src/ui/board/board.tsx`: filter each card's `流转状态` `<select>` via `allowedStatusOptions`; column-bottom quick-create passes `type: pickQuickCreateType(column.status, config.filters.types)`; surface server `invalid` transition error message verbatim in `updateBoardStatus` (`src/app/projects/[projectId]/actions.ts`).
  - In `src/ui/board/status-manager-dialog.tsx` & `manageProjectStatus`: add `适用类型` checkboxes (`任务 / 需求 / 缺陷`) for creating & editing statuses, plus link `前往项目设置配置流转规则与模板 →`.
- **CreateItemDialog & ItemDetailEditor**:
  - In `src/ui/workspace/create-item-dialog.tsx`: track selected `type`, filter `初始状态` by `applicableTypes`, auto-switch to `workflow.typeDefaults[type]` when current selection becomes inapplicable.
  - In `src/ui/item-detail/item-detail-editor.tsx`: track `selectedType` and `selectedStatusId`; when `selectedType === item.type`, filter status options via `allowedStatusOptions`; when `selectedType !== item.type`, show all enabled statuses applicable to `selectedType` and auto-select `pickRemappedStatus(statuses, selectedType, currentStatusCategory, workflow?.typeDefaults[selectedType])` if current status is inapplicable.
- **WorkTable & TableMutation**:
  - In `src/ui/table/actions.ts`: when `error.code === 'invalid'` and `error.message !== error.code`, return `error.message` directly (so transition/type errors display clearly).
  - In `src/ui/table/work-table.tsx`:
    - Filter row `状态` `<select>` via `allowedStatusOptions(statuses, workflow, row.type, row.statusId)`.
    - Status-group quick-create passes `type: pickQuickCreateType(groupStatus, config.filters.types)`.
    - In `类型` cell `onChange`: if `statuses.find(s => s.id === row.statusId)?.applicableTypes.includes(newType)`, submit `{ type: newType }` immediately; otherwise reset `<select>` visually and open an inline lightweight `<dialog>` / confirmation popover (`切换工作项类型`) pre-selecting `pickRemappedStatus(statuses, newType, row.statusCategory, workflow?.typeDefaults[newType])`, listing all enabled statuses applicable to `newType`, and submitting `{ type: newType, statusId: pickedStatusId }` atomically on confirm (`取消` / `Esc` aborts cleanly).
- **Project Settings (`/settings`)**:
  - Update `changeSettings` (`case 'status'`) in `src/app/projects/[projectId]/actions.ts` to read `form.getAll('applicableTypes')` and pass `applicableTypes` into `saveStatus`.
  - Create `src/app/projects/[projectId]/settings/workflow-actions.ts` and `src/ui/settings/workflow-settings-panel.tsx` aligning with `p3-project-settings.png`:
    - Status list supports `适用类型` checkboxes & per-type default badges (`任务默认` / `需求默认` / `缺陷默认`) while preserving existing status row labels (`状态名`, `保存名称`, `上移`, `下移`, `停用状态`, `启用状态`, `设为默认`) for P0/P1/P2 E2E compatibility.
    - Add type-scoped **流转规则** card: switch `任务 / 需求 / 缺陷`, toggle `限制状态流转`, render `来源状态 → 目标状态` checkbox matrix + `保存流转规则` button.
    - Add **流程模板与配置变更** card: list built-in, shared, and project templates; clicking `应用模板` calls `previewTemplateAction` and opens confirmation `<dialog>` listing conflicts / additions / retained active types / statuses to disable / escape edges before committing `applyTemplateAction`; provide `保存当前流程为模板` form (with `存为工作区共享模板` checkbox visible only when `canAdministerWorkspace(actor)` is true) and delete button for non-builtin owned templates; show recent `project_audit_events` list below.

- [ ] **Step 4: Run unit tests, typecheck, and existing table/board/settings E2E tests**

Run: `npm run typecheck && npm run test:unit && npm run test:e2e -- tests/e2e/board.spec.ts tests/e2e/table.spec.ts tests/e2e/p2-pages-style.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/app/projects/[projectId]/settings/workflow-actions.ts src/ui/settings/workflow-settings-panel.tsx src/app/projects/[projectId]/settings/page.tsx src/ui/management/management.css src/server/views/board.ts src/ui/board/model.ts src/ui/board/board.tsx src/ui/board/status-manager-dialog.tsx src/ui/workspace/create-item-dialog.tsx src/ui/item-detail/item-detail-editor.tsx src/ui/table/actions.ts src/ui/table/work-table.tsx src/ui/table/table.css src/app/projects/[projectId]/actions.ts src/app/projects/[projectId]/page.tsx tests/unit/board.test.ts
git commit -m "feat(workflows-ui): add settings workflow/template UI, board filtering, and table type-remap confirmation"
```

---

### Task 8: Stage B Full E2E Verification Suite & Release Gate

**Files:**

- Create: `tests/e2e/p3-phase-b.spec.ts`
- Modify: (only if existing P2 style assertions require selector sync) `tests/e2e/p2-pages-style.spec.ts`

**Interfaces:**

- Consumes: All Stage B deliverables from Tasks 1–7

- [ ] **Step 1: Write comprehensive Stage B E2E test suite `tests/e2e/p3-phase-b.spec.ts`**

Cover all Stage B journeys + Review Focus #1–#5 + `1280×800` and `390×844` zero horizontal overflow checks:

1. **Detail collaboration**: edit Markdown description with heading/list/code and a `<script>` payload, toggle `预览` and verify rendered markup + escaped text; add/check/rename/reorder/delete checklist items and verify progress bar; post comment using `@` mention picker, edit and soft-delete comment, verify `全部 / 评论 / 操作记录` tabs; archive item and verify comments/checklist remain readable while inputs are hidden.
2. **Token `allow_comments` + live API/MCP**: issue one default token and one token with `允许读取评论` checked on `/settings/tokens`; call `/api/v1/projects/:p/items/:w/comments` and `/api/mcp` `list_item_comments` via `request` fixture, asserting default token gets `403` / `isError: true` (`forbidden`) and opt-in token gets `200` with non-deleted comments and zero email/login/description fields.
3. **Workflow templates & `/admin` creation**: on a project with active `task`, `requirement`, and `defect` items, open `/settings`, click `应用模板` on 「产研分类型流」, verify preview dialog shows retained active types & escape transitions, confirm apply, verify `project_audit_events` entry appears and active requirement can transition into the new flow; save a custom template and verify `/admin` creates a new project using 「标准产研流」.
4. **Enforced transitions, board filtering & table type-remap popover**:
   - On Board with 「产研分类型流」, drag a requirement across a disallowed transition edge and assert rollback + `role="alert"`; filter Board by `需求` and assert defect-only columns are hidden; quick-create in a requirement-only column and assert created item type is `需求`.
   - On Table, switch a defect in `已解决` (`completed`) to `任务`, assert the `切换工作项类型` confirmation popover opens pre-selecting `已完成` (`completed`), confirm, and assert both `type` and `status` update atomically while `/changes` records zero false `reopened` event; bulk-update mixed types to a `task`-only status and assert error alert with zero mutation.
5. **Responsive check**: verify `document.documentElement.scrollWidth <= window.innerWidth` at `1280×800` and `390×844` on `/settings`, `/settings/tokens`, `/admin`, workspace with open detail drawer, and standalone `/items/[itemId]`.

- [ ] **Step 2: Run full Stage B CI verification suite**

Run:

```bash
npm run format:check && npm run lint && npm run typecheck && npm run build && npm run test:unit && npm run test:integration && npm run test:e2e
```

Expected: ALL commands exit `0` with zero errors or regressions across P0, P1, P2, P3-A, and P3-B suites.

- [ ] **Step 3: Commit**

```bash
git add tests/e2e/p3-phase-b.spec.ts
git commit -m "test(e2e): add P3 Phase B collaboration and workflow verification suite"
```
