# P7A · 工作项截图与附件支持设计

日期：2026-12-09  
基线：P0–P6 全部交付（迁移至 `012_project_item_templates.sql`，6 层单向架构 + Tailwind CSS v4 + `shadcn/ui` Base UI 底座）  
视觉基线：严格沿用 [`Team Kanban Light Workspace`](../../../.stitch/DESIGN.md) 固定浅色工作台视觉体系与 `--ws-*` 令牌

---

## 1. 背景、目标与取舍（Intent & Why）

P0–P6 已打通约 10 人内网研发团队的工作项管理、协作评论、分类型流程、统计与跨项目人力、项目全生命周期，但在日常提缺陷（Defect）与需求评审时仍有一个高频断层：

- **无法贴截图与传附件**：`work_items.description` 与评论仅支持纯文本和外链，[safe-markdown.tsx](../../../src/ui/item-detail/safe-markdown.tsx) 为防 XSS 禁用了所有 `<img>` 渲染，研发无法直接 `Ctrl+V` 贴复现截图或上传日志、原型文档。
- **内网单机部署约束**：系统以 Docker Compose + PostgreSQL 17 单机部署（[compose.yaml](../../../compose.yaml)），且备份/恢复演练完全围绕单文件 `pg_dump`（[deployment.md](../../deployment.md)）进行；日常附件以**截图为主**，辅以少量日志与小文档。

### Goals（本轮达成目标）

1. **PostgreSQL 独立分表存储（迁移 `013_work_item_attachments.sql`）**：元数据表 `work_item_attachments` 与二进制分表 `attachment_blobs`（`bytea`）分离，保持单库原子事务与 `pg_dump` 零改造备份。
2. **完整上传、鉴权读取与删除链路**：
   - 上传：经同源校验的 Route Handler `POST /projects/[projectId]/items/[itemId]/attachments`，支持单文件 ≤ 10MB、单工作项最多 30 个附件、服务端文件头魔数校验与安全文件名规范化。
   - 读取：经项目读权限校验的 Route Handler `GET /projects/[projectId]/attachments/[attachmentId]`，支持 `ETag` / `304` 私有缓存、严格安全响应头、安全光栅图片内联预览与非图片强制下载。
   - 删除：经 Protected Server Action `deleteAttachmentAction` 删除（上传者本人或项目管理员可删），级联清理二进制分表。
3. **详情页/抽屉「附件」区与无缝粘贴截图体验**：
   - 工作项详情（独立页与右侧抽屉共用）新增「附件」卡片：支持选择文件上传、拖拽上传、图片缩略图点击放大预览（灯箱）、下载、删除；已归档工作项与已归档项目保持只读浏览/下载、禁止上传与删除。
   - **描述编辑框与评论输入框支持直接 `Ctrl+V` 粘贴剪贴板截图**（以及拖拽图片到编辑框）：自动上传为当前工作项附件，并在光标位置插入站内安全图片 Markdown（`![截图](/projects/<projectId>/attachments/<id>)`）。
   - `SafeMarkdown` 与评论正文安全放行**仅限同项目**的站内附件图片渲染，同时继续彻底屏蔽外链图片、`data:`、SVG/HTML 内联与危险链接协议。
4. **项目物理删除级联清理**：[lifecycle.ts](../../../src/server/projects/lifecycle.ts) 的 `deleteProject` 事务同步清除 `attachment_blobs` 与 `work_item_attachments`，确保删除项目零残留。

### Non-Goals（明确不做）

- 不挂载额外的 Docker 文件持久化卷，不接入对象存储（S3/MinIO）。
- 不支持超大文件（> 10MB）、录屏视频、安装包、分片断点续传。
- 不支持 SVG/HTML 内联渲染、PDF/Office 在线文档预览、图片标注/裁剪编辑器。
- 不在「新建工作项弹窗」阶段提供附件上传（保持新建轻快，建单后在详情抽屉或独立页贴图/传附件）。
- 不把附件二进制或下载链接暴露给 `/api/v1/*` 与 `/api/mcp`（严格维持外部 AI/API 只读元数据边界，不触碰 OpenAPI 契约）。
- 不为附件上传/删除递增 `work_items.version`，也不写入 `work_item_events`（与评论、验收清单一致，避免乐观锁冲突与 `/changes` 审计口径污染）。

### Anti-Goals（绝不可破坏的底线）

- **绝不引入 XSS、内容嗅探或跨项目图片越权（IDOR）**：禁止任何外链 `<img>`、禁止 SVG/HTML 内联；下载路由强制 `X-Content-Type-Options: nosniff` 与 `Content-Security-Policy: default-src 'none'; sandbox`；`GET` 路由必须同时校验项目成员读权限与 `(project_id, id)` 归属匹配；`SafeMarkdown` 与评论仅渲染严格匹配当前 `projectId` 的附件路径。
- **绝不破坏单库原子备份与项目删除完整性**：事务回滚或彻底删除项目后不得残留任何 `attachment_blobs`。
- **绝不退化详情与列表查询性能**：列表、看板、表格、统计与详情元数据加载严禁 `JOIN attachment_blobs`。
- **绝不突破机器守卫与棘轮**：不修改 `001..012` 迁移；`013_work_item_attachments.sql` 含完整 `-- Down Migration` 并登记 SHA-256；不增加任何 `@layer legacy` CSS 文件行数；新增源文件遵守 `<= 500` 行，存量 `item-detail-editor.tsx`（上限 891 行）与 `activity-section.tsx`（上限 579 行）不得突破棘轮上限；桌面端 `1280×800` 与窄屏 `390×844` 零横向溢出。

---

## 2. 路线方案对比（Approaches）

| 方案                                                 | 做法                                                                                                                                                              | 取舍                                                                                                                                                                                                                |
| :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **方案 1：PostgreSQL 独立分表存储 `bytea`（已选）**  | 元数据表 `work_item_attachments` 与二进制分表 `attachment_blobs` 分离；单文件上限 10MB，面向截图、日志与小文档；通过鉴权 Route Handler 返回并带 `ETag` 私有缓存。 | 单库原子事务、删除项目零孤儿文件、`compose.yaml` 与 `./scripts/backup.sh` / `restore.sh` 零改造、免疫路径穿越与容器卷 UID 权限问题；缺点是不适合上传几十/上百 MB 的大视频或安装包（符合本团队「主要贴截图」场景）。 |
| 方案 2：Docker 本地卷存文件 + 数据库存元数据（放弃） | `compose.yaml` 新增 `uploads-data` 持久化卷，`web` 容器流式读写磁盘文件，DB 仅存路径与元数据。                                                                    | 支持更大文件且数据库体积更轻；但备份/恢复需改为「DB + 文件卷」双份一致性方案，删除项目与上传中断需额外处理孤儿文件清理与 `USER node` 目录权限，运维与测试复杂度显著增加。                                           |

---

## 3. 架构约束与模块拆分（Constraints & Layout）

遵循仓库 6 层单向依赖（`lib / shared ← components/ui ← server ← actions ← ui ← app`）：

1. **`src/shared/attachments.ts`**（零框架/`pg` 依赖）：
   - 常量：`ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024`（10MB）、`ATTACHMENT_MAX_COUNT_PER_ITEM = 30`、`ATTACHMENT_MAX_FILENAME_LENGTH = 200`。
   - 类型：`WorkItemAttachment`、`AttachmentInlineImage`、`AllowedAttachmentMime`。
   - 纯函数：`buildAttachmentUrl(projectId, attachmentId)`、`parseSameProjectAttachmentUrl(url, projectId)`（严格正则校验 UUID，禁止查询参数绕过或路径穿越）、`isInlineImageMime(mimeType)`、`formatAttachmentSize(bytes)`。
2. **`src/server/work-items/attachment-validation.ts`**（纯服务端校验）：
   - 文件头魔数嗅探（magic bytes）+ 扩展名交叉核验，判定最终存储 `mimeType`（绝不盲信浏览器上传的 `Content-Type`）。
   - 文件名规范化（剥离路径分隔符 `/`/`\`、控制字符、NUL 字符，空名回退为 `screenshot.<ext>` / `attachment.<ext>`，截断至 200 字符）。
3. **`src/server/work-items/attachments.ts`**：
   - `listItemAttachments(actor, projectId, itemId)`：项目读权限校验，仅查元数据表（按 `created_at ASC, id ASC`），不碰 `attachment_blobs`。
   - `createItemAttachment(actor, projectId, itemId, file)`：`withProjectWriteTx(actor, projectId, 'write', ...)` 内校验工作项存在且未归档、校验单工作项附件数 `< 30`、校验字节内容与大小、计算 `sha256`、写入 `work_item_attachments` 与 `attachment_blobs`。
   - `getAttachmentBlob(actor, projectId, attachmentId)`：项目读权限校验，联查元数据与二进制，返回 `{ attachment, content: Buffer }`（缺失或跨项目统一抛 `DomainError('not_found')`）。
   - `deleteItemAttachment(actor, projectId, itemId, attachmentId)`：`withProjectWriteTx(actor, projectId, 'write', ...)` 内校验工作项未归档、附件存在、且当前用户为上传者本人或项目管理员后删除（外键级联删除 `attachment_blobs`）。
4. **`src/server/work-items/detail.ts`**：
   - `loadItemDetailPayload` 并行调用 `listItemAttachments(actor, projectId, itemId)`，在 `ItemDetailPayload` 中新增 `attachments: WorkItemAttachment[]`。
5. **`src/server/projects/lifecycle.ts`**：
   - `deleteProject` 事务在删除 `work_items` 之前，显式执行：
     ```sql
     DELETE FROM attachment_blobs WHERE attachment_id IN (
       SELECT id FROM work_item_attachments WHERE project_id = $1
     );
     DELETE FROM work_item_attachments WHERE project_id = $1;
     ```
6. **`src/actions/attachments.ts`**（`'use server'`）：
   - `deleteAttachmentAction(projectId, itemId, attachmentId)`：走 `withProtectedAction` + `revalidatePath`，并同步登记至 `tests/support/action-permission-matrix.ts`。
7. **Route Handlers（`src/app/`）**：
   - `src/app/projects/[projectId]/items/[itemId]/attachments/route.ts`：`POST` 接收 `multipart/form-data` 上传（绕开 Server Action 默认 1MB 体积上限）。
   - `src/app/projects/[projectId]/attachments/[attachmentId]/route.ts`：`GET` 鉴权返回二进制图片/文件。
8. **UI 组件（`src/ui/item-detail/`，全量使用 Tailwind CSS v4 与 `src/components/ui/*`，不修改任何 `.css` 文件）**：
   - `src/ui/item-detail/attachment-upload.ts`：前端上传 `fetch` 封装、剪贴板/拖拽图片提取、光标处插入 Markdown 文本工具。
   - `src/ui/item-detail/attachment-lightbox.tsx`：基于 `shadcn/ui Dialog` 的图片大图预览灯箱（支持键盘 `Esc` 关闭、显示文件名/大小、一键下载）。
   - `src/ui/item-detail/attachments-section.tsx`：工作项详情「附件」卡片（选择文件、拖拽区、图片缩略图网格 + 普通文件列表、删除确认、只读态展示）。
   - `src/ui/item-detail/comment-body.tsx`：从 `activity-section.tsx` 拆出评论正文渲染组件（顺带降低 `activity-section.tsx` 行数，远离 579 行棘轮上限），同时高亮 `@成员` 与安全渲染同项目内嵌附件图片缩略图（点击可放大）。
   - `src/ui/item-detail/safe-markdown.tsx`：为 `SafeMarkdown` 新增可选属性 `attachmentProjectId?: Id`；仅当 `attachmentProjectId` 传入且 `src` 通过 `parseSameProjectAttachmentUrl(src, attachmentProjectId)` 时渲染安全 `<img>`（带加载失败回退提示「图片已删除或无法加载」与点击放大回调）。
   - `src/ui/item-detail/item-detail-editor.tsx`：仅做极薄接入（挂载 `AttachmentsSection`、给描述 `<textarea>` 绑定 `onPaste`/`onDrop`、给 `SafeMarkdown` 传入 `attachmentProjectId={project.id}`），将状态或辅助抽到外部以严格保持行数 `<= 891`。

---

## 4. 详细设计

### 4.1 数据库迁移（`db/migrations/013_work_item_attachments.sql`）

```sql
-- Up Migration
CREATE TABLE work_item_attachments (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  item_id uuid NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES accounts(id),
  filename text NOT NULL CHECK (length(btrim(filename)) BETWEEN 1 AND 200),
  mime_type text NOT NULL CHECK (length(btrim(mime_type)) BETWEEN 1 AND 120),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (project_id, item_id) REFERENCES work_items(project_id, id)
);

CREATE INDEX work_item_attachments_by_item
  ON work_item_attachments(project_id, item_id, created_at ASC, id ASC);

CREATE TABLE attachment_blobs (
  attachment_id uuid PRIMARY KEY REFERENCES work_item_attachments(id) ON DELETE CASCADE,
  content bytea NOT NULL CHECK (octet_length(content) > 0 AND octet_length(content) <= 10485760)
);

-- Down Migration
DROP TABLE attachment_blobs;
DROP TABLE work_item_attachments;
```

- **外键与约束说明**：
  - `work_item_attachments` 使用复合外键 `(project_id, item_id) REFERENCES work_items(project_id, id)`，与 `work_item_comments`、`work_item_checklists` 完全一致，杜绝跨项目挂错工作项。
  - `attachment_blobs` 独立建表，PostgreSQL 自动对大 `bytea` 启用 TOAST；`ON DELETE CASCADE` 保证删除元数据行时二进制同步原子清理。
  - 需同步登记 `013_work_item_attachments.sql` 的 SHA-256 到 `tests/arch/ratchet-baseline.json`。

### 4.2 文件类型白名单与魔数校验规则

服务端忽略客户端声明的 `file.type`，按实际二进制前若干字节 + 扩展名判定最终 `mime_type`：

| 类别                        | 允许存储的 `mime_type`                                  | 文件头魔数 / 内容校验                                            | 响应 `Content-Disposition`                   |
| :-------------------------- | :------------------------------------------------------ | :--------------------------------------------------------------- | :------------------------------------------- |
| 光栅图片（可内联）          | `image/png`                                             | `89 50 4E 47 0D 0A 1A 0A`                                        | 默认 `inline`；`?download=1` 时 `attachment` |
| 光栅图片（可内联）          | `image/jpeg`                                            | `FF D8 FF`                                                       | 默认 `inline`；`?download=1` 时 `attachment` |
| 光栅图片（可内联）          | `image/webp`                                            | `52 49 46 46 .. .. .. .. 57 45 42 50`（`RIFF....WEBP`）          | 默认 `inline`；`?download=1` 时 `attachment` |
| 光栅图片（可内联）          | `image/gif`                                             | `GIF87a` 或 `GIF89a`                                             | 默认 `inline`；`?download=1` 时 `attachment` |
| PDF 文档                    | `application/pdf`                                       | `%PDF-`                                                          | 强制 `attachment`                            |
| ZIP / Office 文档           | `application/zip`（或 OpenXML `.docx`/`.xlsx`/`.pptx`） | `50 4B 03 04`（含 `.zip`/`.docx`/`.xlsx`/`.pptx` 白名单扩展名）  | 强制 `attachment`                            |
| 纯文本 / 日志 / 表格 / JSON | `text/plain`（对应 `.txt`/`.log`/`.md`/`.csv`/`.json`） | 必须合法 UTF-8 且不含 NUL 字节（`\x00`），禁止以未允许扩展名伪装 | 强制 `attachment`                            |

- **明确拒绝**（返回 HTTP `400` 与清晰中文提示）：
  - 空文件（0 字节）、超过 10MB（返回 HTTP `413`）；
  - `.svg` / `.html` / `.htm` / `.xml` / `.js` / `.mjs` / 可执行脚本及任何不在上述白名单内的二进制格式；
  - 扩展名与实际魔数不匹配的文件（例如把 HTML 改成 `.png`）。

### 4.3 HTTP Route Handler 契约

#### 上传：`POST /projects/[projectId]/items/[itemId]/attachments`

- **鉴权与 CSRF**：
  1. `requireBusinessActor(await sessionCookie())`（未登录 `401`，需改密 `403`）；
  2. 同源校验：`request.headers.get('origin') === configuredAppUrl().origin`（不匹配返回 `403`）；
  3. 读取 `Content-Length`（若显式大于 `11 * 1024 * 1024` 提前返回 `413`），解析 `request.formData()` 取 `file` 字段（`File` 实例）；
  4. 检查 `file.size === 0`（`400`）或 `file.size > 10 * 1024 * 1024`（`413`）；
  5. 调用 `createItemAttachment(actor, projectId, itemId, { filename, buffer })`；
  6. 成功返回 `201 Created` JSON：`{ ok: true, attachment: WorkItemAttachment }`（响应头 `cache-control: private, no-store`）。
- **错误状态码映射**：`invalid` → `400`、`unauthenticated` → `401`、`forbidden` → `403`、`not_found` → `404`、`conflict`（工作项已归档 / 项目已归档 / 超出 30 个附件上限）→ `409`，统一返回 `{ ok: false, error: '<中文说明>' }`。

#### 读取：`GET /projects/[projectId]/attachments/[attachmentId]`

- **鉴权**：`requireBusinessActor(await sessionCookie())` + `getAttachmentBlob(actor, projectId, attachmentId)`（非项目成员或跨项目 ID 统一返回 `404` 避免暴露存在性）。
- **缓存协商**：
  - `ETag: "sha256-${attachment.sha256}"`
  - 若请求头 `If-None-Match` 匹配该 `ETag`，返回 `304 Not Modified`（仍必须先完成权限校验，确保成员被移出项目后立即失效！）。
  - `Cache-Control: private, no-cache`（浏览器缓存二进制本体但每次必经服务端校验权限并快速返回 `304`，兼顾安全即时撤销与内网加载速度）。
- **安全响应头**：
  - `Content-Type: ${attachment.mimeType}`（纯文本类统一 `text/plain; charset=utf-8`）
  - `X-Content-Type-Options: nosniff`
  - `Content-Security-Policy: default-src 'none'; sandbox`
  - `Content-Disposition: ${isInline ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`（其中 `isInline = isInlineImageMime(attachment.mimeType) && searchParams.get('download') !== '1'`）。

### 4.4 详情页、粘贴截图与安全渲染交互

1. **附件区块（`AttachmentsSection`）**：
   - 位置：工作项详情主栏，位于「详情描述」卡片下方、「子工作项 / 验收清单 / 评论动态」上方（便于缺陷/需求打开抽屉第一时间看到截图）。
   - 展示：
     - 标题行：`附件 (N / 30)` + 右侧「上传附件」按钮（隐藏 `<input type="file" multiple>`，支持一次选多张图顺序上传；只读态隐藏）。
     - 拖拽高亮区：将本地文件拖入附件卡时显示浅蓝虚线框提示「松开上传附件」。
     - **图片缩略图网格**：`isInlineImageMime` 附件以卡片缩略图展示（`loading="lazy"`），点击打开 `AttachmentLightbox` 大图预览，悬浮/底部提供「下载」和「删除」（仅上传者或项目管理员可见；删除前经轻量确认提示，若该图被描述/评论引用则说明引用处将不再显示图片）。
     - **其他文件列表**：展示文件图标、文件名、可读大小（如 `248 KB`）、上传人、上传时间、「下载」链接与「删除」按钮。
2. **描述编辑器与评论输入框粘贴/拖拽截图**：
   - 在描述 `<textarea>`（编辑态）监听 `onPaste` 和 `onDrop`：检测 `clipboardData.items` / `dataTransfer.files` 中是否包含图片文件；若包含图片，阻止默认粘贴、显示「正在上传截图…」轻状态、调用 `POST /projects/[projectId]/items/[itemId]/attachments` 上传成功后：
     - 在光标处插入 `\n![${safeAlt}](${attachment.url})\n`（确保 Markdown 语法与前后文本分离）；
     - 同步把新 `WorkItemAttachment` 追加到页面当前附件列表状态（无需等待整页刷新，切到「预览」立即看见清晰图片；如用户最后没点「保存工作项」，图片仍安全留在附件区可查看或删除）。
   - 在评论输入框监听 `onPaste`（及提供小图标按钮「插入图片」）：粘贴图片时自动上传到当前工作项附件区，并在评论光标处插入 `![${safeAlt}](${attachment.url})`；同步更新附件区列表。
   - **已归档/只读态**：禁用所有粘贴与上传入口。
3. **安全图片渲染（`SafeMarkdown` 与 `CommentBody`）**：
   - `SafeMarkdown` 的 `urlTransform` 与 `img` 组件：仅当传入 `attachmentProjectId` 且 `parseSameProjectAttachmentUrl(src, attachmentProjectId)` 返回有效值时渲染 `<AttachmentImage>`（带最大宽度 `max-w-full rounded-md border`、点击触发灯箱放大、以及 `onError` 回退为柔和占位块「图片已删除或无法加载」）；任何其他 `src`（包括 `https://...` 外链、`data:`、其他项目的 `/projects/<otherId>/attachments/...`）一律维持原降级行为，只渲染 `<span>{alt}</span>`。
   - `CommentBody`：在保留现有 `@成员` 高亮的同时，仅识别严格匹配 `![alt](/projects/<projectId>/attachments/<uuid>)` 的独立图片语法，渲染为紧凑圆角缩略图（可点击放大预览，失败时回退占位），评论其余所有文本继续按纯文本安全输出，不引入任意 Markdown HTML 风险。
   - 保持 `SafeMarkdown` 既有单元测试全部通过（不传 `attachmentProjectId` 时行为与当前 100% 一致）。

---

## 5. 留给实施者的裁量空间（Left to the Builder）

- 附件卡片内缩略图网格响应式列数与间距的具体 Tailwind 工具类组合（只要在 `1280×800` 与 `390×844` 零横向溢出且遵循 `--ws-*` 浅色令牌）。
- 多文件同时选择/粘贴时串行或有限并发（如 2 并发）上传队列与进度提示细节。
- `activity-section.tsx` 与 `item-detail-editor.tsx` 内部的具体子组件拆分边界（确保二者均不突破 `ratchet-baseline.json` 行数上限）。
- `ETag` 引号与 `If-None-Match` 弱校验（`W/` 前缀）兼容细节。

---

## 6. 验收标准与测试覆盖

1. **迁移与架构门禁**：
   - `013_work_item_attachments.sql` 在干净库与从 `012` 升级库上均可通过 `Up` / `Down` 迁移，且 SHA-256 登记于 `tests/arch/ratchet-baseline.json`。
   - `npm run check`（`format:check` + `lint` + `typecheck` + `test:unit`）全绿，含架构守卫、CSS 棘轮与 `action-permission-matrix` 全通过。
2. **单元测试**：
   - 魔数校验覆盖 PNG/JPG/WebP/GIF/PDF/ZIP/UTF-8 文本放行，以及 SVG/HTML/假后缀 PNG/含 NUL 文本/0 字节/超 10MB 拒绝。
   - `parseSameProjectAttachmentUrl` 与 `SafeMarkdown` 单测覆盖同项目图片渲染、跨项目路径拦截、外链图片拦截、`javascript:`/`data:` 拦截。
3. **集成测试（`kanban_test`）**：
   - 上传、列表、下载（含 `ETag` 304 与响应头校验）、删除（上传者与项目管理员可删、其他普通成员被拒）。
   - 跨项目隔离（无权成员访问图片返回 `404`；移出项目后带旧 `ETag` 访问返回 `404`）。
   - 归档工作项与归档项目：允许读取/下载，拒绝上传与删除（`409`）。
   - 单工作项 30 个附件上限校验；彻底删除项目（`deleteProject`）后 `work_item_attachments` 与 `attachment_blobs` 零残留。
4. **E2E 测试（Playwright）**：
   - 在详情抽屉上传图片与文本附件、点击缩略图打开灯箱预览、描述框粘贴图片切预览可见、评论框粘贴图片发送后可见、删除附件后图片显示失效占位。
   - 桌面端 `1280×800` 与窄屏 `390×844` 零横向溢出。
5. **全量验证**：`npm run verify`（含 `build` + 集成 + E2E）全部通过。
