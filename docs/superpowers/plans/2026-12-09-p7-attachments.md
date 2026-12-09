# P7A 工作项截图与附件支持 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为工作项补齐基于 PostgreSQL 独立二进制分表（`bytea`）的截图粘贴与附件上传、鉴权预览/下载、删除及项目级联清理能力。

**Architecture:** 新增迁移 `013_work_item_attachments.sql`（`work_item_attachments` 元数据表 + `attachment_blobs` 二进制表）；上传走经同源校验的 Route Handler `POST /projects/[projectId]/items/[itemId]/attachments`，下载/预览走带 `ETag` 与严格安全响应头的 `GET /projects/[projectId]/attachments/[attachmentId]`，删除走 Protected Server Action `src/actions/attachments.ts`。UI 层通过模块化新文件实现附件卡、灯箱与剪贴板贴图，并在 `SafeMarkdown` 与拆出的 `CommentBody` 中仅放行同项目站内附件图片。

**Tech Stack:** Next.js App Router (Route Handlers + Server Actions), React 19, TypeScript, PostgreSQL (`pg` + `node-pg-migrate`), Tailwind CSS v4, `shadcn/ui` (`Dialog`), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-p7-attachments-design.md`

## Global Constraints

- 严格遵守 6 层单向依赖：`lib / shared ← components/ui ← server ← actions ← ui ← app`（零跨层环，`src/shared/` 零框架/`pg` 依赖，`src/server/` 零 `next/*`/`react` 依赖）。
- 不修改历史迁移 `db/migrations/001..012`；新增 `013_work_item_attachments.sql` 必须包含 `-- Down Migration` 并在 `tests/arch/ratchet-baseline.json` 登记 SHA-256。
- 严禁增加 `tests/arch/ratchet-baseline.json` 中任意 `@layer legacy` CSS 文件行数；所有新 UI 使用 Tailwind CSS v4 工具类、`--ws-*` 令牌与 `src/components/ui/*`。
- 新增源文件严格 `<= 500` 行；存量 `src/ui/item-detail/item-detail-editor.tsx` 严格 `<= 891` 行、`src/ui/item-detail/activity-section.tsx` 严格 `<= 579` 行。
- 单文件上限 `10 * 1024 * 1024`（10MB），单工作项最多 `30` 个附件；服务端按魔数校验白名单 MIME，禁止 SVG/HTML 内联；`GET` 响应强制 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; sandbox` 与 `Cache-Control: private, no-cache`。
- 不递增 `work_items.version`，不写入 `work_item_events`，不暴露附件给 `/api/v1/*` 或 `/api/mcp`。
- UI 与错误文案使用中文；`1280×800` 与 `390×844` 下零横向溢出。

## Review Focus

1. **伪造扩展名或危险文件（HTML/SVG 改名 `.png`/`.txt`，或含 NUL 字节文本）**：服务端魔数嗅探必须按真实字节拒绝，不信任客户端 `Content-Type`（见 Task 1 测试）。
2. **已被移出项目的成员携带旧 `If-None-Match` ETag 请求附件**：`GET` 路由必须在返回 `304` 之前校验项目读权限，已退出成员必须收到 `404`（见 Task 3 测试）。
3. **跨项目或带路径穿越/外链的图片 URL 注入描述或评论**：`SafeMarkdown` 与 `CommentBody` 必须拒绝渲染任何非当前 `projectId` 或带多余后缀/查询参数的 `<img>`（见 Task 4 测试）。
4. **单工作项达到 30 个附件上限时的并发/边界拦截**：`createItemAttachment` 在 `withProjectWriteTx` 锁内计数，第 31 个必须返回 `conflict` 且不残留 `attachment_blobs`（见 Task 2 测试）。
5. **含 Markdown 特殊字符或非 ASCII 字符的文件名，以及已删图片的引用降级**：插入 alt 需转义 `[]()`，`Content-Disposition` 需剥离 `\r\n` 并做 RFC 5987 编码；删除附件后描述与评论内渲染降级占位块（见 Task 1、Task 4、Task 6 测试）。

---

## File Structure

- Create: `src/shared/attachments.ts` — 附件常量、类型、同项目 URL 构造与严格校验、文件大小格式化、Markdown alt 转义。
- Create: `src/server/work-items/attachment-validation.ts` — 服务端文件头魔数嗅探、扩展名核验、文件名规范化与安全 `Content-Disposition` 构造。
- Create: `db/migrations/013_work_item_attachments.sql` — `work_item_attachments` 与 `attachment_blobs` 表及索引。
- Modify: `tests/arch/ratchet-baseline.json` — 登记 `013_work_item_attachments.sql` SHA-256。
- Create: `src/server/work-items/attachments.ts` — `listItemAttachments`、`createItemAttachment`、`getAttachmentBlob`、`deleteItemAttachment`。
- Modify: `src/server/work-items/detail.ts` — `loadItemDetailPayload` 并行加载 `attachments`。
- Modify: `src/server/projects/lifecycle.ts` — `deleteProject` 事务先删 `attachment_blobs` 与 `work_item_attachments`。
- Create: `src/actions/attachments.ts` — `deleteAttachmentAction`（Protected Server Action）。
- Modify: `tests/support/action-permission-matrix.ts` — 登记 `deleteAttachmentAction`。
- Create: `src/app/projects/[projectId]/items/[itemId]/attachments/route.ts` — `POST` 上传 Route Handler。
- Create: `src/app/projects/[projectId]/attachments/[attachmentId]/route.ts` — `GET` 鉴权预览/下载 Route Handler。
- Modify: `src/ui/item-detail/safe-markdown.tsx` — 支持 `attachmentProjectId` 与 `onPreviewImage`，安全渲染同项目附件图片与失效回退。
- Create: `src/ui/item-detail/comment-body.tsx` — 拆出评论正文渲染组件，同时高亮 `@成员` 与渲染同项目内嵌附件图。
- Create: `src/ui/item-detail/attachment-upload.ts` — 前端 `fetch` 上传、剪贴板/拖拽图片提取、光标处插入 Markdown 工具。
- Create: `src/ui/item-detail/attachment-lightbox.tsx` — 基于 `shadcn/ui Dialog` 的图片大图预览灯箱。
- Create: `src/ui/item-detail/attachments-section.tsx` — 详情页/抽屉「附件」卡片（上传、拖拽、图片网格、文件列表、删除确认、只读态）。
- Modify: `src/ui/item-detail/activity-section.tsx` — 复用 `CommentBody`，为评论输入框增加粘贴/选择图片上传。
- Modify: `src/ui/item-detail/item-detail-editor.tsx` — 挂载 `AttachmentsSection`、描述框粘贴/拖拽贴图、灯箱状态、传入 `attachmentProjectId`。
- Tests: `tests/unit/attachments.test.ts`、`tests/unit/safe-markdown.test.ts`、`tests/integration/attachments.test.ts`、`tests/integration/attachments-routes.test.ts`、`tests/e2e/p7-attachments.spec.ts`。

---

### Task 1: Shared Attachment Contract & Pure Server Magic-Byte Validation

**Files:**

- Create: `src/shared/attachments.ts`
- Create: `src/server/work-items/attachment-validation.ts`
- Test: `tests/unit/attachments.test.ts`

**Interfaces:**

- Consumes: `Id`, `DomainError` from `@/shared/contracts`
- Produces:
  - `src/shared/attachments.ts`:
    - `ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024`
    - `ATTACHMENT_MAX_COUNT_PER_ITEM = 30`
    - `ATTACHMENT_MAX_FILENAME_LENGTH = 200`
    - `WorkItemAttachment = { id: Id; projectId: Id; itemId: Id; uploadedBy: { id: Id; displayName: string }; filename: string; mimeType: string; sizeBytes: number; sha256: string; url: string; isImage: boolean; createdAt: string }`
    - `buildAttachmentUrl(projectId: Id, attachmentId: Id): string`
    - `parseSameProjectAttachmentUrl(rawUrl: string, projectId: Id): { projectId: Id; attachmentId: Id } | null`
    - `isInlineImageMime(mimeType: string): boolean`
    - `formatAttachmentSize(bytes: number): string`
    - `formatMarkdownImageInsert(filename: string, url: string): string`
  - `src/server/work-items/attachment-validation.ts`:
    - `ValidatedAttachment = { filename: string; mimeType: string; sizeBytes: number; sha256: string }`
    - `validateAttachmentUpload(input: { filename: string; buffer: Buffer }): ValidatedAttachment`
    - `buildContentDisposition(disposition: 'inline' | 'attachment', filename: string): string`

- [ ] **Step 1: Write failing unit tests in `tests/unit/attachments.test.ts`**

Cover:

1. `buildAttachmentUrl` returns `/projects/${projectId}/attachments/${attachmentId}` and `parseSameProjectAttachmentUrl` accepts exact match only (rejects another `projectId`, query strings like `?download=1`, fragments, trailing slashes, `../` traversal, external `https://` URLs, non-UUID IDs).
2. `formatAttachmentSize` formats bytes/KB/MB (`512 B`, `248 KB`, `1.5 MB`) and `formatMarkdownImageInsert` escapes `[` `]` `(` `)` `\r` `\n` in alt text so Markdown stays intact.
3. `validateAttachmentUpload` accepts genuine PNG (`89 50 4E 47 0D 0A 1A 0A`), JPEG (`FF D8 FF`), WebP (`RIFF....WEBP`), GIF (`GIF89a`), PDF (`%PDF-1.7`), ZIP/DOCX (`PK\x03\x04` with `.zip`/`.docx`), and valid UTF-8 `.txt`/`.log`/`.md`/`.csv`/`.json` (stored as `text/plain`).
4. `validateAttachmentUpload` rejects with `DomainError('invalid')`: 0-byte buffer, buffer > `10 * 1024 * 1024`, `.svg` (even with `<svg>`), `.html`, `.js`, HTML bytes renamed to `.png`, PNG bytes renamed to `.pdf`, `.txt` containing `\x00` NUL byte, invalid UTF-8 bytes with `.log`, unknown binary extension `.exe`.
5. Filename sanitization strips paths (`../../a/b.png` → `b.png`), control chars/CR/LF, falls back to `screenshot.png` / `attachment.<ext>` when empty, truncates > 200 chars preserving extension.
6. `buildContentDisposition` produces ASCII fallback + RFC 5987 `filename*=UTF-8''...` with no `\r`/`\n` or unescaped quotes.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/attachments.test.ts`
Expected: FAIL (modules do not exist).

- [ ] **Step 3: Implement `src/shared/attachments.ts`**

Keep zero framework / Node / `pg` imports. Use strict lowercase/case-insensitive UUID v4/standard hex UUID regex `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$` (case-insensitive) matching `idSchema` so `parseSameProjectAttachmentUrl` never allows query strings, hashes, or extra path segments.

- [ ] **Step 4: Implement `src/server/work-items/attachment-validation.ts`**

Use `createHash('sha256')` from `node:crypto` and `TextDecoder('utf-8', { fatal: true })` for strict UTF-8 text validation. Enforce exact magic-byte checks first, cross-check extension against detected category (allow extensionless pasted image like `blob` or `image.png` to receive canonical extension `.png`/`.jpg`/`.webp`/`.gif` from magic bytes, while rejecting mismatched explicit extensions like `evil.html` or `fake.png` with HTML bytes).

- [ ] **Step 5: Run unit tests and verify pass**

Run: `npm run test:unit -- tests/unit/attachments.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/shared/attachments.ts src/server/work-items/attachment-validation.ts tests/unit/attachments.test.ts
git commit -m "feat(attachments): add shared contract and magic-byte validation"
```

---

### Task 2: Database Migration `013`, Attachment CRUD Service & Project Delete Cascade

**Files:**

- Create: `db/migrations/013_work_item_attachments.sql`
- Modify: `tests/arch/ratchet-baseline.json`
- Create: `src/server/work-items/attachments.ts`
- Modify: `src/server/work-items/detail.ts`
- Modify: `src/server/projects/lifecycle.ts:200-231`
- Test: `tests/integration/attachments.test.ts`

**Interfaces:**

- Consumes: `validateAttachmentUpload`, `WorkItemAttachment`, `ATTACHMENT_MAX_COUNT_PER_ITEM`, `buildAttachmentUrl`, `isInlineImageMime`, `withProjectWriteTx`, `requireProject`
- Produces:
  - `src/server/work-items/attachments.ts`:
    - `listItemAttachments(actor: Actor, projectId: Id, itemId: Id): Promise<WorkItemAttachment[]>`
    - `createItemAttachment(actor: Actor, projectId: Id, itemId: Id, input: { filename: string; buffer: Buffer }): Promise<WorkItemAttachment>`
    - `getAttachmentBlob(actor: Actor, projectId: Id, attachmentId: Id): Promise<{ attachment: WorkItemAttachment; content: Buffer }>`
    - `deleteItemAttachment(actor: Actor, projectId: Id, itemId: Id, attachmentId: Id): Promise<void>`
  - `src/server/work-items/detail.ts`:
    - `ItemDetailPayload` adds `attachments: WorkItemAttachment[]`

- [ ] **Step 1: Create `db/migrations/013_work_item_attachments.sql` and register its SHA-256**

Write exact Up/Down SQL from spec section 4.1 (`work_item_attachments` + `work_item_attachments_by_item` index + `attachment_blobs` with `ON DELETE CASCADE`), compute SHA-256 via `sha256sum db/migrations/013_work_item_attachments.sql`, and add `"013_work_item_attachments.sql": "<sha256>"` to `tests/arch/ratchet-baseline.json`.

- [ ] **Step 2: Write failing integration tests in `tests/integration/attachments.test.ts`**

Using `withTestDatabase()` from `tests/support/setup-db.ts`:

1. `attachments_crud_and_uploader_or_admin_delete_authorization`: member uploads PNG + TXT; `listItemAttachments` returns metadata ordered by `created_at, id`; `getAttachmentBlob` returns exact binary bytes and `sha256`; `loadItemDetailPayload` includes `attachments`; `work_items.version` and `listItemEvents` remain unchanged; another regular member cannot delete (`forbidden`); uploader can delete; project admin can delete another member's attachment; deleted blob is absent from `attachment_blobs`.
2. `attachments_enforce_project_isolation_and_block_tokens`: non-member and cross-project `getAttachmentBlob(otherProjectId, attachmentId)` throw `not_found`; project read-only token (`actor.kind === 'token'`) cannot list/get/create/delete (`forbidden`).
3. `attachments_readonly_on_archived_item_and_archived_project`: archived item and archived project allow `listItemAttachments` + `getAttachmentBlob`, but reject `createItemAttachment` and `deleteItemAttachment` with `conflict`.
4. `attachments_enforce_30_per_item_limit`: uploading 30 tiny PNGs succeeds, 31st throws `DomainError('conflict')` and `attachment_blobs` count stays 30.
5. `delete_project_cascades_attachments_and_blobs`: after `deleteProject`, both `work_item_attachments` and `attachment_blobs` have 0 rows for that project.

- [ ] **Step 3: Run integration test to verify it fails**

Ensure `postgres-test` is running (`docker compose -f compose.dev.yaml up -d --wait postgres-test`), load `.env.example`, run:
`npm run test:integration -- tests/integration/attachments.test.ts`
Expected: FAIL (`src/server/work-items/attachments.ts` not found).

- [ ] **Step 4: Implement `src/server/work-items/attachments.ts`, wire `detail.ts` and `lifecycle.ts`**

- In `attachments.ts`:
  - Reject `actor.kind !== 'user'` with `DomainError('forbidden')` in all 4 functions (strictly keeping attachments out of token API/MCP surface).
  - `listItemAttachments`: `requireProject(actor, projectId, 'read')`, verify item exists in project, query metadata joined with `accounts` (never join `attachment_blobs`).
  - `createItemAttachment`: run `validateAttachmentUpload` before acquiring DB lock (so bad/oversized files fail fast without locking), then inside `withProjectWriteTx(actor, projectId, 'write', ...)`, verify item exists and `archived_at IS NULL`, check `count(*) < ATTACHMENT_MAX_COUNT_PER_ITEM` (else throw `DomainError('conflict', '单个工作项最多上传 30 个附件')`), insert `work_item_attachments` and `attachment_blobs`.
  - `getAttachmentBlob`: `requireProject(actor, projectId, 'read')`, validate `attachmentId` with `idSchema` (else `not_found`), query `work_item_attachments a join attachment_blobs b on b.attachment_id=a.id join accounts u on u.id=a.uploaded_by where a.project_id=$1 and a.id=$2`.
  - `deleteItemAttachment`: inside `withProjectWriteTx(actor, projectId, 'write', ...)`, verify item exists and `archived_at IS NULL`, fetch `uploaded_by` for `(projectId, itemId, attachmentId)` (else `not_found`), if `uploaded_by !== actor.userId` call `requireProject(actor, projectId, 'admin', client)`, then `delete from work_item_attachments where project_id=$1 and item_id=$2 and id=$3`.
- In `src/server/work-items/detail.ts`: add `listItemAttachments(actor, projectId, itemId)` to the `Promise.all` and return `attachments`.
- In `src/server/projects/lifecycle.ts`: inside `deleteProject`, before `delete from work_items`, add explicit deletes for `attachment_blobs` and `work_item_attachments`.

- [ ] **Step 5: Run integration tests & architecture guards**

Run:

- `npm run test:integration -- tests/integration/attachments.test.ts`
- `npm run test:integration -- tests/integration/project-lifecycle.test.ts`
- `npm run test:unit -- tests/unit/architecture-guards.test.ts`
  Expected: ALL PASS.

- [ ] **Step 6: Commit**

```bash
git add db/migrations/013_work_item_attachments.sql tests/arch/ratchet-baseline.json src/server/work-items/attachments.ts src/server/work-items/detail.ts src/server/projects/lifecycle.ts tests/integration/attachments.test.ts
git commit -m "feat(attachments): add migration, PG blob service, and project delete cascade"
```

---

### Task 3: HTTP Route Handlers (`POST` Upload / `GET` Download) & Delete Server Action

**Files:**

- Create: `src/actions/attachments.ts`
- Modify: `tests/support/action-permission-matrix.ts`
- Create: `src/app/projects/[projectId]/items/[itemId]/attachments/route.ts`
- Create: `src/app/projects/[projectId]/attachments/[attachmentId]/route.ts`
- Test: `tests/integration/attachments-routes.test.ts`

**Interfaces:**

- Consumes: `createItemAttachment`, `getAttachmentBlob`, `deleteItemAttachment`, `buildContentDisposition`, `isInlineImageMime`, `ATTACHMENT_MAX_BYTES`, `requireBusinessActor`, `configuredAppUrl`, `sessionCookie`, `withProtectedAction`
- Produces:
  - `src/actions/attachments.ts`:
    - `deleteAttachmentAction(projectId: Id, itemId: Id, attachmentId: Id): Promise<{ ok: true } | { ok: false; error: string }>`
  - `POST /projects/[projectId]/items/[itemId]/attachments`: `multipart/form-data` (`file`) → `201 { ok: true, attachment: WorkItemAttachment }` or `400/401/403/404/409/413 { ok: false, error: string }`
  - `GET /projects/[projectId]/attachments/[attachmentId]`: returns binary body with `ETag`, `Cache-Control: private, no-cache`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition` (or `304` on matching `If-None-Match` after auth).

- [ ] **Step 1: Write failing route integration tests in `tests/integration/attachments-routes.test.ts`**

Mock `next/headers` (`cookies` returning a real session cookie created via `login` + `changePassword`) or test via helper invoking the `POST` and `GET` handlers with `Request`:

1. `POST` without valid session returns `401`; with wrong `Origin` header returns `403`; with valid `Origin` + PNG `FormData` returns `201` with `{ ok: true, attachment }`; with > 10MB file returns `413`; with `.svg` returns `400`; on archived item returns `409`.
2. `GET` for uploaded PNG returns `200`, `content-type: image/png`, `content-disposition` starting with `inline;`, `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'; sandbox`, `cache-control: private, no-cache`, quoted `etag`; `GET` with `?download=1` returns `content-disposition` starting with `attachment;`.
3. `GET` for uploaded `.txt` returns `content-type: text/plain; charset=utf-8` and `content-disposition` starting with `attachment;` even without `?download=1`.
4. `GET` with matching `If-None-Match` (both strong `"sha256-..."` and weak `W/"sha256-..."`) returns `304` with empty body; after removing the user from the project (`setProjectMembership(..., 'none')`), repeating the exact same `GET` with the cached `If-None-Match` MUST return `404` (never `304`).

- [ ] **Step 2: Run route integration test to verify it fails**

Run: `npm run test:integration -- tests/integration/attachments-routes.test.ts`
Expected: FAIL (route files not found).

- [ ] **Step 3: Implement `src/actions/attachments.ts` and register in `tests/support/action-permission-matrix.ts`**

In `src/actions/attachments.ts`: `'use server'`, implement `deleteAttachmentAction` via `withProtectedAction`, revalidate `/projects/${projectId}` and `/projects/${projectId}/items/${itemId}`, map `DomainError` codes to clear Chinese errors. Register `'src/actions/attachments.ts': { deleteAttachmentAction: { authTier: 'project-write', archivedPolicy: 'reject', domainTarget: 'src/server/work-items/attachments.ts#deleteItemAttachment' } }` in `ACTION_PERMISSION_MATRIX`.

- [ ] **Step 4: Implement `POST` upload and `GET` download Route Handlers**

- `POST /projects/[projectId]/items/[itemId]/attachments/route.ts`:
  - Check `requireBusinessActor(await sessionCookie())`.
  - Check `request.headers.get('origin') === configuredAppUrl().origin` (else `403`).
  - Pre-check `content-length` header > `ATTACHMENT_MAX_BYTES + 1024 * 1024` → `413`.
  - Parse `request.formData()`, verify `file instanceof File`, reject `file.size === 0` (`400`) and `file.size > ATTACHMENT_MAX_BYTES` (`413`).
  - Convert via `Buffer.from(await file.arrayBuffer())`, call `createItemAttachment`, return `201` with `cache-control: private, no-store`.
- `GET /projects/[projectId]/attachments/[attachmentId]/route.ts`:
  - Check `requireBusinessActor(await sessionCookie())` and call `getAttachmentBlob(actor, projectId, attachmentId)` **before** checking `If-None-Match`.
  - Compare `If-None-Match` tokens (stripping optional `W/` prefix) against `"sha256-${attachment.sha256}"`; return `304` with security/cache headers if matched.
  - Otherwise return `new Response(new Uint8Array(content), { status: 200, headers })` with `Content-Type` (`text/plain; charset=utf-8` when `mimeType === 'text/plain'`), `Content-Length`, `ETag`, `Cache-Control: private, no-cache`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition`.

- [ ] **Step 5: Run route integration tests, permission matrix & architecture guards**

Run:

- `npm run test:integration -- tests/integration/attachments-routes.test.ts`
- `npm run test:unit -- tests/unit/architecture-guards.test.ts`
  Expected: ALL PASS.

- [ ] **Step 6: Commit**

```bash
git add src/actions/attachments.ts tests/support/action-permission-matrix.ts src/app/projects/[projectId]/items/[itemId]/attachments/route.ts src/app/projects/[projectId]/attachments/[attachmentId]/route.ts tests/integration/attachments-routes.test.ts
git commit -m "feat(attachments): add upload/download route handlers and delete action"
```

---

### Task 4: Safe Same-Project Image Rendering (`SafeMarkdown` & `CommentBody`)

**Files:**

- Modify: `src/ui/item-detail/safe-markdown.tsx`
- Create: `src/ui/item-detail/comment-body.tsx`
- Test: `tests/unit/safe-markdown.test.ts`

**Interfaces:**

- Consumes: `Id` from `@/shared/contracts`, `parseSameProjectAttachmentUrl` from `@/shared/attachments`, `WorkItemComment` from `@/server/work-items/comments`, `ProjectMember` from `@/server/projects/access`
- Produces:
  - `SafeMarkdown({ source, className, attachmentProjectId, onPreviewImage }: { source: string; className?: string; attachmentProjectId?: Id; onPreviewImage?: (image: { src: string; alt: string }) => void })`
  - `AttachmentInlineImage({ src, alt, compact, onPreviewImage }: { src: string; alt: string; compact?: boolean; onPreviewImage?: (image: { src: string; alt: string }) => void })` (exported for reuse in `CommentBody`)
  - `CommentBody({ projectId, comment, members, onPreviewImage }: { projectId: Id; comment: WorkItemComment; members: ProjectMember[]; onPreviewImage?: (image: { src: string; alt: string }) => void })`

- [ ] **Step 1: Add failing unit tests to `tests/unit/safe-markdown.test.ts`**

Add tests verifying:

1. Without `attachmentProjectId`, `![截图](/projects/${p1}/attachments/${a1})` still degrades to `<span>截图</span>` (100% backward compatible).
2. With `attachmentProjectId={p1}`, `![截图](/projects/${p1}/attachments/${a1})` renders `<img src="/projects/${p1}/attachments/${a1}" alt="截图" ...>`.
3. With `attachmentProjectId={p1}`, cross-project `![越权](/projects/${p2}/attachments/${a1})`, query-suffixed `![参数](/projects/${p1}/attachments/${a1}?download=1)`, external `![外链](https://evil.example/x.png)`, and `![内联](data:image/png;base64,AA==)` all degrade to `<span>` with zero `<img>` tag in rendered HTML.
4. `CommentBody` highlights `@成员` AND renders inline `<img>` for `![复现](/projects/${p1}/attachments/${a1})`, while rendering cross-project / external Markdown image syntax and `<script>` as literal text.

- [ ] **Step 2: Run unit test to verify new cases fail**

Run: `npm run test:unit -- tests/unit/safe-markdown.test.ts`
Expected: FAIL on new tests.

- [ ] **Step 3: Update `src/ui/item-detail/safe-markdown.tsx` and create `src/ui/item-detail/comment-body.tsx`**

- In `safe-markdown.tsx`:
  - Add `AttachmentInlineImage` client component tracking `failed` state (`onError` renders a subtle bordered fallback block `图片已删除或无法加载` with alt text); wraps `<img>` in a clickable `<button type="button">` when `onPreviewImage` is provided (so clicking opens lightbox with full keyboard accessibility).
  - In `SafeMarkdown`, `urlTransform` allows `isSafeMarkdownHref(url)` OR `(attachmentProjectId && parseSameProjectAttachmentUrl(url, attachmentProjectId) !== null)`.
  - In `img({ src, alt })`, check `attachmentProjectId && typeof src === 'string' && parseSameProjectAttachmentUrl(src, attachmentProjectId) !== null`; if valid render `<AttachmentInlineImage />`, else `<span>{alt ?? ''}</span>`.
  - Keep `a({ href, children })` strictly `isSafeMarkdownHref(href)` so arbitrary links remain external `http(s)` only.
  - Keep `safe-markdown.tsx` <= 460 lines.
- In `comment-body.tsx`:
  - Move `mentionPattern` and `CommentBody` out of `activity-section.tsx`.
  - Split comment body by strict same-project Markdown image token `/!\[([^\]]*)\]\((\/projects\/[0-9a-fA-F-]{36}\/attachments\/[0-9a-fA-F-]{36})\)/g`, verify `parseSameProjectAttachmentUrl(url, projectId) !== null`, render `<AttachmentInlineImage compact />` for matched tokens and apply `@mention` highlighting to text segments.

- [ ] **Step 4: Run unit tests**

Run: `npm run test:unit -- tests/unit/safe-markdown.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/item-detail/safe-markdown.tsx src/ui/item-detail/comment-body.tsx tests/unit/safe-markdown.test.ts
git commit -m "feat(attachments): allow safe same-project attachment images in markdown and comments"
```

---

### Task 5: Attachments UI, Lightbox, Clipboard/Drag-Drop Paste & Detail Wiring

**Files:**

- Create: `src/ui/item-detail/attachment-upload.ts`
- Create: `src/ui/item-detail/attachment-lightbox.tsx`
- Create: `src/ui/item-detail/attachments-section.tsx`
- Modify: `src/ui/item-detail/activity-section.tsx`
- Modify: `src/ui/item-detail/item-detail-editor.tsx`

**Interfaces:**

- Consumes: `WorkItemAttachment`, `ATTACHMENT_MAX_BYTES`, `ATTACHMENT_MAX_COUNT_PER_ITEM`, `formatAttachmentSize`, `formatMarkdownImageInsert`, `deleteAttachmentAction`, `CommentBody`, `SafeMarkdown`, `Dialog`/`DialogContent`/`DialogHeader`/`DialogTitle` from `@/components/ui/dialog`, `notifySuccess` from `@/ui/workspace/toast`
- Produces:
  - `src/ui/item-detail/attachment-upload.ts`:
    - `uploadItemAttachment(projectId: Id, itemId: Id, file: File): Promise<{ ok: true; attachment: WorkItemAttachment } | { ok: false; error: string }>`
    - `extractClipboardImages(data: DataTransfer | null): File[]`
    - `insertTextAtSelection(current: string, insert: string, start: number, end: number): { value: string; cursor: number }`
  - `src/ui/item-detail/attachment-lightbox.tsx`:
    - `AttachmentLightbox({ image, onClose }: { image: { src: string; alt: string; filename?: string; sizeBytes?: number } | null; onClose: () => void })`
  - `src/ui/item-detail/attachments-section.tsx`:
    - `AttachmentsSection({ projectId, itemId, attachments, currentUserId, isProjectAdmin, readOnly, onAttachmentsChange, onPreviewImage })`

- [ ] **Step 1: Implement `attachment-upload.ts` and `attachment-lightbox.tsx`**

- `attachment-upload.ts`: pre-check `file.size === 0` / `file.size > ATTACHMENT_MAX_BYTES` with instant Chinese message; `POST /projects/${projectId}/items/${itemId}/attachments` via `fetch` with `FormData`; parse `{ ok, attachment, error }` safely. Provide `extractClipboardImages` (checks `data.items` with `kind === 'file' && type.startsWith('image/')`, falls back to `data.files` images) and `insertTextAtSelection`.
- `attachment-lightbox.tsx`: wrap in `shadcn/ui Dialog`, render full-size `<img>` constrained to `max-h-[75vh] max-w-full object-contain`, header with filename/alt, footer with download link (`${image.src}?download=1`) and close button. All Tailwind v4 + `--ws-*` tokens.

- [ ] **Step 2: Implement `attachments-section.tsx`**

- Card uses existing `.app-card` shell + Tailwind v4 interior layout (zero edits to any `.css` file!).
- Header: `附件` title + `${attachments.length} / ${ATTACHMENT_MAX_COUNT_PER_ITEM}` counter + hidden `<input type="file" multiple>` + `上传附件` button (hidden when `readOnly` or at 30 limit).
- Drag-and-drop onto card uploads dropped files sequentially with inline uploading indicator (`正在上传…`) and inline `role="alert"` on error.
- Split display:
  - Image attachments (`attachment.isImage`): responsive thumbnail grid (`grid-cols-2 sm:grid-cols-3 gap-3`), clicking image opens lightbox, footer shows truncated filename, size, download link (`?download=1`), and delete button (visible only when `!readOnly && (attachment.uploadedBy.id === currentUserId || isProjectAdmin)`).
  - Non-image attachments: compact list rows with `FileText` icon, filename, `formatAttachmentSize`, uploader displayName, `LocalTime`, download link, and delete button.
- Deleting calls `deleteAttachmentAction` after inline confirmation (or lightweight `Dialog` confirmation stating「如果描述或评论引用了此图片，删除后引用处将不再显示」), removes from local state, and calls `notifySuccess('已删除附件')`.

- [ ] **Step 3: Wire `activity-section.tsx` and `item-detail-editor.tsx` (respecting line ratchets!)**

- In `activity-section.tsx`:
  - Replace local `mentionPattern` and `CommentBody` with import from `./comment-body` (saves ~40 lines!).
  - Add optional props `onAttachmentUploaded?: (attachment: WorkItemAttachment) => void` and `onPreviewImage?: (image: { src: string; alt: string }) => void`.
  - In `CommentForm`, add `onPaste` handler for clipboard images + a subtle `插入图片` button (`<input type="file" accept="image/png,image/jpeg,image/webp,image/gif">`); on upload success, insert `formatMarkdownImageInsert(att.filename, att.url)` at cursor via `updateDraft` and call `onAttachmentUploaded(att)`.
  - Pass `projectId` and `onPreviewImage` to `<CommentBody />`.
- In `item-detail-editor.tsx`:
  - Maintain `attachments` state keyed by `item.id` (reset/sync when `initialDetail.item.id` or `initialDetail.attachments` updates) and `previewImage` state for `<AttachmentLightbox />`.
  - Render `<AttachmentsSection />` inside the main column right below the description card (in both editable and read-only modes).
  - Bind `onPaste` and `onDrop` on the description `<textarea>` (delegating upload & insertion to `attachment-upload.ts` helpers to keep `item-detail-editor.tsx` diff tiny and strictly `<= 891` lines!).
  - Pass `attachmentProjectId={project.id}` and `onPreviewImage={setPreviewImage}` to both editable preview and read-only `<SafeMarkdown />`.
  - Pass `onAttachmentUploaded` and `onPreviewImage` to `<ActivitySection />`.
  - Render `<AttachmentLightbox image={previewImage} onClose={() => setPreviewImage(null)} />`.

- [ ] **Step 4: Run `npm run check` (format, lint, typecheck, all unit tests including line & CSS ratchets)**

Run: `npm run check`
Expected: PASS (0 lint errors, 0 type errors, `architecture-guards.test.ts` and `css-layers.test.ts` pass, all unit tests pass).

- [ ] **Step 5: Commit**

```bash
git add src/ui/item-detail/attachment-upload.ts src/ui/item-detail/attachment-lightbox.tsx src/ui/item-detail/attachments-section.tsx src/ui/item-detail/activity-section.tsx src/ui/item-detail/item-detail-editor.tsx
git commit -m "feat(attachments): add attachment panel, lightbox, and paste-to-upload in editor and comments"
```

---

### Task 6: Playwright E2E Verification & Full Gate (`npm run verify`)

**Files:**

- Create: `tests/e2e/p7-attachments.spec.ts`

**Interfaces:**

- Consumes: full running app against `kanban_test` DB

- [ ] **Step 1: Write Playwright E2E test `tests/e2e/p7-attachments.spec.ts`**

Follow existing `tests/e2e/p6-phase-a.spec.ts` login/setup conventions and test:

1. Open an active work item in the workspace slide-over drawer:
   - Upload a valid 1x1 PNG and a `.txt` log file via the `附件` file input; assert count becomes `2 / 30`, PNG thumbnail renders (`naturalWidth > 0`), and `.txt` file appears in list with download link returning `Content-Disposition: attachment`.
   - Click the PNG thumbnail → lightbox dialog opens with full image → press `Escape` to close.
   - Simulate pasting a PNG image into the description textarea (`ClipboardEvent` with `DataTransfer` PNG file) → Markdown image link is inserted → switch to `预览` → verify `<img>` renders with `naturalWidth > 0` → click `保存工作项` → reload/reopen drawer and confirm image still renders.
   - Simulate pasting a PNG image into the comment box and submit comment → verify comment displays rendered thumbnail image.
   - Delete an uploaded image attachment → confirm attachment disappears and its reference in Markdown/comment degrades cleanly to the fallback placeholder (`图片已删除或无法加载`).
2. Archive the work item → verify `上传附件` and delete buttons are hidden while existing attachment remains viewable/downloadable.
3. Verify zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`) on item detail page at `1280×800` and `390×844`.

- [ ] **Step 2: Run E2E spec in isolation**

Run: `npm run test:e2e -- tests/e2e/p7-attachments.spec.ts`
Expected: PASS.

- [ ] **Step 3: Run full verification gate (`npm run verify`)**

Run: `npm run verify`
Expected: PASS (`check` + `build` + full `test:integration` + full `test:e2e`).

- [ ] **Step 4: Commit**

```bash
git add tests/e2e/p7-attachments.spec.ts
git commit -m "test(attachments): add Playwright E2E coverage for uploads, paste, lightbox, and readonly"
```
