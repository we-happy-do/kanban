# 单机部署

部署需要 Docker 和 Compose、可持久化卷、DNS 指向服务器的独立域名，以及开放的 TCP 80/443。数据库和 Next.js 不发布宿主机端口。Caddy 默认自动申请公开证书。只在受控的本地验收中使用 `CADDY_TLS_DIRECTIVE='tls internal'` 并显式信任该测试 CA。若将宿主机端口改为 `HTTPS_BIND=127.0.0.1:18443`，设置 `APP_BASE_URL=https://localhost:18443` 与 `CADDY_SITE_ADDRESS=https://localhost`，使容器仍监听映射到的 443。

> **关于 `POST /api/tb` 反向代理边界**：默认 `deploy/Caddyfile` 会将全站路径（含单项目远程 CLI 端点 `POST /api/tb`）转发至 `web:3000`。若实例部署在公网而非私网/VPN 内，建议在 Caddy 中通过内网 IP 白名单限制 `/api/tb`（或在不需要远程 CLI 时添加 `respond /api/tb 403`），并避免签发不必要的 `read_write` 令牌。

## 初始化

1. 在部署目录创建仅部署操作者可读的 `.env`（例如 `chmod 600 .env`）。配置：

   ```dotenv
   APP_BASE_URL=https://traceboard.example.com
   POSTGRES_USER=kanban
   POSTGRES_DB=kanban
   POSTGRES_PASSWORD=<生成的高熵随机密码>
   DATABASE_URL=postgresql://kanban:<同一个密码经 URL 编码>@postgres:5432/kanban
   ```

   建议使用 `openssl rand -hex 32` 生成数据库密码，避免手动处理 URL 转义。不要把 `.env` 写入仓库、镜像或日志，也不要在共享终端输出 `docker compose config` 的完整结果。不要设置生产 `TEST_DATABASE_URL`。

2. `docker compose config --quiet && docker compose up --build -d`。`postgres` 健康后，`migrate` 使用 ops 镜像验证 HTTPS 配置并执行迁移；其退出码为 0 后才启动非 root 的 `web`。检查 `docker compose ps -a` 与 `docker compose logs migrate`；用 `curl -fsS "$APP_BASE_URL/api/health"` 检查代理与数据库链路。响应应为 `{"status":"ok"}`。
3. 用受控的输入初始化首管理员；密码不出现在命令行，也不会由应用记录。文件必须只含一行密码并限制权限，使用后依组织秘密管理策略处置。

   ```sh
   docker compose run --rm -T migrate npm run admin:bootstrap -- admin '初始管理员' < /secure/admin-password
   ```

   在 `https://<站点>/login` 登录，发放团队账户的临时凭据，创建项目并指定首位项目管理员。工作区管理员如果不属于该项目不能查看其内容。生产会话 cookie 必须有 `HttpOnly; Secure; SameSite=Lax; Path=/`。

## 升级

安排写入维护窗口。检查备份和恢复演练后停掉 Web（`docker compose stop web`），切到目标版本，执行 `docker compose up --build -d` 并检查迁移退出码、健康端点和业务数据。不要移除 PostgreSQL 卷；表结构以迁移为准。对迁移失败先诊断再恢复，不能靠重新启动旧 Web 来回滚已提交的表结构变更。

## 备份与恢复演练

备份文件包含敏感业务数据、密码摘要及令牌摘要。限制目录和文件访问权限，并将加密副本保存在异机。命令中的 Compose 项目名和数据库名必须是明确的目标；若用了 `-p`，不能沿用默认项目名。

```sh
mkdir -m 700 /secure/kanban-backups
./scripts/backup.sh team-kanban kanban /secure/kanban-backups/workspace.dump
```

恢复不要写入仍在服务的库：脚本拒绝目标 Compose 项目有 Web 正在运行，要求 `--apply`，先备份目标，并且不执行 `DROP` 或覆盖现有对象。只对可信备份操作；自定义格式的 PostgreSQL 备份可能包含数据库代码。目标数据库应为新建空库。以下用不同 Compose 项目和独立卷演练，且只启动 PostgreSQL，不启动对外服务：

```sh
docker compose -p team-kanban-restore-drill up -d --wait postgres
./scripts/restore.sh team-kanban-restore-drill kanban \
  /secure/kanban-backups/workspace.dump /secure/kanban-backups/empty-target.dump --apply
docker compose -p team-kanban-restore-drill exec -T postgres \
  psql -U kanban -d kanban -c 'select p.code,w.number,w.title from work_items w join projects p on p.id=w.project_id order by p.code,w.number'
```

生产恢复应由操作者先确认目标与恢复点、停止所有写入进程，恢复到新的数据库实例并验证。恢复与清理凭据同事务完成：清空旧会话、撤销所有恢复的项目令牌（保留审计信息）、作废恢复的临时凭据。令牌和临时凭据要重新发放。恢复脚本会在宿主机的 `$TMPDIR`（默认 `/tmp`）短暂保存权限受限的 SQL，确保该位置有足够空间并符合敏感数据存储策略。

切换流量前，按恢复点之后的账户和权限变更记录核对并补做停用、密码重置、角色和成员变更；快照会还原旧密码摘要和授权状态，清理会话不能代替这一步。在隔离环境核对仍有可登录的工作区和项目管理员，确认旧凭据无效，再切换连接并执行迁移。保留旧库直到回滚窗口结束。

## 发布验收细则

- 在空卷上观察 PostgreSQL 健康、迁移退出 0、Web 健康的顺序；用 `docker compose port postgres 5432` 检查不存在宿主绑定。
- 用浏览器访问 HTTPS 登录页、登录，检查实际 `Set-Cookie` 包含 `Secure`，并确认登录后能看到工作区。不要记录 cookie 值。
- 创建一项带辨识标题的工作项，记下其短编号，运行备份脚本；`docker compose restart postgres web proxy` 后重新打开相同详情链接并核对标题和编号。
- 使用独立 Compose 项目恢复该备份，核对同一编号／标题与迁移记录，再停止验收实例，不接入生产流量。可运行 `tests/ops/restore-credentials.sh kanban-restore-test-source-UNIQUE kanban-restore-test-target-UNIQUE` 验证恢复不会使旧会话、令牌或临时凭据重新有效。
- 在项目设置创建令牌并按 [AI 接入说明](ai-integration.md) 用官方 SDK 核对摘要和来源；外部飞书租户不属于本轮验收。
