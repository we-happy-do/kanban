---
title: 父子层级、工作项关联与附件安全
category: 产品与领域
summary: 严格两层父子树与人天动态汇总、同项目关联与 DAG 防环软提醒、以及 PostgreSQL 分表附件上传与安全渲染
---

# 父子层级、工作项关联与附件安全

## 严格两层父子层级与人天动态汇总

- **严格两层树不变量**（`db/migrations/008_hierarchy_fields.sql`、`src/server/work-items/hierarchy.ts`）：
  - `work_items.parent_id` 通过复合外键 `(project_id, parent_id) REFERENCES work_items(project_id, id)` 与 `CHECK (parent_id IS NULL OR parent_id <> id)` 限定同项目非自指（[2026-12-05 @cb15ad5]）。
  - 事务内强制校验：① 目标父项必须未归档且本身为根工作项（`parent_id IS NULL`）；② 凡**已拥有任意子项（含已归档子项）**的工作项不可挂为他人子项，彻底封堵「归档子项 → 父项挂到新父项 → 恢复子项形成三层树」漏洞（[2026-12-05 @cb15ad5]、[2026-12-10 @cfe73ac]）。
- **跨范围归属与进度口径**：
  - 同项目内父项与子项允许位于不同迭代或待办池；`childProgress`（如 `2/3`）统一按该项目下该父项的**全部未归档子项**（跨迭代，已完成语义数 ÷ 活跃子项总数）计算，确保表格、看板、详情与 `/api/v1/*` 口径一致（[2026-12-05 @cb15ad5]）。
  - 归档父项不级联归档子项（UI 提示子项数）；恢复已归档子项保留原 `parent_id`（[2026-12-05 @cb15ad5]）。
- **父任务预估人天动态汇总与写时锁定**（`src/server/work-items/hierarchy.ts`、`src/server/work-items/commands.ts`）（[2026-12-10 @cfe73ac]）：
  - 采用「读时动态汇总 + 写时锁定」策略，保留 `work_items.estimate_days` 原始手填列不被覆写（零额外迁移）：
    - 存在 ≥ 1 个未归档直接子任务时：`estimateRolledUp = true`，有效 `estimateDays` 等于所有未归档子任务非空 `estimate_days` 之和（四舍五入保留 2 位小数，全空则为 `null`）；表格（含按 `estimateDays` 排序）、看板、详情、CSV 与 `/api/v1/*` 统一消费有效值（OpenAPI 移除 `estimateDays` 999 上限以容纳多子项合计）。
    - 不存在未归档子任务（含全部归档或解绑）时：`estimateRolledUp = false`，自动恢复展示并解锁编辑父项原手填值。
  - 写路径保护：`editItem` 与 `bulkUpdateItems` 检测到存在未归档子任务时拒绝修改 `estimateDays` 并抛 `conflict`；详情表单在汇总态锁定只读且提交时不发送 `estimateDays`。
  - **防重复统计**：表格分组/表尾汇总（`src/shared/table-summary.ts`）、时间线负责人分组汇总与报表/工作负载统计统一执行 **Leaf-First 父子去重口径**（汇总集合内父项有子项时跳过父项人天），确保零重复累加（[2026-12-10 @943ae39]、[2026-12-10 @1b2804a]、[2026-12-10 @cfe73ac]）。

## 工作项关联、DAG 防环与被阻塞口径

- **同项目关系模型**（`db/migrations/014_work_item_links.sql`、`src/shared/work-item-links.ts`）：仅支持同项目内关联（可跨迭代/待办池），不支持跨项目关联；落库 2 种 `link_type`（`blocks` / `relates_to`），前端按当前工作项视角呈现 3 个方向（[2026-12-10 @1b2804a]）：

| 当前项视角 `direction` | 中文标签           | 落库 `link_type` | 落库 `(source_id, target_id)`                | 约束说明                              |
| ---------------------- | ------------------ | ---------------- | -------------------------------------------- | ------------------------------------- |
| `blocked_by`           | 前置依赖（被阻塞） | `blocks`         | `(targetItemId, itemId)`                     | 有向；禁反向对冲与 DAG 环             |
| `blocks`               | 阻塞以下工作项     | `blocks`         | `(itemId, targetItemId)`                     | 有向；禁反向对冲与 DAG 环             |
| `relates_to`           | 普通关联           | `relates_to`     | `(min(itemId, target), max(itemId, target))` | 无向规范化（`source_id < target_id`） |

- **数据库与事务守卫**（`src/server/work-items/links.ts`、`src/actions/work-item-links.ts`）（[2026-12-10 @1b2804a]）：
  - 数据库层强制 `source_id <> target_id`、无向去重唯一索引与 `work_item_links_blocks_pair_unique` 禁止同对双向 `blocks` 对冲；不同 `link_type`（如普通关联与前置依赖）允许并存。
  - 创建关联在 `withProjectWriteTx` 内按 ID 升序锁两端工作项，校验均未归档、两端当前关联数均 `< 50`（`LINK_MAX_PER_ITEM`）；写入 `blocks` 边时经 `WITH RECURSIVE` 在同项目**全部 `blocks` 边（含已归档项）**做正向可达性检测（深度上限 200），可回达起点即抛 `conflict` 拦截环路。
  - 删除关联仅要求操作侧未归档，允许活跃项清理指向已归档目标的残留关联；关联增删不递增 `work_items.version`、不写 `work_item_events`。
- **「被阻塞」判定与软提醒策略**：
  - 当且仅当工作项自身未归档且非 `completed`，且存在至少一条未归档且非 `completed` 的 `blocks` 前置项时判定为被阻塞（已归档或已完成项的 `blockedByCount` 固定为 `0`）。
  - `blockedByCountSelectSql` 作为标量子查询内联进表格、看板、时间线与 `/my-tasks` 主查询，**增加 0 次额外 SQL 往返**；快捷筛选 `qf=blocked` 全局生效；表格、看板、`/my-tasks` 展示 `阻塞 N` 徽章，详情顶栏展示 `BlockedBanner`（[2026-12-10 @1b2804a]）。
  - **轻量软提醒**：不硬拦截流转；当 `isBlockedStatusTransition` 命中（`blockedByCount > 0` 且跨入不同分类的 `started` 或 `completed`）时，各视图均直接放行持久化并弹出警告 Toast（[2026-12-10 @1b2804a]）。
  - 只读 API 暴露 `blockedByCount` 与 `GET /api/v1/projects/:projectId/items/:itemId/links`（任意有效项目只读令牌可查，无需 `allow_comments`）（[2026-12-10 @1b2804a]）。

## 截图与附件存储及魔数校验

- **PostgreSQL 独立分表存储**：采用元数据表 `work_item_attachments` 与二进制分表 `attachment_blobs`（`bytea` + `ON DELETE CASCADE`）分离存储，保持单库原子事务与 `pg_dump` 零改造备份，不挂外部文件卷或对象存储，见 `db/migrations/013_work_item_attachments.sql`（[2026-12-09 @f4927a7]）。列表、看板、表格与详情元数据查询**严禁 `JOIN attachment_blobs`**。
- **配额与边界**：单文件 ≤ `10 MiB`（`ATTACHMENT_MAX_BYTES`）、单工作项 ≤ `30` 个附件（`ATTACHMENT_MAX_COUNT_PER_ITEM`）、文件名 ≤ `200` 字符（`src/shared/attachments.ts`）；上传/删除不递增 `work_items.version`、不写 `work_item_events`，且**不暴露给 `/api/v1/*`**（[2026-12-09 @f4927a7]）。
- **服务端魔数白名单**（`src/server/work-items/attachment-validation.ts`，忽略浏览器声明 `Content-Type` 并剥离路径分隔符与控制/NUL 字符）（[2026-12-09 @f4927a7]）：

| 文件类别             | 允许存储的 `mime_type`                               | 魔数 / 内容校验                                    | 默认 `Content-Disposition`                |
| -------------------- | ---------------------------------------------------- | -------------------------------------------------- | ----------------------------------------- |
| 光栅图片（可内联）   | `image/png`、`image/jpeg`、`image/webp`、`image/gif` | PNG / JPEG / `RIFF....WEBP` / `GIF87a\|89a` 文件头 | `inline`（`?download=1` 时 `attachment`） |
| PDF 文档             | `application/pdf`                                    | `%PDF-` 文件头                                     | 强制 `attachment`                         |
| ZIP / OpenXML 文档   | `application/zip`（`.zip/.docx/.xlsx/.pptx`）        | `50 4B 03 04` 文件头 + 白名单扩展名                | 强制 `attachment`                         |
| 纯文本 / 日志 / JSON | `text/plain`（`.txt/.log/.md/.csv/.json`）           | 合法 UTF-8 且不含 NUL（`\x00`）字节                | 强制 `attachment`                         |

- **明确拒绝**：0 字节（`400`）、超 10MB（`413`）、扩展名与魔数不符，以及 `.svg` / `.html` / `.htm` / `.xml` / `.js` 等潜在可执行或脚本载体（[2026-12-09 @f4927a7]）。

## 附件鉴权、缓存与防 XSS 渲染

- **上传 Route Handler**：`POST /projects/[projectId]/items/[itemId]/attachments`（`src/app/projects/[projectId]/items/[itemId]/attachments/route.ts`）绕开 Server Action 1MB 限制；强制校验登录态、同源 `Origin === configuredAppUrl().origin`、项目写权限、项目与工作项均未归档及 30 个上限，返回 `201` 与 `cache-control: private, no-store`（[2026-12-09 @f4927a7]）。
- **读取 Route Handler**：`GET /projects/[projectId]/attachments/[attachmentId]`（`src/app/projects/[projectId]/attachments/[attachmentId]/route.ts`）每次请求**先完成项目读权限与 `(project_id, id)` 归属校验**（无权或跨项目统一返回 `404` 防 IDOR），再比对 `ETag: "sha256-<hash>"` 返回 `304`；响应强制带 `Cache-Control: private, no-cache`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; sandbox`（[2026-12-09 @f4927a7]）。
- **删除权限**：`deleteAttachmentAction`（`src/actions/attachments.ts`、`src/server/work-items/attachments.ts`）校验项目与工作项均未归档，仅允许**上传者本人或项目管理员**删除；归档态保留只读查看与下载（[2026-12-09 @f4927a7]）。
- **粘贴截图与防 XSS 渲染**：描述与评论输入框支持 `Ctrl+V` 粘贴及拖拽图片自动上传并插入站内 Markdown；`SafeMarkdown`（`src/ui/item-detail/safe-markdown.tsx`）与 `CommentBody`（`src/ui/item-detail/comment-body.tsx`）仅经 `parseSameProjectAttachmentUrl(src, projectId)` 放行**同项目附件图片**（支持点击 `src/ui/item-detail/attachment-lightbox.tsx` 灯箱放大及失效占位回退），外链图片、`data:` 与跨项目路径一律降级为纯文本占位（[2026-12-09 @f4927a7]）。
