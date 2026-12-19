# 插件构建与安装指南

适合：要自己编译 `ModPlatformClient` / `ModPlatformServer` 的人。上线平台看 [LINUX.zh.md](LINUX.zh.md)。

[English](PLUGIN.md) · [简体中文](PLUGIN.zh.md)

## 一、当前目标环境

- 七日杀客户端：`V 3.5.0`
- 七日杀服务端：`V 3.5.0`
- Steam Build：`27246757`
- 游戏目录：`G:\SteamLibrary\steamapps\common\7 Days To Die`
- Unity：`2022.3.62f2`
- 插件目标框架：`netstandard2.1`
- 握手协议：`1`
- 插件版本：`0.2.14`

## 二、使用现成插件包

线上可从 [https://mods.aic.la/about](https://mods.aic.la/about) 下载官方客户端、服务端插件和启动器。本地构建产物在：

客户端插件：

```text
E:\Project\artifacts\plugins\ModPlatformClient
```

服务端插件：

```text
E:\Project\artifacts\plugins\ModPlatformServer
```

每个插件目录中包含：

- 插件 DLL
- `ModPlatform.Shared.dll`
- `BouncyCastle.Cryptography.dll` 及原作者的 MIT 许可证 `BouncyCastle.Cryptography.LICENSE.md`
- `ModInfo.xml`
- 对应配置文件

`ModInfo.xml` 必须是七日杀 V2 格式（字段直接写在 `<xml>` 下，不能再包一层 `<ModInfo>`）。V 3.x 会拒绝旧格式并忽略整个插件。

安装时把整个目录复制到七日杀 `Mods` 目录，不要只复制单个 DLL。专用服若设置了 `UserDataFolder`，应放到该目录下的 `Mods`，例如 `E:\GamerServer\SAVEDATA\7daystodiedev\Mods\ModPlatformServer`。

客户端示例：

```text
%APPDATA%\7DaysToDie\Mods\ModPlatformClient
```

服务端示例：

```text
<七日杀专用服务器>\Mods\ModPlatformServer
```

安装后编辑配置文件中的后台地址、游戏版本、服务器 ID 和服务器令牌。

## 三、重新编译

优先使用 .NET SDK 8 或更高版本。脚本核对 `PluginIdentity.cs` 与 `project-versions.json` 及命令行参数，若不一致就停止，不会重写源码。`-OutDir` 可指定独立的打包目录，勿指向游戏 `Mods`。中间产物使用临时目录。

SDK 模式要求 `GAME_MANAGED_URL` 引用包或本地 `Managed` 目录包含 `Assembly-CSharp.dll`、`LogLibrary.dll` 和 `UnityEngine.CoreModule.dll`。建议同时提供游戏自带的 `Newtonsoft.Json.dll`；旧引用包缺少它时，SDK 编译与成品测试改用 NuGet 的 Newtonsoft.Json 13.0.4。运行时仍使用游戏提供的 JSON 库，不随插件分发。首次构建会从 NuGet 还原 Bouncy Castle，并将其 `netstandard2.0` DLL 和 MIT 许可证一起复制到两端。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\deploy\build-plugins.ps1 `
  -GameManagedDir "G:\SteamLibrary\steamapps\common\7 Days To Die\7DaysToDie_Data\Managed" `
  -ClientGameVersion "3.5.0" `
  -ServerGameVersion "3.5.0"
```

输出目录：

```text
E:\Project\artifacts\plugins
```

每次七日杀更新后都应使用新版本的 `Assembly-CSharp.dll` 重新编译并测试。

备用 `-CscPath` 接受现代 Roslyn `csc.exe` 或可由 `dotnet exec` 运行的 `csc.dll`。需完整游戏 `Managed` 和已还原的 NuGet 包（`NUGET_PACKAGES` 或用户 `.nuget/packages`）。系统自带的旧版 Framework 编译器不支持当前 C# 语法。

从仓库根目录隔离构建和测试（安装 .NET 8 运行时及 Node.js 22）。测试直接加载打包的共享库和验签库，仅使用临时文件和回环服务，不启动游戏。

```powershell
$t = Join-Path $env:TEMP ([guid]::NewGuid().ToString('N'))
$managed = "G:\SteamLibrary\steamapps\common\7 Days To Die\7DaysToDie_Data\Managed"
.\deploy\build-plugins.ps1 -GameManagedDir $managed -OutDir "$t\plugins"
dotnet run --project plugins/tests/PackSync.Tests.csproj --artifacts-path "$t\tests" "-p:GameManagedDir=$managed" "-p:PluginPackageDir=$t\plugins"
```

`main` 上只有插件版本号变化时，GitHub Actions 才会做这次编译、打出插件 ZIP，并可以登记为管理平台上的 `mod-platform-client` / `mod-platform-server`。见 [DEPLOYMENT.zh.md](DEPLOYMENT.zh.md) 第四节。

## 四、服务端配置

`server.config.json` 示例：

```json
{
  "BaseUrl": "https://mods.aic.la",
  "ServerId": "srv_replace",
  "ServerToken": "replace",
  "GameVersion": "3.0.1-b4",
  "RefreshSeconds": 60,
  "HandshakeTimeoutSeconds": 180,
  "AutoSync": true,
  "AutoRestart": false
}
```

服务端令牌由服务器注册 API 返回一次。不要把它提交到 Git，也不要复制到客户端。

插件会按这个顺序查找配置：当前 Mod 目录（`Mod.Path`）、`UserDataFolder/Mods`、游戏安装目录 `Mods`。专用服把插件放在存档 Mods 时，请把 `server.config.json` 放在同一文件夹。

服务端插件会定期：

- 从后台获取当前 ModPack；
- 验证清单的 Ed25519 签名和有效期，校验 ZIP 的 SHA-256，再安装**服务端与两端**模组到同级 `Mods`（`AutoSync` 默认开启）。未受管同名目录会阻止安装，请先备份并移出 `Mods`；
- Pack 发布新版本后，下次刷新会增量更新；
- 更新本地 `current-assignment.json` 并上报 `sync-status`；
- 已提交的 DLL 或标记需重启的更新会阻止玩家进服。`AutoRestart=true` 时每个进程最多请求退出一次，须由外部管理器拉起。单独变更附加内容时只替换对应槽位；
- 在刷新失败时上报诊断信息。

## 五、客户端配置

`client.config.json` 示例：

```json
{
  "BaseUrl": "https://mods.aic.la",
  "GameVersion": "3.0.1-b4",
  "DiagnosticsEnabled": true,
  "AutoSync": true,
  "AutoRestart": true
}
```

关闭 `DiagnosticsEnabled` 后，游戏内客户端插件不会主动发送故障事件。外部守护程序需要单独关闭。

`AutoSync` 默认开启：客户端按即将连接的 `地址:端口` 解析 Pack，只安装**客户端与两端**模组到 `%APPDATA%\7DaysToDie\Mods`。握手会等同步完成后再发。含 DLL 的 Pack 装完后会退出游戏并自动重连（`AutoRestart`，默认开启）。同一服务器上约每 60 秒再静默检查一次，内容 overlay 可热更。

这些项也可以在游戏里改：主菜单或 ESC → **选项** → **模组平台**。点「应用」后写入同一份 `client.config.json`，立即生效。

## 六、EAC 与重启

插件自身以及包含 Harmony/DLL 的 Mod 通常需要关闭 EAC。带 DLL 的 Mod 必须在游戏启动前完成安装；在游戏运行期间下载 DLL 后，应退出并重新启动游戏。

服务端启动后需要从平台取得有效分配并与本地状态匹配，旧 `current-assignment.json` 不能单独开放进服。若目录被占用，`sync_pending` 表示已回滚，旧版状态保留，服务端拒绝新玩家并在后续轮询中重试，不自动退出。若一直占用，请停服并解除占用，必要时用外部更新器离线安装。启动时会重新验签并检查缓存，以恢复同一端的待处理安装；若这时才替换 DLL，还需再启动一次。

`Mods/.modplatform` 保存状态、缓存、公钥、事务日志和备份。仅存在旧 `ModPlatformServer/.modplatform` 时自动迁移；若两个目录并存，则停止同步。请先停服并备份两份目录，根据当前实际安装核对 `state.json`、公钥和待恢复事务，保留匹配的一份在 `Mods/.modplatform`，不要直接覆盖或混合。备份可能含服务端令牌，不要公开。

首次同步通过 HTTPS 或回环地址信任公钥；非本机 HTTP 需要预装可信公钥。插件固定 `plugin-trusted-key.json`，也会检查外部更新器的 `trusted-key.json`。轮换时须通过可信渠道核实新公钥和 `keyId` 后由管理员更新信任文件。离线恢复无法获知最新撤销情况。

## 七、验证插件加载

启动游戏或专用服务器后，在日志中查找：

```text
[ModPlatform] Client bootstrap initialized
[ModPlatform] Server bootstrap started
```

服务端成功获取分配后还会记录：

```text
[ModPlatform] Assigned pack <packId> v<version> accepting=True
```

如果没有这些日志，检查：

- 文件夹是否直接位于 `Mods` 下；
- `ModInfo.xml` 是否存在；
- 主插件 DLL、`ModPlatform.Shared.dll` 与 `BouncyCastle.Cryptography.dll` 是否同时存在；
- 是否使用了对应游戏版本编译的 DLL；
- EAC 是否关闭；
- 配置文件名称是否正确。

## 八、当前限制

当前插件已实现：

- 后台 assignment 轮询和诊断上报；
- 握手协议 v1：客户端通过平台 HTTP 提交 Pack、版本、签名 Key 和已安装文件指纹，不再发送自定义 NetPackage（避免服务端多装了其它 Mod 后包 ID 错位）；
- 客户端按服务器地址自动下载并安装当前 Pack 的**客户端与两端**模组，再发送握手；连上后大约每 60 秒再检查一次更新（内容 overlay 可热更）。
- 服务端每 60 秒拉取 assignment，只安装**服务端与两端**模组；内容 overlay 可热更，含 DLL 仍需重启。
- 登记 Mod 时可指定 `installSide`：`both`（默认）、`server`、`client`。握手指纹只包含 `both`。
- 服务端按玩家 Steam/EOS/名称认领该握手，并在 `PlayerLogin` / `PlayerSpawning` 拒绝未同步、版本不符或超时的玩家，踢出原因包含启动器地址。等待下限 120 秒（正在同步时 180 秒），避免大体积 overlay 还没下完就被旧的 15 秒超时踢掉。
- 官方插件自更新只接受对应的插件 ID 和目录；已有的引导插件须包含 `ModInfo.xml` 和对应 DLL。更新保留 `client.config.json`、`server.config.json` 及服务端缓存分配。

客户端和服务端插件建议一起升级到 `0.2.14`。按安装端自动更新后，专用服只装服务端与两端模组，玩家只装客户端与两端模组；旧插件仍会全装。握手指纹不再计入仅服务端/仅客户端制品，混装 Pack 需要这对插件。Pack 里的官方 `mod-platform-client` / `mod-platform-server` 可以更新对应插件目录。

```powershell
npm run launcher -- join --base-url http://localhost:8080 --address game.example.com:26900
```
