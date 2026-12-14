# GCP 公开在线 Demo 5 分钟上线与定时重置手册

> 适用于 Google Cloud Compute Engine (`e2-medium`, Ubuntu 24.04 LTS, 已开放 80/443 端口并绑定域名 A 记录)。

---

## 1. 服务器首次安装 Docker（仅执行一次）

SSH 登录 GCP 虚拟机后执行：

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker
```

---

## 2. 拉取代码并配置 `.env`

将下面的 `demo.your-domain.com` 与强密码替换为你的真实值：

```bash
git clone https://github.com/we-happy-do/kanban.git
cd kanban

cat > .env <<'EOF'
POSTGRES_USER=kanban
POSTGRES_PASSWORD=ReplaceWithStrongPostgresPassword123
POSTGRES_DB=kanban
DATABASE_URL=postgresql://kanban:ReplaceWithStrongPostgresPassword123@postgres:5432/kanban
APP_BASE_URL=https://demo.your-domain.com
APP_DEFAULT_LOCALE=en
DEMO_AUTO_LOGIN=demo_admin
DEMO_AUTO_PASSWORD=DemoUser2026!
EOF
chmod 600 .env
```

---

## 3. 一键构建并启动 HTTPS Demo 服务

```bash
docker compose -f compose.yaml -f compose.demo.yaml up -d --build
```

等待约 30 秒，Caddy 会自动申请 Let's Encrypt HTTPS 证书。初始化演示管理员账号：

```bash
printf '%s\n' 'DemoUser2026!' | docker compose -f compose.yaml -f compose.demo.yaml run --rm -T migrate \
  npm run admin:bootstrap -- demo_admin 'Demo Admin'
```

打开 `https://demo.your-domain.com/login`，应自动展示英文界面、顶部定时重置横幅以及 **Fill Demo Credentials** 按钮。

---

## 4. 配置每 2 小时自动重置（防止路人写乱演示数据）

建议先在网页里手动建好 2 个精美的英文示例项目（或用 `backup.sh` 导出一份干净快照 `/opt/kanban-demo/seed.sql.gz`），再配置定时恢复：

```bash
# 1) 在一切数据准备就绪后，导出干净演示基线快照
sudo install -d -m 700 -o "$USER" -g "$USER" /opt/kanban-demo
docker compose -f compose.yaml -f compose.demo.yaml exec -T postgres \
  pg_dump -U kanban -d kanban --clean --if-exists | gzip > /opt/kanban-demo/seed.sql.gz

# 2) 创建每 2 小时重置脚本
cat > /opt/kanban-demo/reset.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd "$HOME/kanban"
gunzip -c /opt/kanban-demo/seed.sql.gz | docker compose -f compose.yaml -f compose.demo.yaml exec -T postgres \
  psql -U kanban -d kanban -v ON_ERROR_STOP=1 >/dev/null
EOF
chmod +x /opt/kanban-demo/reset.sh

# 3) 写入 crontab（每 2 小时整点重置）
(crontab -l 2>/dev/null; echo "0 */2 * * * /opt/kanban-demo/reset.sh >> /opt/kanban-demo/reset.log 2>&1") | crontab -
```
