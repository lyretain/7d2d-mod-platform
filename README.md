# Hordepin

[简体中文文档](README.zh.md) · English · [MITNC-1.0 License](LICENSE)

**Hordepin** is a 7 Days to Die mod distribution and sync platform. Hosts publish signed ModPacks. Players can sync before launch or use the client plugin when connecting. Each side installs its own mods plus the shared ones. The name combines *horde* with *pin* (pinned platform keys and the server’s required pack).

Plugin folders and assemblies stay `ModPlatform*` so existing installs keep working.

Client and server target: 7DTD `V 3.5.0` (Steam Build `27246757`). **Live validation is pending** for the Windows client, Windows dedicated server, Windows listen server and Linux dedicated server. All four `validated` flags in [`project-versions.json`](project-versions.json) are `false`.

## Start here

| Goal | Doc |
|---|---|
| **aaPanel / Linux go-live** | [docs/LINUX.md](docs/LINUX.md) |
| Windows local or Docker | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Players and hosts | [docs/USER.md](docs/USER.md) |
| Full index | [docs/README.md](docs/README.md) |

## Included

- Browser-based administration page (`apps/web` Vue SPA, with `/legacy` fallback).
- User registration, role invitations, password login and revocable sessions.
- Immutable artifact upload and SHA-256 addressing.
- Mod and ModPack metadata management.
- Ed25519 signed release manifests.
- Game-server registration and public server-to-pack resolution.
- Secure client updater with pinned keys, ZIP validation, staging, backups and rollback.
- Client/server diagnostic ingestion, redaction and fingerprint aggregation.
- External process guardian for crashes that happen before a game plugin loads.
- 7DTD client and server bootstrap plugin source.
- Docker deployment and automated tests.

## Quick start

Needs Node.js 22. Production: [Linux / aaPanel](docs/LINUX.md). Local:

### Run locally

PowerShell:

```powershell
npm --prefix apps/web install
$env:ADMIN_TOKEN = "replace-with-at-least-16-random-characters"
$env:PUBLIC_BASE_URL = "http://localhost:8080"
npm run start:ui
```

`start:ui` builds the Vue app, starts the API, and opens `http://127.0.0.1:8080`. The API serves `apps/web/dist` itself; `npm start` reuses an existing build. The SPA is moving to on-demand view loading with translations bundled at build time. Rebuild after translation changes. `/legacy` keeps the embedded page.

Frontend-only development (Vite proxies `/api` to port 8080):

```powershell
npm run dev
npm run dev:web
```

### Run with Docker

Copy `.env.example` to `.env`, set `ADMIN_TOKEN` and `PUBLIC_BASE_URL`, and review the proxy, HTTPS and CDN settings for your environment. The default production mode requires `SIGNING_PRIVATE_KEY` or a configured `SIGNING_SERVICE_URL`. Then run:

```powershell
docker compose up --build -d
```

Back up the data volume and any external database, object store and signing keys before upgrades.

Players and hosts: [USER.md](docs/USER.md), or `/guide` and `/about`. Plugin ZIPs: [GitHub Releases](https://github.com/lyretain/7d2d-mod-platform/releases).

## Client synchronization

By pack ID, specify `--side client` to exclude server-only mods (without a side, pack ID alone selects all mods):

```powershell
node apps/updater/src/cli.js --base-url https://mods.aic.la --pack-id production-pack --side client --mods-dir "$env:APPDATA\7DaysToDie\Mods"
```

By registered game-server address:

```powershell
node apps/updater/src/cli.js --base-url https://mods.aic.la --server-address game.example.com:26900 --mods-dir "$env:APPDATA\7DaysToDie\Mods"
```

By default the Node updater saves the platform key ring on first use and stops if a later response has no recognized key ID. For managed deployments, pass the expected base64 SPKI key using `--public-key`.

The updater checks cached archives, repairs missing roots and stages changes before replacing managed directories. An overlay-only change replaces just the affected slots. The next run rolls back interrupted swaps unless `state.json` already records the transaction as committed.

Player launcher (discover install, show the plan, sync and start with the server address):

```powershell
npm run launcher -- join --base-url https://mods.aic.la --address game.example.com:26900
```

Build a portable folder that includes `node.exe` and `ModPlatformLauncher.exe`. The script also writes a SHA-256 ZIP for signed self-update:

```powershell
.\deploy\build-launcher.ps1
```

The portable launcher checks `GET /api/v1/public/launcher/latest` before pack sync. It verifies the Ed25519 signature, ZIP size and SHA-256, package layout and version before applying an update. By default it relaunches with the original arguments and `--skip-self-update`. This does not Authenticode-sign the EXE.

## Crash guardian

Copy `deploy/guardian.config.example.json`, adjust the game command and log path, then:

```powershell
node apps/agent/src/guardian.js --config deploy/guardian.config.json
```

The guardian reports normal sessions and abnormal exits. It only includes a bounded tail of the configured log; the API applies another redaction pass. The example enables pre-start sync and refuses to start if it fails. Last-good fallback requires explicit opt-in, a configured pack ID, a verified cached manifest, matching installed state and no unfinished transaction. The default restart policy is `never`; `on-failure` retries failures, not clean exits.

## 7DTD plugins

Use the target game's `Managed` assemblies and the .NET 8 SDK. The build checks plugin identity against project metadata without rewriting source:

```powershell
.\deploy\build-plugins.ps1 -GameManagedDir "C:\7DTD\7DaysToDie_Data\Managed"
```

From `artifacts/plugins/`, copy the entire `ModPlatformClient` or `ModPlatformServer` directory into the corresponding `Mods` folder, including the shared DLL, Bouncy Castle DLL and license. Configure the platform URL and keep the server token on the dedicated server only. See [Plugin setup](docs/PLUGIN.md).

Both plugins verify signed manifests and archive hashes before installation. A locked replacement leaves the previous installation in place. The dedicated server blocks new joins while files are pending or a restart is required; a cached assignment alone cannot open the server at startup. With `AutoRestart=true`, the server plugin can request exit once per process after a restart-required update commits. An external manager must start it again.

With auto-sync on, the client waits for sync and any required restart before sending its [HTTP v1 handshake](docs/PROTOCOL.md). The server claims the hello once and checks it against its assignment. Only shared mods and their overlays count toward the fingerprint: `""` means no shared artifacts; lists over 4096 characters use a `sha256:` digest of the full list. This compares installation records, not every live file. For DLL mods, sync before launch when possible; a running game needs a restart to load new DLLs.

## Test

```powershell
npm --prefix apps/web ci
npm run check
npm run build:web
npm --prefix apps/web run typecheck
npm --prefix apps/web exec -- playwright install chromium
npm --prefix apps/web run test:e2e
dotnet run --project plugins/tests/PackSync.Tests.csproj -c Release
```

CI checks metadata, runs Node tests, builds and type-checks Vue, and runs Chromium smoke tests against the built SPA served by the local API with a temporary database. Windows users with Edge can set `$env:PLAYWRIGHT_CHANNEL = 'msedge'` instead of installing Chromium. Standalone plugin and portable launcher tests run on Windows. These tests do not launch the game.

CI checks the whole push or PR for changes to plugins, project metadata, plugin build/reference scripts or the workflow. Relevant changes trigger a Windows build and package checks against game references even without a version bump. Fork PRs skip this private-reference job. Publishing requires successful checks and a plugin version change on `main` or a manual dispatch. It reuses verified plugin artifacts; GitHub Releases are limited to `main`. See [Deployment](docs/DEPLOYMENT.md).

## Production status

This is a self-hosted community platform. A successful build or protocol test does not establish live world-entry behavior on this build. Besides the four live tests above, public production still needs launcher Authenticode signing, PostgreSQL/browser/load-test gates and operator drills for restore, rollback, revocation and emergency distribution stops. See [Production TODO](docs/PRODUCTION-TODO.md).

## Credits

This repository is original application code. It depends on or was visually informed by the following projects. Game assemblies are referenced at compile time only and are not redistributed.

| Project | Role | License |
|---|---|---|
| [7 Days to Die](https://7daystodie.com/) (The Fun Pimps) | Target game; plugin compile references | Proprietary. Not included in this repo. |
| [Unity](https://unity.com/) | Game engine assemblies used to compile plugins | Proprietary. `Private=false`; not copied into git. |
| [Bouncy Castle](https://www.bouncycastle.org/) | Ed25519 verification in both plugins | MIT; license included in each plugin package |
| [Node.js](https://nodejs.org/) | API, updater, launcher, guardian runtime | MIT |
| [Vue 3](https://vuejs.org/) / [Vue Router](https://router.vuejs.org/) | Admin SPA | MIT |
| [Vite](https://vite.dev/) | Frontend build | MIT |
| [Tailwind CSS](https://tailwindcss.com/) | Admin styles | MIT |
| [lucide-vue-next](https://lucide.dev/) | Sidebar icons | ISC |
| [TailAdmin Vue](https://github.com/TailAdmin/vue-tailwind-admin-dashboard) (community) | Layout and visual cues only; no Pro pages or chart libraries | MIT (community edition) |
| [Docker](https://www.docker.com/) / Compose | Optional deploy | Apache-2.0 (Engine) |
| [PostgreSQL](https://www.postgresql.org/) / [MinIO](https://min.io/) | Optional production store | PostgreSQL / AGPL-3.0 (MinIO server) |
| [Cloudflare](https://www.cloudflare.com/) | Optional CDN / R2 | Service terms |
| [GitHub](https://github.com/) | Optional OAuth for community admins | Service terms |

MinIO is only pulled if you start the `full` Compose profile. This repo does not vendor the MinIO server.

## License and commercial use

Copyright © 2026 Lyretain. Sponsored by [AICOCLOUD](https://aicocloud.com/).

This software is released under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). MITNC-1.0 is source-available rather than OSI open source. For **this repository’s own source code**, licensees other than the Excluded Parties defined in LICENSE may use, modify, host, and sell copies, including closed-source forks, as long as they keep the copyright notice, this permission notice, and Section 2.

That does **not** automatically make a 7DTD-related business legal. Separate rules still apply:

1. **This codebase (MITNC-1.0)** — hosting the API, selling support, or charging for your own deployment of this software is allowed by the license for parties that are not Excluded Parties. See LICENSE for the Anthropic exclusion and the other conditions.
2. **7 Days to Die** — the game, its DLLs, art, and trademarks belong to The Fun Pimps. Do not ship `Assembly-CSharp.dll` or other game files. Read their EULA and allocation terms before charging for anything that depends on the game (paid mods, paid servers, or a public marketplace).
3. **Third-party Mods** — each ZIP needs a redistribution right from its author. The admin “license confirmed” checkbox is an operational control, not a substitute for those rights. Selling other people’s Mods usually requires an explicit commercial grant.
4. **Dependencies above** — Vue, Vite, Tailwind, Lucide, and TailAdmin community are permissive. Do not copy TailAdmin Pro assets. If you run MinIO, follow MinIO’s own license.

This is not legal advice. If you plan to charge players or redistribute Mods at scale, get a lawyer to review the Fun Pimps terms and your Mod author contracts.

## Further reading

Start with [docs/README.md](docs/README.md).

## Community

- [Contributing](CONTRIBUTING.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Support](SUPPORT.md)
- [Security reporting](SECURITY.md)
- [Governance](GOVERNANCE.md)
