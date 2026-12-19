---
name: project-wiki
description: 当 PR 前将 docs/superpowers/ 或 docs/research/ 编译沉淀入 docs/wiki/（ingest）、查阅 TraceBoard 领域与工程知识（query），或巡检 Wiki 健康度（lint）时使用。
---

# TraceBoard 项目知识库（LLM Wiki）操作契约

`docs/wiki/` 是 TraceBoard 主干唯一的领域知识与架构决策真相源。本文件即 AI Agent 执行 `ingest`、`query` 与 `lint` 的完整操作 Schema，所有约束与 `npm run wiki:index`、`npm run check:pr-docs` 机器守卫严格对齐。

## 1. 目录布局、Frontmatter 与防冲突红线

- **扁平单层目录与自动索引**：所有知识页直接置于 `docs/wiki/*.md`（禁止嵌套子目录）；`docs/wiki/index.md` 仅由 `npm run wiki:index` 自动生成，严禁手改或添加日期与统计计数（可用 `npm run wiki:index -- --check` 校验同步）。
- **禁止独立日志文件**：严禁创建或保留 `docs/wiki/log.md`；Git 提交历史即变更日志，独立日志文件会引发多人 PR 并发冲突。
- **Frontmatter 最小集合**：每篇知识页**仅允许且必填** `title`、`category`、`summary` 三个键，机器拦截一切未允许字段（包括 `updated`、`last_modified`、`date`、`commits`、`sources`、`last_updated` 等易冲突元数据）。
- **固定分类顺序**：`category` 按 `CATEGORY_ORDER` 分组排列：`产品与领域`、`工作台与视图`、`分析与负荷`、`工程与运维`（其余自定义分类排在末尾并按英文序排列）。
- **禁止集中式历史小节**：正文严禁出现 `## 演进史`、`## 变更日志`、`## 变更记录`、`## Changelog`、`## History`（大小写不敏感）；被取代的旧口径必须折叠为所属 `##` 子节内的 1 行 `> 演进：...` 指针。
- **内联日期与页面粒度**：正文（代码块外）必须至少包含一处 `YYYY-MM-DD` 内联日期以标注核验时间；单页超过 300 行时，优先按代码模块边界拆分。
- **相对路径互链**：站内互链统一使用相对 Markdown 路径，禁用 `[[wikilinks]]`；所有非 `http(s):` / `mailto:` / `#` 链接必须指向仓库中真实存在的文件。

知识页标准骨架如下：

```markdown
---
title: 项目与权限模型
category: 产品与领域
summary: 管理员与成员权限边界、受保护写操作锁与最后一位管理员保护规则
---

# 项目与权限模型

## 管理员保护不变量

- 受保护写操作在事务内加锁，严禁移除或停用最后一位有效管理员 [2026-12-18 @7a131c2]。
- 站内互链示例：[工作台视图规范](./workspace-views.md) 与 [鉴权包装器](../../src/actions/protected.ts)。

> 演进：[2026-12-18 PR #63] 原独立鉴权草稿已并入受保护 Action 统一约束。
```

## 2. 溯源标注与 Draft RFC 边界

- **已合入主干的历史事实**：在对应决策句或 `> 演进：` 行尾标注 `[YYYY-MM-DD @7位主干SHA]`（如 `[2026-12-18 @7a131c2]`）。
- **开发中未合入的特性分支**：标注 `[YYYY-MM-DD PR #N]`、`[YYYY-MM-DD Issue #N]` 或 `[YYYY-MM-DD]` + 源码路径，**严禁**写入 `rebase` 后即失效的临时本地 commit SHA。
- **临时规划与调研零残留**：实现分支合入前必须清空 `docs/superpowers/` 与 `docs/research/`。仅纯方案讨论 PR 可配合 `npm run check:pr-docs -- --allow-draft-rfc` 保留在 Frontmatter 中声明 `status: draft-rfc` 的 `docs/superpowers/specs/*.md`，且不得同时改动代码或配置（`src/`、`scripts/`、`tests/`、`db/`、`package.json`、`package-lock.json`、`next.config.*`、`eslint.config.*`）；`plans/` 与 `research/` 在任何模式下均禁止残留。

## 3. 三项标准操作（ingest / query / lint）

### `ingest`（PR 前编译压缩）

1. 读取本分支 `docs/superpowers/`、`docs/research/` 与 `git diff`，仅提炼**已落地**的不变量、边界约束、权限/数据口径与关键决策，不搬运调研流水账或任务清单。
2. 将新结论合入 `docs/wiki/*.md` 对应 `##` 子节（确有新域时新建专题页并填写 `title`、`category`、`summary`），附未合入溯源标注。
3. 若新实现取代既有口径，将旧条款压缩为所属 `##` 子节内的 1 行 `> 演进：[YYYY-MM-DD ...] ...` 指针，不单开历史小节。
4. 删除本分支已编译完毕的 `docs/superpowers/` 与 `docs/research/` 源设计稿、实施计划与调研文档。
5. 若新增、改名知识页或修改了 `title`、`category`、`summary`，执行 `npm run wiki:index` 重新生成 `docs/wiki/index.md`。
6. 运行 `npm run check:pr-docs` 验证 Wiki 健康度与零残留门禁全部通过。

### `query`（查阅知识）

1. 先阅读 `docs/wiki/index.md`，根据分类与 `summary` 下钻 1–3 篇最相关知识页，避免全量扫读。
2. 对内联日期较老且涉及具体文件路径、函数签名、字段约束或阈值数字的条目，先核对最新源码后再作答或改动。

### `lint`（周期体检）

1. 检查跨页是否存在口径冲突、描述与当前源码发生漂移，或单页超过 300 行需按代码边界拆分。
2. 修复正文内失效的相对链接、缺失的 `YYYY-MM-DD` 内联日期及违规历史小节。
3. 运行 `npm run check:pr-docs -- --wiki-only`（如分支无临时文档可直接运行 `npm run check:pr-docs`）与 `npm run wiki:index -- --check` 确认通过。

## 4. 门禁与索引命令速查

```bash
# 重新生成 docs/wiki/index.md（新增/改名/改 Frontmatter 后执行）
npm run wiki:index

# 仅校验 docs/wiki/index.md 是否与知识页同步
npm run wiki:index -- --check

# PR 级全量检查（Wiki 健康度 + docs/superpowers/ 与 docs/research/ 零残留）
npm run check:pr-docs

# 仅检查工作区 docs/wiki/ 健康度（不校验临时规划目录）
npm run check:pr-docs -- --wiki-only

# 纯方案讨论 PR 放行带 status: draft-rfc 的 docs/superpowers/specs/*.md（禁含代码改动）
npm run check:pr-docs -- --allow-draft-rfc
```
