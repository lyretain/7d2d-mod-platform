import { computed, shallowReactive, watch } from 'vue';
import { api } from '../api/client';
import { t } from '../i18n';
import { fail, ok } from '../lib/feedback';
import { session } from './session';

export type ContentItem = {
  id: string;
  modId: string;
  slotId: string;
  name?: string;
  description?: string;
  artifactSha?: string;
  size?: number;
  fileName?: string;
  uploadedBy?: string | null;
  createdAt?: string;
  approved?: boolean;
  r18?: boolean;
  redacted?: boolean;
  previewPath?: string | null;
  readmePath?: string | null;
  updatedAt?: string;
};

export type ModRow = {
  id: string;
  name?: string;
  latestVersion?: string;
  versionCount?: number;
  containsDll?: boolean;
  installSide?: 'both' | 'server' | 'client';
  description?: string;
  author?: string;
  artifactSize?: number;
  downloads?: number;
  updatedAt?: string;
  gameVersions?: string[];
  dependsOn?: string[];
  contentSlots?: Array<{ id: string; path: string; label?: string }>;
  contentCounts?: Record<string, number>;
  contents?: ContentItem[];
  r18?: boolean;
  r18ContentCount?: number;
  redacted?: boolean;
  versions?: Array<{
    version: string;
    artifactSha?: string;
    gameVersions?: string[];
    gameVersionRange?: string;
    installSide?: 'both' | 'server' | 'client';
    dependsOn?: string[];
  }>;
};

export type PackRow = {
  id: string;
  name?: string;
  gameVersion?: string;
  entryCount?: number;
  packVersion?: number;
  latestReleaseId?: string;
  entries?: Array<{ modId: string; version: string; required?: boolean; contents?: Record<string, string[]> }>;
};

export const catalog = shallowReactive({
  mods: [] as ModRow[],
  packs: [] as PackRow[]
});

export const packOptions = computed(() => catalog.packs.map(pack => ({
  value: pack.id,
  label: `${pack.name || pack.id}${pack.packVersion != null ? ` · v${pack.packVersion}` : ''}`
})));

type LoadOptions = { silent?: boolean; force?: boolean };

// Only coalesce concurrent reads. A refresh or a write must not join a read
// started before the change, even when both use the same URL.
function catalogLoader<T>(url: string, message: string, assign: (data: T | null) => void) {
  let pending: Promise<T | null> | undefined;
  let controller: AbortController | undefined;

  function cancel() {
    controller?.abort();
    pending = undefined;
  }

  function clear() {
    cancel();
    assign(null);
  }

  function load(opts?: LoadOptions) {
    if (pending && opts?.silent && !opts.force) return pending;
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    pending = api<T>(url, { signal }).then((data) => {
      if (signal.aborted) return null;
      assign(data);
      if (!opts?.silent) ok(data, t(message));
      return data;
    }).catch((error) => {
      if (!signal.aborted) fail(error);
      return null;
    }).finally(() => {
      if (!signal.aborted) pending = undefined;
    });
    return pending;
  }
  return { load, clear, cancel };
}

const mods = catalogLoader<{ mods: ModRow[] }>('/api/v1/mods', 'mod.loaded', (data) => {
  catalog.mods = data?.mods || [];
});
const packs = catalogLoader<{ packs: PackRow[] }>('/api/v1/packs', 'pack.loaded', (data) => {
  catalog.packs = data?.packs || [];
});
export const loadMods = mods.load;
export const loadPacks = packs.load;
export const invalidatePacks = packs.clear;

watch(() => session.user, () => {
  mods.clear();
  packs.clear();
}, { flush: 'sync' });
watch(() => session.user?.adultVerified, (verified) => {
  // Keep the already-redacted dependency index during verification, but do
  // not reuse an in-flight response generated with the old visibility.
  if (verified) mods.cancel();
  else mods.clear();
}, { flush: 'sync' });

export async function fetchMod(id: string, signal: AbortSignal) {
  const url = `/api/v1/mods/${encodeURIComponent(id)}`;
  const detail = await api<ModRow>(url, { signal });
  // Current servers include the viewer-specific contents in the detail.
  if (!signal.aborted && !Array.isArray(detail.contents) && detail.contentSlots?.length) {
    detail.contents = (await api<{ contents: ContentItem[] }>(`${url}/contents`, { signal })).contents;
  }
  return detail;
}
