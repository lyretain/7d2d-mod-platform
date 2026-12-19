param(
  [string]$OutputDir = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputDir) { $OutputDir = Join-Path $root "artifacts\launcher" }
$OutputDir = (New-Item -ItemType Directory -Force -Path $OutputDir).FullName
$version = (Get-Content -LiteralPath (Join-Path $root "package.json") -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "Missing or invalid package.json version." }

# Keep the runtime dependency closure explicit. Never archive the output directory
# recursively: a previous build may have left web, test or local state files there.
$sources = @(
  "package.json",
  "apps/launcher/src/cli.js", "apps/launcher/src/discover.js", "apps/launcher/src/layout.js",
  "apps/launcher/src/self-update.js", "apps/launcher/src/version.js",
  "apps/updater/src/installer.js", "apps/updater/src/overlay.js",
  "apps/updater/src/verify.js", "apps/updater/src/zip.js",
  "apps/api/src/protocol.js", "apps/api/src/game-version.js", "apps/api/src/util.js"
)
foreach ($name in $sources) {
  $dest = Join-Path $OutputDir $name
  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
  Copy-Item -LiteralPath (Join-Path $root $name) -Destination $dest -Force
}
$node = (Get-Command node -ErrorAction Stop).Source
Copy-Item $node -Destination (Join-Path $OutputDir "node.exe") -Force
$files = $sources + @("node.exe", "ModPlatformLauncher.cmd", "launcher-version.json")

@'
@echo off
setlocal
cd /d "%~dp0"
"%~dp0node.exe" "apps\launcher\src\cli.js" %*
'@ | Set-Content -LiteralPath (Join-Path $OutputDir "ModPlatformLauncher.cmd") -Encoding ASCII

$stub = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
class Launcher {
  // .NET Framework lacks ArgumentList. Escape quotes and trailing backslashes
  // according to the Windows C runtime command-line rules, including empty args.
  static string Quote(string value) {
    var result = new StringBuilder("\"");
    int slashes = 0;
    foreach (char c in value) {
      if (c == '\\') { slashes++; continue; }
      result.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c);
      slashes = 0;
    }
    return result.Append('\\', slashes * 2).Append('"').ToString();
  }

  static int Main(string[] args) {
    var root = AppDomain.CurrentDomain.BaseDirectory;
    var node = Path.Combine(root, "node.exe");
    var script = Path.Combine(root, "apps", "launcher", "src", "cli.js");
    var start = new ProcessStartInfo(node, Quote(script) + " " + string.Join(" ", Array.ConvertAll(args, Quote)));
    start.UseShellExecute = false;
    start.WorkingDirectory = root;
    using (var process = Process.Start(start)) {
      process.WaitForExit();
      return process.ExitCode;
    }
  }
}
'@
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (Test-Path -LiteralPath $csc) {
  $exe = Join-Path $OutputDir "ModPlatformLauncher.exe"
  $stubFile = Join-Path $OutputDir "LauncherStub.cs"
  try {
    Set-Content -LiteralPath $stubFile -Value $stub -Encoding ASCII
    & $csc /nologo /target:exe "/out:$exe" $stubFile
    if ($LASTEXITCODE -ne 0) { throw "Launcher stub compilation failed." }
    $files += "ModPlatformLauncher.exe"
  } finally {
    Remove-Item -LiteralPath $stubFile -Force
  }
}
$metadata = @{ version = $version; builtAt = (Get-Date).ToUniversalTime().ToString("o") } | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $OutputDir "launcher-version.json"), $metadata)

$zip = Join-Path (Split-Path $OutputDir) "ModPlatformLauncher-$version-win32.zip"
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($zip, 'Create')
try {
  foreach ($name in $files) {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $OutputDir $name), $name) | Out-Null
  }
} finally {
  $archive.Dispose()
}
# Windows PowerShell launched under pwsh may not load the Get-FileHash module.
$sha = [System.Security.Cryptography.SHA256]::Create()
try {
  $stream = [IO.File]::OpenRead($zip)
  try {
    $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
  } finally {
    $stream.Dispose()
  }
} finally {
  $sha.Dispose()
}
Write-Host "Portable launcher folder: $OutputDir"
Write-Host "Signed-update ZIP: $zip"
Write-Host "SHA-256: $hash"
Write-Host "Publish with POST /api/v1/admin/launcher after uploading this ZIP as an artifact."
Write-Host "This folder includes node.exe so players do not need a global Node.js install."
