// Loopback only. Use the production Node signing and ZIP formats, never a test
// bypass in the installer. The caller supplies a newly allocated temp directory.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { SigningService } from '../../apps/api/src/signing.js';
import { buildStoredZip } from '../../apps/updater/src/zip.js';

const signing = new SigningService({ dataDir: process.argv[2] });
await signing.init();
const files = new Map();
function artifact(contents) {
  const zip = buildStoredZip(contents);
  const sha256 = createHash('sha256').update(zip).digest('hex');
  files.set(sha256, zip);
  return { sha256, size: zip.length };
}
const base = {
  id: 'alpha', version: '1', required: true, installRoots: ['Alpha'],
  ...artifact({ 'Alpha/base.txt': 'original', 'Alpha/Slot/default.txt': 'default' })
};
const overlay = {
  id: 'extra', name: '附加内容\u2028\\u2028', path: 'Slot',
  ...artifact({ 'item.txt': 'extra' })
};
const other = { ...overlay, id: 'other', ...artifact({ 'item.txt': 'other' }) };
const beta = { id: 'beta', installRoots: ['Beta'], ...artifact({ 'Beta/base.txt': 'original' }) };
const plugin = side => {
  const suffix = side === 'client' ? 'Client' : 'Server';
  const root = `ModPlatform${suffix}`;
  return {
    id: `mod-platform-${side}`, installSide: side, installRoots: [root], containsDll: true,
    ...artifact({ [`${root}/ModPlatform.${suffix}.dll`]: 'new', [`${root}/ModInfo.xml`]: 'info', [`${root}/${side}.config.json`]: 'default' })
  };
};
const cases = {
  initial: [base, beta],
  update: [{ ...base, ...artifact({ 'Alpha/base.txt': 'updated' }) }, { ...beta, ...artifact({ 'Beta/base.txt': 'updated' }) }],
  overlay: [{ ...base, overlays: [overlay, other] }],
  reverse: [{ ...base, overlays: [other, overlay] }],
  moved: [{ ...base, overlays: [{ ...other, path: 'NewSlot' }, { ...overlay, path: 'NewSlot' }] }],
  invalid: [{ ...base, overlays: [{ ...overlay, sha256: '../unsafe' }] }],
  corrupt: [{ ...base, overlays: [{ ...overlay, ...artifact({ '../outside': 'ignored' }) }] }],
  removed: [base],
  self: [plugin('client'), plugin('server')]
};
const server = createServer(async (req, res) => {
  const json = data => res.end(JSON.stringify(data));
  if (req.url.endsWith('/public-key')) return json(signing.publicJwk());
  const artifactId = req.url.split('/').pop();
  if (files.has(artifactId)) return res.end(files.get(artifactId));
  const assignment = req.url.endsWith('/assignment');
  const packId = assignment ? 'overlay' : req.url.split('/').at(-2);
  const manifest = await signing.signObject({
    schemaVersion: 1, packId, packVersion: packId === 'initial' ? 1 : 2,
    gameVersion: '3.2.0', issuedAt: new Date().toISOString(), mods: cases[packId] || [base],
    ...(packId === 'expired' ? { expiresAt: new Date(Date.now() - 1000).toISOString() } : {})
  });
  if (packId === 'tampered') manifest.mods = [];
  if (assignment) return json({ serverId: 'test', packId, manifest });
  return json(manifest);
});
server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}`));
process.stdin.resume();
process.stdin.on('end', () => server.close());
