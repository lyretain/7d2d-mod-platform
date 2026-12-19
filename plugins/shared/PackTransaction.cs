using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace ModPlatform.Shared
{
    public static partial class PackSync
    {
        // Distinct from the external updater's transaction.json and trusted-key.json.
        const string JournalFile = "plugin-transaction.json";
        const string PendingFile = "plugin-pending.json";
        static readonly HashSet<string> BootUpdates = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        public static bool RequiresRestartAfterRecovery(string modsDir)
        {
            lock (BootUpdates) return BootUpdates.Contains(Path.GetFullPath(modsDir));
        }

        public static bool HasPending(string modsDir)
        {
            if (string.IsNullOrEmpty(modsDir)) return true;
            var stable = Path.Combine(modsDir, ".modplatform");
            var nested = Path.Combine(modsDir, "ModPlatformServer", ".modplatform");
            if (Directory.Exists(stable) && Directory.Exists(nested)) return true;
            var control = ControlDirectory(modsDir);
            if (File.Exists(Path.Combine(control, PendingFile)) || File.Exists(Path.Combine(control, JournalFile))
                || File.Exists(Path.Combine(control, "transaction.json"))) return true;
            var legacy = Path.Combine(control, "pending");
            if (!Directory.Exists(legacy)) return false;
            try
            {
                var state = ReadState(Path.Combine(control, "state.json"));
                // A completed transaction supersedes loose legacy staging, even
                // if a lock prevented archiving it after state publication.
                return string.IsNullOrEmpty(state.TransactionId)
                    && state.ManagedRoots.Keys.Any(root => Directory.Exists(Path.Combine(legacy, root)));
            }
            catch (Exception) { return true; } // Online sync reports the invalid state; admission stays closed.
        }

        sealed class Swap
        {
            public string Root;
            public string Slot;
            public string ModId;
            public bool HadTarget;
            public bool Install;

            public string In(string directory) => Slot == null ? Path.Combine(directory, Root) : Path.Combine(directory, Root, Slot);
        }

        sealed class InstallPlan
        {
            public string Id = Guid.NewGuid().ToString("N");
            public List<Swap> Items = new List<Swap>();
            public string Stage(string control) => Path.Combine(control, "stage-" + Id);
            public string Backup(string control) => Path.Combine(control, "backups", Id);
        }

        static bool ValidName(string name)
        {
            return !string.IsNullOrWhiteSpace(name) && name == name.Trim() && !name.EndsWith(".", StringComparison.Ordinal)
                && SafeRoot.IsMatch(name) && !Regex.IsMatch(name, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        }

        static void RejectLink(string path)
        {
            try
            {
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("Refusing linked installation path: " + path);
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }

        static void CheckTarget(string modsDir, string root, string id, PackSyncState state)
        {
            var official = AllowsOfficialPlugin(id, root);
            if (!ValidName(root) || (IsProtected(root) && !official))
                throw new InvalidDataException("Protected or unsafe Mod root: " + root);
            var target = Path.Combine(modsDir, root);
            RejectLink(target);
            if (File.Exists(target)) throw new InvalidDataException("Mod path is a file: " + root);
            if (!Directory.Exists(target) || state.ManagedRoots.ContainsKey(root)) return;
            // Bootstrap bundles predate state.json. Never adopt an arbitrary
            // directory just because its name matches an official plugin.
            if (official && HasPluginFiles(target, root)) return;
            throw new InvalidOperationException("Refusing to replace unmanaged Mod directory: " + root);
        }

        static bool HasPluginFiles(string directory, string root)
        {
            return File.Exists(Path.Combine(directory, "ModInfo.xml"))
                && File.Exists(Path.Combine(directory, root == "ModPlatformClient" ? "ModPlatform.Client.dll" : "ModPlatform.Server.dll"));
        }

        static string PrepareControl(string modsDir)
        {
            // The journal, backups, cache and lock must not be children of a
            // directory being renamed during a server plugin self-update.
            var control = Path.Combine(modsDir, ".modplatform");
            var server = Path.Combine(modsDir, "ModPlatformServer");
            var nested = Path.Combine(server, ".modplatform");
            RejectLink(server);
            RejectLink(control);
            RejectLink(nested);
            if (Directory.Exists(nested))
            {
                if (!HasPluginFiles(server, "ModPlatformServer"))
                    throw new InvalidOperationException("Refusing to migrate an unrecognized server directory.");
                if (Directory.Exists(control))
                    throw new InvalidOperationException("Both legacy and current .modplatform directories exist. Reconcile them before syncing.");
                Directory.Move(nested, control);
            }
            Directory.CreateDirectory(control);
            foreach (var child in new[] { "backups", "pending", "state.json", "trusted-key.json", VerifiedManifest.PinFile, JournalFile, PendingFile, "plugin.lock" })
                RejectLink(Path.Combine(control, child));
            return control;
        }

        static FileStream AcquireLock(string control)
        {
            if (File.Exists(Path.Combine(control, "transaction.json")))
                throw new IOException("External updater transaction is still active; finish it before syncing.");
            return new FileStream(Path.Combine(control, "plugin.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }

        static string StateHash(string file) => File.Exists(file) ? Sha256File(file) : "absent";

        internal static void WriteAtomic(string file, string text)
        {
            var temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllText(temp, text, new UTF8Encoding(false));
                if (File.Exists(file)) File.Replace(temp, file, null);
                else File.Move(temp, file);
            }
            finally
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
        }

        static void SavePending(string control, PackManifest manifest, string side, string stateHash)
        {
            var pending = new JObject
            {
                ["manifest"] = VerifiedManifest.Parse(manifest.Proof.Json),
                ["side"] = NormalizeSide(side),
                ["stateHash"] = stateHash
            };
            WriteAtomic(Path.Combine(control, PendingFile), pending.ToString(Formatting.None));
        }

        public static void ApplyPending(string modsDir) => ApplyPending(modsDir, null);

        public static void ApplyPending(string modsDir, string expectedSide)
        {
            if (string.IsNullOrEmpty(modsDir)) return;
            var control = ControlDirectory(modsDir);
            var pending = Path.Combine(control, PendingFile);
            if (!File.Exists(pending) && !File.Exists(Path.Combine(control, JournalFile))) return;
            try
            {
                control = PrepareControl(modsDir);
                using (AcquireLock(control))
                {
                    Recover(modsDir, control);
                    pending = Path.Combine(control, PendingFile);
                    if (!File.Exists(pending)) return;
                    var record = VerifiedManifest.Parse(File.ReadAllText(pending));
                    if ((string)record["stateHash"] != StateHash(Path.Combine(control, "state.json"))) return;
                    var side = (string)record["side"];
                    if (side == null || side != NormalizeSide(side) || (expectedSide != null && side != expectedSide)) return;
                    // Never execute loose files from legacy pending/ directories.
                    // Recheck the signed plan and re-extract verified cached ZIPs
                    // offline, including the latest live config on every retry.
                    var document = record["manifest"] as JObject;
                    var pin = VerifiedManifest.Parse(File.ReadAllText(Path.Combine(control, VerifiedManifest.PinFile)));
                    var manifest = VerifiedManifest.Verify(document, (string)document?["packId"], pin);
                    manifest.Proof.CheckPin(control);
                    var result = InstallAsync(modsDir, control, null, manifest, CancellationToken.None, null, side)
                        .GetAwaiter().GetResult();
                    if (!result.Pending)
                    {
                        if (result.RequiresRestart)
                            lock (BootUpdates) BootUpdates.Add(Path.GetFullPath(modsDir));
                        File.Delete(pending);
                    }
                }
            }
            catch (Exception error)
            {
                // A missing, expired or locked cache must not break plugin startup.
                // Online sync retries recovery before touching any live files.
                System.Diagnostics.Trace.TraceWarning("ModPlatform pending sync deferred: " + error.Message);
            }
        }

        static void PreserveConfig(Swap item, string backup, string staged)
        {
            if (!AllowsOfficialPlugin(item.ModId, item.Root)) return;
            var files = item.Root == "ModPlatformServer"
                ? new[] { "server.config.json", "current-assignment.json" }
                : new[] { "client.config.json" };
            foreach (var file in files)
            {
                var source = Path.Combine(backup, file);
                RejectLink(source);
                if (File.Exists(source)) File.Copy(source, Path.Combine(staged, file), true);
            }
        }

        static bool Commit(string modsDir, string control, InstallPlan plan, PackSyncState previous, PackSyncState next)
        {
            var journal = Path.Combine(control, JournalFile);
            var stateFile = Path.Combine(control, "state.json");
            var stage = plan.Stage(control);
            if (plan.Items.Count != 0)
            {
                Directory.CreateDirectory(plan.Backup(control));
                WriteAtomic(journal, JsonConvert.SerializeObject(plan));
            }
            bool moving = false;
            try
            {
                foreach (var item in plan.Items)
                {
                    CheckTarget(modsDir, item.Root, item.ModId, previous);
                    var target = item.In(modsDir);
                    var backup = item.In(plan.Backup(control));
                    var staged = item.In(stage);
                    RejectLink(target);
                    if (File.Exists(target)) throw new InvalidDataException("Install target is a file: " + target);
                    if (item.HadTarget != Directory.Exists(target))
                        throw new InvalidOperationException("Target changed during installation: " + item.Root);
                    if (item.HadTarget)
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(backup));
                        moving = true;
                        Directory.Move(target, backup);
                        moving = false;
                        if (item.Install && item.Slot == null) PreserveConfig(item, backup, staged);
                    }
                    if (item.Install)
                    {
                        moving = true;
                        Directory.Move(staged, target);
                        moving = false;
                    }
                }
                // This single atomic rename is the commit point for every root.
                WriteAtomic(stateFile, JsonConvert.SerializeObject(next));
            }
            catch (Exception error)
            {
                Recover(modsDir, control);
                if (moving && (error is IOException || error is UnauthorizedAccessException)) return false;
                throw;
            }
            // A housekeeping failure cannot undo a published state.
            try
            {
                if (plan.Items.Count != 0) File.Delete(journal);
                foreach (var item in plan.Items)
                {
                    var legacy = Path.Combine(control, "pending", item.Root);
                    if (Directory.Exists(legacy))
                        Directory.Move(legacy, Path.Combine(control, "backups", "legacy-" + Guid.NewGuid().ToString("N")));
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            return true;
        }

        static void Recover(string modsDir, string control)
        {
            var file = Path.Combine(control, JournalFile);
            if (!File.Exists(file)) return;
            var plan = JsonConvert.DeserializeObject<InstallPlan>(File.ReadAllText(file));
            if (plan == null || !Guid.TryParseExact(plan.Id, "N", out _) || plan.Items == null || plan.Items.Count == 0)
                throw new InvalidDataException("Invalid plugin recovery journal.");
            var state = ReadState(Path.Combine(control, "state.json"));
            if (state.TransactionId != plan.Id)
            {
                var stage = plan.Stage(control);
                RejectLink(stage);
                RejectLink(plan.Backup(control));
                if (!Directory.Exists(stage)) throw new IOException("Missing recovery stage; backups retained.");
                foreach (var item in plan.Items.AsEnumerable().Reverse())
                {
                    if (!ValidName(item.Root) || (item.Slot != null && !ValidName(item.Slot))
                        || (IsProtected(item.Root) && !AllowsOfficialPlugin(item.ModId, item.Root)))
                        throw new InvalidDataException("Unsafe recovery root.");
                    var target = item.In(modsDir);
                    var staged = item.In(stage);
                    var backup = item.In(plan.Backup(control));
                    RejectLink(Path.Combine(modsDir, item.Root));
                    RejectLink(Path.Combine(stage, item.Root));
                    RejectLink(Path.Combine(plan.Backup(control), item.Root));
                    RejectLink(target);
                    RejectLink(backup);
                    // A failed rename leaves its source in place. Only move a
                    // new tree back when the stage was actually consumed.
                    if (item.HadTarget && !Directory.Exists(backup)) continue;
                    if (item.Install && !Directory.Exists(staged) && Directory.Exists(target))
                        Directory.Move(target, staged);
                    if (item.HadTarget) Directory.Move(backup, target);
                }
            }
            File.Delete(file);
        }
    }
}
