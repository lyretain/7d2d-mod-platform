# Protocol v1

For handshake and manifest verification. Deploy: [LINUX.md](LINUX.md).

[English](PROTOCOL.md) · [简体中文](PROTOCOL.zh.md)

## Trust model

The platform signs the canonical JSON representation of each manifest with Ed25519. `signing` is omitted while canonicalizing. Clients pin the SPKI public key on first contact, or administrators provide it explicitly. A changed key is rejected until approved.

Artifacts are immutable and addressed by lowercase SHA-256. A client must verify the manifest signature before using artifact URLs, then verify artifact length, SHA-256 and ZIP CRC before installation.

## Preflight flow

1. A server administrator registers a public `host:port` and binds a ModPack.
2. A launcher calls `GET /api/v1/public/servers/resolve?address=host:port`.
3. The launcher retrieves `GET /api/v1/public/packs/{packId}/latest`.
4. The updater verifies the signature, downloads missing artifacts and installs declared top-level roots. A mod may also list `overlays`: extra ZIPs extracted into a subdirectory of an install root (for example `Z_CustomAvatars/Avatars`). Several overlays may share the same `path`; that subdirectory is cleared once, then each ZIP is merge-extracted (later files overwrite). Overlay SHA-256 values are part of the handshake fingerprint.
5. DLL-containing releases set `requiresRestart`; the game must start after installation.

The portable launcher also checks `GET /api/v1/public/launcher/latest?platform=win32` before pack sync. The response is an Ed25519-signed object (`kind: launcher`) with `version`, `sha256`, `size` and an artifact URL. The launcher pins the same platform public key used for ModPacks, verifies the ZIP hash, extracts with the existing ZIP safety rules, then replaces the portable folder. Signature failures fail closed. A missing release or a network error does not block joining a server. Authenticode signing of `ModPlatformLauncher.exe` is separate from this package signature.

The client plugin also resolves the same address, downloads the signed latest pack into the user Mods directory, then sends the handshake. DLL-containing packs require a game restart; the plugin writes a reconnect hint and can quit so the next launch loads the new assemblies. Launcher preflight is still optional for installing files before the first game start.

## Handshake v1

The client plugin posts the hello to `POST /api/v1/public/handshakes` (not a custom 7DTD `NetPackage`, so extra server-only Mods cannot shift package IDs). The payload includes:

- `address`: the same `host:port` registered for the dedicated server
- `playerIds`: Steam / EOS / display-name identifiers known to the local client
- `hello.protocolVersion` (must be `1`)
- `hello.pluginVersion`, `hello.gameVersion`, `hello.steamBuildId`
- `hello.packId`, `hello.packVersion`, `hello.keyId`
- `hello.artifactFingerprint`: shared artifact fingerprint from `managedRoots` in the local `state.json`

The dedicated-server plugin claims that payload with `POST /api/v1/servers/{id}/pending-handshake/claim` using the server token, then compares it to the assignment `handshake` policy. Missing plugin, timeout, paused distribution, revoked release, game-version mismatch, or hash mismatch all disconnect the player with a reason code and launcher URL. Pending hellos expire after two minutes and are consumed on claim.

A custom plugin can still claim matching hashes; the gate exists to stop ordinary unsynced clients, not a dedicated spoofed DLL. The server never accepts arbitrary artifact URLs from the client.

### Shared artifact fingerprints and v1 upgrades

The client uses local install records and the API uses the release manifest. Both compute the same fingerprint:

1. Exclude mods with `installSide` set to `client` or `server`, including their overlays. Collect the remaining mod and overlay SHA-256 hashes, trim whitespace, lowercase, drop empty values, deduplicate, sort in ascending ordinal order and join with commas, without spaces or a trailing newline.
2. For up to 4096 characters (at most 63 distinct SHA-256 hashes), send the canonical list unchanged. With no shared artifacts, send `""` explicitly. A missing or `null` value does not mean `""`; a policy without an active release has a `null` fingerprint and still denies entry.
3. For longer lists, send `sha256:` followed by the 64 lowercase hex digits of SHA-256 over the entire UTF-8 list (71 characters total). Never truncate. This fingerprint covers the artifact set only; release diffs also compare overlay IDs, paths and hashes in merge order.

Upgrade the API first, then dedicated servers, then clients. The new API converts complete legacy lists before storage. Resubmit previously truncated hellos. Old clients must upgrade if the entire request exceeds the 32 KiB body limit. Old servers need a refreshed assignment to compare compact fingerprints and must upgrade for packs without shared artifacts because they reject `""`. New servers understand cached legacy lists but cannot reconstruct data truncated by an old API.

## Server assignment

`GET /api/v1/servers/{serverId}/assignment` uses the one-time server bearer token returned at registration. Only a token hash is stored. The response includes the active signed manifest.

## Diagnostics

`POST /api/v1/diagnostics` accepts a bounded JSON event. The API redacts credentials, IP addresses, user home paths and platform IDs, normalizes the first stack frames and creates a stable SHA-256 fingerprint. Production deployments should add per-IP and per-server rate limiting at the reverse proxy.
