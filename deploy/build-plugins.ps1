param(
  [Parameter(Mandatory=$true)][string]$GameManagedDir,
  [string]$Configuration = "Release",
  [string]$SteamBuildId = "",
  [string]$ClientGameVersion = "",
  [string]$ServerGameVersion = "",
  [string]$OutDir = "",
  [string]$CscPath = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$projectVersions = Get-Content -LiteralPath (Join-Path $root "project-versions.json") -Raw | ConvertFrom-Json
$pluginVersion = [string]$projectVersions.pluginVersion
$protocolVersion = [int]$projectVersions.protocolVersion
if (-not $ClientGameVersion) { $ClientGameVersion = [string]$projectVersions.clientGameVersion }
if (-not $ServerGameVersion) { $ServerGameVersion = [string]$projectVersions.serverGameVersion }
if (-not $SteamBuildId) { $SteamBuildId = [string]$projectVersions.steamBuildId }
$GameManagedDir = (Resolve-Path -LiteralPath $GameManagedDir).Path
foreach ($dll in @("Assembly-CSharp.dll", "LogLibrary.dll", "UnityEngine.CoreModule.dll")) {
  if (!(Test-Path -LiteralPath (Join-Path $GameManagedDir $dll) -PathType Leaf)) { throw "Missing game reference: $GameManagedDir\$dll" }
}
$hasGameJson = Test-Path -LiteralPath (Join-Path $GameManagedDir "Newtonsoft.Json.dll") -PathType Leaf
$output = if ($OutDir) { [IO.Path]::GetFullPath($OutDir) } else { Join-Path $root "artifacts\plugins" }
$serverOutput = Join-Path $output "ModPlatformServer"
$clientOutput = Join-Path $output "ModPlatformClient"

if (-not $SteamBuildId) {
  $manifest = Join-Path (Split-Path (Split-Path $GameManagedDir -Parent) -Parent) "..\..\appmanifest_251570.acf"
  $acfCandidates = @(
    (Join-Path (Split-Path (Split-Path (Split-Path $GameManagedDir -Parent) -Parent) -Parent) "appmanifest_251570.acf"),
    "G:\SteamLibrary\steamapps\appmanifest_251570.acf"
  )
  foreach ($acf in $acfCandidates) {
    if (Test-Path -LiteralPath $acf) {
      $text = Get-Content -LiteralPath $acf -Raw
      $match = [regex]::Match($text, '"buildid"\s+"(\d+)"')
      if ($match.Success) { $SteamBuildId = $match.Groups[1].Value; break }
    }
  }
}
if (-not $SteamBuildId) { throw "SteamBuildId is not configured in project-versions.json or the command line." }

# The tracked source may have local edits. Refuse inconsistent packages without
# ever regenerating it, including when CLI overrides were supplied.
$identity = Get-Content -LiteralPath (Join-Path $root "plugins\shared\PluginIdentity.cs") -Raw
$expected = @{
  PluginVersion = "`"$pluginVersion`""
  ProtocolVersion = "$protocolVersion"
  TargetClientGameVersion = "`"$ClientGameVersion`""
  TargetServerGameVersion = "`"$ServerGameVersion`""
  TargetSteamBuild = "`"$SteamBuildId`""
}
foreach ($key in $expected.Keys) {
  $value = [regex]::Escape($expected[$key])
  if ($identity -cnotmatch "(?m)^\s*public\s+const\s+(?:int|string)\s+$key\s*=\s*$value\s*;") {
    throw "PluginIdentity.cs disagrees with project-versions.json or CLI overrides: $key. Update the declarations explicitly."
  }
}

# Bump pluginVersion in project-versions.json and plugins/*/ModInfo.xml to trigger the Windows CI publish on main.
$commonVersionInfo = @{
  pluginVersion = $pluginVersion
  protocolVersion = $protocolVersion
  targetSteamBuild = $SteamBuildId
  compiledAt = [DateTime]::UtcNow.ToString("o")
}
$clientVersionInfo = $commonVersionInfo.Clone()
$clientVersionInfo["targetSide"] = "client"
$clientVersionInfo["targetGameVersion"] = $ClientGameVersion
$serverVersionInfo = $commonVersionInfo.Clone()
$serverVersionInfo["targetSide"] = "server"
$serverVersionInfo["targetGameVersion"] = $ServerGameVersion

$build = Join-Path ([IO.Path]::GetTempPath()) ("modplatform-build-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $build | Out-Null
try {
  if (!$CscPath -and (Get-Command dotnet -ErrorAction SilentlyContinue) -and (dotnet --list-sdks | Where-Object { $_ -match '^(\d+)\.' -and [int]$Matches[1] -ge 8 })) {
    if (!$hasGameJson) { Write-Host "Using NuGet Newtonsoft.Json for compilation only; the game supplies it at runtime." }
    foreach ($side in @("Server", "Client")) {
      dotnet build "$root\plugins\$($side.ToLowerInvariant())\ModPlatform.$side.csproj" -c $Configuration --artifacts-path $build "-p:GameManagedDir=$GameManagedDir"
      if ($LASTEXITCODE -ne 0) { throw "$side plugin compilation failed." }
    }
    function BuiltDll($project) {
      $files = @(Get-ChildItem -LiteralPath "$build\bin\$project" -Recurse -File -Filter "$project.dll")
      if ($files.Count -ne 1) { throw "Expected one freshly built $project.dll in $build" }
      return $files[0].FullName
    }
    $sharedDll = BuiltDll "ModPlatform.Shared"
    $serverDll = BuiltDll "ModPlatform.Server"
    $clientDll = BuiltDll "ModPlatform.Client"
    $cryptoDll = Join-Path (Split-Path $sharedDll) "BouncyCastle.Cryptography.dll"
    $license = Join-Path (Split-Path $sharedDll) "BouncyCastle.Cryptography.LICENSE.md"
  } else {
    # Requires modern Roslyn, the complete game Managed folder, and a restored package.
    # Framework v4's inbox C# compiler cannot compile this project's language features.
    if (!$hasGameJson) { throw "Roslyn requires the full game Managed directory including Newtonsoft.Json.dll. Use .NET SDK 8+ for minimal references." }
    if (!$CscPath) { $CscPath = (Get-Command csc.exe -ErrorAction SilentlyContinue).Source }
    if (!$CscPath -or !(Test-Path -LiteralPath $CscPath)) { throw "Install .NET SDK 8+ or specify -CscPath pointing to Roslyn." }
    $nuget = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { Join-Path $HOME ".nuget\packages" }
    [xml]$project = Get-Content -LiteralPath "$root\plugins\shared\ModPlatform.Shared.csproj" -Raw
    $version = ($project.Project.ItemGroup.PackageReference | Where-Object Include -eq "BouncyCastle.Cryptography").Version
    $package = Join-Path $nuget "bouncycastle.cryptography\$version"
    $cryptoDll = Join-Path $package "lib\netstandard2.0\BouncyCastle.Cryptography.dll"
    $license = Join-Path $package "LICENSE.md"
    if (!(Test-Path -LiteralPath $cryptoDll)) { throw "Restore BouncyCastle.Cryptography $version into $nuget before using Roslyn." }
    $sharedDll = "$build\ModPlatform.Shared.dll"
    $serverDll = "$build\ModPlatform.Server.dll"
    $clientDll = "$build\ModPlatform.Client.dll"
    function Invoke-Roslyn {
      if ($CscPath -like "*.dll") { dotnet exec $CscPath @args }
      else { & $CscPath @args }
      if ($LASTEXITCODE -ne 0) { throw "Roslyn plugin compilation failed." }
    }
    $common = @('/nologo','/noconfig','/target:library','/nostdlib+',"/reference:$cryptoDll")
    foreach ($dll in @("mscorlib","netstandard","System","System.Core","System.Runtime.Serialization","System.Xml","System.Net.Http","System.IO.Compression","System.IO.Compression.FileSystem","Newtonsoft.Json")) {
      $common += "/reference:$GameManagedDir\$dll.dll"
    }
    $sharedSources = @(Get-ChildItem -LiteralPath "$root\plugins\shared" -File -Filter "*.cs" | ForEach-Object FullName)
    Invoke-Roslyn @common "/out:$sharedDll" @sharedSources
    $gameReferences = @("/reference:$GameManagedDir\Assembly-CSharp.dll","/reference:$GameManagedDir\LogLibrary.dll","/reference:$GameManagedDir\UnityEngine.CoreModule.dll","/reference:$sharedDll")
    Invoke-Roslyn @common @gameReferences "/out:$serverDll" "$root\plugins\server\ServerPlugin.cs"
    Invoke-Roslyn @common @gameReferences "/out:$clientDll" "$root\plugins\client\ClientPlugin.cs" "$root\plugins\client\XUiC_ModPlatformOptions.cs" "$root\plugins\client\XUiC_ModPlatformSync.cs"
  }
  foreach ($file in @($sharedDll,$serverDll,$clientDll,$cryptoDll,$license)) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing plugin dependency or license: $file" }
  }
  foreach ($dest in @($serverOutput,$clientOutput)) {
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item -LiteralPath $sharedDll,$cryptoDll -Destination $dest -Force
    Copy-Item -LiteralPath $license -Destination (Join-Path $dest "BouncyCastle.Cryptography.LICENSE.md") -Force
  }
  Copy-Item -LiteralPath $serverDll -Destination $serverOutput -Force
  Copy-Item -LiteralPath $clientDll -Destination $clientOutput -Force
} finally {
  Remove-Item -LiteralPath $build -Recurse -Force
}

Copy-Item "$root\plugins\server\ModInfo.xml" -Destination $serverOutput -Force
Copy-Item "$root\plugins\server\server.config.example.json" -Destination "$serverOutput\server.config.json" -Force
Copy-Item "$root\plugins\client\ModInfo.xml" -Destination $clientOutput -Force
Copy-Item "$root\plugins\client\client.config.example.json" -Destination "$clientOutput\client.config.json" -Force
if (Test-Path -LiteralPath (Join-Path $clientOutput "Config")) { Remove-Item -LiteralPath (Join-Path $clientOutput "Config") -Recurse -Force }
Copy-Item "$root\plugins\client\Config" -Destination (Join-Path $clientOutput "Config") -Recurse -Force
Set-Content -LiteralPath (Join-Path $serverOutput "plugin-version.json") -Value ($serverVersionInfo | ConvertTo-Json) -Encoding UTF8
Set-Content -LiteralPath (Join-Path $clientOutput "plugin-version.json") -Value ($clientVersionInfo | ConvertTo-Json) -Encoding UTF8
Write-Host "Plugin packages built in $output for Steam Build $SteamBuildId / client $ClientGameVersion / server $ServerGameVersion"
