# Hordepin

[English](README.md) · 简体中文 · [MITNC-1.0 许可证](LICENSE)

**Hordepin** 是七日杀（7 Days to Die）Mod 的分发与同步平台。服主发布已签名的 ModPack，玩家可在启动游戏前同步，也可由客户端插件在连接时同步。两端各自安装本端专用和共享的模组。名字取 horde（尸潮）与 pin（固定）：固定平台公钥，并通过握手核对服务器要求的 Pack。

插件目录和程序集仍叫 `ModPlatform*`，已安装的服不必改文件夹名。

当前客户端和服务端目标为七日杀 `V 3.5.0`（Steam Build `27246757`）。**四项实机验收均未完成**：Windows 客户端、Windows 专用服、Windows 本地主机模式、Linux 专用服。[`project-versions.json`](project-versions.json) 中四个 `validated` 标记均为 `false`。

## 按目的阅读

| 你要做什么 | 文档 |
|---|---|
| **宝塔 / Linux 上线** | [docs/LINUX.zh.md](docs/LINUX.zh.md) |
| Windows 本机或 Docker | [docs/DEPLOYMENT.zh.md](docs/DEPLOYMENT.zh.md) |
| 玩家进服、服主装插件 | [docs/USER.zh.md](docs/USER.zh.md) |
| 全部目录 | [docs/README.zh.md](docs/README.zh.md) |

## 已实现功能

- 浏览器管理页面（`apps/web` Vue 后台；无构建产物时回退内嵌页，`/legacy` 保留旧页）
- 普通用户注册、角色邀请码、账户登录和会话撤销
- 一次性/限次邀请码、有效期和管理员吊销
- Mod ZIP 上传和版本登记
- SHA-256 内容寻址与完整性校验
- ModPack 创建、发布和不可变版本管理
- Ed25519 manifest 签名
- 游戏服务器注册和服务器地址解析
- 客户端 Mod 差异检查、下载和安装
- ZIP 路径穿越、解压炸弹、重复路径和符号链接防护
- 暂存安装、受管目录检查、备份和失败回滚
- 客户端与服务端故障收集
- 日志脱敏、故障指纹和重复问题聚合
- 游戏外部守护程序，用于收集插件加载前发生的崩溃
- 七日杀客户端和服务端插件源码及构建脚本
- Docker Compose 部署配置

## 项目目录

```text
apps/api/                 云端 API 与旧管理页
apps/web/                 Vue 3 运营后台
apps/launcher/            玩家启动器
apps/updater/             客户端安全更新器
apps/agent/               游戏进程守护与故障上报
plugins/client/           七日杀客户端插件源码
plugins/server/           七日杀服务端插件源码
plugins/shared/           插件共享协议代码
artifacts/plugins/        本地构建后生成的客户端和服务端插件包
deploy/                   部署及构建脚本
docs/                     中英双语：协议、API、安全、部署与教程
data/                     单节点元数据、签名密钥和 Mod 文件
```

## 快速启动后台

需要 Node.js 22。上线步骤见 [Linux / 宝塔](docs/LINUX.zh.md)，不要在这里找生产配置。本机：

```powershell
npm --prefix apps/web install
$env:ADMIN_TOKEN = "替换为至少16位的随机管理令牌"
$env:PUBLIC_BASE_URL = "http://localhost:8080"
npm run start:ui
```

`start:ui` 会执行 `build:web`，API 在 `http://127.0.0.1:8080` 直接托管 `apps/web/dist`。已有 `dist` 时也可只跑 `npm start`。Vue 后台正在改为按需加载页面，翻译会在构建时引入；修改译文后请重新构建。应急旧页：`/legacy`。

只改前端、需要热更新时才用 Vite（`/api` 代理到 8080）：

```powershell
npm run dev
npm run dev:web
```

上线后打开域名做 `/setup`。玩家与服主：[USER.zh.md](docs/USER.zh.md)，或 `/guide`、`/about`。插件包：[GitHub Releases](https://github.com/lyretain/7d2d-mod-platform/releases)。

## 客户端同步

通过 ModPack ID 同步时显式指定 `--side client`，排除仅服务端模组（只传 Pack ID 不指定安装端会选中全部模组）：

```powershell
node apps/updater/src/cli.js `
  --base-url https://mods.aic.la `
  --pack-id production-pack `
  --side client `
  --mods-dir "$env:APPDATA\7DaysToDie\Mods"
```

通过已登记的服务器地址同步：

```powershell
node apps/updater/src/cli.js `
  --base-url https://mods.aic.la `
  --server-address game.example.com:26900 `
  --mods-dir "$env:APPDATA\7DaysToDie\Mods"
```

更新器会校验缓存包、修复缺失的安装根目录，并先暂存再替换受管目录。只有 overlay 变化时，仅替换受影响的槽位。安装中断后，下次运行会回滚未提交的替换；若 `state.json` 已记录该事务提交，则保留新安装。

玩家启动器（发现游戏目录、展示差异、同步、带服务器地址启动游戏）：

```powershell
npm run launcher -- join --base-url https://mods.aic.la --address game.example.com:26900
```

便携包（目录内自带 node.exe，玩家不必先装 Node）。脚本会额外打出带 SHA-256 的 ZIP，供后台发布启动器自更新：

```powershell
.\deploy\build-launcher.ps1
```

便携启动器在同步 Pack 前检查 `GET /api/v1/public/launcher/latest`，验证 Ed25519 签名、ZIP 大小和 SHA-256、包结构及版本后才应用更新。默认沿用原参数重启并追加 `--skip-self-update`。这不等于给 EXE 做了 Authenticode 签名。

Node 更新器默认在首次连接时保存平台公钥环，后续响应中没有任何已知密钥 ID 时停止安装。生产环境建议用 `--public-key` 显式指定可信公钥（base64 SPKI）。

## 插件包

使用目标游戏的 `Managed` 程序集和 .NET 8 SDK 构建。脚本会核对插件标识和项目元数据，不会改写源码：

```powershell
.\deploy\build-plugins.ps1 -GameManagedDir "C:\7DTD\7DaysToDie_Data\Managed"
```

把 `artifacts/plugins/` 下的 `ModPlatformClient` 或 `ModPlatformServer` 整个目录复制到对应的 `Mods`，包括共享 DLL、Bouncy Castle DLL 及许可证。配置平台地址，服务端令牌只放在专用服。详见 [插件指南](docs/PLUGIN.zh.md)。

两端插件安装前均验证清单签名和制品哈希。替换遇到文件占用时保留原安装。专用服在有待处理文件或需要重启时拒绝新连接，启动时也不能仅凭缓存分配开放进服。开启 `AutoRestart` 后，需重启的更新提交成功时，服务端插件每个进程最多请求退出一次，需外部管理器重新拉起。

开启自动同步时，客户端会等同步完成且无需重启后再发送 [HTTP 握手 v1](docs/PROTOCOL.zh.md)。服务端一次性认领 hello 并与当前分配核对。指纹只统计共享模组及其 overlay：没有共享制品时发送 `""`，列表超过 4096 个字符时发送完整列表的 `sha256:` 摘要。它比对安装记录，不逐个校验运行中的文件。含 DLL 的模组建议在启动游戏前同步；运行中更新 DLL 后需重启。

## 故障守护程序

复制并修改配置：

```text
deploy/guardian.config.example.json
```

然后运行：

```powershell
node apps/agent/src/guardian.js --config deploy/guardian.config.json
```

守护程序记录运行会话，并在异常退出时上传退出码和长度受限的日志尾部，后台会再次脱敏。示例配置启用启动前同步，失败时拒绝启动。回退到上次有效安装需显式开启、指定 Pack ID、通过缓存清单验签、本地安装状态匹配且没有未完成的事务。默认重启策略为 `never`，`on-failure` 只重试失败，不处理正常退出。

## 测试

```powershell
npm --prefix apps/web ci
npm run check
npm run build:web
npm --prefix apps/web run typecheck
npm --prefix apps/web exec -- playwright install chromium
npm --prefix apps/web run test:e2e
dotnet run --project plugins/tests/PackSync.Tests.csproj -c Release
```

CI 执行元数据检查、Node 测试、前端构建、Vue 类型检查和 Chromium 浏览器回归，并在 Windows 运行无需游戏引用的插件测试和便携启动器测试。浏览器测试使用临时数据库和回环地址，由本地 API 托管构建后的 `dist`。Windows 已有 Edge 时，可用 `$env:PLAYWRIGHT_CHANNEL = 'msedge'` 替代安装 Chromium。这些测试不会启动游戏。

CI 检查整次推送或 PR 的差异。插件、项目元数据、插件构建或游戏引用脚本、CI 工作流有变动时，即使没改版本号，也会在 Windows 上使用游戏引用编译并检查插件包。来自 fork 的 PR 跳过需要私有引用的任务。检查通过后，`main` 上插件版本变化或手动触发工作流才进入发布任务，复用已验证的插件产物；仅 `main` 创建或更新 GitHub Release。详见 [部署指南](docs/DEPLOYMENT.zh.md)。

## 当前边界

- 当前定位是社区自托管平台，不是多租户公共 Mod 市场；多实例部署必须使用 PostgreSQL 和共享对象存储。
- 可靠流程是启动器在进入游戏前完成同步。
- 编译和协议测试不能证明当前 Build 的实机进服拦截有效。除上述四项实测外，启动器 Authenticode 签名、PostgreSQL 集成测试、完整生产流程验收及压测也待完成，详见 [生产验收清单](docs/PRODUCTION-TODO.zh.md)。
- 带 DLL/Harmony 的 Mod 通常需要关闭 EAC，并在安装后重启游戏。
- Compose 默认生产模式需要配置 `SIGNING_PRIVATE_KEY` 或签名服务 `SIGNING_SERVICE_URL`。对外开放前还须验收 HTTPS、限流、恶意文件扫描、密钥管理，并演练恢复、回滚、吊销和紧急停发。

## 引用与致谢

本仓库是原创业务代码。下列项目被依赖、编译引用或仅借鉴布局。游戏程序集只在本机编译插件时引用，不会打进 git。

| 项目 | 用途 | 许可 |
|---|---|---|
| [七日杀](https://7daystodie.com/)（The Fun Pimps） | 目标游戏；插件编译引用 | 专有，不包含在本仓库 |
| [Unity](https://unity.com/) | 编译插件所需的引擎程序集 | 专有；`Private=false`，不拷贝进仓库 |
| [Bouncy Castle](https://www.bouncycastle.org/) | 两端插件的 Ed25519 验签 | MIT；两个插件包均附许可证 |
| [Node.js](https://nodejs.org/) | API、更新器、启动器、守护进程运行时 | MIT |
| [Vue 3](https://vuejs.org/) / [Vue Router](https://router.vuejs.org/) | 管理后台 SPA | MIT |
| [Vite](https://vite.dev/) | 前端构建 | MIT |
| [Tailwind CSS](https://tailwindcss.com/) | 后台样式 | MIT |
| [lucide-vue-next](https://lucide.dev/) | 侧栏图标 | ISC |
| [TailAdmin Vue](https://github.com/TailAdmin/vue-tailwind-admin-dashboard)（社区版） | 只借鉴侧栏/顶栏/卡片布局，未拷贝 Pro 演示页和图表库 | 社区版 MIT |
| [Docker](https://www.docker.com/) / Compose | 可选部署 | Engine 为 Apache-2.0 |
| [PostgreSQL](https://www.postgresql.org/) / [MinIO](https://min.io/) | 可选生产存储 | PostgreSQL / MinIO 服务端 AGPL-3.0 |
| [Cloudflare](https://www.cloudflare.com/) | 可选 CDN / R2 | 服务条款 |
| [GitHub](https://github.com/) | 可选社区管理员 OAuth | 服务条款 |

只有使用 Compose 的 `full` profile 才会拉取 MinIO 镜像。本仓库不内嵌 MinIO 源码。

## 许可证与商业化

版权 © 2026 Lyretain。赞助：[AICOCLOUD](https://aicocloud.com/)。

本软件以 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 发布。MITNC-1.0 属于源码可用（source-available）许可，不是 OSI 定义的开源许可。**就本仓库自己的源码而言**，LICENSE 中定义的除外方以外的被许可人可以自由使用、修改、托管和出售副本（包括闭源二次开发），但须保留版权声明、许可声明以及第 2 节。

这**不等于**「围绕七日杀做生意一定合法」。还要单独看这些边界：

1. **本仓库代码（MITNC-1.0）** — 自己部署、卖技术支持、卖托管、甚至把这份代码闭源改装后再卖，对非除外方而言许可证允许。Anthropic 排除条款及其他条件见 LICENSE。
2. **七日杀本体** — 游戏、DLL、美术和商标归 The Fun Pimps。不要分发 `Assembly-CSharp.dll` 等游戏文件。若要收费（卖 Mod、卖服、做公共市场），先读他们的 EULA / Allocation 条款。
3. **他人制作的 Mod** — 每个 ZIP 都需要作者的再分发授权。后台「确认许可证」只是运营开关，不能代替授权。转售别人的 Mod 通常要有明确的商业授权。
4. **上表依赖** — Vue、Vite、Tailwind、Lucide、TailAdmin 社区版都是宽松许可。不要拷贝 TailAdmin Pro 资源。若自建 MinIO，遵守 MinIO 自己的协议。

以上不是法律意见。若计划向玩家收费或大规模分发第三方 Mod，应请律师核对 Fun Pimps 条款和与 Mod 作者的合同。

## 进一步阅读

先看 [docs/README.zh.md](docs/README.zh.md) 里的「你要做什么」。

## 参与社区

- [贡献指南](CONTRIBUTING.md)
- [行为准则](CODE_OF_CONDUCT.md)
- [支持说明](SUPPORT.md)
- [安全漏洞报告](SECURITY.md)
- [项目治理](GOVERNANCE.md)
