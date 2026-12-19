using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace ModPlatform.Shared
{
    public sealed class PackSyncResult
    {
        public bool Changed;
        public bool RequiresRestart;
        public bool Pending;
        public string Message;
        public int Installed;
        public int Updated;
        public int Unchanged;
    }

    // A deferred rename is retryable, not a reason to exit on every startup.
    // A committed DLL replacement, however, stays blocked until process exit.
    public sealed class ServerSyncReadiness
    {
        public bool Pending { get; private set; }
        public bool RestartRequired { get; private set; }
        public bool Blocked => Pending || RestartRequired;
        bool exitRequested;

        public ServerSyncReadiness(bool pending, bool installedAtBoot)
        {
            Pending = pending;
            RestartRequired = installedAtBoot;
        }

        public bool Observe(PackSyncResult result, bool autoRestart)
        {
            Pending = result.Pending;
            if (!Pending && result.Changed && result.RequiresRestart) RestartRequired = true;
            if (Pending || !RestartRequired || !autoRestart || exitRequested) return false;
            exitRequested = true;
            return true;
        }
    }

    public sealed class PackSyncProgress
    {
        public string Phase;
        public int Index;
        public int Total;
        public string Name;
        public long BytesReceived;
        public long BytesTotal;
        public int PackFiles;
        public int CachedFiles;

        public string ToLogLine()
        {
            if (Phase == "start")
            {
                var extra = BytesTotal > 0 ? " (" + FormatBytes(BytesTotal) + ")" : "";
                return "Pack sync " + PackFiles + " files, downloading " + Total + extra + (CachedFiles > 0 ? ", cached " + CachedFiles : "");
            }
            if (Phase == "download")
            {
                var pct = BytesTotal > 0 ? (int)(BytesReceived * 100 / BytesTotal) : 0;
                return "Downloading " + Index + "/" + Total + " " + Name + " " + FormatBytes(BytesReceived) + " / " + FormatBytes(BytesTotal) + " (" + pct + "%)";
            }
            if (Phase == "complete") return "Downloaded " + Index + "/" + Total + " " + Name;
            return "Pack sync " + (Phase ?? "progress");
        }

        public static string FormatBytes(long bytes)
        {
            if (bytes < 0) bytes = 0;
            if (bytes < 1024) return bytes + " B";
            if (bytes < 1024 * 1024) return (bytes / 1024.0).ToString("0.0") + " KB";
            if (bytes < 1024L * 1024 * 1024) return (bytes / 1024.0 / 1024.0).ToString("0.0") + " MB";
            return (bytes / 1024.0 / 1024.0 / 1024.0).ToString("0.00") + " GB";
        }
    }

    public static partial class PackSync
    {
        static readonly Regex SafeRoot = new Regex(@"\A[^\\/:*?""<>|.\x00-\x1f][^\\/:*?""<>|\x00-\x1f]{0,127}\z", RegexOptions.CultureInvariant);
        static readonly Regex Hash = new Regex(@"\A[a-fA-F0-9]{64}\z", RegexOptions.CultureInvariant);
        static readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromMinutes(30) };
        static readonly DataContractJsonSerializerSettings jsonSettings = new DataContractJsonSerializerSettings { UseSimpleDictionaryFormat = true };

        public static string ModsDirectory(string pluginDirectory, string configured)
        {
            if (!string.IsNullOrWhiteSpace(configured)) return Path.GetFullPath(configured.Trim());
            if (string.IsNullOrEmpty(pluginDirectory)) return null;
            var parent = Directory.GetParent(pluginDirectory);
            return parent == null ? pluginDirectory : parent.FullName;
        }

        public static string ControlDirectory(string modsDir)
        {
            if (string.IsNullOrEmpty(modsDir)) return null;
            var stable = Path.Combine(modsDir, ".modplatform");
            var nested = Path.Combine(modsDir, "ModPlatformServer", ".modplatform");
            return !Directory.Exists(stable) && Directory.Exists(nested) ? nested : stable;
        }

        public static async Task<PackSyncResult> SyncAsync(string modsDir, string baseUrl, PackManifest manifest, CancellationToken token)
        {
            return await SyncAsync(modsDir, baseUrl, manifest, token, null, null).ConfigureAwait(false);
        }

        public static async Task<PackSyncResult> SyncAsync(string modsDir, string baseUrl, PackManifest manifest, CancellationToken token, Action<PackSyncProgress> onProgress)
        {
            return await SyncAsync(modsDir, baseUrl, manifest, token, onProgress, null).ConfigureAwait(false);
        }

        public static async Task<PackSyncResult> SyncAsync(string modsDir, string baseUrl, PackManifest manifest, CancellationToken token, Action<PackSyncProgress> onProgress, string installSide)
        {
            if (string.IsNullOrEmpty(modsDir)) throw new InvalidOperationException("Mods directory is not configured.");
            if (manifest?.Proof == null) throw new InvalidOperationException("A verified pack manifest is required.");
            token.ThrowIfCancellationRequested();
            manifest = manifest.Proof.Snapshot();
            var controlDir = PrepareControl(modsDir);
            using (AcquireLock(controlDir))
            {
                Recover(modsDir, controlDir);
                manifest.Proof.CheckPin(controlDir);
                // Retire stale plans before committing (a locked sidecar must
                // never hide a successfully installed DLL from restart logic).
                File.Delete(Path.Combine(controlDir, PendingFile));
                return await InstallAsync(modsDir, controlDir, baseUrl ?? "", manifest, token, onProgress, installSide).ConfigureAwait(false);
            }
        }

        static async Task<PackSyncResult> InstallAsync(string modsDir, string controlDir, string baseUrl, PackManifest manifest, CancellationToken token, Action<PackSyncProgress> onProgress, string installSide)
        {
            var cacheDir = Path.Combine(controlDir, "cache");
            RejectLink(cacheDir);
            Directory.CreateDirectory(cacheDir);
            var stateFile = Path.Combine(controlDir, "state.json");
            var oldHash = StateHash(stateFile);
            var state = ReadState(stateFile);
            var mods = manifest.Mods.Where(mod => ModApplies(mod, installSide)).ToList();

            var result = new PackSyncResult();
            var desired = new Dictionary<string, ManagedRoot>(StringComparer.OrdinalIgnoreCase);
            foreach (var mod in mods)
            {
                if (mod == null || string.IsNullOrWhiteSpace(mod.Id) || !Hash.IsMatch(mod.Sha256 ?? "") || mod.Size < 0 || mod.InstallRoots == null || mod.InstallRoots.Count == 0)
                    throw new InvalidOperationException("Manifest contains an invalid artifact: " + (mod == null ? "?" : mod.Id));
                if (mod.Overlays != null)
                    foreach (var item in mod.Overlays)
                        if (item == null || !ValidName(item.Path) || item.Size < 0 || !Hash.IsMatch(item.Sha256 ?? ""))
                            throw new InvalidDataException("Invalid content overlay: " + mod.Id);
                foreach (var root in mod.InstallRoots)
                {
                    CheckTarget(modsDir, root, mod.Id, state);
                    if (desired.ContainsKey(root)) throw new InvalidOperationException("Multiple artifacts own the same install root: " + root);
                    desired[root] = new ManagedRoot
                    {
                        ModId = mod.Id,
                        Version = mod.Version,
                        Sha256 = mod.Sha256.ToLowerInvariant(),
                        InstallSide = NormalizeSide(mod.InstallSide),
                        Overlays = (mod.Overlays ?? new List<ManifestOverlay>()).Select(item => new ManifestOverlay
                        {
                            Id = item.Id,
                            Path = item.Path,
                            Sha256 = item.Sha256.ToLowerInvariant()
                        }).ToList()
                    };
                }
            }

            var reporter = BuildReporter(mods, modsDir, cacheDir, state, onProgress);
            reporter.Start();
            var plan = new InstallPlan();
            var stage = plan.Stage(controlDir);
            Directory.CreateDirectory(stage);
            try
            {
                foreach (var mod in mods)
                {
                    token.ThrowIfCancellationRequested();
                    var slots = ChangedSlots(mod, modsDir, state);
                    if (slots != null && slots.Count == 0)
                    {
                        result.Unchanged++;
                        continue;
                    }
                    var unpack = Path.Combine(stage, ".unpack-" + Guid.NewGuid().ToString("N"));
                    if (NeedsBase(mod, slots))
                    {
                        var cacheFile = await GetArtifact(mod, null, cacheDir, baseUrl, token, reporter).ConfigureAwait(false);
                        ExtractZip(cacheFile, unpack);
                        foreach (var root in mod.InstallRoots)
                            if (!Directory.Exists(Path.Combine(unpack, root))) throw new InvalidDataException("Missing ZIP root: " + root);
                    }
                    await ApplyOverlaysAsync(mod, slots, cacheDir, unpack, baseUrl, token, reporter).ConfigureAwait(false);
                    foreach (var root in mod.InstallRoots)
                    {
                        if (slots == null && AllowsOfficialPlugin(mod.Id, root) && !HasPluginFiles(Path.Combine(unpack, root), root))
                            throw new InvalidDataException("Incomplete plugin update: " + root);
                        Directory.Move(Path.Combine(unpack, root), Path.Combine(stage, root));
                        if (slots != null)
                        {
                            // Never replace the live DLL or unrelated local files
                            // when only an overlay changed.
                            foreach (var slot in slots)
                            {
                                var swap = new Swap { Root = root, Slot = slot, ModId = mod.Id };
                                swap.HadTarget = Directory.Exists(swap.In(modsDir));
                                swap.Install = Directory.Exists(swap.In(stage));
                                if (swap.HadTarget || swap.Install) plan.Items.Add(swap);
                            }
                            result.Updated++;
                            continue;
                        }
                        var existing = Directory.Exists(Path.Combine(modsDir, root));
                        plan.Items.Add(new Swap { Root = root, ModId = mod.Id, HadTarget = existing, Install = true });
                        if (existing) result.Updated++;
                        else result.Installed++;
                        if (mod.RequiresRestart || mod.ContainsDll) result.RequiresRestart = true;
                    }
                }

                foreach (var previous in state.ManagedRoots)
                {
                    var root = previous.Key;
                    if (desired.ContainsKey(root) || IsProtected(root)) continue;
                    CheckTarget(modsDir, root, previous.Value.ModId, state);
                    if (Directory.Exists(Path.Combine(modsDir, root)))
                        plan.Items.Add(new Swap { Root = root, HadTarget = true, ModId = previous.Value.ModId });
                }

                token.ThrowIfCancellationRequested();
                VerifiedManifest.CheckLifetime(manifest);
                if (StateHash(stateFile) != oldHash) throw new IOException("Pack state changed during sync.");
                var next = new PackSyncState
                {
                    SchemaVersion = 1, PackId = manifest.PackId, PackVersion = manifest.PackVersion,
                    GameVersion = manifest.GameVersion, KeyId = manifest.Signing.KeyId, ManagedRoots = desired,
                    RequiresRestart = result.RequiresRestart, UpdatedAt = DateTime.UtcNow.ToString("o"), TransactionId = plan.Id
                };
                if (!Commit(modsDir, controlDir, plan, state, next))
                {
                    SavePending(controlDir, manifest, installSide, oldHash);
                    return new PackSyncResult { Pending = true, RequiresRestart = true, Message = "Pack files are locked. Previous installation retained; restart to retry." };
                }
                result.Changed = plan.Items.Count != 0;
            }
            finally
            {
                if (!File.Exists(Path.Combine(controlDir, JournalFile)))
                    try { Directory.Delete(stage, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
            if (result.RequiresRestart) result.Message = "Pack files updated; restart to load them.";
            else if (result.Changed) result.Message = "Pack files updated.";
            else result.Message = "Pack already installed.";
            return result;
        }

        static string NormalizeSide(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return "both";
            var side = value.Trim().ToLowerInvariant();
            return side == "server" || side == "client" ? side : "both";
        }

        static bool ModApplies(ManifestMod mod, string installSide)
        {
            if (string.IsNullOrWhiteSpace(installSide) || NormalizeSide(installSide) == "both") return true;
            var side = NormalizeSide(mod == null ? null : mod.InstallSide);
            return side == "both" || side == NormalizeSide(installSide);
        }

        // null means a full install; an empty set means already current.
        static HashSet<string> ChangedSlots(ManifestMod mod, string modsDir, PackSyncState state)
        {
            var slots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var after = mod.Overlays ?? new List<ManifestOverlay>();
            foreach (var root in mod.InstallRoots)
            {
                if (!state.ManagedRoots.TryGetValue(root, out var current)
                    || !string.Equals(current.Sha256, mod.Sha256, StringComparison.OrdinalIgnoreCase)
                    || !Directory.Exists(Path.Combine(modsDir, root))
                    || (string.IsNullOrEmpty(state.TransactionId) && Directory.Exists(Path.Combine(ControlDirectory(modsDir), "pending", root)))) return null;
                var before = current.Overlays ?? new List<ManifestOverlay>();
                foreach (var path in before.Concat(after).Select(o => o.Path).Distinct(StringComparer.OrdinalIgnoreCase))
                {
                    var oldSlot = before.Where(o => string.Equals(o.Path, path, StringComparison.OrdinalIgnoreCase)).ToList();
                    var newSlot = after.Where(o => string.Equals(o.Path, path, StringComparison.OrdinalIgnoreCase)).ToList();
                    if (!SameOverlays(oldSlot, newSlot)) slots.Add(path);
                }
            }
            return slots;
        }

        static bool NeedsBase(ManifestMod mod, HashSet<string> slots) =>
            slots == null || slots.Any(path => mod.Overlays == null || !mod.Overlays.Any(o => string.Equals(o.Path, path, StringComparison.OrdinalIgnoreCase)));

        static bool SameOverlays(List<ManifestOverlay> previous, List<ManifestOverlay> next)
        {
            if ((previous?.Count ?? 0) != (next?.Count ?? 0)) return false;
            for (int i = 0; i < (next?.Count ?? 0); i++)
                if (previous[i] == null || previous[i].Id != next[i].Id || previous[i].Path != next[i].Path
                    || !string.Equals(previous[i].Sha256, next[i].Sha256, StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        }

        static async Task<string> GetArtifact(ManifestMod mod, ManifestOverlay overlay, string cacheDir, string baseUrl, CancellationToken token, DownloadReporter reporter)
        {
            var sha = (overlay == null ? mod.Sha256 : overlay.Sha256).ToLowerInvariant();
            var size = overlay == null ? mod.Size : overlay.Size;
            var file = Path.Combine(cacheDir, sha + ".zip");
            if (NeedsFetch(file, sha, size))
            {
                if (baseUrl == null) throw new InvalidDataException("Pending artifact missing or corrupt.");
                var url = overlay == null ? mod.Url : overlay.Url;
                if (string.IsNullOrEmpty(url)) url = baseUrl.TrimEnd('/') + "/api/v1/public/artifacts/" + sha;
                await DownloadAsync(url, file, sha, size, token, reporter, DisplayName(mod.Id, overlay)).ConfigureAwait(false);
            }
            return file;
        }

        static async Task ApplyOverlaysAsync(ManifestMod mod, HashSet<string> slots, string cacheDir, string stageDir, string baseUrl, CancellationToken token, DownloadReporter reporter)
        {
            if (mod.Overlays == null) return;
            var roots = mod.InstallRoots;
            var cleared = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var overlay in mod.Overlays)
            {
                if (slots != null && !slots.Contains(overlay.Path)) continue;
                var overlayFile = await GetArtifact(mod, overlay, cacheDir, baseUrl, token, reporter).ConfigureAwait(false);
                foreach (var root in roots)
                {
                    var dest = Path.Combine(stageDir, root, overlay.Path);
                    if (cleared.Add(dest) && Directory.Exists(dest)) Directory.Delete(dest, true);
                    ExtractOverlay(overlayFile, dest, overlay.Path, roots);
                }
            }
        }

        static string RemapOverlayEntry(string entryName, string slotPath, IList<string> installRoots)
        {
            var parts = (entryName ?? "").Replace('\\', '/').Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries).ToList();
            if (parts.Count == 0) return null;
            var slot = (slotPath ?? "").ToLowerInvariant();
            var roots = new HashSet<string>((installRoots ?? new List<string>()).Select(item => item.ToLowerInvariant()), StringComparer.OrdinalIgnoreCase);
            if (parts.Count > 1 && roots.Contains(parts[0])) parts.RemoveAt(0);
            if (parts.Count > 0 && string.Equals(parts[0], slot, StringComparison.OrdinalIgnoreCase)) parts.RemoveAt(0);
            return parts.Count == 0 ? null : string.Join("/", parts);
        }

        static void ExtractOverlay(string zipPath, string destDir, string slotPath, IList<string> installRoots)
        {
            Directory.CreateDirectory(destDir);
            var root = Path.GetFullPath(destDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            using (var zip = ZipFile.OpenRead(zipPath))
            {
                foreach (var entry in zip.Entries)
                {
                    var mapped = RemapOverlayEntry(SafeEntry(entry), slotPath, installRoots);
                    if (string.IsNullOrEmpty(mapped)) continue;
                    var target = Path.GetFullPath(Path.Combine(destDir, mapped.Replace('/', Path.DirectorySeparatorChar)));
                    if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Zip entry escaped destination: " + entry.FullName);
                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(target);
                        continue;
                    }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    entry.ExtractToFile(target, true);
                }
            }
        }

        static string SafeEntry(ZipArchiveEntry entry)
        {
            var name = entry.FullName.Replace('\\', '/');
            if (name.TrimEnd('/').Split('/').Any(part => part.Length == 0 || part == "." || part == ".."
                || part.EndsWith(".") || part.EndsWith(" ") || part.Contains(":") || part.Contains("\0")
                || part.Equals(".modplatform", StringComparison.OrdinalIgnoreCase)))
                throw new InvalidDataException("Unsafe ZIP entry: " + entry.FullName);
            return name;
        }

        static async Task DownloadAsync(string url, string target, string expectedSha, long expectedSize, CancellationToken token, DownloadReporter reporter, string name)
        {
            reporter?.BeginFile(name, expectedSize);
            var partial = target + "." + Guid.NewGuid().ToString("N") + ".partial";
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            try
            {
                await ReceiveAsync(url, partial, expectedSize, token, reporter, name).ConfigureAwait(false);
                var actual = Sha256File(partial);
                var size = new FileInfo(partial).Length;
                if (!string.Equals(actual, expectedSha, StringComparison.OrdinalIgnoreCase) || (expectedSize > 0 && size != expectedSize))
                    throw new InvalidOperationException("Downloaded artifact failed integrity validation: expected sha=" + expectedSha + " size=" + expectedSize + " actual sha=" + actual + " size=" + size);
                if (File.Exists(target)) File.Replace(partial, target, null);
                else File.Move(partial, target);
                reporter?.Finished(name, size);
            }
            finally
            {
                if (File.Exists(partial)) File.Delete(partial);
            }
        }

        static async Task ReceiveAsync(string url, string partial, long expectedSize, CancellationToken token, DownloadReporter reporter, string name)
        {
            using (var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false))
            {
                if (!response.IsSuccessStatusCode) throw new InvalidOperationException("Download failed (" + (int)response.StatusCode + "): " + url);
                var total = expectedSize > 0 ? expectedSize : (response.Content.Headers.ContentLength ?? 0);
                using (var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                using (var output = new FileStream(partial, FileMode.CreateNew, FileAccess.Write))
                {
                    var buffer = new byte[81920];
                    long received = 0;
                    int read;
                    while ((read = await input.ReadAsync(buffer, 0, buffer.Length, token).ConfigureAwait(false)) > 0)
                    {
                        if (expectedSize > 0 && received + read > expectedSize)
                            throw new InvalidDataException("Download exceeds signed artifact size.");
                        await output.WriteAsync(buffer, 0, read, token).ConfigureAwait(false);
                        received += read;
                        reporter?.Bytes(name, received, total);
                    }
                }
            }
        }

        static bool NeedsFetch(string cacheFile, string sha, long size)
        {
            if (string.IsNullOrEmpty(sha)) return false;
            sha = sha.ToLowerInvariant();
            RejectLink(cacheFile);
            if (!File.Exists(cacheFile)) return true;
            if (size > 0 && new FileInfo(cacheFile).Length != size) return true;
            return Sha256File(cacheFile) != sha;
        }

        static string DisplayName(string modId, ManifestOverlay overlay)
        {
            if (overlay == null) return string.IsNullOrEmpty(modId) ? "mod" : modId;
            if (!string.IsNullOrEmpty(overlay.Id)) return overlay.Id;
            if (!string.IsNullOrEmpty(overlay.Path)) return (modId ?? "mod") + "/" + overlay.Path;
            return modId ?? "overlay";
        }

        static DownloadReporter BuildReporter(IList<ManifestMod> mods, string modsDir, string cacheDir, PackSyncState state, Action<PackSyncProgress> onProgress)
        {
            var queued = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var reporter = new DownloadReporter { Callback = onProgress };
            foreach (var mod in mods ?? new List<ManifestMod>())
            {
                if (mod == null) continue;
                reporter.PackFiles += 1;
                if (mod.Overlays != null)
                    reporter.PackFiles += mod.Overlays.Count(item => item != null && !string.IsNullOrEmpty(item.Sha256));
                var slots = ChangedSlots(mod, modsDir, state);
                if (NeedsBase(mod, slots)) QueueFetch(reporter, queued, cacheDir, mod.Sha256, mod.Size);
                if (mod.Overlays == null) continue;
                foreach (var overlay in mod.Overlays)
                {
                    if (slots != null && !slots.Contains(overlay.Path)) continue;
                    QueueFetch(reporter, queued, cacheDir, overlay.Sha256, overlay.Size);
                }
            }
            return reporter;
        }

        static void QueueFetch(DownloadReporter reporter, HashSet<string> queued, string cacheDir, string sha, long size)
        {
            if (string.IsNullOrEmpty(sha) || !queued.Add(sha.ToLowerInvariant())) return;
            var cacheFile = Path.Combine(cacheDir, sha.ToLowerInvariant() + ".zip");
            if (!NeedsFetch(cacheFile, sha, size))
            {
                reporter.CachedFiles += 1;
                return;
            }
            reporter.Total += 1;
            if (size > 0) reporter.PlannedBytes += size;
        }

        sealed class DownloadReporter
        {
            public int Total;
            public int Index;
            public int PackFiles;
            public int CachedFiles;
            public long PlannedBytes;
            public Action<PackSyncProgress> Callback;
            DateTime lastEmit = DateTime.MinValue;
            int lastPercent = -1;

            public void Start()
            {
                Emit(new PackSyncProgress
                {
                    Phase = "start",
                    Total = Total,
                    PackFiles = PackFiles,
                    CachedFiles = CachedFiles,
                    BytesTotal = PlannedBytes
                }, true);
            }

            public void BeginFile(string name, long size)
            {
                Index += 1;
                lastPercent = -1;
                lastEmit = DateTime.MinValue;
                Emit(new PackSyncProgress
                {
                    Phase = "download",
                    Index = Index,
                    Total = Math.Max(Total, Index),
                    Name = name,
                    BytesReceived = 0,
                    BytesTotal = size,
                    PackFiles = PackFiles,
                    CachedFiles = CachedFiles
                }, true);
            }

            public void Bytes(string name, long received, long total)
            {
                var percent = total > 0 ? (int)(received * 100 / total) : 0;
                var now = DateTime.UtcNow;
                if (received < total && percent < lastPercent + 10 && (now - lastEmit).TotalSeconds < 5) return;
                lastPercent = percent;
                lastEmit = now;
                Emit(new PackSyncProgress
                {
                    Phase = "download",
                    Index = Index,
                    Total = Math.Max(Total, Index),
                    Name = name,
                    BytesReceived = received,
                    BytesTotal = total,
                    PackFiles = PackFiles,
                    CachedFiles = CachedFiles
                }, false);
            }

            public void Finished(string name, long size)
            {
                Emit(new PackSyncProgress
                {
                    Phase = "complete",
                    Index = Index,
                    Total = Math.Max(Total, Index),
                    Name = name,
                    BytesReceived = size,
                    BytesTotal = size,
                    PackFiles = PackFiles,
                    CachedFiles = CachedFiles
                }, true);
            }

            void Emit(PackSyncProgress progress, bool force)
            {
                if (Callback == null) return;
                if (!force && progress.Phase == "download" && (DateTime.UtcNow - lastEmit).TotalMilliseconds < 0) return;
                Callback(progress);
            }
        }

        static void ExtractZip(string zipPath, string destDir)
        {
            Directory.CreateDirectory(destDir);
            var root = Path.GetFullPath(destDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            using (var zip = ZipFile.OpenRead(zipPath))
            {
                foreach (var entry in zip.Entries)
                {
                    var relative = SafeEntry(entry);
                    var target = Path.GetFullPath(Path.Combine(destDir, relative.Replace('/', Path.DirectorySeparatorChar)));
                    if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Zip entry escaped destination: " + entry.FullName);
                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(target);
                        continue;
                    }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    entry.ExtractToFile(target, true);
                }
            }
        }

        static string Sha256File(string path)
        {
            using (var sha = SHA256.Create())
            using (var stream = File.OpenRead(path))
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
        }

        static bool AllowsOfficialPlugin(string id, string root)
        {
            return (root == "ModPlatformClient" && id == "mod-platform-client")
                || (root == "ModPlatformServer" && id == "mod-platform-server");
        }

        static bool IsProtected(string root)
        {
            if (string.IsNullOrEmpty(root)) return true;
            if (root.Equals("ModPlatformServer", StringComparison.OrdinalIgnoreCase)) return true;
            if (root.Equals("ModPlatformClient", StringComparison.OrdinalIgnoreCase)) return true;
            if (root.Equals(".modplatform", StringComparison.OrdinalIgnoreCase)) return true;
            if (root.Equals("Harmony", StringComparison.OrdinalIgnoreCase)) return true;
            if (root.Equals("0Harmony", StringComparison.OrdinalIgnoreCase)) return true;
            if (root.StartsWith("0_TFP_", StringComparison.OrdinalIgnoreCase)) return true;
            if (root.StartsWith("TFP_", StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        static PackSyncState ReadState(string file)
        {
            if (!File.Exists(file))
                return new PackSyncState { SchemaVersion = 1, ManagedRoots = new Dictionary<string, ManagedRoot>() };
            PackSyncState state;
            using (var stream = File.OpenRead(file))
                state = (PackSyncState)new DataContractJsonSerializer(typeof(PackSyncState), jsonSettings).ReadObject(stream);
            if (state == null || state.SchemaVersion != 1 || state.ManagedRoots == null)
                throw new InvalidDataException("Invalid local pack state.");
            foreach (var pair in state.ManagedRoots)
                if (!ValidName(pair.Key) || string.IsNullOrWhiteSpace(pair.Value?.ModId) || !Hash.IsMatch(pair.Value.Sha256 ?? "")
                    || pair.Value.Overlays?.Any(o => o == null || !ValidName(o.Path) || !Hash.IsMatch(o.Sha256 ?? "")) == true)
                    throw new InvalidDataException("Invalid managed root in local pack state: " + pair.Key);
            if (Path.DirectorySeparatorChar == '\\')
                state.ManagedRoots = new Dictionary<string, ManagedRoot>(state.ManagedRoots, StringComparer.OrdinalIgnoreCase);
            return state;
        }
    }

    [DataContract]
    public sealed class PackSyncState
    {
        [DataMember(Name = "schemaVersion")] public int SchemaVersion { get; set; }
        [DataMember(Name = "packId")] public string PackId { get; set; }
        [DataMember(Name = "packVersion")] public int PackVersion { get; set; }
        [DataMember(Name = "gameVersion")] public string GameVersion { get; set; }
        [DataMember(Name = "keyId")] public string KeyId { get; set; }
        [DataMember(Name = "requiresRestart")] public bool RequiresRestart { get; set; }
        [DataMember(Name = "updatedAt")] public string UpdatedAt { get; set; }
        [DataMember(Name = "pluginTransactionId")] public string TransactionId { get; set; }
        [DataMember(Name = "managedRoots")] public Dictionary<string, ManagedRoot> ManagedRoots { get; set; }
    }
}
