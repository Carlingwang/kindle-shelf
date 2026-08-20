# Kindle 私人书架

[![Docker](https://github.com/Carlingwang/kindle-shelf/actions/workflows/docker.yml/badge.svg)](https://github.com/Carlingwang/kindle-shelf/actions/workflows/docker.yml)
[![Node.js 22](https://img.shields.io/badge/Node.js-22-31572c)](https://nodejs.org/)
[![Docker image](https://img.shields.io/badge/GHCR-kindle--shelf-2f5443)](https://github.com/Carlingwang/kindle-shelf/pkgs/container/kindle-shelf)

一个面向个人与小范围授权用户的轻量电子书中转站。它把 EPUB、MOBI、AZW3 整理为 Kindle 可下载的三种格式，提供邮箱登录、独立用户书库、管理员批量上传与精确授权，并默认在一小时后永久删除普通上传内容。

项目坚持三个边界：不提供公共书库、不允许跨用户浏览、只处理用户确认拥有合法权利的文件。

## 核心能力

- **Kindle 友好**：提供简洁电脑书架和无需 JavaScript 的老 Kindle 下载页。
- **自动整理**：读取书内书名、作者、出版社、ISBN、简介和封面，生成 EPUB、兼容版 MOBI 与 KP2 版 AZW3。
- **账号隔离**：Better Auth 邮箱/密码登录，SQLite 会话，安全 Cookie，登录与注册限流。
- **短期存储**：普通上传的书籍、封面、转换文件、日志和原文件默认一小时后永久删除。
- **管理员控制**：创建账号、重置密码、撤销旧会话、设置长期保留和逐书可见范围。
- **批量授权上传**：管理员可选择多本书和多个目标用户；未选择的用户完全看不到这些书。
- **小服务器优化**：浏览器逐本提交、服务端全局串行转换、上传流式写盘，避免 Calibre 并发耗尽内存。
- **轻量拥堵提示**：根据系统负载及排队任务显示“访问通畅 / 正在处理 / 访问繁忙”。

## 权限与保留模型

| 内容来源 | 文件所有者 | 默认可见范围 | 保存策略 |
| --- | --- | --- | --- |
| 普通用户上传 | 上传用户 | 仅本人 | 一小时后永久删除 |
| 管理员保留的用户书籍 | 原上传用户 | 本人；管理员可额外授权 | 管理员控制 |
| 管理员批量上传 | 独立管理员书库 | 仅本次勾选的用户 | 长期保留 |

管理员书籍不会伪装成某个个人用户的文件。同一本管理员书籍重新上传时，可见名单以本次选择为准，避免旧授权残留。

## 工作方式

```text
电脑 / Kindle 浏览器
        │ HTTPS
        ▼
   反向代理
        │ 127.0.0.1:8080
        ▼
 Next.js 应用 ── Better Auth + SQLite
        │
        ├── Calibre 串行转换队列
        └── Docker 持久卷 /data
```

应用、Calibre、ImageMagick 和健康检查均封装在同一个非 root 容器中。数据库、书籍、封面和转换产物只写入 Docker 持久卷，不上传到第三方存储。

## 快速部署

### 1. 准备环境

- Linux 服务器，推荐至少 1 vCPU、1 GB 内存，并配置少量 swap
- Docker Engine 24+ 与 Docker Compose v2
- 一个已经解析到服务器的域名
- Nginx、Caddy 或其他 HTTPS 反向代理

### 2. 下载并配置

```bash
git clone https://github.com/Carlingwang/kindle-shelf.git
cd kindle-shelf
cp .env.example .env.production
openssl rand -hex 32
```

编辑 `.env.production`：

```dotenv
BETTER_AUTH_URL=https://kindle.example.com
BETTER_AUTH_SECRET=粘贴刚生成的随机值
KINDLE_ADMIN_EMAIL=admin@example.com
```

| 变量 | 必需 | 说明 |
| --- | --- | --- |
| `BETTER_AUTH_URL` | 是 | 对外访问的完整 HTTPS 地址，不要带末尾斜杠 |
| `BETTER_AUTH_SECRET` | 是 | 至少 32 字节的独立随机密钥 |
| `KINDLE_ADMIN_EMAIL` | 是 | 管理员登录邮箱 |
| `KINDLE_ADMIN_EMAILS` | 否 | 其他管理员邮箱，使用英文逗号分隔 |

### 3. 启动容器

```bash
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:8080/api/health
```

Compose 默认只监听 `127.0.0.1:8080`，不能从公网绕过 HTTPS 反向代理直接访问。

### 4. 配置 Nginx 与 HTTPS

反向代理的关键配置如下；证书可由 Certbot 或你现有的证书系统管理：

```nginx
server {
    listen 443 ssl http2;
    server_name kindle.example.com;

    client_max_body_size 100m;
    proxy_read_timeout 900s;
    proxy_send_timeout 900s;

    location / {
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_pass http://127.0.0.1:8080;
    }
}
```

访问 `/login` 注册与配置中相同的管理员邮箱，然后使用 `/admin` 进入管理后台。

## 使用 GitHub Container Registry 镜像

主分支和版本标签会通过 GitHub Actions 自动验证代码并生成：

```text
ghcr.io/carlingwang/kindle-shelf:latest
```

私有仓库需要先使用拥有 `read:packages` 权限的 GitHub Token 登录：

```bash
echo "$GITHUB_TOKEN" | docker login ghcr.io -u YOUR_GITHUB_USER --password-stdin
export KINDLE_SHELF_IMAGE=ghcr.io/carlingwang/kindle-shelf:latest
docker compose pull
docker compose up -d
```

不设置 `KINDLE_SHELF_IMAGE` 时，Compose 使用本地构建的 `kindle-shelf:local` 镜像。

## 管理员批量上传

1. 打开 `/admin`。
2. 一次选择多本 EPUB、MOBI 或 AZW3，单本不超过 100 MB。
3. 勾选允许查看的用户；未勾选用户不会获得列表、封面或下载权限。
4. 确认拥有文件的合法权利后提交。
5. 浏览器逐本上传，后台逐本转换；单本失败不会阻断后续文件。

“联网补全缺失信息”默认关闭。书内元数据已经完整时建议保持关闭，可以显著减少等待时间和外部网络依赖。

## 格式转换策略

- 以 EPUB 作为统一母版。
- MOBI 使用通用 MOBI 6，AZW3 使用 `kindle_pw` 输出配置。
- Kindle 文件使用个人文档模式保留内嵌封面，并生成 500 像素高的 KP2 首页缩略图。
- 转换后重新抽取正文并检查完整度；验证失败不会替换上一个可用版本。
- 文件名清理广告后缀、非法字符与过长标题，避免 Linux 的 `ENAMETOOLONG` 错误。
- 重新生成前把现有文件备份到用户目录内的 originals 区域。

Kindle 固件通常会把旁加载文件归入“个人文档”而非商店“书籍”，且不提供 Whispersync。这是为了让设备优先使用文件内封面，而不是尝试下载不存在的亚马逊商店缩略图。

## 数据备份与升级

所有持久数据位于名为 `kindle-shelf-data` 的 Docker 卷。最简单可靠的备份方式是在短暂停机后归档整个卷：

```bash
mkdir -p backups
docker compose stop kindle-shelf
docker run --rm \
  -v kindle-shelf-data:/data:ro \
  -v "$PWD/backups:/backup" \
  alpine tar -czf /backup/kindle-shelf-data.tar.gz -C /data .
docker compose start kindle-shelf
```

源码升级前先备份，然后执行：

```bash
git pull --ff-only
docker compose up -d --build
docker compose ps
```

## 安全说明

- 容器以 UID 10001 的非 root 用户运行，丢弃全部 Linux capabilities，并启用 `no-new-privileges`。
- 上传接口要求有效会话、同源请求和权利确认；管理员接口另行检查配置的管理员邮箱。
- 用户目录物理隔离，读取、下载、封面、编辑和删除均重新校验所有权或明确授权。
- `.env*`、SQLite、电子书、日志、SSH/TLS 密钥均被 Git 和 Docker 构建上下文排除。
- 部署前应阅读 [SECURITY.md](SECURITY.md)，并定期更新基础镜像和 npm 依赖。

## 本地开发与验证

本地开发需要 Node.js 22+、Calibre 和 ImageMagick：

```bash
npm ci
npm test
npm run typecheck
npm run lint
npm run build
npm run dev
```

当前自动化测试覆盖账号隔离、保留策略、精确授权替换、管理员书库默认隐藏，以及转换任务全局串行化。

## 版权与使用边界

本项目只用于处理你本人拥有合法权利的电子书文件。它不提供书籍来源、公共检索、公共分享或绕过数字版权保护的功能。部署者需要自行遵守所在地区的版权、隐私与数据保护法律。
