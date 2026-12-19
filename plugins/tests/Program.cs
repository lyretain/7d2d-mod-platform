// From the repository root: dotnet run --project plugins/tests/PackSync.Tests.csproj
using System.Diagnostics;
using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;
using ModPlatform.Shared;

static void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
    Console.WriteLine("PASS " + message);
}

static async Task Rejected<T>(Func<Task> action, string message) where T : Exception
{
    try { await action(); }
    catch (T) { Check(true, message); return; }
    throw new Exception("Expected rejection: " + message);
}

static string[] References(string file)
{
    using var pe = new PEReader(File.OpenRead(file));
    var metadata = pe.GetMetadataReader();
    return metadata.AssemblyReferences.Select(handle => metadata.GetString(metadata.GetAssemblyReference(handle).Name)).ToArray();
}

static void CheckPackages(string packageDir)
{
    static string Hash(string file) => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file)));
    var shared = Hash(typeof(PackSync).Assembly.Location);
    var crypto = Hash(Assembly.Load("BouncyCastle.Cryptography").Location);
    foreach (var side in new[] { "Server", "Client" })
    {
        var dir = Path.Combine(packageDir, "ModPlatform" + side);
        var main = Path.Combine(dir, $"ModPlatform.{side}.dll");
        var plugin = Path.Combine(dir, "ModPlatform.Shared.dll");
        var dependencies = References(plugin);
        Check(References(main).Contains("ModPlatform.Shared") && dependencies.Contains("Newtonsoft.Json")
            && dependencies.Contains("BouncyCastle.Cryptography") && !File.Exists(Path.Combine(dir, "Newtonsoft.Json.dll")),
            side + " uses the game JSON library and packaged verification dependency");
        Check(Hash(plugin) == shared && Hash(Path.Combine(dir, "BouncyCastle.Cryptography.dll")) == crypto
            && File.ReadAllText(Path.Combine(dir, "BouncyCastle.Cryptography.LICENSE.md")).Contains("MIT License"),
            side + " matches the actual test assemblies and includes the MIT notice");
    }
}

[DllImport("kernel32.dll", EntryPoint = "CreateFileW", CharSet = CharSet.Unicode, SetLastError = true)]
static extern SafeFileHandle OpenDirectory(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);

var packages = Assembly.GetExecutingAssembly().GetCustomAttributes<AssemblyMetadataAttribute>().SingleOrDefault(a => a.Key == "PluginPackageDir");
if (packages != null) CheckPackages(packages.Value);

var readiness = new ServerSyncReadiness(false, false);
var deferred = new PackSyncResult { Pending = true, RequiresRestart = true };
Check(!readiness.Observe(deferred, true) && !readiness.Observe(deferred, true) && readiness.Blocked,
    "repeated deferred polls keep admission closed without auto-exit");
Check(!readiness.Observe(new PackSyncResult { Changed = true }, true) && !readiness.Blocked,
    "completed content update clears the pending block");
Check(readiness.Observe(new PackSyncResult { Changed = true, RequiresRestart = true }, true)
    && !readiness.Observe(new PackSyncResult(), true) && readiness.Blocked,
    "committed DLL requests one exit and cannot reopen in the same process");
Check(!new ServerSyncReadiness(false, false).Observe(new PackSyncResult(), true), "fresh process does not cycle on unchanged DLL");

var temp = Directory.CreateTempSubdirectory("modplatform-pack-");
using var node = Process.Start(new ProcessStartInfo("node")
{
    ArgumentList = { "plugins/tests/pack-fixture.mjs", temp.FullName },
    RedirectStandardOutput = true, RedirectStandardInput = true, UseShellExecute = false
});
try
{
    var url = await node.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(15));
    using var client = new PlatformClient(url);
    var mods = Path.Combine(temp.FullName, "Mods");
    string PathInMods(string name) => Path.Combine(mods, name);
    string Read(string name) => File.ReadAllText(PathInMods(name));
    void Put(string name, string value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(PathInMods(name)));
        File.WriteAllText(PathInMods(name), value);
    }
    Task<PackManifest> Fetch(string id) => client.GetLatestPackAsync(id, default);
    async Task<PackSyncResult> Sync(string id, string side = "client") =>
        await PackSync.SyncAsync(mods, url, await Fetch(id), default, null, side);

    await Rejected<InvalidDataException>(() => Fetch("expired"), "expired signed manifest");
    await Rejected<InvalidDataException>(() => Fetch("tampered"), "tampered signed manifest");
    await Rejected<InvalidOperationException>(() => PackSync.SyncAsync(mods, url, new PackManifest(), default), "unverified DTO");
    var assignment = await client.GetAssignmentAsync("test", "fixture", default);
    Check(PlatformClient.Serialize(assignment).Contains("\"required\":true"), "assignment retains signed extension fields");

    Put("Beta/player.txt", "mine");
    await Rejected<InvalidOperationException>(() => Sync("initial"), "unmanaged directory rejected before first swap");
    Check(Read("Beta/player.txt") == "mine" && !Directory.Exists(PathInMods("Alpha")), "unmanaged data retained");
    Put(".modplatform/pending/Beta/unverified", "ignored");
    PackSync.ApplyPending(mods);
    Check(Read("Beta/player.txt") == "mine", "legacy pending directory cannot claim unowned data");
    Directory.Move(PathInMods("Beta"), PathInMods("PlayerBackup"));
    var initial = await Fetch("initial");
    initial.Mods.Clear();
    var result = await PackSync.SyncAsync(mods, url, initial, default);
    Check(result.Installed == 2 && LocalState.ReadPackState(mods).PackVersion == 1, "verified snapshot independent of DTO mutation");
    var state = Read(".modplatform/state.json");
    var pin = Read(".modplatform/plugin-trusted-key.json");
    Put(".modplatform/plugin-trusted-key.json", pin.Replace("\"publicKey\":\"", "\"publicKey\":\"x"));
    await Rejected<InvalidDataException>(() => Sync("update"), "changed pinned public key");
    Put(".modplatform/plugin-trusted-key.json", pin);

    if (OperatingSystem.IsWindows())
    {
        using (File.Open(PathInMods(".modplatform/state.json"), FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            await Rejected<IOException>(() => Sync("update"), "failed atomic state publication");
            Check(Read("Alpha/base.txt") == "original" && Read("Beta/base.txt") == "original"
                && Read(".modplatform/state.json") == state, "state publication failure rolls back both roots");
        }
        using (var locked = OpenDirectory(PathInMods("Beta"), 0x80000000, 3, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero))
        {
            Check(!locked.IsInvalid, "temporary Windows directory lock");
            var pending = await Sync("update");
            Check(pending.Pending && !pending.Changed && pending.RequiresRestart, "locked second root deferred");
            PackSync.ApplyPending(mods);
            Check(Read("Alpha/base.txt") == "original" && Read("Beta/base.txt") == "original"
                && Read(".modplatform/state.json") == state, "rollback retains all roots and previous state");
        }
        PackSync.ApplyPending(mods, "server");
        Check(PackSync.HasPending(mods) && LocalState.ReadPackState(mods).PackVersion == 1, "wrong side cannot apply deferred plan");
        PackSync.ApplyPending(mods, "client");
        Check(Read("Alpha/base.txt") == "updated" && Read("Beta/base.txt") == "updated"
            && LocalState.ReadPackState(mods).PackVersion == 2 && !File.Exists(PathInMods(".modplatform/plugin-pending.json")),
            "offline pending retry commits after unlock");
    }
    else await Sync("update");

    var id = Guid.NewGuid().ToString("N");
    Directory.CreateDirectory(PathInMods(".modplatform/stage-" + id));
    Directory.CreateDirectory(PathInMods(".modplatform/backups/" + id));
    Directory.Move(PathInMods("Alpha"), PathInMods(".modplatform/backups/" + id + "/Alpha"));
    Put("Alpha/base.txt", "incomplete");
    Put(".modplatform/plugin-transaction.json", JsonSerializer.Serialize(new
    {
        Id = id, Items = new[] { new { Root = "Alpha", ModId = "alpha", HadTarget = true, Install = true } }
    }));
    PackSync.ApplyPending(mods);
    Check(Read("Alpha/base.txt") == "updated", "interrupted swap recovered on startup");

    await Sync("overlay");
    Check(Read("Alpha/Slot/item.txt") == "other" && !Directory.Exists(PathInMods("Beta")), "ordered overlays and removal");
    Put("Alpha/player-settings.txt", "preserved");
    await Sync("reverse");
    Check(Read("Alpha/Slot/item.txt") == "extra", "overlay order change");
    await Sync("moved");
    Check(Read("Alpha/NewSlot/item.txt") == "extra" && Read("Alpha/Slot/default.txt") == "default", "overlay path change restores defaults");
    await Rejected<InvalidDataException>(() => Sync("invalid"), "invalid overlay hash");
    await Rejected<InvalidDataException>(() => Sync("corrupt"), "unsafe overlay ZIP");
    Check(Read("Alpha/NewSlot/item.txt") == "extra", "failed overlay left live files untouched");
    await Sync("removed");
    Check(!Directory.Exists(PathInMods("Alpha/NewSlot")) && Read("Alpha/Slot/default.txt") == "default", "slot removed");
    Check(Read("Alpha/player-settings.txt") == "preserved", "slot updates leave adjacent local files untouched");

    foreach (var side in new[] { "client", "server" })
    {
        mods = Path.Combine(temp.FullName, side, "Mods");
        var suffix = side == "client" ? "Client" : "Server";
        var root = "ModPlatform" + suffix;
        Put($"{root}/{side}.config.json", "custom");
        await Rejected<InvalidOperationException>(() => Sync("self", side), "official name alone cannot claim " + side);
        Put($"{root}/ModPlatform.{suffix}.dll", "old");
        Put($"{root}/ModInfo.xml", "info");
        if (side == "server")
        {
            Put($"{root}/current-assignment.json", "current");
            await Sync("initial", side);
            Directory.Move(PathInMods(".modplatform"), PathInMods($"{root}/.modplatform"));
            Check(LocalState.ReadPackState(mods).PackVersion == 1, "legacy nested state still readable");
            Put(".modplatform/marker", "other");
            await Rejected<InvalidOperationException>(() => Sync("self", side), "conflicting control directories fail closed");
            Check(PackSync.HasPending(mods) && Read(".modplatform/marker") == "other", "ambiguous recovery cannot reopen server");
            Directory.Move(PathInMods(".modplatform"), PathInMods("other-control"));
            if (OperatingSystem.IsWindows())
            {
                using (var locked = OpenDirectory(PathInMods(root), 0x80000000, 3, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero))
                {
                    var pending = await Sync("self", side);
                    Check(!locked.IsInvalid && pending.Pending && PackSync.HasPending(mods), "server bootstrap lock defers self-update");
                }
                Put($"{root}/server.config.json", "edited-after-lock");
                Directory.Move(PathInMods(".modplatform"), PathInMods($"{root}/.modplatform"));
                PackSync.ApplyPending(mods, side);
                Check(!PackSync.HasPending(mods) && PackSync.RequiresRestartAfterRecovery(mods)
                    && File.Exists(PathInMods(".modplatform/state.json")) && Read($"{root}/server.config.json") == "edited-after-lock",
                    "boot retry migrates pending plan and key, preserves latest config, and records DLL change");
                var recovered = new ServerSyncReadiness(false, PackSync.RequiresRestartAfterRecovery(mods));
                var unchanged = await Sync("self", side);
                Check(!unchanged.Changed && recovered.Observe(unchanged, true) && !recovered.Observe(unchanged, true)
                    && recovered.Blocked, "boot DLL replacement issues at most one restart");
            }
        }
        await Sync("self", side);
        var expectedConfig = side == "server" && OperatingSystem.IsWindows() ? "edited-after-lock" : "custom";
        Check(Read($"{root}/{side}.config.json") == expectedConfig && Read($"{root}/ModPlatform.{suffix}.dll") == "new"
            && (side != "server" || Read($"{root}/current-assignment.json") == "current")
            && LocalState.ReadPackState(mods).ManagedRoots.Count == 1, "preserve " + side + " bootstrap config and side filtering");
        Put($".modplatform/pending/{root}/obsolete.txt", "stale legacy data");
        Check(!PackSync.HasPending(mods) && !(await Sync("self", side)).RequiresRestart,
            side + " stale legacy staging cannot repeatedly restart a committed installation");
    }
}
finally
{
    node.StandardInput.Close();
    if (!node.WaitForExit(4000)) node.Kill();
    temp.Delete(true);
}
