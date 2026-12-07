# 本地/局域网开发服务配置与自定义端口设计

日期：2026-12-07  
范围：支持指定开发/启动端口号、局域网 HTTP 开发访问（显式 opt-in）及根目录 `config.json` 配置。

---

## 1. 背景与目标

默认开发启动（`setup.sh` / `setup.fish` 与 `npm run dev`）固定监听 `127.0.0.1:3000`，且 `configuredAppUrl()` 仅放行环回 HTTP，Next.js 16 还会拦截非允许主机名的开发态跨域资源请求（`allowedDevOrigins`），导致局域网其他设备无法访问或自定义端口繁琐。

### Goals

- 支持通过根目录本地 `config.json`（配 `config.example.json` 模板、`config.json` 加入 `.gitignore`）、环境变量与命令行参数配置：`hostname`、`port`、`appBaseUrl`、`allowInsecureDevOrigin`、`allowedDevOrigins`。
- `npm run dev`、`setup.sh`、`setup.fish` 统一读取该配置；`npm run start` 同步支持 `hostname` / `port`（保持生产 HTTPS 校验不变）。
- 仅在 `NODE_ENV === 'development'` 且显式开启 `ALLOW_INSECURE_DEV_ORIGIN=1` 时放行非环回 `http://` 纯 origin；`next.config.ts` 在开发态自动把 `APP_BASE_URL` 主机名及 `ALLOWED_DEV_ORIGINS` 注入 Next.js 16 `allowedDevOrigins`。

### Non-Goals & Anti-Goals

- **严禁在 `production` 或 `test` 环境放行非环回 HTTP**，也不得在默认未开启 `ALLOW_INSECURE_DEV_ORIGIN=1` 的 `development` 下放行非环回 HTTP（保持既有安全红线与 `tests/integration/access.test.ts` 通过）。
- **本地 `config.json` 不得污染自动化测试**：`src/server/accounts/auth.ts` 与 `next.config.ts` 只读取进程环境变量，不直接读盘上 `config.json`，确保 `startTestWeb` 与单测/集成测试完全隔离。
- **不破坏 Docker 生产构建**：`Dockerfile` 不依赖 `config.json`，`next.config.ts` 无外部文件依赖。

---

## 2. 方案对比（Approaches）

| 方案                                                                                     | 做法                                                                                                                                                                                                                                                       | 取舍                                                                                                       |
| :--------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **方案 1：独立启动器 `scripts/dev-server.ts` 加载 `config.json` 并注入环境变量（已选）** | `src/lib/dev-config.ts`（或 `scripts/dev-config.ts`）做纯函数解析与 Zod 校验；`scripts/dev-server.ts` 在启动 `next dev` / `next start` 前按「CLI > 环境变量 > `config.json` > 默认值」收敛配置并传给子进程；`auth.ts` 与 `next.config.ts` 仅消费环境变量。 | 配置来源单一、易单测、与 `startTestWeb`/Docker/CI 完全零污染。                                             |
| 方案 2：在 `auth.ts` 与 `next.config.ts` 中直接 `fs.readFileSync('config.json')`（放弃） | 运行时多处各自读盘合并配置。                                                                                                                                                                                                                               | 开发者本地 `config.json` 会直接污染 `npm run test` / `npm run build`，且 Next.js 边缘/打包边界容易出问题。 |

---

## 3. 配置格式与优先级

`config.example.json`（提交入仓）：

```json
{
  "hostname": "0.0.0.0",
  "port": 3000,
  "appBaseUrl": "http://10.65.77.123:3000",
  "allowInsecureDevOrigin": true,
  "allowedDevOrigins": ["10.65.77.123"]
}
```

- **校验规则**：
  - `hostname`：非空字符串，默认 `127.0.0.1`；
  - `port`：`1..65535` 整数，默认 `3000`；
  - `appBaseUrl`：可选纯 origin URL；若未配置，默认推导为 `http://127.0.0.1:<port>`（当 `hostname` 非环回且未配置 `appBaseUrl` 时，仍需显式指定 `appBaseUrl`，或给出清晰提示）；
  - `allowInsecureDevOrigin`：布尔值，默认 `false`；
  - `allowedDevOrigins`：可选主机名字符串数组（自动去重并与 `APP_BASE_URL` 非环回 `hostname` 合并）。
- **优先级**：`CLI 参数（--port/-p、--hostname/-H）` > `进程环境变量（PORT、HOSTNAME、APP_BASE_URL、ALLOW_INSECURE_DEV_ORIGIN、ALLOWED_DEV_ORIGINS）` > `本地 config.json` > `内置默认值`。
- **注意**：`setup.sh` / `setup.fish` 不再硬编码覆盖 `APP_BASE_URL` 或 `--hostname 127.0.0.1`，改为将 CLI 参数（`--port` / `--hostname`）透传给 `npm run dev`（同时仅在无环境变量/配置时从 `.env.example` 提供 `DATABASE_URL`）。
