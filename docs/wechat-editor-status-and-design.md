# Open WeChat Editor：实现状态、产品设计与后续开发手册

> 文档状态：当前实现基线
>
> 更新时间：2026-10-18
>
> 适用仓库：`WeChat-Markdown-Convert-Editor`

2026-10-18 独立仓库复核发现旧状态表对同步完整性的表述过强。当前验证结果与 P0/P1 缺口以 [独立仓库审计记录](2026-10-18-repository-audit.md) 为准。

本文是微信公众号 Markdown 编辑器的实现基线。已有专题设计稿仍然保留，专题稿用于解释决策背景；本文用于回答“现在有什么、哪些还没有、后续应该怎么继续开发”。

## 一. 项目定位

### 1.1 产品目标

Open WeChat Editor 是一个本地优先、可自托管的微信公众号文章排版工具：

1. 用户在左侧编写或粘贴 Markdown。
2. 中间区域显示接近微信公众号正文宽度的 375px 只读预览。
3. 同一份渲染结果用于预览、富文本复制、HTML 导出和微信草稿正文，避免四套样式漂移。
4. 用户可以选择内置主题，或导入受控 JSON 主题。
5. 不登录时走“复制公众号格式”流程，手动粘贴到微信公众号后台。
6. 登录后可保存文章、主题和配置，并通过服务端调用微信官方 API 创建或更新草稿。
7. 进入审核后暂停自动同步，给用户在微信后台人工调整和发布的空间。

### 1.2 产品边界

当前项目不是秀米或 135 的网页自动化克隆，也不使用微信公众号后台 Cookie 或模拟点击。微信相关能力只通过服务端调用官方接口；最终发布默认由用户在微信公众平台确认。

## 二. 当前实现状态总表

状态定义：

- **已完成**：代码、接口和 UI 已存在，并有测试或运行验证。
- **部分完成**：主链路可用，但仍有明确限制或缺少完整闭环。
- **未完成**：只有设计、占位或尚未实现。
- **不承诺**：当前产品边界明确排除，不应被后续模型误认为缺陷。

| 能力 | 状态 | 当前行为 | 主要位置 |
| --- | --- | --- | --- |
| Markdown 左侧编辑 | 已完成 | 支持粘贴、编辑、快捷格式操作 | `apps/wechat-editor/src/app.mjs` |
| 自适应与手机预览 | 已完成 | 只读公众号风格画布 | `apps/wechat-editor/src/app.mjs`、静态资源 |
| 左右联动滚动 | 已完成 | 编辑区与预览区按比例同步 | `apps/wechat-editor/src/app.mjs` |
| 编辑与预览自适应 | 已完成 | 移除中间拖动条，支持展开编辑与恢复预览 | `apps/wechat-editor/styles.css` |
| 本机实时保存 | 已完成 | 浏览器 localStorage 自动恢复编辑内容 | `apps/wechat-editor/src/app.mjs` |
| 服务端文章保存 | 已完成 | 登录后保存到配置目录下的 JSON 文件 | `article-store.mjs` |
| Markdown 导入/导出 | 已完成 | 下载原始 Markdown，导入文件或文本 | `app.mjs` |
| 微信兼容 HTML 导出 | 已完成 | 样式内联，适合留档和手动导入 | `wechat-html.mjs` |
| 富文本复制 | 已完成 | 剪贴板同时写入 `text/html` 与纯文本 | `app.mjs` |
| 内置主题 | 已完成 | 清晰阅读、编辑绿、科技蓝三套主题 | `theme-schema.mjs`、主题目录 |
| 自定义主题 JSON | 已完成 | 校验、保存、导入、导出，内置主题只读 | `theme-schema.mjs` |
| 主题影响导出 | 已完成 | 预览、复制、HTML、草稿使用同一主题快照 | `markdown-renderer.mjs`、`wechat-html.mjs` |
| 编辑器登录 | 已完成 | Cookie 会话保护云端 API | `server/auth.mjs` |
| 配置中心 | 已完成 | 保存作者、封面、评论、同步和微信配置 | `server/config-store.mjs` |
| 微信连接诊断 | 已完成 | 服务端获取 token，提示白名单和凭证错误 | `wechat-client.mjs` |
| 图片预检查 | 已完成 | 检查 HTTPS、可访问性、JPG/PNG、大小 | `wechat-client.mjs` |
| OSS 图片上传到微信 | 已完成 | 同步前把公网 HTTPS 图片上传到微信正文图片接口 | `wechat-client.mjs` |
| 创建微信草稿 | 部分完成 | 用户明确确认后调用 `draft/add` | `app.mjs`、服务端路由 |
| 更新同一个草稿 | 部分完成 | 保存 `media_id`，后续调用 `draft/update` | `app.mjs`、服务端路由 |
| 自动同步防抖 | 部分完成 | 按文章控制定时更新，`body_only` 字段限制仍待验证 | `app.mjs`、`config-store.mjs` |
| 审核状态暂停同步 | 部分完成 | 前端暂停已实现，服务端任务尚未强制检查审核暂停 | `app.mjs` |
| 默认手动发布 | 已完成 | 打开微信后台，用户人工审核并发布 | 产品流程 |
| 微信后台反向同步 Markdown | 未完成 | 微信后台修改不能自动还原为 Markdown | 产品边界 |
| 本地图片直接上传 | 部分完成 | 支持已有公网图片 URL；没有完整的编辑器内置图床上传 | 后续 P1 |
| 135/秀米 API | 不承诺 | 不依赖私有平台 API | 产品边界 |
| 多人协作与多设备同步 | 未完成 | 当前没有用户、团队和冲突合并模型 | 后续 P2 |
| 数据库 | 不承诺（当前阶段） | 使用 `/data` 下 JSON 文件，适合单用户自托管 | 架构决策 |
| HTTPS 公网入口 | 已完成 IP 部署 | HTTPS IP 证书，HTTP 自动跳转；独立域名待定 | 见公网部署记录 |
| GitHub Actions 自动部署 | 未完成 | 当前需要服务器手动拉取和 Compose 重建 | 后续 P1 |
| 官方 API 自动发布 | 部分完成/默认关闭 | 发布权限、接口和账号能力需单独验证 | 后续 P1 |
| 原生 Markdown 编辑区 | 已完成 | 2026-10-18 按用户要求移除 CodeMirror，使用 textarea；右侧预览默认展开 | `app.mjs`、`index.html` |
| 服务端 HTML 渲染 | 已完成 | `/api/render` 返回带内联样式的 HTML，预览/复制/草稿共用 | `render-service.mjs` |
| DeepSeek 文本适配器 | 已完成 | 生成标题、摘要、封面提示词并校验 JSON；已有用户标题由服务端强制保留 | `server/ai/ai-text-provider.mjs` |
| GLM-Image 图片适配器 | 已完成 | 生成封面临时 URL | `server/ai/ai-image-provider.mjs` |
| Sharp 封面处理 | 已完成 | 下载、裁剪、JPEG 转换、压缩、尺寸校验 | `server/media/cover-processor.mjs` |
| revision 并发保护 | 已完成 | 执行前后检查 revision，旧任务进入 `stale` | `server/sync/` |
| 活动任务去重 | 已完成 | 同一 `articleId + revision` 只保留一个活动任务 | `sync-task-store.mjs` |
| 三种同步模式 | 已完成 | `full`、`body_only`、`regenerate_metadata` | `sync-service.mjs` |
| 三次失败告警 | 已完成 | 第三次可重试失败后暂停并发送一次邮件 | `sync-service.mjs`、`email/mailer.mjs` |
| `submitted_unknown` | 部分完成 | 创建响应断开、解析失败或缺少 ID 时暂停，跨版本阻止重复创建。恢复需人工核对草稿 ID | `sync-service.mjs` |

## 三. 已完成能力的详细说明

### 3.1 编辑与预览

编辑器保留 Markdown 作为源数据。右侧预览是渲染结果，不直接作为第二份可编辑富文本数据。这样可以保证 Markdown 可导出、主题切换不破坏正文结构、同一文章可重新渲染为不同主题，微信导出不依赖浏览器当前 DOM 的偶然状态。

默认预览宽度自适应右栏，可切换到 375px 手机模式。编辑器与预览支持联动滚动。窗口宽度超过 680px 时左右并排，680px 及以下按正文、预览上下排列。点击顶部“预览”可定位到预览区。预览本身是只读的，内容修改入口统一在 Markdown 区。

### 3.2 本机保存与服务端保存

当前存在两层保存：

1. **本机草稿恢复**：浏览器使用固定 storage key 保存编辑中的 Markdown、当前主题和界面状态。刷新或服务重启后可以恢复最近内容。
2. **服务端文章保存**：登录后通过 `/api/articles` 保存文章、元数据、主题快照和微信绑定信息，文件位于配置目录或 Docker 挂载的 `/data` 中。

本机 localStorage 不是云端备份，也不会在设备之间同步。需要迁移时应备份 Docker 宿主机的 `data/` 目录。

### 3.3 主题系统

主题采用受控 JSON token，而不是任意 CSS 或 JavaScript。典型字段包括颜色、字号、行高、段落间距、引用、代码块、表格和图片圆角。

主题规则：内置主题只读；用户可以复制内置主题为自己的主题，再编辑和导出 JSON；JSON 导入必须经过 Schema 校验；禁止在主题包中执行 JavaScript、注入任意 HTML 或加载不受控脚本；新文章使用全局默认主题；已有文章保存主题 ID、版本和快照，修改默认主题不会悄悄改变旧文章。

### 3.4 微信草稿同步

同步链路如下：

```text
Markdown -> Markdown AST/HTML -> 主题 token 渲染 -> 微信兼容内联 HTML
         -> 图片预检查 -> 未缓存图片上传到微信 -> 创建或更新同一个 media_id
```

第一次创建草稿必须由用户点击并确认标题、摘要、作者、封面、评论设置和主题。成功后保存微信返回的 `media_id`。后续编辑只更新该草稿，禁止同步失败时静默创建新草稿。

手动同步后，系统回读微信草稿，标题、正文文字和封面核对通过后自动进入审核并暂停本篇同步。用户在微信后台完成微调后，点击“手动发布”。当前不会把微信后台的修改自动写回 Markdown。

## 四. 当前未完成与待办清单

### 4.1 P0：发布链路必须稳定

1. **发布状态闭环**：区分“本机已保存、草稿同步中、草稿已同步、审核中、已发布、失败”，所有按钮提供进行中、成功、失败和重试状态。
2. **草稿冲突检测**：恢复编辑前通过 `draft/get` 对比远端规范化哈希，发现微信后台已修改时要求用户选择覆盖或另存为本地文章。
3. **图片失败可恢复**：逐张展示失败原因；图片上传失败时不更新草稿，并允许只重试图片准备阶段。
4. **发布前最终确认**：展示标题、摘要、封面、主题、正文预览和目标公众号，确认后才执行发布动作。
5. **接口契约测试**：补齐创建、更新、删除草稿和图片上传的模拟微信响应测试，覆盖 `40001`、`40125`、`40164`、`45166` 等错误。

### 4.2 P1：减少用户操作

1. 编辑器内置“选择图片”并上传到可配置 OSS/S3 兼容图床，自动插入 Markdown 图片地址。
2. 增加文章元数据面板：标题、摘要、作者、封面、原文链接、评论设置。
3. 增加“复制公众号格式”兼容性检测，明确提示浏览器剪贴板权限和微信后台粘贴结果。
4. 增加 GitHub Actions 或服务器 webhook 自动部署：构建镜像、健康检查、滚动替换容器、失败回滚。
5. 增加版本号、构建提交号和数据目录状态展示。
6. 加入文章历史版本、发布快照和一键恢复。
7. 预览区增加浏览器设备框架可选项，正文默认自适应，手机模式以 375px 为基准。

### 4.3 P2：扩展能力

1. 多账号或多公众号配置隔离。
2. 多用户登录、角色权限和团队文章库。
3. SQLite/PostgreSQL 存储与迁移工具。
4. 从微信复制 HTML 后“另存为新文章”的半自动解析器；该功能必须允许人工校正，不能承诺无损还原 Markdown。
5. 主题市场或主题包版本管理。
6. 统计文章同步历史和失败原因，但不引入无关的 SaaS 数据看板。

## 五. 产品交互设计

### 5.1 编辑器工作台

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 文件/文章名   保存状态   撤销 重做   预览   复制公众号格式   导出   设置 │
├───────────────┬───────────────────────────────┬──────────────────────┤
│ Markdown      │ 文章预览（自适应 / 手机）      │ 当前文章/同步信息      │
│ 编辑区        │                               │ 标题、摘要、主题、草稿  │
│               │                               │ 状态、发布操作          │
└───────────────┴───────────────────────────────┴──────────────────────┘
```

设计约束：顶部只放高频动作；Markdown 是唯一正文编辑入口；右侧预览用于确认最终视觉效果；“复制”和“同步草稿”是两个清晰的发布通道；审核期间自动同步按钮显示暂停原因。

### 5.2 两种发布模式

#### 1. 访客复制模式

无需登录、无需 AppID/AppSecret：粘贴 Markdown、选择主题、查看 375px 预览、点击“复制公众号格式”、在微信公众号后台粘贴、人工调整并发布。

剪贴板同时提供 `text/html` 和纯文本。微信能够读取 HTML 时保留内联样式；若浏览器或目标编辑器只接受纯文本，用户会看到无样式文本，这是目标编辑器能力差异。

#### 2. 登录同步模式

登录编辑器，打开「公众号配置」，填写 AppID 和 AppSecret，在微信后台追加编辑器服务器出口 IP，保存并测试连接。手动同步后自动回读，核对成功后暂停本篇同步。点击「去公众号」进入平台，在草稿箱人工检查、调整并发布。

## 六. 系统架构与数据流

### 6.1 运行时架构

```text
浏览器 -> 静态编辑器 UI / localStorage / fetch /api/*
                 |
                 v
Node.js 单体服务 -> 静态文件、渲染、JSON 存储、认证、微信 API 客户端
                 |
                 +-> /data/config/settings.json
                 +-> /data/config/credentials.json
                 +-> /data/articles/*.json
                 +-> 微信 API、OSS 图片源
```

当前选择 Node.js 单体服务的原因是前端和服务端共用 JavaScript 渲染模型，Node 18+ 自带 `fetch`、`FormData` 和 `Blob`，无需 Java/Python 服务，也无需数据库才能启动。Docker 只是部署封装，不改变应用结构。

### 6.2 关键数据模型

文章至少包含：

```json
{
  "id": "local-article-id",
  "title": "文章标题",
  "content": "# Markdown 正文",
  "themeId": "editor-green",
  "themeVersion": 1,
  "themeSnapshot": {},
  "wechat": {
    "mediaId": null,
    "index": 0,
    "status": "local|draft|reviewing|published|failed",
    "lastRemoteHash": null,
    "lastSyncedAt": null
  },
  "updatedAt": "ISO-8601"
}
```

凭证单独保存，绝不进入文章 JSON、浏览器 localStorage、Git 提交或 Docker 镜像；生产部署时文件权限应限制为运行用户可读，建议 `0600`。

## 七. API 接口清单

| 方法 | 路径 | 作用 | 是否需要登录 |
| --- | --- | --- | --- |
| GET | `/api/health` | 健康检查、运行状态 | 否 |
| GET | `/api/auth/session` | 查询当前会话 | 否 |
| POST | `/api/auth/login` | 登录编辑器 | 否 |
| POST | `/api/auth/logout` | 注销会话 | 是 |
| GET | `/api/config` | 读取脱敏配置 | 是 |
| PUT/POST | `/api/config` | 保存配置和凭证 | 是 |
| GET | `/api/articles` | 文章列表 | 是 |
| POST | `/api/articles` | 创建文章 | 是 |
| GET | `/api/articles/:id` | 读取文章 | 是 |
| PUT | `/api/articles/:id` | 更新文章 | 是 |
| DELETE | `/api/articles/:id` | 删除本机文章 | 是 |
| GET | `/api/themes` | 主题列表 | 按访客策略开放 |
| POST | `/api/themes` | 创建自定义主题 | 是 |
| PUT | `/api/themes/:id` | 更新自定义主题 | 是 |
| DELETE | `/api/themes/:id` | 删除自定义主题 | 是 |
| POST | `/api/wechat/cover/upload` | 请求体为图片二进制，X-WeChat-App-Id 校验目标账号，返回 mediaId 和 appId | 是 |
| POST | `/api/wechat/diagnose` | 测试 token 与连接 | 是 |
| POST | `/api/wechat/images/inspect` | 检查正文图片 | 是 |
| POST | `/api/render` | 服务端 Markdown -> 内联 HTML | 按访客策略开放 |
| POST | `/api/ai/metadata` | DeepSeek 生成标题、摘要、封面提示词 | 是 |
| POST | `/api/ai/cover` | GLM-Image 生成并由 Sharp 处理封面 | 是 |
| POST | `/api/sync/tasks` | 创建或复用同步任务 | 是 |
| GET | `/api/sync/tasks` | 查看同步任务列表 | 是 |
| GET | `/api/sync/tasks/:id` | 查看同步任务状态 | 是 |
| POST | `/api/sync/tasks/:id/resolve` | 为 `submitted_unknown` 任务绑定已存在的 `media_id` | 是 |
| POST | `/api/wechat/draft/add` | 创建微信草稿 | 是 |
| POST | `/api/wechat/draft/update` | 更新微信草稿 | 是 |
| GET | `/api/wechat/draft/:mediaId` | 查询微信草稿 | 是 |
| DELETE | `/api/wechat/draft/:mediaId` | 删除微信草稿 | 是 |

## 八. 图片与 OSS 设计

Typora 推荐使用 PicGo 或同类上传器，把图片上传到阿里云 OSS，Markdown 中保存公网 HTTPS URL。图片不要求和 `.md` 文件在同一目录；重要的是地址在编辑器服务端和微信服务器都可访问。

同步草稿前，服务端检查图片地址，并把 JPG/PNG 上传到微信正文图片接口，替换为微信返回地址。已经是 `mmbiz.qpic.cn` 的地址可以复用。

约束：使用公网 HTTPS；正文图片支持 JPG/PNG；单张不超过 10MB；`file://`、相对路径、`data:` 不能直接同步；私有 OSS Bucket 必须提供稳定签名 URL 或改为微信可抓取的公开 HTTPS 地址；任何图片失败都不能部分更新草稿。

## 九. 配置与安全

### 9.1 本地开发

```bash
cp .env.example .env.local
npm start
```

打开 `http://127.0.0.1:3210/`。本机 HTTP 适合填写 AppSecret，因为请求不会离开本机网络边界。

### 9.2 Docker 部署

服务器已安装 Docker 时，最少操作是执行一键脚本：

```bash
curl -fsSL https://raw.githubusercontent.com/helloLeila/codex-feishu-automation-kit/codex/test-local-commit-flow/scripts/deploy-wechat-editor.sh | bash
```

脚本会自动完成代码克隆或更新、交互式生成 `.env.local`、限制配置文件权限、构建 Docker 镜像、启动 Compose 服务和健康检查。默认目录是 `/opt/open-wechat-editor`，默认端口是 80。后续重复执行同一命令即可更新部署；不会覆盖已有 `.env.local` 或 `/data` 数据。

以下命令仅适用于旧版 Compose 实例。2026-12-26 公网实例使用下方独立发布目录，更新和改密以文末说明为准。旧版未开启登录时可使用：

```bash
curl -fsSL https://raw.githubusercontent.com/helloLeila/codex-feishu-automation-kit/codex/test-local-commit-flow/scripts/deploy-wechat-editor.sh \
  | bash -s -- --enable-login
```

该模式只更新登录四项配置并重启容器，不会覆盖公众号配置、文章或主题数据。

```bash
cp .env.example .env.local
# 设置 EDITOR_AUTH_ENABLED、EDITOR_AUTH_USER、EDITOR_AUTH_PASSWORD、
# EDITOR_SESSION_SECRET；AppID/AppSecret 可写入服务器 .env.local
docker compose --env-file .env.local up --build -d
```

Compose 将宿主机 `./data` 挂载到容器 `/data`。升级时：

```bash
git pull
docker compose --env-file .env.local build --pull
docker compose --env-file .env.local up -d
docker compose ps
curl -fsS http://127.0.0.1/api/health
```

当前没有 GitHub Actions 自动部署。后续实现自动部署时，推荐“构建镜像 → 推送私有镜像仓库 → 触发服务器拉取 → 健康检查 → 保留上一版本回滚”。GitHub 只保存代码，不保存文章、主题运行数据或凭证。

### 9.3 公网安全边界

公网部署必须启用编辑器登录。AppSecret 不进入浏览器 localStorage、URL、日志、GitHub 或镜像。HTTP 页面不能安全承载公网 AppSecret 输入；正式方案是域名 + HTTPS + 反向代理；临时 IP 方案应把凭证预置在服务器受限文件中，避免在公网页面输入。微信公众号后台必须加入运行容器所在服务器的出口公网 IP 白名单。

## 十. 错误处理与恢复规则

错误提示必须告诉用户发生在哪一步、是否已经改变远端状态、下一步做什么。核心不变量：本机保存失败不能清空当前内容；图片准备未全部成功时不能更新草稿；草稿更新失败不能自动创建新草稿；审核状态下不能静默覆盖微信后台内容；删除文章默认只删本机数据。

## 十一. 测试与验收标准

每次修改至少执行：

```bash
npm run check
npm test
git diff --check
```

功能验收：Markdown 渲染完整；三套主题影响预览、复制、HTML 和草稿；刷新可恢复；访客复制不要求登录；登录后可保存配置和诊断微信；图片检查区分常见失败类型；创建后更新复用 `media_id`；审核后不自动覆盖远端；失败时本机文章仍可编辑；Docker 重建后 `/data` 数据仍在。

## 十二. 后续模型/开发者启动说明

后续对话应先阅读本文，再阅读 `README.md`、两份专题设计稿，以及 `apps/wechat-editor/src/` 下的渲染、存储、认证、微信客户端和主题文件。

开发前运行 `git status --short`，保护用户已有修改；完成后运行 `npm run check`、`npm test` 和 `git diff --check`。不要把 `.env.local`、`data/`、AppSecret、Token、Cookie 或真实微信响应提交到 Git。

## 十三. 可直接交给后续模型的提示词

```text
你正在继续开发 codex-feishu-automation-kit 仓库中的 Open WeChat Editor。

先读取 docs/wechat-editor-status-and-design.md（当前真实状态和待办的单一事实源），再读取 README.md、docs/superpowers/specs/2026-08-20-wechat-sync-config-design.md、docs/superpowers/specs/2026-07-13-open-wechat-editor-design.md，以及 apps/wechat-editor/src/ 下的 app.mjs、markdown-renderer.mjs、wechat-html.mjs、server/wechat-client.mjs、server/config-store.mjs、server/article-store.mjs、theme-schema.mjs。

继续实现编辑器，但保留这些产品决策：Markdown 是唯一正文编辑源；右侧是自适应只读预览，可切换到 375px 手机预览；复制发布与微信草稿同步分离；进入审核后暂停自动同步；Docker/Compose 是部署基线；微信请求只能由服务端发起；不接管微信后台网页，不使用 Cookie 自动点击，不承诺 HTML 无损反向转换 Markdown。

先运行 git status --short，保护现有修改。优先级是：P0 发布状态闭环、草稿冲突检测、图片失败恢复、发布前确认、微信接口契约测试；P1 编辑器内图床上传、文章元数据、自动部署、版本快照和健康状态；P2 多用户、多公众号、数据库和半自动 HTML 转 Markdown。

完成后说明修改文件和行为变化，运行 npm run check、npm test、git diff --check；涉及 UI 时启动本地服务并验证关键交互；更新本文状态；不声称执行过未执行的命令或完成未验证的部署。
```

## 十四. 当前运行与部署验证记录

截至 2026-09-20，已验证本地 Node 服务的 `/api/health`、`/api/render`、CodeMirror 挂载、服务端内联 HTML 和邮箱注册测试。Dockerfile、Compose 和部署脚本已经有自动化测试；本次记录不把 Docker daemon 未启动时的静态检查写成 Docker 实机部署成功。

公网部署的事实来源必须是服务器上实际执行的：

```bash
docker compose --env-file .env.local up --build -d
docker compose ps
curl -fsS http://127.0.0.1:3210/api/health
```

只有健康检查成功、容器处于运行状态、外部端口可访问时，才可以把公网入口写入本节。正式公网使用仍应补齐域名、HTTPS、反向代理、备份和自动部署回滚。

## 十五. 维护规则

新能力进入状态总表；有明确限制的能力标记为“部分完成”；决定不做的能力放入“产品边界/不承诺”；API、数据模型、部署命令变更时同步修改本文和测试；真实凭证、用户文章和服务器私有数据只存在运行环境，不进入本文。

## 十六. 最终定稿同步方案（2026-09-20）

本节把本次定稿中的同步规则固化成后续实现不可改变的契约。

### 16.1 触发与模式

| 触发 | 模式 | 允许改变的内容 |
| --- | --- | --- |
| 首次创建草稿 | `full` | 标题、摘要、封面、正文、正文图片 |
| 已绑定草稿后的 30 秒自动同步 | `body_only` | 正文和正文图片；不生成新标题、摘要或封面 |
| 用户明确点击重新生成元数据 | `regenerate_metadata` | DeepSeek 标题/摘要/提示词，GLM-Image 封面，然后进入 `full` |
| 用户手动同步 | `full` 或 `body_only` | 由按钮语义明确显示，不能隐式改变模式 |
| 进入审核 | 无 | 保存本机状态并暂停自动同步 |

### 16.2 任务执行不变量

1. 每个任务记录 `articleId`、`revision`、`mode`、`requestFingerprint` 和 `attempts`。
2. 同一 `articleId + revision` 只有一个活动任务。
3. 执行前读取当前文章，revision 不匹配立即进入 `stale`。
4. 微信请求返回后再次读取文章，revision 不匹配时丢弃结果，不写回新文章。
5. 失败重试只针对明确的临时错误；凭证、白名单、权限、图片格式和模型鉴权错误立即停止。
6. 第三次可重试失败后进入 `failed_permanent`，服务端按退避执行最多三次，发送一次邮件，文章进入暂停状态。
7. `submitted_unknown` 只能人工确认或通过草稿查询收敛，禁止自动重新执行 `draft/add`。

### 16.3 适配器边界

```text
DeepSeek
  -> title / digest / coverPrompt

GLM-Image
  -> temporary cover URL

Sharp
  -> download / validate / crop / JPEG / compress / dimension check

WeChat Client
  -> access_token / article images / permanent cover / draft add/update/delete
```

适配器之间只通过结构化数据交互，不能在适配器内部互相读取 `.env.local`、文章文件或浏览器状态。密钥由服务端启动时通过环境变量或配置存储注入。

### 16.4 响应丢失处理

```text
draft/add request
  ├─ 明确成功 -> 保存 media_id -> synced
  ├─ 明确失败 -> 按错误分类重试或永久失败
  └─ 超时/连接重置/响应不可解析
       -> submitted_unknown
       -> 禁止第二次 draft/add
       -> 查询微信草稿或人工确认
       -> 绑定 media_id / 确认不存在后人工重试
```

这是草稿同步最重要的幂等边界。不能用“请求失败”简单推导“微信一定没有创建”，也不能用新的 `draft/add` 覆盖未知结果。

## 微信草稿同步验收（2026-12-26）

- [x] 草稿箱支持直接选择本地封面。选择后立即上传为永久图片素材，取消创建时已上传的素材仍在公众号素材库中。原图上限 12 MB，居中裁剪为 900 × 383 JPEG。文章保存 `wechat.cover`，同一 AppID 优先使用文章封面，其次使用默认封面。
- [x] 创建或更新后用 `draft/get` 核对标题、正文文字和封面素材 ID。微信改写 HTML 后可能提示人工核对。回读失败保留已提交的草稿绑定。
- [x] 单进程并发创建共享同一任务。响应未知时暂停，改稿后仍拦截再次创建。跨版本恢复时校验原提交标题并保留待同步状态。
- [x] 92 项自动化测试通过，语法、构建和差异空白检查通过。隔离浏览器搭配模拟微信服务完成 Markdown 导入、图片转换、创建、更新和两次回读。
- [x] 添加白名单后复测，原 40164 已消失。普通和稳定版令牌接口均返回 40125（AppSecret 无效）。
- [ ] 在编辑器的公众号设置中核对同一账号的 AppID 和 AppSecret，更新后重新测试连接。
- [ ] 真实账号上传封面和正文图片，创建测试草稿，修改后确认同一草稿更新并核对公众号后台排版。

## 公网部署与账号恢复（2026-12-26）

### 入口和账号

- 公网入口为 https://47.115.33.37/ 。HTTP 的 GET、HEAD 请求跳转至 HTTPS，其他普通 HTTP 请求返回 403。浏览器按协议隔离本地存储，原 HTTP 页面仅保存在浏览器的草稿不会自动出现在 HTTPS 下。
- 沿用原部署的固定管理员和服务器数据目录。邮箱注册关闭、邮件网关未配置，页面隐藏注册与邮件找回入口。登录后的账号管理显示邮箱用户数量，访客无法查询。
- 已知原密码时在「账号管理」中修改。固定账号新密码 16 至 256 个字符，邮箱账号 12 至 256 个字符。改密使该账号所有会话失效。
- 忘记固定账号密码时，由服务器管理员在自己可信的交互终端执行下方命令，随后在登录页选择「忘记密码」，输入用户名、一次性恢复码和新密码。恢复码有效期十分钟，重新生成会替代旧码，勿将输出转发到聊天或日志。改密后持久化的 scrypt 记录优先于原启动配置，需随数据目录一同备份。旧镜像不支持此记录，改密后回滚需先确认旧凭证风险。

```bash
ssh -t aliyun podman exec -it wechat-editor-secure node scripts/editor-recovery.mjs
```

### 发布与运维

- 本次发布源自本地工作区快照，使用服务器原镜像的 Node 和依赖，替换应用源码与本地构建的浏览器包。初版服务器发布目录 `/opt/wechat-release-20261226`，启动脚本 `launch`，复用 `/opt/open-wechat-editor/.env.local` 和 `/opt/open-wechat-editor/data`。原容器 `open-wechat-editor_editor_1` 已停止并保留。旧版 Compose 会竞争 80 端口，不能直接覆盖当前部署。
- `wechat-editor-secure` 仅监听服务器回环地址 13211，`wechat-edge` 负责 80、443 端口并重写代理头。仅在后端端口受限时启用 EDITOR_TRUST_PROXY。启动单元为 `wechat-editor-start.service`。
- `/opt/wechat-edge` 存放代理和证书运维配置。服务器时间 03:17、15:17 由 `/etc/cron.d/wechat-edge` 执行续期检查，并校验、热加载 Nginx。通过 `journalctl -t wechat-edge-renew` 查看执行状态。
- 验收包括 94 项自动化测试、构建、语法检查、隔离浏览器改密并重新登录、公网匿名访问与 HTTPS 跳转、未登录查询账号统计返回 403。线上账号密码未变更，未执行真实账号登录或微信草稿写入。

## 单篇同步、审核状态与主题修复（2026-12-26）

- 右上角「同步到公众号」执行连接诊断、封面检查、正文图片检查、草稿创建或更新、回读。缺封面时选择图片并确认。已有封面时点击即写入草稿箱。只有回读通过的当前版本才能暂停本篇并进入人工审核。
- 未绑定文章显示「未同步」。已核对的文章发生修改后显示「待同步」。新建、切换和刷新均按文章恢复状态。旧全局暂停只用于防止旧绑定未经确认自动写入，用户可手动同步确认。
- 预览底部点击当前主题名称查看三种实际样式。预览、复制、导出及草稿使用同一份内联 HTML。清晰阅读使用左侧竖线，编辑绿采用居中宋体，科技蓝采用蓝色标题栏。
- 100 项测试通过。模拟微信验证创建、回读、审核、新建刷新、切回原稿、恢复、更新及标题不一致。公网匿名浏览器确认未同步、主题切换和登录入口，未执行真实微信写入。
- 新版发布目录 `/opt/wechat-release-20261226-sync`，镜像 `localhost/wechat-editor:20261226-sync`，容器 `wechat-editor-secure`，上游端口 13211。上一版本容器 `wechat-editor-before-sync` 已停止并保留，原代理配置为 `/opt/wechat-edge/nginx.before-article-sync`。

## 2026-12-26 默认署名与封面推荐

旧默认署名及空值加载为 Leila。手动同步缺封面时，浏览器根据标题和正文前 2000 字匹配五类主题，轮换 15 张 Unsplash 图片。图片来源见 src/cover-selection.mjs，授权见 https://unsplash.com/license 。确认后上传所选推荐图，本地文件仍在选择后上传。实时外部检索因服务器访问超时尚未接入。

公网无头浏览器验证两次选图得到不同预览、上传请求为零。100 项测试通过。真实微信写入未验证。


## 2026-12-26 首页与预览

- 编辑器和预览在桌面端等宽。通过预览栏的「自适应」「手机」切换宽度。复制、导出和微信同步共用原正文排版。
- 本机和服务端恢复文章时检查微信绑定。已进入审核的文章保留在「文章」列表，重新进入首页打开空白页。普通草稿继续恢复，手动选择审核稿可查看原文和审核状态。
- 隔离浏览器使用模拟审核数据验证首页重进、连续刷新、手动打开、保存独立新稿和普通草稿恢复。1360px 窗口下预览宽 680px，手机模式宽 375px。


## 公众号配置与同步交互

### 公众号首次接入

1. 登录编辑器，在工具栏点击「公众号配置」。进入[微信开发者平台](https://developers.weixin.qq.com/platform/)，从「我的业务」找到对应的公众号或服务号，在「基础信息」查看 AppID，在「开发密钥」中获取 AppSecret。将两项填入编辑器的对应输入框。
2. 在编辑器复制服务器出口 IP。在同一账号的「基础信息 → 开发密钥 → IP 白名单」另起一行添加 IP，保留现有地址并按微信提示确认。每个接入的公众号都需要在自己的后台完成授权。
3. 点击「保存并测试连接」。如果微信返回 40164 且附带有效 IPv4，编辑器优先显示微信实际看到的地址。服务器可通过 WECHAT_EGRESS_IP 提供已核实的公网出口 IPv4，网络变化后需重新核实该值。

### 工作台行为

- 文章列表的关闭按钮独立于新建操作。访客在浏览器保存，切换文章时保留访客副本。会话过期时提示重新登录。
- 手机模式显示独立屏幕，可在屏幕内滚动并与原文联动。设备外观只用于预览。
- 手动同步成功并通过回读后直接进入审核，顶部出现「去公众号」。回读不匹配时保留原草稿绑定并显示原因。后台自动同步按原有设置继续，恢复同步仍需主动操作。
- 隔离验证使用模拟微信响应覆盖回读通过、标题不一致、恢复本篇同步、白名单错误与复制、访客切换及重新打开文章。

## 十七. 邮箱验证码登录与工作区隔离

### （一） 启用方式

以下步骤仅适用于允许邮箱登录的部署。当前公网使用第十八章的预设账号模式。

当前运行环境需要 Node.js 20.9 或更新版本。单进程服务使用阿里云邮件推送的 SMTP 发信地址。控制台选择「邮件推送 → 发信地址」，创建触发类发信地址，在「SMTP 设置」设置该地址的专用密码。确认区域与发信地址匹配。阿里云官方文档见[发信地址配置](https://help.aliyun.com/zh/direct-mail/user-guide/setup-sender-addresses/)和[SMTP 服务地址](https://help.aliyun.com/zh/direct-mail/smtp-endpoints)。

在可信终端运行下列命令。按提示输入发信区域、发信地址、SMTP 密码。交互工具隐藏密码，使用 465 端口及证书校验进行身份验证。验证成功后以权限 0600 原子写入数据目录下的 direct-mail.json。备份按密钥文件保护。

```sh
ssh -t aliyun 'podman exec -it wechat-editor-secure node scripts/configure-editor-mail.mjs'
```

工具报告验证成功后重启。重启会清空内存会话和验证码，开放邮箱登录及首次自动注册。

```sh
ssh aliyun 'podman restart wechat-editor-secure'
```

停用此接入时在配置命令末尾的单引号前添加 ` --disable`，再重启。已注册的邮箱密码用户仍可用密码登录。原有 HTTP 邮件网关另用 `EDITOR_EMAIL_LOGIN_ENABLED` 启用验证码登录，`EDITOR_REGISTRATION_ENABLED` 仅控制旧版密码注册。启用前确认固定管理员认证有效。

### （二） 验收与限制

- 查看 `GET /api/auth/features` 的 `emailLogin`。缺少邮件通道时入口隐藏，请求返回 403。真实验收需用自己的收件邮箱检查投递、登录、退出和再次登录。
- 用户在登录窗口选择「邮箱验证码」，提交邮箱到 `POST /api/auth/email/request`，收到六位验证码后提交至 `POST /api/auth/email/verify`。首次验证通过才创建独立账号，后续登录沿用原账号。固定账号使用密码入口。
- 登录、注册、重置密码的验证码按用途独立，10 分钟有效，最多尝试 5 次。发信失败立即撤销。每个邮箱和 IP 各限每分钟一次，邮箱每小时 5 次、IP 每小时 10 次。滚动 24 小时全站默认最多 100 次验证码发信尝试，失败也计入，可用 MAIL_DAILY_LIMIT 调整。整个邮件服务的账单以供应商统计为准。
- 浏览器在登录前后切换缓存空间。访客草稿保存在当前浏览器，账号文章使用按账号隔离的标签页缓存及服务器存储。退出后返回访客工作区。旧版绑定文章的缓存仅由固定账号恢复。新用户需配置自己的公众号，使用各自的文章、主题、草稿和同步任务。普通用户的正文图片下载仅支持 HTTPS 默认端口和公网 IPv4。全局 AI 服务、告警邮件及远程封面抓取限管理员，普通用户可上传封面和使用内置推荐图。
- 当前适用于单实例。验证码、会话和分钟限频保存在进程内，滚动总量及账号持久化在配置目录。

### （三） 本次验证

- 109 项自动化测试通过，语法检查、构建、Git 差异格式检查通过，npm 官方源审计报告 0 项已知漏洞。390 px 和 1280 px 隔离浏览器均验证模拟验证码登录、保存文章、退出、恢复访客稿、切换固定账号。模拟终端确认 SMTP 密码输入隐藏。
- 公网已切换到 `localhost/wechat-editor:20261227-email`，反向代理上游 `127.0.0.1:13215`，保留上版容器 `wechat-editor-before-email`。配置目录权限收紧至 0700。公网 HTTPS、访客页面及密码登录入口正常。未登录请求文章和配置返回 401，账号统计和未启用的验证码请求返回 403。
- 杭州 SMTP 端点 TLS 连接成功。线上发信地址及 SMTP 身份验证待配置，真实收件验收待完成。

## 十八. 公网预设账号模式

### （一） 访问范围

公网服务设置 `EDITOR_MEMBERS_ONLY=1`，只允许固定管理员和已预设用户名的成员以密码登录。该设置优先于邮箱注册和 SMTP 配置，关闭邮箱验证码登录、邮件找回和自助注册。缺少管理员配置时服务拒绝启动。访客可本机编辑与复制，服务端文章和公众号配置需要登录。

新成员各有独立工作区，可通过「账号管理」修改自己的密码。成员密码至少 12 位，固定管理员密码至少 16 位。改密后当前账号的所有会话失效。管理员的恢复码仅用于管理员账号。

### （二） 验证

本次上线配置一个管理员、两个普通成员。账号数据在服务器配置目录内持久化，成员密码使用随机盐和 scrypt 保存。账号清单与登录凭据在仓库外维护。两位成员分别通过公网 HTTPS 登录、独立工作区、账号统计权限、退出及会话失效检查。自动化测试覆盖开通邮件服务后仍保持仅预设账号可登录、成员之间的文章隔离与密码修改。

## 十九. 历史示例与草稿同步架构图

### （一） 示例与兼容范围

首次打开空工作区时显示《超时之后，草稿建了几份？》。文中的模拟实验对比写入前和写入后超时，解释任务如何跨版本阻止重复创建。架构图展示网页编辑器、草稿同步服务、微信草稿箱和服务端的两份 JSON 记录。图片位于 `assets/covers/draft-architecture.jpg`，示例正文和首选推荐封面共用此文件。

支持 Web Crypto 的页面通过完整正文摘要识别旧示例。只替换标题匹配或为空、没有文章 ID、本机草稿 ID、封面或远端绑定的初始示例。已编辑内容和已保存文章按原流程恢复，点击新建仍打开空白稿。

### （二） 验证

- 111 项自动化测试通过。模拟微信接口验证内置 JPEG 预检、上传、正文地址替换及其他站内文件路径拦截。
- 本地隔离工作区验证旧示例恢复、改稿保护、新建空白稿和审核后返回首页。公网 1440 像素桌面、375 像素手机预览、390 像素页面均加载架构图，表格和正文无横向溢出。
- 公网运行镜像 `localhost/wechat-editor:20261227-sample`，代理上游为 `127.0.0.1:13217`。已保留上一版容器 `wechat-editor-before-sample`。

## 二十. 默认文章《CubeSandbox 进程管理》

### （一） 正文与配图

默认文章以启动 HTTP 服务为例，说明 SDK 返回进程句柄的时机、流式 RPC 分帧、UTF-8 增量解码和同一沙箱内的进程重连。正文以快照回滚后的 PID 核对结束。正文和推荐封面共用黑白架构图 `assets/covers/cubesandbox.jpg`，虚线框标出 Linux 沙箱边界，箭头标出请求与输出方向。

未编辑且未绑定的三版旧示例缓存通过全文摘要匹配后更新。已有文章引用的旧架构图仍支持预检和上传。

### （二） 验证与发布

111 项测试、语法检查、构建和 Python 增量解码示例通过。公网验证桌面、375 像素手机预览和 390 像素页面的标题、架构图、正文末段与表格布局。微信上传采用模拟接口验证。

公网镜像为 `localhost/wechat-editor:20261227-figure`，上游为 `127.0.0.1:13219`。上一版容器为 `wechat-editor-before-figure`。

## 二十一. 写作工作区与移动端预览

### （一） 布局与操作

桌面侧栏提供新建、文章列表、导入导出、公众号配置和账号入口。标题栏显示保存状态，右侧可设置封面、复制公众号格式和同步。编辑栏提供 Markdown 格式与展开编辑按钮，预览栏可选择主题、切换设备、缩放和刷新。

宽度在 680 像素及以下时，左上角菜单收纳侧栏操作，编辑和预览单独显示。切换视图按可滚动距离的比例恢复位置。新建、选取或导入文章后回到编辑视图。

### （二） 验收与发布

语法检查、构建和 111 项测试通过。隔离环境检查了 320 至 1440 像素的布局、模拟登录和审核状态、文章列表、主题与设置弹窗、编辑撤销重做、移动端导出、新建和缓存恢复。公网访客模式检查了桌面双栏、375 像素手机外壳和 390 像素单栏，未登录访问文章及配置接口均返回 401。

公网镜像为 `localhost/wechat-editor:20261227-workspace`，上游为 `127.0.0.1:13220`。旧容器 `wechat-editor-before-workspace` 在连接清空后停机，超出 15 秒退出时间，由 Podman 强制停止。停机后复查新版本健康接口和线上静态文件通过。

### （三） 桌面侧栏开关

点击标题左侧的侧栏图标可收起或展开「新建」所在的整列。收起后释放 76 像素宽度。浏览器在本地记住选择，宽度在 680 像素及以下时通过左上角菜单访问文件和账号。切换侧栏时按滚动比例恢复阅读位置。

本地和公网均验证了单击收放、键盘操作、刷新恢复、独立收起预览和手机菜单。111 项自动化测试、语法检查和构建通过。当前公网镜像为 `localhost/wechat-editor:20261227-sidebar`，上游为 `127.0.0.1:13221`。旧容器在连接清空后超时，由 Podman 强制停止。复查新版健康接口和访问控制通过。
