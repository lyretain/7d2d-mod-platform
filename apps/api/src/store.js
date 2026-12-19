import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { migrateSlotContents } from './catalog.js';
import { normalizeFingerprints } from './compatibility.js';

export const EMPTY = {
  schemaVersion: 3,
  mods: {},
  packs: {},
  releases: {},
  servers: {},
  users: {},
  invites: {},
  sessions: {},
  diagnostics: [],
  fingerprints: {},
  settings: { distributionPaused: false, distributionPausedAt: null, distributionPausedBy: null, distributionPausedReason: null },
  audit: [],
  reviews: {},
  bannedHashes: {},
  rateLimits: {},
  signingKeys: {},
  passwordResets: {},
  webhooks: [],
  maintenance: { enabled: false, message: null },
  stats: { downloads: 0, bytes: 0, artifacts: {}, gameVersions: {} },
  confirmations: {},
  handshakes: {},
  launcher: { channels: {} },
  contents: {}
};

export function hydrateState(value) {
  const loaded = typeof value === 'string' ? JSON.parse(value) : value;
  const defaults = structuredClone(EMPTY);
  const state = {
    ...defaults,
    ...loaded,
    settings: { ...defaults.settings, ...loaded.settings },
    audit: Array.isArray(loaded.audit) ? loaded.audit : [],
    reviews: loaded.reviews || {},
    bannedHashes: loaded.bannedHashes || {},
    rateLimits: loaded.rateLimits || {},
    signingKeys: loaded.signingKeys || {},
    passwordResets: loaded.passwordResets || {},
    webhooks: Array.isArray(loaded.webhooks) ? loaded.webhooks : [],
    maintenance: { ...defaults.maintenance, ...loaded.maintenance },
    stats: { ...defaults.stats, ...loaded.stats },
    confirmations: loaded.confirmations || {},
    handshakes: loaded.handshakes || {},
    launcher: { channels: {}, ...loaded.launcher },
    contents: loaded.contents || {},
    fingerprints: loaded.fingerprints || {},
    schemaVersion: 3
  };
  migrateSlotContents(state);
  normalizeFingerprints(state.fingerprints);
  return state;
}

export class JsonStore {
  constructor(file) {
    this.file = file;
    this.data = structuredClone(EMPTY);
    this.queue = Promise.resolve();
  }

  async init() {
    await mkdir(path.dirname(this.file), { recursive: true });
    try {
      this.data = hydrateState(await readFile(this.file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await this.persist();
    }
  }

  snapshot() {
    return structuredClone(this.data);
  }

  async mutate(fn) {
    const operation = this.queue.then(async () => {
      const draft = structuredClone(this.data);
      const result = await fn(draft);
      await this.persist(draft);
      this.data = draft;
      return result;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  async persist(data = this.data) {
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(data, null, 2));
      await rename(temporary, this.file);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }
}
