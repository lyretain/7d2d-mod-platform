# Plugin build and install

For building `ModPlatformClient` / `ModPlatformServer`. Platform go-live: [LINUX.md](LINUX.md).

[English](PLUGIN.md) · [简体中文](PLUGIN.zh.md)

## 1. Current target environment

- 7 Days to Die client: `V 3.5.0`
- 7 Days to Die server: `V 3.5.0`
- Steam Build: `27246757`
- Game directory: `G:\SteamLibrary\steamapps\common\7 Days To Die`
- Unity: `2022.3.62f2`
- Plugin target: `netstandard2.1`
- Handshake protocol: `1`
- Plugin version: `0.2.14`

## 2. Use a prebuilt pack

Official client/server plugins and the launcher are on [https://mods.aic.la/about](https://mods.aic.la/about). Local build output lives in:

Client plugin:

```text
E:\Project\artifacts\plugins\ModPlatformClient
```

Server plugin:

```text
E:\Project\artifacts\plugins\ModPlatformServer
```

Each folder contains:

- the plugin DLL
- `ModPlatform.Shared.dll`
- `BouncyCastle.Cryptography.dll` and the upstream MIT notice `BouncyCastle.Cryptography.LICENSE.md`
- `ModInfo.xml`
- the matching config file

`ModInfo.xml` must be official 7DTD V2 (fields directly under `<xml>`, not wrapped in `<ModInfo>`). V 3.x rejects the old format and ignores the whole plugin.

Copy the entire folder into the 7DTD `Mods` directory. Do not copy only the DLL. If the dedicated server sets `UserDataFolder`, put it under that folder’s `Mods`, for example `E:\GamerServer\SAVEDATA\7daystodiedev\Mods\ModPlatformServer`.

Client example:

```text
%APPDATA%\7DaysToDie\Mods\ModPlatformClient
```

Server example:

```text
<7DTD dedicated server>\Mods\ModPlatformServer
```

After install, edit the platform URL, game version, server id, and server token in the config file.

## 3. Rebuild

The script prefers .NET SDK 8 or newer. It checks `PluginIdentity.cs` against `project-versions.json` and CLI overrides, stopping on mismatches without editing source. Use `-OutDir` for a separate package directory, never the live `Mods` directory. Intermediate builds use a temporary directory.

SDK builds require `Assembly-CSharp.dll`, `LogLibrary.dll` and `UnityEngine.CoreModule.dll` in the `GAME_MANAGED_URL` archive or local `Managed` directory. Include the game's `Newtonsoft.Json.dll` when available. With older three-file bundles the SDK and packaged tests use Newtonsoft.Json 13.0.4 from NuGet. The game still supplies the JSON library at runtime; neither plugin ships it. The build restores Bouncy Castle from NuGet and copies the `netstandard2.0` DLL and upstream MIT license into both packages.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\deploy\build-plugins.ps1 `
  -GameManagedDir "G:\SteamLibrary\steamapps\common\7 Days To Die\7DaysToDie_Data\Managed" `
  -ClientGameVersion "3.5.0" `
  -ServerGameVersion "3.5.0"
```

Output:

```text
E:\Project\artifacts\plugins
```

After every 7 Days to Die update, rebuild against the new `Assembly-CSharp.dll` and test again.

The optional `-CscPath` fallback accepts modern Roslyn `csc.exe` or a `csc.dll` runnable via `dotnet exec`. Supply the complete game `Managed` directory and a restored NuGet package under `NUGET_PACKAGES` or the user's `.nuget/packages`. The inbox legacy .NET Framework compiler does not support the required C# syntax.

Isolated test from the repository root (requires the .NET 8 runtime and Node.js 22). This runs against the packaged shared and signature libraries with temporary files and a loopback fixture, without launching the game.

```powershell
$t = Join-Path $env:TEMP ([guid]::NewGuid().ToString('N'))
$managed = "G:\SteamLibrary\steamapps\common\7 Days To Die\7DaysToDie_Data\Managed"
.\deploy\build-plugins.ps1 -GameManagedDir $managed -OutDir "$t\plugins"
dotnet run --project plugins/tests/PackSync.Tests.csproj --artifacts-path "$t\tests" "-p:GameManagedDir=$managed" "-p:PluginPackageDir=$t\plugins"
```

GitHub Actions rebuilds and zips those folders when the plugin version changes on `main`, and can upload them to the management platform as `mod-platform-client` / `mod-platform-server`. See [DEPLOYMENT.md](DEPLOYMENT.md) section 4.

## 4. Server config

Example `server.config.json`:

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

The server token is returned once by the registration API. Do not commit it, and do not copy it to the client.

The plugin looks for config in this order: the current Mod directory (`Mod.Path`), `UserDataFolder/Mods`, then the game install `Mods`. If the dedicated server keeps the plugin under save-data Mods, put `server.config.json` in the same folder.

The server plugin periodically:

- fetches the current ModPack from the platform
- verifies the manifest's Ed25519 signature and lifetime, checks ZIP SHA-256 hashes, and installs **server and shared** mods into sibling `Mods` (`AutoSync` is on by default). An unmanaged directory with the same name blocks installation; back it up and move it out of `Mods` first
- incrementally updates on the next refresh after a new Pack Release
- writes local `current-assignment.json` and reports `sync-status`
- blocks admission after committed DLL or restart-required updates. With `AutoRestart=true`, the server requests exit at most once per process; an external supervisor must start it again. Overlay-only changes replace the affected slots
- reports diagnostics when a refresh fails

## 5. Client config

Example `client.config.json`:

```json
{
  "BaseUrl": "https://mods.aic.la",
  "GameVersion": "3.0.1-b4",
  "DiagnosticsEnabled": true,
  "AutoSync": true,
  "AutoRestart": true
}
```

With `DiagnosticsEnabled` off, the in-game client plugin does not send crash events. The external guardian has its own switch.

`AutoSync` is on by default: the client resolves the Pack for the `host:port` it is about to join, installs **client and shared** mods into `%APPDATA%\7DaysToDie\Mods`, then sends the handshake. DLL Packs quit and reconnect after install (`AutoRestart`, on by default). While connected, it silently rechecks about every 60 seconds; overlay-only updates can apply without a download window.

You can also change these in game: main menu or ESC → **Options** → **Mod platform**. Apply writes the same `client.config.json` and takes effect immediately.

## 6. EAC and restart

The plugins themselves and Harmony/DLL Mods usually need EAC off. DLL Mods must be installed before the game starts. After a DLL download while the game is running, quit and start again.

At startup the server waits for a valid online assignment matching local state. A cached `current-assignment.json` cannot grant admission. `sync_pending` means a locked swap was rolled back: the previous state is retained, admission stays closed, and polling retries without auto-exiting. For persistent locks, stop the server, release the lock and, if necessary, use the external updater offline. Startup recovery rechecks signatures and cached artifacts for the same install side. DLLs replaced during startup require one more restart.

`Mods/.modplatform` holds state, cache, keys, journals and backups. A lone legacy `ModPlatformServer/.modplatform` migrates automatically. If both directories exist, sync stops. Stop the server, back up both directories, and reconcile `state.json`, keys and outstanding transactions with the actual installation. Keep the matching directory at `Mods/.modplatform`; do not blindly merge or overwrite them. Backups can contain server tokens; keep them private.

First-use trust requires HTTPS, loopback or a preinstalled key for remote HTTP. The plugin pins `plugin-trusted-key.json` and also checks the external updater's `trusted-key.json` when present. For rotation, have an administrator verify the new key and `keyId` independently before updating trust files. Offline recovery cannot learn of new revocations.

## 7. Confirm the plugin loaded

After starting the game or dedicated server, look for:

```text
[ModPlatform] Client bootstrap initialized
[ModPlatform] Server bootstrap started
```

After a successful assignment the server also logs:

```text
[ModPlatform] Assigned pack <packId> v<version> accepting=True
```

If those lines are missing, check:

- the folder sits directly under `Mods`
- `ModInfo.xml` exists
- the main plugin DLL, `ModPlatform.Shared.dll` and `BouncyCastle.Cryptography.dll` are all present
- the DLLs were built for this game version
- EAC is off
- the config file name is correct

## 8. Current limits

The plugins already do:

- assignment polling and diagnostic upload
- handshake v1: the client posts Pack, version, signing key, and installed-file fingerprints over platform HTTP, not a custom NetPackage (so extra server-only Mods cannot shift package IDs)
- the client downloads and installs **client and shared** mods from the server address, then sends the handshake; while connected it rechecks about every 60 seconds (content overlays can go live without a restart)
- the dedicated server polls assignment every 60 seconds and installs **server and shared** mods; content overlays can go live without kicking players
- a registered mod may set `installSide` to `both` (default), `server`, or `client`. Handshake fingerprints only include `both`
- the server claims that handshake by Steam/EOS/name and rejects unsynced, version-mismatched, or timed-out players on `PlayerLogin` / `PlayerSpawning`, with a kick reason that includes the launcher URL. Handshake wait is at least 120s (180s while a `syncing` hello is in flight) so a large content overlay cannot lose the race to the old 15s default
- official self-updates require matching plugin IDs and roots; existing bootstrap bundles must contain `ModInfo.xml` and their respective DLL. Updates preserve `client.config.json`, `server.config.json`, and the server's cached assignment

Upgrade client and server plugins together to `0.2.14`. Side-aware auto-update only installs server or client mods on the matching side; older plugins still install everything. Handshake fingerprints ignore server-only and client-only artifacts, so mixed packs need this plugin version. Official `mod-platform-client` / `mod-platform-server` entries in a Pack can update the matching plugin folders.

```powershell
npm run launcher -- join --base-url http://localhost:8080 --address game.example.com:26900
```
