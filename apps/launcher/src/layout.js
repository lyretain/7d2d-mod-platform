const REQUIRED_SCRIPT = 'apps/launcher/src/cli.js';
const MARKERS = new Set(['ModPlatformLauncher.cmd', 'ModPlatformLauncher.exe', 'package.json']);

export function validateLauncherVersion(packageJson, buildJson, expected) {
  const version = (raw) => JSON.parse(String(raw).replace(/^\uFEFF/, '')).version;
  if (!packageJson || version(packageJson) !== expected || (buildJson != null && version(buildJson) !== expected)) {
    throw Object.assign(new Error(`Launcher ZIP version must match ${expected}`), { code: 'VALIDATION' });
  }
}

export function validateLauncherEntries(entries) {
  const names = (entries || []).map((entry) => String(entry.name || entry).replaceAll('\\', '/'));
  if (!names.includes(REQUIRED_SCRIPT)) throw Object.assign(new Error('Launcher ZIP must include apps/launcher/src/cli.js'), { code: 'VALIDATION' });
  if (!names.some((name) => MARKERS.has(name))) throw Object.assign(new Error('Launcher ZIP must include ModPlatformLauncher.cmd, ModPlatformLauncher.exe, or package.json'), { code: 'VALIDATION' });
  return true;
}
