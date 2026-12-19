# API 说明

适合：对接 HTTP 接口。部署看 [LINUX.zh.md](LINUX.zh.md)。

[English](API.md) · [简体中文](API.zh.md)

初始化后，用户和管理员接口使用具有相应权限的登录会话：

```http
Authorization: Bearer <SESSION_TOKEN>
```

`ADMIN_TOKEN` 用于初始化。服务端令牌接口使用 `Authorization: Bearer <ServerToken>`，令牌签发时只显示一次，轮换前可重复使用。

## 接口一览

| 方法 | 地址 | 权限 | 用途 |
|---|---|---|---|
| GET | `/health` | 公开 | 健康检查 |
| GET | `/health/live` | 公开 | 存活检查 |
| GET | `/health/ready` | 公开 | 就绪检查（数据库、对象存储、签名） |
| GET | `/status` | 公开 | 维护公告、停发状态，以及是否已完成初始化 |
| POST | `/api/v1/setup` | 引导令牌 | 未初始化时创建首位超级管理员 |
| GET | `/metrics` | 登录用户 | 请求量、延迟、登录失败、崩溃率 |
| GET | `/api/v1/public-key` | 公开 | 获取 Ed25519 公钥和钥匙环 |
| POST | `/api/v1/auth/register` | 公开 | 注册普通用户；携带社区/开发者邀请码则获得对应角色 |
| POST | `/api/v1/auth/activate` | 普通用户 | 用开发者邀请码激活 |
| GET | `/api/v1/auth/github` | 登录用户 | 跳转 GitHub OAuth，社区管理员必须绑定 |
| POST | `/api/v1/auth/github/bind` | 登录用户 | 开发环境绑定 GitHub 资料 |
| POST | `/api/v1/auth/login` | 公开 | 登录；启用 2FA 时返回 `requiresTotp` |
| POST | `/api/v1/auth/login/totp` | 公开 | 用 TOTP 或恢复码完成登录 |
| POST | `/api/v1/auth/logout` | 登录用户 | 注销当前会话 |
| GET | `/api/v1/auth/me` | 登录用户 | 获取当前账户（含 `adultVerified`） |
| POST | `/api/v1/auth/adult-confirm` | 登录用户 | 提交 `{ birthYear, confirmed: true }` 完成年龄认证后才能浏览 R18 |
| GET | `/api/v1/users` | 管理员 | 用户列表 |
| PATCH | `/api/v1/users/{id}` | 管理员 | 禁用/启用或改角色 |
| POST | `/api/v1/users/{id}/reset` | 管理员 | 签发密码重置令牌 |
| POST | `/api/v1/auth/password` | 登录用户 | 修改自己的密码 |
| POST | `/api/v1/auth/password/reset` | 公开 | 使用重置令牌设新密码 |
| GET | `/api/v1/sessions` | 登录用户 | 查看会话 |
| DELETE | `/api/v1/sessions/{hash}` | 登录用户 | 撤销会话 |
| DELETE | `/api/v1/users/{id}/sessions` | 管理员 | 撤销某用户全部会话 |
| POST | `/api/v1/auth/totp/setup` | 登录用户 | 开始绑定 2FA |
| POST | `/api/v1/auth/totp/confirm` | 登录用户 | 确认 2FA |
| GET | `/api/v1/reviews` | 登录用户 | 上传审核列表 |
| POST | `/api/v1/reviews/{sha256}` | 管理员 | 审核、确认许可证 |
| POST | `/api/v1/bans` | 管理员 | 封禁文件哈希 |
| GET | `/api/v1/diagnostics/matrix` | 登录用户 | 兼容性矩阵、崩溃率告警和手动停发状态 |
| POST | `/api/v1/diagnostics/fingerprints/{id}/dismiss` | 管理员 | 解除误报 |
| DELETE | `/api/v1/diagnostics` | 登录用户 | 删除诊断数据 |
| POST | `/api/v1/admin/gc` | 管理员 | 清理无引用对象和过期诊断 |
| POST | `/api/v1/admin/maintenance` | 管理员 | 维护公告 |
| POST | `/api/v1/admin/webhooks` | 管理员 | 登记告警 Webhook |
| POST | `/api/v1/admin/signing/rotate` | 管理员 | 轮换本地签名密钥 |
| GET | `/api/v1/mods` | 登录用户 | Mod 列表，支持 `?q=` |
| GET | `/api/v1/mods/{id}` | 登录用户 | Mod 详情和版本历史 |
| GET | `/api/v1/packs` | 登录用户 | ModPack 列表 |
| GET | `/api/v1/packs/{id}` | 登录用户 | 草稿与当前 Release 差异预览 |
| GET | `/api/v1/servers` | 登录用户 | 服务器在线状态和同步 |
| GET | `/api/v1/admin/stats` | 登录用户 | 下载次数、字节、游戏版本分布 |
| POST | `/api/v1/admin/confirm` | 管理员 | 签发危险操作确认令牌 |
| POST | `/api/v1/admin/cdn/purge` | 管理员 | 刷新 Cloudflare 缓存 |
| POST | `/api/v1/invites` | 管理员 | 创建邀请码 |
| GET | `/api/v1/invites` | 管理员 | 查看邀请码状态 |
| DELETE | `/api/v1/invites/{id}` | 管理员 | 吊销邀请码 |
| PUT | `/api/v1/artifacts/{sha256}` | 登录用户 | 整包上传不可变 ZIP（小于约 8MiB） |
| POST | `/api/v1/artifacts/{sha256}/uploads` | 登录用户 | 开始或复用切片上传会话 |
| GET | `/api/v1/artifacts/{sha256}/uploads/{uploadId}` | 登录用户 | 查询已收到的切片（断点续传） |
| PUT | `/api/v1/artifacts/{sha256}/uploads/{uploadId}/{index}` | 登录用户 | 上传一个切片 |
| POST | `/api/v1/artifacts/{sha256}/uploads/{uploadId}/complete` | 登录用户 | 合并切片并入库 |
| POST | `/api/v1/mods` | 管理员 | 注册 Mod 版本（`r18` 标记整个 Mod） |
| PATCH | `/api/v1/mods/{id}` | 开发者 | 更新目录标记，例如 `r18` |
| PUT | `/api/v1/mods/{id}/slots` | 开发者 | 替换内容槽定义 |
| GET | `/api/v1/mods/{id}/contents` | 登录用户 | 该 Mod 的内容市场，可用 `?slot=` 过滤 |
| POST | `/api/v1/mods/{id}/slots/{slotId}/contents` | 登录用户 | 提交一个命名模型 ZIP（`name`、`description`、`artifactSha`、可选 `r18`） |
| PATCH | `/api/v1/contents/{id}` | 作者或开发者 | 改名称、简介或 `r18` |
| DELETE | `/api/v1/contents/{id}` | 作者或开发者 | 删除一条内容 |
| POST | `/api/v1/packs` | 管理员 | 创建或更新 ModPack 草稿 |
| POST | `/api/v1/packs/{id}/releases` | 管理员 | 发布签名版本 |
| POST | `/api/v1/servers` | 登录用户 | 登记游戏服务器；公开地址可选 |
| GET | `/api/v1/admin/state` | 管理员 | 查看平台状态 |
| GET | `/api/v1/packs/{id}/releases` | 登录用户 | 列出 Release，并提示回滚可能影响存档 |
| POST | `/api/v1/packs/{id}/releases/{releaseId}/revoke` | 管理员 | 吊销 Release |
| POST | `/api/v1/packs/{id}/rollback` | 管理员 | 将 latest 指针回滚到指定 Release |
| PATCH | `/api/v1/servers/{id}` | 登录用户 | 修改自己的服务器；社区管理员可改全部 |
| DELETE | `/api/v1/servers/{id}` | 登录用户 | 删除自己的服务器；社区管理员可删全部 |
| POST | `/api/v1/servers/{id}/reset-token` | 登录用户 | 重新签发 ServerToken；旧令牌立即失效 |
| POST | `/api/v1/servers/{id}/bundle` | 登录用户 | 下载官方服务端插件 ZIP，并带完整 `server.config.json` |
| POST | `/api/v1/admin/distribution` | 超级管理员 / 社区管理员 | 紧急停止或恢复全平台分发 |
| GET | `/api/v1/admin/audit` | 登录用户 | 所有写操作审计；可用 `?action=` `?actor=` `?from=` `?to=` `?limit=` 过滤 |
| POST | `/api/v1/servers/{id}/sync-status` | 服务端令牌 | 上报同步状态 |
| PUT | `/api/v1/servers/{id}/addresses` | 服务端令牌 | 合并上报的监听地址 |
| GET | `/api/v1/diagnostics/summary` | 登录用户 | 查看故障聚合结果 |
| GET | `/api/v1/public/packs/{id}/latest` | 公开 | 获取最新签名 manifest |
| GET | `/api/v1/public/launcher/latest?platform=win32` | 公开 | 获取已签名的启动器自更新 manifest |
| GET | `/api/v1/public/platform` | 公开 | 关于页用的官方客户端/服务端插件与启动器下载地址 |
| POST | `/api/v1/admin/launcher` | 管理员 | 把已入库的启动器 ZIP 发布为自更新通道 |
| POST | `/api/v1/admin/launcher/revoke` | 管理员 | 吊销某平台当前启动器 |
| GET | `/api/v1/admin/launcher` | 管理员 | 查看已发布的启动器通道 |
| GET | `/api/v1/public/artifacts/{sha256}` | 公开 | 下载不可变 Mod 文件 |
| GET | `/api/v1/public/servers/resolve?address=host:port` | 公开 | 根据服务器地址解析 ModPack，也可用 `?serverId=` |
| POST | `/api/v1/public/handshakes` | 公开 | 客户端插件提交待认领 hello |
| POST | `/api/v1/servers/{id}/pending-handshake/claim` | 服务端令牌 | 服务端插件按玩家 ID 认领 hello |
| GET | `/api/v1/servers/{id}/assignment` | 服务端令牌 | 获取服务器分配和心跳 |
| POST | `/api/v1/diagnostics` | 公开、受限流保护 | 上传诊断事件 |

## 初始化

未创建任何用户时，`GET /status` 的 `initialized` 为 `false`，首页只提供初始化页。

```json
{
  "token": "<ADMIN_TOKEN>",
  "username": "Owner",
  "password": "correct horse battery staple"
}
```

`POST /api/v1/setup` 只允许调用一次。成功后首位账户为超级管理员，引导令牌默认停用。

## 邀请注册与登录

管理员创建邀请码：

```json
{
  "role": "developer",
  "maxUses": 1,
  "expiresInHours": 168
}
```

创建响应中的 `code` 只显示一次。后台只保存邀请码哈希。

用户注册：

```json
{
  "username": "Alice.Admin",
  "password": "至少10位的安全密码",
  "inviteCode": "inv_..."
}
```

用户名不区分大小写，允许字母、数字、点、下划线和连字符。密码使用随机盐和 scrypt 保存，数据库不保存明文密码。

登录：

```json
{
  "username": "Alice.Admin",
  "password": "用户密码"
}
```

成功后返回 Bearer 会话令牌和过期时间。若账户已启用 TOTP，响应为 `{ "requiresTotp": true, "ticket": "..." }`，再调用 `/api/v1/auth/login/totp`。数据库只保存会话令牌的 SHA-256。默认会话有效期为 7 天，退出登录后立即删除。

Mod 与内容条目可设 `r18: true`。工坊列表带 `r18`、`r18ContentCount` 和 `redacted`。登录用户需先 `POST /api/v1/auth/adult-confirm`（出生年份满 18 且 `confirmed: true`），否则 R18 的名称和简介会被省略。未满 18 岁返回 `403 UNDERAGE`。引导令牌和已认证账户可直接查看。`GET /api/v1/admin/state` 会去掉 `adultBirthYear`。年龄认证会写入审计，但**不记录出生年份**。

会改状态的接口（注册、登录、目录变更、Pack 发布、审核等）都会追加审计，没有条数上限。读取、ZIP 切片上传和服务器心跳不记。`AUDIT_RETENTION_DAYS=0`（默认）永久保留；只有设成正天数时，`POST /api/v1/admin/gc` 才会按天清理。

生产环境 `REQUIRE_REVIEW=true`（或 `NODE_ENV=production`）时，上传 ZIP 会自动分析并进入审核。含 DLL 或高风险规则的文件默认为 `pending`；发布前必须 `licenseConfirmed=true`。

## 上传 Mod 文件

先在客户端计算 ZIP 的 SHA-256。小于约 8MiB 的文件可以整包上传：

```http
PUT /api/v1/artifacts/<sha256>
Content-Type: application/zip
Authorization: Bearer <SESSION_TOKEN>
```

更大的文件请走切片，以绕过 Cloudflare 单次 100MB 限制。默认块大小 8MiB，必须在 256KiB～32MiB 之间。同一 SHA-256 / 大小 / 块大小的未过期会话会复用，已成功的切片不会重传：

```http
POST /api/v1/artifacts/<sha256>/uploads
{ "size": 114066860, "chunkSize": 8388608, "fileName": "Z_CustomAvatars.zip" }

GET /api/v1/artifacts/<sha256>/uploads/<uploadId>
# { "received": [0, 1, 4], "missing": [2, 3], "receivedBytes": ... }

PUT /api/v1/artifacts/<sha256>/uploads/<uploadId>/<index>
Content-Type: application/octet-stream

POST /api/v1/artifacts/<sha256>/uploads/<uploadId>/complete
```

后台合并后再计算 SHA-256。如果 URL 中的哈希与文件不一致，文件不会进入对象目录。管理后台对大于 8MiB 的 ZIP 会自动切片，中断后再次选择同一文件会从已上传分片继续。

## 注册 Mod 版本

```json
{
  "id": "example-vehicles",
  "name": "Example Vehicles",
  "version": "1.2.0",
  "artifactSha": "64位小写SHA-256",
  "gameVersions": ["3.0"],
  "gameVersionRange": "major",
  "installRoots": ["ExampleVehicles"],
  "containsDll": true,
  "requiresRestart": true,
  "installSide": "both",
  "dependsOn": ["harmony"],
  "r18": false
}
```

`installRoots` 必须与 ZIP 中的顶层目录完全一致。更新器默认拒绝覆盖不属于平台管理的同名目录。

`installSide` 为 `both`（默认）、`server` 或 `client`。专用服自动更新服务端与两端模组，玩家自动更新客户端与两端模组。握手指纹只包含 `both`。

`mod-platform-client` 和 `mod-platform-server` 是平台插件保留 ID，只有 `platform.manage`（超级管理员 / CI）可以登记。Pack 同步可以更新对应的 `ModPlatformClient` / `ModPlatformServer` 目录；其它 Pack 仍不能覆盖这两个根目录。

`dependsOn` 是已登记的前置 Mod ID 列表。创建草稿、预览和发布都会展开传递依赖，前置排在依赖它们的 Mod 前面。显式指定的前置版本、`required` 和 `contents` 不受输入顺序影响。重复条目、循环依赖或指定不存在的版本会返回 `422 VALIDATION`，不会自动改用其他版本。

`contentSlots` 是安装目录下的可选子目录，例如 `Z_CustomAvatars` 上的 `Avatars`、`Dances`。上传 ZIP 后也会根据子目录和 ModInfo 介绍给出建议。内容是面向该 Mod 的可复用目录，不再是「每槽一份 ZIP」：

```http
PUT /api/v1/mods/z-custom-avatars/slots
GET /api/v1/mods/z-custom-avatars/contents?slot=avatars
POST /api/v1/mods/z-custom-avatars/slots/avatars/contents
PATCH /api/v1/contents/{id}
DELETE /api/v1/contents/{id}
```

`PUT` 替换槽位定义。`POST .../contents` 新增一条命名模型（`name`、可选 `description`、`artifactSha`、可选 `r18`）。网页与管理后台可一次选择多个 ZIP，仍按此接口逐个提交。分析 ZIP 时若发现预览图（`preview`/`cover`/`thumb` 等）或 `README`，会记下 `previewPath` 和 `readmePath`，供后续读取显示；目前不返回文件内容。`PATCH /contents/{id}` 可改 `name`、`description` 和 `r18`。拥有 `content.submit` 的登录角色均可提交；生产环境仍需审核和再分发许可。`GET /mods/{id}` 带 `contentSlots`、已通过审核的 `contents`（管理端/作者可见 pending）、`contentCounts`、`r18` 和 `r18ContentCount`。未完成年龄认证的浏览者会得到 `redacted: true`，名称、简介和资源路径被去掉。

Pack 的 `entries[]` 可带 `contents: { [slotId]: contentId[] }`。未勾选的槽只装框架。发布时每个勾选项写成 manifest overlay：`id` 为内容 id，`path` 为槽位目录。同一 `path` 可有多条 overlay；更新器对该子目录只清空一次，再合并解压（后解压覆盖同名文件）。模型 ZIP 内请使用唯一文件名或子文件夹。旧的 `slotContents` 会迁成无名称内容，**不会**自动勾进已有 Pack 草稿。

## 创建 ModPack

不传 `id` 时后台自动生成 `pack_<uuid>`。传入已有 `id` 则更新该草稿。

```json
{
  "name": "正式服务器 ModPack",
  "gameVersion": "3.5.0",
  "entries": [
    {
      "modId": "example-vehicles",
      "version": "1.2.0",
      "required": true,
      "contents": {
        "avatars": ["cnt_..."]
      }
    }
  ]
}
```

当前客户端和服务端目标为 `V 3.5.0`（Steam Build `27246757`）。精确匹配时，`3.20.0` 视为 `3.2.0` 的别名，`3.10.14` 视为 `3.1.0` 的别名。设 `gameVersionRange: "major"` 时，声明 `3.0` 的 Mod 可加入 `3.5.0` 的 Pack，但不能加入 `4.0`。Pack 游戏版本不在 Mod 声明的兼容范围内时，后台会拒绝创建。版本匹配不代表已通过实机验收。

## 发布 ModPack

```http
POST /api/v1/packs/production-pack/releases
Authorization: Bearer <SESSION_TOKEN>
Content-Type: application/json

{}
```

发布时在同一次串行写入中分配 `packVersion`（该 Pack 已记录的最大版本号加一）、用 Ed25519 签署不可变 manifest 并更新最新 Release。修改草稿不会影响历史版本。即使基础 Mod 版本不变，overlay 的 ID、路径、SHA-256 或合并顺序变化也会计入草稿 `previewDiff` 和发布 `diff`。

## 注册游戏服务器

```json
{
  "name": "Tokyo PVE",
  "packId": "production-pack",
  "publicAddresses": ["192.168.3.42:26900", "game.example.com:26900"]
}
```

`publicAddress` 仍可用，表示单条地址。地址可选；解析和握手优先使用 `serverId`。`GET /api/v1/public/servers/resolve?serverId=` 或 `?address=` 均可。多台服可以登记相同局域网地址。服务端插件用令牌 `PUT /api/v1/servers/:id/addresses` 合并当前监听地址。

响应中的 `config` 与插件 `server.config.json` 字段一致（`BaseUrl`、`ServerId`、`ServerToken`、`GameVersion`、`RefreshSeconds`、`HandshakeTimeoutSeconds`、`AutoSync`、`AutoRestart`），请妥善保存。丢失后可用 `POST /api/v1/servers/{id}/reset-token` 重新签发（权限与更新/删除相同），旧令牌立即失效。

### 服主下载服务端插件包

服主或具有 `server.manage` 权限的用户可调用 `POST /api/v1/servers/{id}/bundle`，传 `{ "token": "<当前 ServerToken>" }`；丢失令牌时传 `{ "rotateToken": true }`。优先使用当前有效 Release 指定的 `mod-platform-server`，未指定时才查找最新可用的官方插件。指定版本不符合分发要求时不会自动替换版本。

- `200 application/zip`：解压到专用服的 `Mods` 目录。仅包含 `ModPlatformServer` 及其生成的 `server.config.json`，其他适用模组可由插件启动后下载。`x-server-config` 响应头以 base64url 编码返回同一份含令牌的 JSON，注意保密。
- `422 VALIDATION`：无有效 Release、无可用服务端插件，或插件不完整（`ModPlatformServer` 下的 `ModInfo.xml` 或 `ModPlatform.Server.dll` 缺失或为空）。未请求轮换且令牌缺失或无效也会返回 422。
- `409 CONFLICT`：构建期间服主、令牌、Pack 绑定、游戏版本、当前 Release 或选用的插件发生变化。请刷新服务器状态后重试。

仅在 ZIP 构建完成且最终状态复核通过后、开始发送响应前，才提交令牌轮换并写入 `server.bundle` 成功审计。构建失败或发生冲突时，本次请求不会轮换令牌。

### HTTP 握手 v1

`POST /api/v1/public/handshakes` 提交 `serverId` 或 `address`、`playerIds` 和 `hello`（请求体上限 32 KiB）。`202` 返回 `serverId` 和 `expiresAt`，仅表示已暂存，不代表允许进服。专用服可在两分钟内向 `/api/v1/servers/{id}/pending-handshake/claim` 提交 `playerIds`。匹配任意一个 ID 即消费该 hello 的所有别名；未找到、已过期或已认领均返回 `404 HANDSHAKE_NOT_FOUND`。

插件依据 `GET /api/v1/servers/{id}/assignment` 返回的策略核对 hello。API 的 `acceptingPlayers` 不能代替本地同步和重启检查。`hello.artifactFingerprint` 只统计 `both` 模组及其 overlay。没有共享制品时必须传 `""`，不能省略或填 `null`。规范列表超过 4096 个字符时，发送 `sha256:` 加完整列表 UTF-8 字节的 SHA-256 小写十六进制摘要，不得截断。详见 [协议 v1](PROTOCOL.zh.md)。

## 上传诊断信息

```json
{
  "sessionId": "uuid",
  "side": "client",
  "gameVersion": "3.5.0",
  "packId": "production-pack",
  "packVersion": 3,
  "stage": "game_startup",
  "exceptionType": "TypeLoadException",
  "message": "错误信息",
  "stackTrace": "堆栈",
  "logExcerpt": "有限长度的日志片段",
  "occurredAt": "2026-07-14T12:00:00Z"
}
```

后台会再次删除凭据、IP、用户主目录和玩家平台 ID，并根据游戏版本、异常类型、规范化堆栈和 ModPack 生成故障指纹。

`GET /api/v1/diagnostics/matrix` 返回 `rows` 和全平台的 `block`。`block.samples` 只统计成功和崩溃样本，`block.rate` 为崩溃数除以样本数（无样本时为零）。`exceptionType: "Success"` 或阶段为 `successful_session`、`plugin_initialized`、`pack_sync_ok`、`pack_sync_current` 时计为成功。其余事件中只有 `unhandled_exception`、`unobserved_task` 和 `crash` 计为崩溃。`pack_sync_failed` 属于同步失败，不算崩溃。

- `block.alert` 表示样本数达到 `CRASH_RATE_MIN_SAMPLES`（默认 8），且崩溃率达到或超过 `CRASH_RATE_BLOCK_THRESHOLD`（默认 0.35）。只有新事件使告警从 `false` 变为 `true` 时，才向 `ALERT_WEBHOOK_URL` 发送 `crash-rate` Webhook；持续超阈值不会重复发送。
- `block.blocked` 表示实际手动停发状态（`settings.distributionPaused`），由 `POST /api/v1/admin/distribution` 控制。诊断事件不会自动停发或恢复分发。
