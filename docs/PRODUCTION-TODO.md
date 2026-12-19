# Production TODO

Maintainer checklist. Do not start a deploy here — use [LINUX.md](LINUX.md).

[English](PRODUCTION-TODO.md) · [简体中文](PRODUCTION-TODO.zh.md)

Last reviewed: 2026-12-19

Target: client and server `V 3.5.0`, Steam Build `27246757`. All four `validated` flags in [project-versions.json](../project-versions.json) are `false`: Windows client, Windows dedicated server, Windows listen server and Linux dedicated server. Public production acceptance is pending.

Checked implementation items describe repository features, configuration or automated tests, not proof that a deployment has passed acceptance. “Accept” describes the required outcome. Record live results for this exact build before checking a platform or milestone.

## Definition of done

Call it “ready for public production” only when all of these are true:

- Players can check, download, install, restart, and reconnect from the server join path
- Incompatible clients cannot enter the world
- API, database, object store, signing, and the client updater all have production controls
- Live 7 Days to Die client and dedicated-server tests have passed
- Backup, restore, rollback, and emergency revoke have been rehearsed
- Every hosted Mod has an explicit redistribution grant

## P0: core loop

### Current game version

- [ ] Rebuild the client plugin against Steam Build `27246757` (game `V 3.5.0`) `Assembly-CSharp.dll`
- [ ] Rebuild the server plugin against Steam Build `27246757` (server `V 3.5.0`) `Assembly-CSharp.dll`
- [ ] Recheck `IModApi`, logging, network packages, and event callbacks on V 3.5.0
- [x] Write Steam Build ID, game version, and protocol version into plugin artifacts
- [ ] `windowsClient`: start the Windows client, sync and join
- [ ] `windowsDedicatedServer`: start the Windows dedicated server, sync and verify admission
- [ ] `windowsListenServer`: host and join a Windows listen server
- [ ] `linuxDedicatedServer`: start the Linux dedicated server, sync and verify admission
- [ ] Game updates automatically rebuild plugins and run compatibility tests

Accept: plugins load on the current stable 7 Days to Die build and report the correct game version and build id.

### HTTP handshake v1

- [x] Define the handshake protocol version
- [x] Client sends plugin version, game version, Build ID, Pack ID, and Pack version
- [x] Return the required Pack, version, signing key ID and fingerprint in the assignment
- [x] Store a pending hello for two minutes and consume it once across all player aliases
- [x] Implement login and spawning checks, claim retries, timeout, rejection reasons, launcher hint and diagnostics
- [x] Compare the reported game version, Pack, version, key and shared artifact fingerprint with policy
- [x] Include `both` mods and their overlays only; use `""` for no shared artifacts, reject missing fingerprints, and hash the full list above 4096 characters (`sha256:` prefix)
- [ ] Verify in game that missing, timed-out or mismatched clients cannot enter the world and a synced client can rejoin

The fingerprint compares installation records, not the contents of every live file. It cannot attest to a modified client. See [Protocol v1](PROTOCOL.md).

Accept: unsynced clients cannot enter; a correctly synced client enters without an admin.

### Standalone client launcher

- [x] Windows portable folder and EXE entry that does not need global Node.js (`deploy/build-launcher.ps1` ships `node.exe`)
- [x] Discover Steam and the 7 Days to Die install
- [x] Discover user data and Mods
- [x] Enter, favorite, and pick servers
- [x] Resolve the server’s ModPack
- [x] Show pending installs, updates, and removals
- [x] Mark DLL/Harmony Mods
- [x] Show total size, speed, progress, and ETA
- [x] Cancel, retry, and HTTP Range resume
- [x] Start the game after download
- [x] Pass the original address at launch and save reconnect information
- [x] Prompt for exit after an in-game DLL update; attempt reconnect on the next launch
- [ ] Verify restart and reconnect on a live Windows installation
- [x] Detect the EAC executable and select the non-EAC executable for DLL mods
- [ ] Authenticode-sign the launcher binary
- [x] Check Ed25519 signature, ZIP size/hash, package layout and version; preserve arguments and skip a second update check on relaunch

Accept: a new Windows player installs the launcher once, then one-clicks into a server.

### Server auto-sync and start/stop guard

- [x] Server fetches the signed manifest
- [x] Verify signature, size, and SHA-256
- [x] Download and install missing server Mods
- [x] Back up the current ModPack before update
- [x] Roll back on failed update
- [x] Gate admission on an active assignment, matching local state and no pending files or restart; cached assignment alone cannot open admission at startup
- [x] Roll back locked swaps, report `sync_pending` and retry without requesting exit; reverify pending work and cached artifacts on startup
- [x] Preserve plugin configuration on self-update; migrate unambiguous legacy server state to `Mods/.modplatform`
- [x] Request exit at most once per process with `AutoRestart=true` after committed changes require a restart
- [x] Support guardian pre-start sync, opt-in fallback to a verified last-good installation and bounded retries for rapid failures
- [ ] Verify that an external supervisor relaunches after a clean plugin-requested exit (guardian `on-failure` alone does not)
- [x] Report server sync status and faults

Accept: after the console switches a server Pack, the dedicated server updates or rolls back unattended.

### Publish, revoke, rollback

- [x] Release list API
- [x] Release revoke API
- [x] ModPack rollback API
- [x] Change the Pack bound to a server
- [x] Emergency distribution pause
- [x] Clients reject revoked releases
- [x] Servers reject revoked releases
- [x] Warn that rollback may affect saves
- [x] Serialize version allocation and signing; preserve explicit prerequisite versions and include ordered overlay changes in preview and release diffs
- [x] Record actor, time, reason and diff
- [x] Audit every publish action

Accept: roll back or stop a bad version from the console without editing database files.

## P1: production infrastructure

### Database and object store

- [x] Support single-node JSON or PostgreSQL metadata; expose writes only after persistence succeeds
- [x] Versioned schema migrations
- [x] Indexes for hot queries
- [x] PostgreSQL connection pool, serialized writes and version-aware snapshot refresh
- [x] Store files locally and optionally stream fixed-length signed PUTs to S3-compatible storage
- [x] Immutable object keys
- [x] CDN
- [x] Chunked or streaming upload
- [x] Garbage-collect unreferenced objects
- [x] Database vs object-store consistency check
- [x] JSON single-node migration tool

Accept: the API can run multiple instances without lost writes.

### Keys and signing

- [x] Support a configured Ed25519 key or external signing service
- [ ] Verify production key isolation outside the API process
- [x] Signing-key rotation
- [x] Manifests accept multiple valid public keys
- [x] Old-key revoke and overlap window
- [x] Manifest expiry
- [x] Clients reject expired, unknown, or revoked manifests
- [x] Support first-use trust and explicit public-key configuration
- [ ] Verify production key distribution and rotation
- [x] Production cannot auto-generate a development key

Accept: compromising one API box is not enough to forge a valid ModPack.

### Upload analysis and supply chain

- [x] Automatic ZIP structure check
- [x] Read `ModInfo.xml`
- [x] Detect top-level install roots
- [x] Detect DLL, Harmony, AssetBundle, and POI
- [x] Extract assembly names and dependencies
- [x] Detect duplicate assemblies and dependency clashes
- [x] Integrate an optional virus scanner for uploads
- [ ] Verify production scanning and handling of rejected uploads
- [x] Static DLL rule scan
- [x] Uploads start in review
- [x] Record uploader, author, source, license, and reviewer
- [x] Block publish without a confirmed redistribution license
- [x] Generate an SBOM
- [x] Emergency file-hash ban

Accept: an admin cannot publish an unchecked DLL from hand-typed metadata alone.

### Client update reliability

- [x] Stream ZIP checks and extraction
- [x] Avoid loading a large ModPack entirely into memory
- [x] HTTP Range resume
- [x] Concurrent download cap
- [x] Bandwidth cap
- [x] Disk-space check before download
- [x] Recheck the target directory before install
- [x] Rehash required cached ZIPs, reuse complete partial downloads and repair missing install roots
- [ ] Verify individual installed files independently of the installation record
- [x] Per-server config or profile
- [x] Safe switch between server Packs
- [x] Clean expired cache and old backups
- [x] Recover interrupted directory swaps from the journal; keep committed installs when `state.json` matches the transaction ID
- [x] Apply overlay-only changes per slot in merge order and restore framework defaults when the last overlay is removed

Accept: large Packs, dropped networks, full disks, and process crashes do not corrupt the current install.

### Console accounts and permissions

- [x] User list
- [x] Disable and enable accounts
- [x] Change roles
- [x] Change password
- [x] Safe password reset
- [x] List and revoke sessions
- [x] Revoke every session for a user
- [x] TOTP 2FA
- [x] Recovery codes
- [x] Audit login, invites, and permission changes
- [x] Move in-memory login limits to Redis or the database
- [x] Disable the bootstrap admin token in production

Accept: the full account lifecycle works without editing the database.

### Diagnostics and compatibility

- [x] Accept client and server diagnostics and guardian session outcomes
- [ ] Verify that both sides report complete Mod ID, version and hash lists
- [x] Compute failures, successes, and crash rate
- [x] Aggregate reported game versions, packs and Mod versions by diagnostic fingerprint
- [x] Confirmed / highly suspected / unknown conclusions
- [x] Offline event queue
- [x] Flush after the network returns
- [x] Retention cleanup
- [x] User delete-diagnostics API
- [x] Dismiss false positives
- [x] Count successful syncs as successes and keep sync failures out of the crash rate
- [x] Send a `crash-rate` webhook only on entry into alert state (`block.alert`); only a manual pause sets `block.blocked`
- [x] Compatibility matrix

Accept: the console can prove a Mod version’s compatibility from success and failure samples, not only stack traces.

## P1: network and runtime safety

### Edge

- [x] Support HTTPS enforcement
- [ ] Verify HTTPS enforcement at every public production entry point
- [x] HSTS
- [x] Security response headers
- [x] Separate admin host or path protection
- [x] Separate rate limits for login, register, invites, diagnostics, and downloads
- [x] Upload size and request timeouts
- [x] Reverse-proxy access logs
- [x] Do not trust client IPs from an unconfigured proxy
- [x] Brute-force and invite-enumeration protection
- [x] WAF or basic malicious-request rules
- [x] CSRF/XSS checks on the console
- [ ] Confirm dependency and secret scanning for releases

### Audit and observability

- [x] Structured logs
- [x] Request trace id
- [x] Metrics: volume, latency, errors, download bandwidth
- [x] Metrics: register, login failures, invite use
- [x] Metrics: client sync success and crash rate
- [x] Liveness vs readiness
- [x] Dependency checks for database, object store, and signing
- [x] Append administrative audit entries; retention pruning is optional
- [x] Alert rules and channels
- [x] Separate retention for logs, metrics, and diagnostics

## P1: backup, restore, operations

- [x] Provide a PostgreSQL backup script
- [ ] Schedule production backups and verify object-store versioning or replication
- [x] Signing-key backup and restore
- [x] Config and secret inventory
- [ ] Perform and record periodic restore drills
- [x] RPO and RTO
- [ ] Rehearse a blue/green or rolling deployment
- [x] Database migration rollback
- [x] ModPack emergency-rollback runbook
- [x] Key-leak runbook
- [x] Malicious-Mod takedown runbook
- [x] Status page and maintenance banner

Accept: restore API, files, and signing on a clean box inside the RTO.

## P2: console product

- [x] Split the embedded HTML into a standalone frontend
- [x] Mod list, filters, detail, and version history
- [x] ModPack edit, diff preview, and publish confirm
- [x] Server list, online status, and Pack binding
- [x] Users, roles, sessions, and invites
- [x] Release history, revoke, and rollback
- [x] Fault trends and compatibility matrix
- [x] Downloads, bandwidth, and client-version stats
- [x] Audit-log search
- [x] Bulk actions and second confirm for dangerous ops
- [x] Chinese / English UI
- [ ] Finish on-demand view loading and verify build-time translations in both locales
- [ ] Verify core workflows on mobile

## P2: tests and quality gates

- [x] API unit tests cover main success and failure paths
- [x] Test JSON persistence failure, simulated PostgreSQL refresh/commit and S3 streaming against a local endpoint
- [ ] Run multi-instance integration tests with real PostgreSQL and shared storage
- [x] Browser smoke tests against the local API and built SPA (sign-in, catalog, navigation, permissions, mobile)
- [ ] Production upload, review, release, host download and rollback acceptance
- [x] Windows portable launcher build, argument forwarding and signed update tests
- [x] Automated handshake policy, transaction recovery, locked directory and ordered overlay tests without launching the game
- [ ] Complete all four live checks under “Current game version”, including Windows handshake and rejoin
- [ ] Exercise large ZIPs and verify rejection of unsupported ZIP64 archives
- [x] Test interrupted installs and partial cache recovery
- [ ] Exercise network loss and timeouts during a live download
- [ ] Concurrent upload/download load tests
- [x] Malicious ZIP, traversal, and zip-bomb tests
- [x] Auth, permission, and session tests
- [x] Run metadata and Node tests, web build/type check and standalone Windows plugin and launcher tests in CI
- [x] Check the entire push or PR for plugin, metadata, build/reference script and workflow changes; build and test packaged DLLs with game references even without a version bump (except fork PRs)
- [x] Gate publication on required checks and reuse verified plugin artifacts. A plugin version change on `main` or manual dispatch triggers publishing; only `main` updates GitHub Releases

## Suggested order

1. Rebuild both plugins against Build `27246757` and record Windows client and dedicated-server startup results
2. Verify live Windows rejection before world entry, successful rejoin after sync, and server restart behavior
3. Authenticode on the standalone launcher (Ed25519 self-update is done)
4. Listen-server host mode and Linux dedicated server
5. Rebuild plugins automatically after a game update
6. Human drill of backup, restore, rollback, and emergency revoke
7. Postgres, browser, and load-test gates

## First production milestone

Keep the first milestone to:

- [ ] Plugins compile for the current game (client `V 3.5.0`, server `V 3.5.0` / Build `27246757`)
- [ ] Live Windows handshake blocks incompatible players and allows entry after sync
- [ ] Standalone launcher is Authenticode-signed and can sync, start, reconnect, and self-update in one click
- [ ] Windows dedicated server auto-syncs the Pack, blocks pending joins and reopens after restart
- [ ] An admin has rehearsed revoke, rollback, and emergency pause from the runbook

The first milestone is still open. Before inviting outside players, also verify the production API deployment, redistribution rights and the remaining operational and platform gates.
