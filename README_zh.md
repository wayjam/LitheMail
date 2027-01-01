<div align="center">
  <img src="docs/assets/logo.svg" alt="LitheMail Logo" width="76" height="76" />
  <h1>LitheMail</h1>
  <p>
    <strong>轻量级个人与小团队 Webmail + 一次性临时别名（Burner Alias）工作台。</strong><br />
    基于 Hono、SolidJS、SQLite（Cloudflare D1 + FTS5）与 R2 构建，完整支持 JMAP 与面向 AI 的 MCP 协议。
  </p>

  <p>
    <a href="https://github.com/wayjam/LitheMail/stargazers"><img src="https://img.shields.io/github/stars/wayjam/LitheMail?style=flat-square&logo=github&color=181816" alt="GitHub Stars" /></a>
    <a href="https://github.com/wayjam/LitheMail/releases"><img src="https://img.shields.io/github/v/release/wayjam/LitheMail?style=flat-square&color=1e5aa8" alt="Latest Release" /></a>
    <a href="https://wayjam.github.io/LitheMail/"><img src="https://img.shields.io/badge/Live_Demo-Try_Now-0f172a?style=flat-square&logo=githubpages&logoColor=white" alt="Live Demo" /></a>
  </p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/wayjam/LitheMail?style=flat-square&color=2e7d32" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/JMAP-RFC_8620%2F8621-1e5aa8?style=flat-square" alt="JMAP RFC 8620/8621" />
    <img src="https://img.shields.io/badge/MCP-2025--03--26-6d28d9?style=flat-square" alt="MCP" />
  </p>

  <p>
    <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/wayjam/LitheMail">
      <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" />
    </a>
  </p>

  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>

  <p>
    <a href="https://wayjam.github.io/LitheMail/">在线演示</a> ·
    <a href="#为什么选择-lithemail">核心亮点</a> ·
    <a href="#界面展示">界面展示</a> ·
    <a href="#部署模式">部署模式</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#jmap-与-mcp-集成">JMAP 与 MCP</a>
  </p>
</div>

<p align="center">
  <img src="docs/assets/hero-inbox.webp" alt="LitheMail 浅色与深色主题下的三栏收件箱与验证码阅读视图" width="100%" />
</p>

## 为什么选择 LitheMail

- **正式邮箱 + 临时别名工作台合一** — 在同一界面管理多域名永久邮箱地址与一键生成的临时别名（`Temp` 支持 TTL 有效期、用途备注与可选过期自动清理），并可选开启管理员 **Catch-all 自动捕获**（`Auto` 别名），支持随时一键销毁/停用。
- **快速流畅的 SolidJS 界面** — 桌面端三栏布局与响应式移动端 Webmail，支持共享元素过渡动画（Shared Element Transitions）、别名与邮件列表的右键/移动端长按上下文菜单、阅读页一键复制 OTP 验证码（中/英/日）、`List-Unsubscribe` 一键退订以及拖拽批量导入 `.eml` 文件。
- **专为 AI Agent 与自动化打造** — 内置 Streamable HTTP **MCP 服务器**（`POST /mcp`，Bearer App Token 鉴权），让 Claude、Cursor 或脚本直接跑通完整闭环（`create_temp_alias` → `search_emails` → `read_email` → `disable_alias`），并配套入站路由规则（`is_bulk` 识别、HMAC 签名 Webhook）与多渠道通知。
- **标准化的 JMAP 支持** — 完整实现 RFC 8620 / RFC 8621 协议（`Mailbox`、`Thread`、`Email`、`Identity`、`EmailSubmission`、`header` 过滤、FTS5 全文检索、Blob 上传/下载、EventSource 实时推送），兼容 `aerc`、`Twake Mail`、`Ltt.rs` 等客户端。
- **轻量边缘部署或自主托管** — 既可通过 Cloudflare Workers + D1 + R2 实现零运维部署，也可在 Node.js 22+ / Docker 中使用内置 `node:sqlite` 自托管，同时保留 Cloudflare Email Routing 作为零缓冲流式转发中继。
- **默认安全优先** — 强制 TOTP 双因素认证、一次性恢复码、WebAuthn Passkeys、通知与 Webhook 密钥静态加密存储、严格 CSP 的零权限沙箱 HTML iframe 渲染以及同源 CSRF 防护。

## 界面展示

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/feature-burner-mobile.webp" alt="浅色模式下的临时别名工作台与深色模式下的响应式移动端收件箱" width="100%" />
      <p align="center"><strong>临时别名工作台 &amp; 响应式移动端</strong><br /><sub>一键生成易读临时别名（支持 TTL 与自动清理），搭配原生质感移动端收件箱。</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/feature-mcp-aliases.webp" alt="浅色模式下的 MCP 集成指南与深色模式下的多域名别名设置" width="100%" />
      <p align="center"><strong>AI 就绪的 MCP &amp; 多域名别名管理</strong><br /><sub>内置可一键复制的 Claude/Cursor MCP 配置片段，支持 Catch-all 自动捕获与 Cloudflare 同步。</sub></p>
    </td>
  </tr>
</table>

## 在线演示

无需搭建后端，即可通过静态演示站点即时体验 LitheMail（由 `.github/workflows/deploy-demo.yml` 通过 `pnpm build:demo` 自动构建部署）：

- **演示地址**：[wayjam.github.io/LitheMail](https://wayjam.github.io/LitheMail/)
- **邮箱 / 用户名**：`demo@example.com`（或 `demo`）
- **密码**：`demo`

## 核心功能一览

- **临时别名与 Catch-All**：在侧边栏一键生成易读随机别名（如 `amber-fox-4821@domain`）并复制，支持用途备注、TTL（`1h` / `24h` / `7d` / 永久）、右键/长按快捷操作、可选 **过期自动清理**（通过 Cron 提供 `0h` / `24h` / `7d` 宽限期）、可选管理员 **Catch-all 自动捕获**（`Auto` 别名）以及多域名 Cloudflare Email Routing 同步。
- **完整 Webmail、会话线程与 PWA**：涵盖收件箱、草稿箱、已发送、归档和垃圾箱，支持可选会话线程视图、跨标签页轮询合并、可安装 PWA（快捷方式与 `mailto:` 协议处理）、`Cc`/`Bcc`、回复/转发、草稿自动保存、多选批量操作、阅读页一键复制验证码、`List-Unsubscribe`、SQLite FTS5 全文检索以及 `.eml` 批量导入（单次最多 20 封）。
- **双发信通道与送达回执**：支持通过 [Resend](https://resend.com/)（`RESEND_API_KEY` 或按域名 `RESEND_DOMAIN_CONFIGS`）或 Cloudflare Email Sending（`send_email` 绑定 `EMAIL`）发信，内置 Svix 验签的 Resend 送达回执 Webhook（`POST /api/webhooks/resend`）、按账户发信限速（`OUTBOUND_LIMIT_PER_MINUTE` / `OUTBOUND_LIMIT_PER_DAY`）与确定性 RFC 5322 `Message-ID`。
- **入站规则与消息通知**：支持按 `from`、`domain`、`subject`、`to` 或纯邮件头批量特征（`is_bulk`）匹配入站邮件，执行 `skip_notify`、`mark_read`、`archive`、`trash`、`reject` 或签名 `webhook` 动作。支持向 Webhook、Telegram、ntfy、Bark 推送提醒，提供账户默认配置、单别名 `inherit` / `override` / `off` 模式、投递审计记录与自动重试。
- **JMAP 与 MCP 标准接口**：提供完整 RFC 8620 / RFC 8621 JMAP 服务端与 Streamable HTTP MCP 服务端（`POST /mcp`，MCP `2025-03-26`），开放 `list_mailboxes`、`search_emails`、`read_email`、`create_draft`、`list_aliases`、`create_temp_alias` 与 `disable_alias` 工具。

## 部署模式

可根据需求选择 Cloudflare 零运维无服务器部署，或无限制的 Node.js / Docker 自托管方案：

| | 模式 A：Cloudflare Workers（零运维） | 模式 B：自托管 Node.js / Docker + CF 中继 |
| --- | --- | --- |
| **计算层** | Cloudflare Workers | Node.js 22+ / Docker Compose |
| **数据库与对象存储** | Cloudflare D1 (FTS5) + R2 | 内置 `node:sqlite`（WAL 模式）+ 本地磁盘（`DATA_DIR/r2`） |
| **入站收信** | 直接使用 Cloudflare Email Routing | 零缓冲 CF Worker 流式转发中继（`~0ms` CPU） |
| **适用场景** | 零维护成本、免费/低成本个人邮箱 | 大容量邮箱、不受 Worker CPU/内存/D1 配额限制 |

## 快速开始

### 本地开发

完整的本地环境配置、演示数据初始化、重置本地密码/D1 状态、模拟入站收信及验证命令，请参阅 [docs/development.md](docs/development.md)。

```sh
pnpm install --frozen-lockfile
pnpm setup:local
pnpm db:local
pnpm build
pnpm dev
```

### 模式 A：纯 Cloudflare Workers（零运维）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/wayjam/LitheMail)

点击 **Deploy to Cloudflare** 会自动 Fork 仓库、创建 D1（`DB`）和 R2（`MAIL`）资源，并提示填写 `package.json` 中定义的绑定与变量。可使用 Node.js 在本地生成 `ADMIN_PASSWORD_HASH`：

```sh
node -e 'const c=require("crypto"),s=c.randomBytes(16),p=process.argv[1];console.log(`pbkdf2-sha256:100000:${s.toString("hex")}:${c.pbkdf2Sync(p,s,100000,32,"sha256").toString("hex")}`)' "YOUR_STRONG_PASSWORD"
```

也可以在 `wrangler.jsonc` 中配置好 D1/R2 ID、`MAIL_DOMAIN`、`MAIL_DOMAINS`、`ADMIN_EMAIL` 和 `PUBLIC_URL` 后，通过 Wrangler 手动部署：

```sh
pnpm build
pnpm deploy           # 校验 wrangler.jsonc 并在 Cloudflare API 临时故障时自动退避重试
pnpm deploy --dry-run # 仅执行部署前配置预检
```

管理员还可在 **设置 → About → System Readiness**（`GET /api/admin/status`）查看运行环境、D1 迁移版本、存储、发信配置与安全态势自检。

### 模式 B：自托管 Node.js / Docker + Cloudflare 邮件中继

在自有服务器上使用 Node.js 22+ 内置 SQLite（`node:sqlite`，开启 WAL 模式并自动执行迁移）与本地磁盘存储（`DATA_DIR/r2`）运行完整的 LitheMail 应用，同时保留 Cloudflare Email Routing 作为零缓冲流式转发中继：

```sh
# Docker Compose
docker compose up -d --build

# 或直接使用 Node.js 22+ 运行
pnpm build
DATA_DIR=./data INBOUND_RELAY_SECRET="<random-secret>" pnpm start:node
```

随后在 Cloudflare Worker 上配置 `RELAY_TARGET_URL=https://<your-domain>/inbound/relay` 与匹配的 `INBOUND_RELAY_SECRET`（`wrangler secret put INBOUND_RELAY_SECRET`），并将 Cloudflare Email Routing 的 Catch-All 指向该 Worker。

## JMAP 与 MCP 集成

| 接口 | 端点 | 鉴权方式 |
| --- | --- | --- |
| **JMAP 服务发现** | `GET /.well-known/jmap` | 重定向至 `/jmap/session` |
| **JMAP API** | `POST /jmap/api` | Session Cookie、`Bearer mw_jmap_…` 或 Basic（`<email>:<app-token>`） |
| **MCP 服务端** | `POST /mcp` | `Authorization: Bearer mw_jmap_…`（Streamable HTTP，MCP `2025-03-26`） |

**设置 → MCP** 页面内置了适用于 Claude Desktop、Cursor、Claude Code CLI 和 `curl` 的一键复制配置片段。有关 App Token 鉴权、权限边界及 JMAP 请求示例，请参阅 [docs/api.md](docs/api.md)。

> **客户端鉴权提示：** 第三方 JMAP 客户端（如 Hyperbox、`aerc`、`Twake Mail`、`Ltt.rs`）**不能填写网页登录密码**（HTTP Basic 不支持 TOTP 两步认证 / Passkey）。请先在 **设置 → 安全 → JMAP 与应用令牌** 中创建一个 **App Token**（`mw_jmap_…`），再将其作为客户端密码填入。

> **JMAP 自动发现（RFC 8620 §2.2）：** 若 LitheMail 部署在子域名（如 `mail.example.com`），而邮箱地址使用根域名（如 `user@example.com`），请在根域名暴露自动发现入口，以便 Hyperbox 等客户端自动识别 JMAP：
> - **Cloudflare Workers（橙云代理）：** 添加一条 Redirect Rule，将 `https://example.com/.well-known/jmap` `307` 重定向至 `https://mail.example.com/jmap/session`（推荐；指向橙云主机名的 SRV 记录会被 Cloudflare 改写为 `_dc-srv.…`，导致 TLS 校验失败）。
> - **自托管（灰云 / 仅 DNS）：** 添加 DNS `SRV` 记录：
>   ```text
>   _jmap._tcp.example.com  3600  IN  SRV  0 1 443 mail.example.com
>   ```

<details>
<summary><strong>生产环境密钥与环境变量说明</strong></summary>

通过 Wrangler（`wrangler secret put <NAME>`）或服务器环境变量配置以下密钥。请保持 `NOTIFICATION_SECRET` 在多次部署间一致，以确保已存储的通知凭证可正常解密。

| 密钥 / 变量 | 说明 |
| --- | --- |
| `ADMIN_PASSWORD_HASH` | 初始密码哈希，格式为 `pbkdf2-sha256:100000:<hex salt>:<hex SHA-256 digest>` |
| `SETUP_TOKEN` | 随机初始化注册令牌（`openssl rand -hex 24`）；首次登录时访问 `/?setup=true` 并输入 |
| `NOTIFICATION_SECRET` | 32 字节随机密钥，编码为 64 位十六进制字符（`openssl rand -hex 32`） |
| `RESEND_API_KEY` | *（若仅使用 Cloudflare Email Sending 则可选）* 默认 Resend API 密钥 |
| `RESEND_DOMAIN_CONFIGS` | *（可选）* 按域名配置 Resend 密钥/发件人覆盖的 JSON 映射，如 `{"a.com":"re_...","b.com":{"apiKey":"re_...","from":"relay@b.com"}}` |
| `RESEND_WEBHOOK_SECRET` | *（可选）* Resend Svix Webhook 签名密钥（`whsec_...`），用于 `POST /api/webhooks/resend`（多密钥可用逗号分隔的 `RESEND_WEBHOOK_SECRETS`） |
| `OUTBOUND_PROVIDER` | *（可选）* `auto`（默认）、`resend` 或 `cloudflare`（需在 `wrangler.jsonc` 中配置 `send_email` 绑定 `EMAIL`） |
| `OUTBOUND_LIMIT_PER_MINUTE` | *（可选）* 单账户每分钟发信上限（默认 `10`，设为 `0` 关闭） |
| `OUTBOUND_LIMIT_PER_DAY` | *（可选）* 单账户每 UTC 日发信上限（默认 `200`，设为 `0` 关闭） |
| `CF_API_TOKEN` | *（可选）* 具备 Zone / Email Routing 权限的 Cloudflare API 令牌，用于状态检查与 Catch-all 同步 |
| `INBOUND_RELAY_SECRET` | *（可选）* 模式 B 流式邮件中继（`POST /inbound/relay`）的共享 Bearer 密钥 |
| `RELAY_TARGET_URL` | *（可选，仅 Worker）* 设为 `https://<your-server>/inbound/relay`，使 `email()` 切换为零缓冲流式转发模式 |

</details>

<details>
<summary><strong>模式 B 流式转发中继注意事项</strong></summary>

当 Cloudflare Worker 配置了 `RELAY_TARGET_URL` 时，`email()` 会将 `message.raw` 直接流式转发至你的服务器（约 0ms CPU 占用、恒定内存消耗）：

- 服务器返回的 `422` 响应会被转换为 SMTP `550` 永久拒收。
- `5xx` 或网络错误会抛出异常，使 Cloudflare 触发临时 SMTP 重试，而非直接永久退信。
- 请在修改 Email Routing 规则前，先注册好目标别名并完成首次登录；同时记录原有的 Catch-All 规则，并用受控收件人测试新 Worker 正常后再切换全域名规则。

</details>

<details>
<summary><strong>子路径部署（例如 <code>https://example.com/mail/</code>）</strong></summary>

1. 使用 `VITE_BASE` 构建前端资源：

```sh
VITE_BASE=/mail/ pnpm build
# 或构建静态演示包：
VITE_BASE=/mail/ pnpm build:demo
```

2. 在反向代理中剥离路径前缀后再转发至 Node 服务端或 Worker（后端路由均从 `/` 开始匹配）：

```nginx
location /mail/ {
  proxy_pass http://127.0.0.1:8787/;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
}
```

3. 设置 `PUBLIC_URL=https://example.com/mail`，确保通知消息中的深层链接指向正确的子路径。

</details>

## 许可证

[MIT](LICENSE)
