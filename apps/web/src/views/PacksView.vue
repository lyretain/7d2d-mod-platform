<script setup lang="ts">
import { Boxes, ChevronDown, ChevronRight, History, Package, Plus } from 'lucide-vue-next';
import { computed, defineAsyncComponent, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import type { UploadProgress } from '../api/client';
import { useLatestRequest } from '../composables/useLatestRequest';
import HierarchyItem from '../components/HierarchyItem.vue';
import HierarchyShell from '../components/HierarchyShell.vue';
import UiProgress from '../components/UiProgress.vue';
import UiChoice from '../components/UiChoice.vue';
import UiSelect from '../components/UiSelect.vue';
import { uploadContentZips, zipFilesFrom } from '../lib/content-upload';
import { i18n, t } from '../i18n';
import { confirmAction, fail, ok } from '../lib/feedback';
import { prettyBytes } from '../lib/format';
import { catalog, fetchMod, loadMods, loadPacks, type ContentItem, type ModRow, type PackRow } from '../stores/catalog';
import { ensureAdult, isAdultVerified } from '../stores/adult';
import { can } from '../stores/session';

type Slot = { id: string; path: string; label?: string };
type EntryState = {
  modId: string;
  version: string;
  required?: boolean;
  name: string;
  slots: Slot[];
  items?: ContentItem[];
  request?: symbol;
};
type ReleaseRow = {
  id: string;
  packVersion?: number;
  createdAt?: string;
  revokedAt?: string | null;
};

const ContentFileList = defineAsyncComponent(() => import('../components/ContentFileList.vue'));
const detailRequest = useLatestRequest();
const route = useRoute();
const router = useRouter();
const query = ref('');
const listStatus = ref('');
const creating = ref(false);
const packName = ref('');
const packGame = ref('');
const releaseReason = ref('');
const pack = ref<PackRow | null>(null);
const entries = ref<EntryState[]>([]);
const releases = ref<ReleaseRow[]>([]);
const selectedRelease = ref('');
const picked = reactive<Record<string, Record<string, string[]>>>({});
const openMods = reactive<Record<string, boolean>>({});
const openSlots = reactive<Record<string, boolean>>({});
const showAddMod = ref(false);
const addModFilter = ref('');
const license = ref(false);
const busy = ref('');
const progress = ref({ active: false, percent: 0, label: '' });
const upload = reactive({ modId: '', slotId: '', name: '', description: '', r18: false });

const writable = computed(() => can('pack.publish'));
const modsById = computed(() => new Map(catalog.mods.map((mod) => [mod.id, mod])));
const currentId = computed(() => (creating.value ? '' : String(route.params.id || pack.value?.id || '')));
const filteredPacks = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return catalog.packs;
  return catalog.packs.filter((item) => [item.name, item.id, item.gameVersion, item.packVersion].join(' ').toLowerCase().includes(needle));
});
const addModOptions = computed(() => {
  const taken = new Set(entries.value.map((entry) => entry.modId));
  const needle = addModFilter.value.trim().toLowerCase();
  const rows: Array<{ value: string; title: string; hint: string }> = [];
  for (const mod of catalog.mods) {
    if (taken.has(mod.id)) continue;
    for (const ver of mod.versions || []) {
      const value = `${mod.id}@${ver.version}`;
      const title = `${mod.name || mod.id} @ ${ver.version}`;
      const side = sideHint(ver.installSide || mod.installSide);
      const hint = [mod.id, ver.gameVersions?.length ? t('pack.gameHint', { games: ver.gameVersions.join('/') }) : '', side].filter(Boolean).join(' · ');
      if (needle && !`${title} ${hint}`.toLowerCase().includes(needle)) continue;
      rows.push({ value, title, hint });
    }
  }
  return rows;
});
const selectedCount = computed(() => Object.values(picked).reduce((sum, slots) => sum + Object.values(slots).reduce((inner, ids) => inner + ids.length, 0), 0));

function versionsOf(modId: string) {
  return modsById.value.get(modId)?.versions || [];
}

function sideHint(side?: string) {
  if (side === 'server') return t('mod.sideServer');
  if (side === 'client') return t('mod.sideClient');
  return '';
}

function entrySide(entry: EntryState) {
  const ver = versionsOf(entry.modId).find((item) => item.version === entry.version);
  return sideHint(ver?.installSide || modsById.value.get(entry.modId)?.installSide);
}

function contentCount(entry: EntryState) {
  return Object.values(picked[entry.modId] || {}).reduce((sum, ids) => sum + ids.length, 0);
}

function packHint(item: PackRow) {
  const parts = [];
  if (item.packVersion != null) parts.push(`v${item.packVersion}`);
  if (item.gameVersion) parts.push(t('pack.gameHint', { games: item.gameVersion }));
  if (item.entryCount != null) parts.push(t('pack.entryCount', { n: item.entryCount }));
  return parts.join(' · ');
}

async function refreshList() {
  listStatus.value = 'nav.loading';
  listStatus.value = await loadPacks({ silent: true }) ? '' : 'nav.loadError';
}

function packEntries() {
  return entries.value.map((entry) => {
    const cleaned: Record<string, string[]> = {};
    for (const [slotId, ids] of Object.entries(picked[entry.modId] || {})) {
      if (ids?.length) cleaned[slotId] = ids.slice();
    }
    return {
      modId: entry.modId,
      version: entry.version,
      required: entry.required !== false,
      ...(Object.keys(cleaned).length ? { contents: cleaned } : {})
    };
  });
}

function hydrateEntry(mod: ModRow, version: string, required: boolean | undefined, contents?: Record<string, string[]>): EntryState {
  const modId = mod.id;
  picked[modId] = {};
  for (const slot of mod.contentSlots || []) {
    picked[modId][slot.id] = (contents?.[slot.id] || []).slice();
    openSlots[`${modId}:${slot.id}`] = Boolean(contents?.[slot.id]?.length);
  }
  openMods[modId] = Boolean(mod.contentSlots?.length);
  return {
    modId,
    version,
    required,
    name: mod.name || modId,
    slots: mod.contentSlots || [],
    items: mod.contents
  };
}

// All slots of one mod share a single list, requested on first expansion.
async function loadItems(entry: EntryState, force = false) {
  if (!force && (entry.items || entry.request)) return;
  const signal = detailRequest.signal;
  const request = Symbol();
  entry.request = request;
  try {
    const data = await api<{ contents: ContentItem[] }>(`/api/v1/mods/${encodeURIComponent(entry.modId)}/contents`, { signal });
    if (signal.aborted || request !== entry.request) return;
    entry.items = data.contents || [];
    return true;
  } catch (error) {
    if (!signal.aborted && request === entry.request) fail(error);
  } finally {
    if (request === entry.request) entry.request = undefined;
  }
}

function toggleSlot(entry: EntryState, slotId: string) {
  const key = `${entry.modId}:${slotId}`;
  openSlots[key] = !openSlots[key];
  if (openSlots[key]) void loadItems(entry);
}

function clearPack() {
  pack.value = null;
  packName.value = '';
  packGame.value = '';
  entries.value = [];
  releases.value = [];
  selectedRelease.value = '';
  showAddMod.value = false;
  progress.value.active = false;
  for (const key of Object.keys(picked)) delete picked[key];
  for (const key of Object.keys(openSlots)) delete openSlots[key];
  for (const key of Object.keys(openMods)) delete openMods[key];
}

let modsReady = false;
async function ensureMods() {
  if (!modsReady) modsReady = Boolean(await loadMods({ silent: true }));
  return modsReady;
}

async function loadPack(id: string) {
  const signal = detailRequest.begin();
  const url = `/api/v1/packs/${encodeURIComponent(id)}`;
  try {
    const [detail, listed, ready] = await Promise.all([
      api<{ pack: PackRow }>(url, { signal }),
      api<{ releases: ReleaseRow[] }>(`${url}/releases`, { signal }).catch((error) => {
        if (!signal.aborted) fail(error);
        return { releases: [] };
      }),
      ensureMods()
    ]);
    if (signal.aborted || !ready) return;
    const source = detail.pack.entries || [];
    const mods = await Promise.all(source.map(({ modId }) => modsById.value.get(modId) || fetchMod(modId, signal)));
    if (signal.aborted) return;
    clearPack();
    pack.value = detail.pack;
    packName.value = detail.pack.name || '';
    packGame.value = detail.pack.gameVersion || '';
    entries.value = source.map((entry, index) => hydrateEntry(mods[index], entry.version, entry.required, entry.contents));
    releases.value = listed.releases || [];
    selectedRelease.value = detail.pack.latestReleaseId || releases.value.find((item) => !item.revokedAt)?.id || '';
    for (const entry of entries.value) {
      if (contentCount(entry)) void loadItems(entry);
    }
  } catch (error) {
    if (!signal.aborted) fail(error);
  }
}

async function selectPack(id: string) {
  creating.value = false;
  showAddMod.value = false;
  if (route.params.id !== id) await router.push(`/packs/${encodeURIComponent(id)}`);
  else await loadPack(id);
}

function startCreate() {
  detailRequest.begin();
  clearPack();
  creating.value = true;
  packGame.value = '3.5.0';
  void ensureMods();
  showAddMod.value = true;
  if (route.params.id) router.push('/packs');
}

function cancelCreate() {
  detailRequest.cancel();
  clearPack();
  addModFilter.value = '';
  releaseReason.value = '';
  creating.value = false;
}

function addMod(value: string) {
  const at = value.lastIndexOf('@');
  const modId = value.slice(0, at);
  const version = value.slice(at + 1);
  const mod = modsById.value.get(modId);
  if (!mod || entries.value.some((entry) => entry.modId === modId)) return;
  entries.value.push(hydrateEntry(mod, version, true));
  showAddMod.value = false;
  addModFilter.value = '';
}

function removeMod(modId: string) {
  entries.value = entries.value.filter((entry) => entry.modId !== modId);
  delete picked[modId];
}

async function toggle(modId: string, slotId: string, contentId: string) {
  const entry = entries.value.find((item) => item.modId === modId);
  if (!entry) return;
  const item = entry.items?.find((row) => row.id === contentId);
  if (item?.r18 && !isAdultVerified()) {
    const signal = detailRequest.signal;
    if (!await ensureAdult() || signal.aborted) return;
    for (const row of entries.value) {
      if (row.request || row.items?.some((content) => content.redacted)) void loadItems(row, true);
    }
  }
  picked[modId] = picked[modId] || {};
  const current = picked[modId][slotId] || [];
  picked[modId][slotId] = current.includes(contentId) ? current.filter((id) => id !== contentId) : current.concat(contentId);
}

function trackBatch(state: { index: number; total: number; file: File; event: UploadProgress }) {
  const percent = state.event.total ? Math.round((state.event.loaded / state.event.total) * 100) : 0;
  const prefix = t('content.batchItem', { current: state.index + 1, total: state.total, name: state.file.name });
  let phase = t('mod.analyzing');
  if (state.event.phase === 'hash') phase = t('mod.hashing', { percent });
  else if (state.event.phase === 'upload') phase = t('mod.uploadProgress', { percent, loaded: prettyBytes(state.event.loaded), total: prettyBytes(state.event.total) });
  progress.value = { active: true, percent, label: `${prefix} · ${phase}` };
}

async function submitContents(list: FileList | null, input?: HTMLInputElement, modId?: string, slotId?: string) {
  try {
    if (!license.value) throw new Error(t('mod.needLicense'));
    const files = zipFilesFrom(list);
    if (!files.length) throw new Error(t('mod.needZip'));
    const entry = entries.value.find((item) => item.modId === (modId || upload.modId)) || entries.value.find((item) => item.slots.length);
    const slot = slotId || upload.slotId || entry?.slots[0]?.id;
    if (!entry || !slot) throw new Error(t('mod.slotsEmpty'));
    busy.value = `${entry.modId}:${slot}`;
    const result = await uploadContentZips({
      files,
      modId: entry.modId,
      slotId: slot,
      name: upload.name,
      description: upload.description,
      r18: upload.r18,
      onProgress: (event) => {
        if (entries.value.includes(entry)) trackBatch(event);
      }
    });
    if (!entries.value.includes(entry) || detailRequest.signal.aborted) return;
    upload.name = '';
    upload.description = '';
    upload.r18 = false;
    progress.value = { active: false, percent: 100, label: '' };
    if (!result.created.length) throw new Error(result.errors.map((item) => t('content.batchFail', { name: item.name, error: item.message })).join('\n') || t('mod.needZip'));
    ok(result.created, result.errors.length ? t('content.batchPartial', { ok: result.created.length, fail: result.errors.length }) : t('content.uploadedN', { n: result.created.length }));
    if (await loadItems(entry, true) && entries.value.includes(entry)) {
      for (const item of result.created) await toggle(entry.modId, slot, item.id);
    }
  } catch (error) {
    progress.value.active = false;
    fail(error);
  } finally {
    busy.value = '';
    if (input) input.value = '';
  }
}

async function save(publish = false) {
  const signal = detailRequest.signal;
  try {
    const chosen = packEntries();
    if (!chosen.length) throw new Error(t('pack.needMod'));
    const body: Record<string, unknown> = { name: packName.value, gameVersion: packGame.value, entries: chosen };
    if (currentId.value) body.id = currentId.value;
    const saved = await api<PackRow>('/api/v1/packs', { method: 'POST', body: JSON.stringify(body) });
    if (signal.aborted) {
      if (!detailRequest.signal.aborted) await loadPacks({ silent: true, force: true });
      return;
    }
    pack.value = saved;
    creating.value = false;
    if (publish) {
      const release = await api(`/api/v1/packs/${encodeURIComponent(saved.id)}/releases`, {
        method: 'POST',
        body: JSON.stringify({ reason: releaseReason.value || 'publish' })
      });
      ok(release, t('pack.published'));
    } else {
      ok(saved, t('content.saved'));
    }
    await loadPacks({ silent: true, force: true });
    if (!signal.aborted) await selectPack(saved.id);
  } catch (error) {
    fail(error);
  }
}

async function revokeRelease() {
  const signal = detailRequest.signal;
  try {
    if (!currentId.value || !selectedRelease.value) return;
    const token = await confirmAction('release.revoke', t('pack.confirmRevoke'));
    if (signal.aborted) return;
    const result = await api(`/api/v1/packs/${encodeURIComponent(currentId.value)}/releases/${encodeURIComponent(selectedRelease.value)}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: releaseReason.value || 'revoke', confirmToken: token })
    });
    ok(result, t('pack.revoked'));
    await Promise.all([loadPacks({ silent: true, force: true }), !signal.aborted && loadPack(currentId.value)]);
  } catch (error) {
    fail(error);
  }
}

async function rollbackRelease() {
  const signal = detailRequest.signal;
  try {
    if (!currentId.value || !selectedRelease.value) return;
    const token = await confirmAction('pack.rollback', t('pack.confirmRollback'));
    if (signal.aborted) return;
    const result = await api(`/api/v1/packs/${encodeURIComponent(currentId.value)}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ releaseId: selectedRelease.value, reason: releaseReason.value || 'rollback', confirmToken: token })
    });
    ok(result, t('pack.rolled'));
    await Promise.all([loadPacks({ silent: true, force: true }), !signal.aborted && loadPack(currentId.value)]);
  } catch (error) {
    fail(error);
  }
}

watch(() => route.params.id, (id) => {
  if (!id && creating.value) return;
  creating.value = false;
  clearPack();
  if (id) void loadPack(String(id));
  else detailRequest.cancel();
}, { immediate: true });
void refreshList();
</script>

<template>
  <div :data-lang="i18n.lang">
    <HierarchyShell
      v-model:query="query" list-path="/packs" :selected="currentId" :creating="creating"
      :search-label="t('pack.search')" :create-label="writable ? t('pack.creating') : undefined" :empty-text="t('pack.nonePacks')"
      :count="filteredPacks.length" :list-status="listStatus"
      @create="startCreate" @cancel="cancelCreate" @refresh="refreshList"
    >
      <template #list>
        <HierarchyItem
          v-for="item in filteredPacks"
          :key="item.id"
          :icon="Boxes"
          :title="item.name || item.id"
          :identifier="item.id"
          :hint="packHint(item)"
          :badge="item.packVersion != null ? t('pack.published') : t('pack.unpublished')"
          :positive="item.packVersion != null"
          :active="!creating && currentId === item.id"
          @click="selectPack(item.id)"
        />
      </template>
        <div class="surface p-4">
          <h2 class="mb-3 text-base font-semibold">{{ creating ? t('pack.creating') : pack?.name || currentId }}</h2>
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label class="field" for="pack-name">{{ t('pack.name') }}</label>
              <input id="pack-name" v-model="packName" class="input" :disabled="!writable" :placeholder="t('pack.phName')">
            </div>
            <div>
              <label class="field" for="pack-game">{{ t('pack.game') }}</label>
              <input id="pack-game" v-model="packGame" class="input" :disabled="!writable" placeholder="3.5.0">
            </div>
          </div>
          <p v-if="pack?.id" class="mt-2 font-mono text-theme-xs text-gray-400">{{ t('pack.id') }}: {{ pack.id }}</p>
        </div>

        <div class="surface">
          <header class="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p class="text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('pack.levelMods') }}</p>
              <h3 class="text-base font-medium text-gray-800 dark:text-white/90">
                {{ t('pack.entryCount', { n: entries.length }) }}
                <span v-if="selectedCount" class="text-theme-xs font-normal text-gray-500"> · {{ t('pack.overlayCount', { n: selectedCount }) }}</span>
              </h3>
            </div>
            <button v-if="writable" type="button" class="btn-secondary" :aria-expanded="showAddMod" @click="showAddMod = !showAddMod">
              <Plus :size="16" aria-hidden="true" />{{ t('pack.addMod') }}
            </button>
          </header>
          <div v-if="showAddMod && writable" class="border-t border-gray-800 p-4">
            <label class="field" for="pack-mod-search">{{ t('pack.pick') }}</label>
            <input id="pack-mod-search" v-model="addModFilter" class="input mb-2" :placeholder="t('mod.search')">
            <p v-if="!addModOptions.length" class="py-4 text-center text-sm text-gray-500">{{ t('pack.none') }}</p>
            <button
              v-for="opt in addModOptions"
              :key="opt.value"
              type="button"
              class="mb-1 flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-white/5"
              @click="addMod(opt.value)"
            >
              <strong class="text-sm text-gray-800 dark:text-white/90">{{ opt.title }}</strong>
              <span class="text-theme-xs text-gray-500">{{ opt.hint }}</span>
            </button>
          </div>
          <p v-if="!entries.length" class="border-t border-gray-100 px-5 py-8 text-center text-sm text-gray-500 dark:border-gray-800">{{ t('pack.needMod') }}</p>
          <ul v-else class="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800">
            <li v-for="entry in entries" :key="entry.modId" class="px-3 py-2 sm:px-5">
              <div class="flex items-start gap-2">
                <button type="button" class="mt-1 text-gray-400" :aria-label="entry.name" :aria-expanded="openMods[entry.modId]" @click="openMods[entry.modId] = !openMods[entry.modId]">
                  <ChevronDown v-if="openMods[entry.modId]" :size="16" />
                  <ChevronRight v-else :size="16" />
                </button>
                <Package class="mt-1 shrink-0 text-gray-400" :size="16" />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <button type="button" class="truncate text-sm font-medium text-gray-800 dark:text-white/90" @click="openMods[entry.modId] = !openMods[entry.modId]">
                      {{ entry.name }}
                    </button>
                    <div v-if="writable" class="min-w-0 max-w-full">
                      <UiSelect v-model="entry.version" class="w-auto" :label="`${entry.name} · ${t('mod.version')}`"
                        :options="versionsOf(entry.modId).map(ver => ({ value: ver.version, label: ver.version }))" />
                    </div>
                    <span v-else class="text-theme-xs text-gray-500">@ {{ entry.version }}</span>
                    <span v-if="entrySide(entry)" class="text-theme-xs text-gray-400">{{ entrySide(entry) }}</span>
                    <span v-if="entry.slots.length" class="text-theme-xs text-gray-400">{{ t('pack.overlayCount', { n: contentCount(entry) }) }}</span>
                    <button v-if="writable" type="button" class="ml-auto text-theme-xs text-error-500" @click="removeMod(entry.modId)">{{ t('pack.removeMod') }}</button>
                  </div>
                  <p class="text-theme-xs text-gray-400">{{ entry.modId }}</p>
                </div>
              </div>
              <div v-if="openMods[entry.modId]" class="ml-8 mt-3 space-y-4 border-l border-gray-100 pl-4 dark:border-gray-800">
                <p v-if="!entry.slots.length" class="text-theme-xs text-gray-500">{{ t('pack.frameworkOnly') }}</p>
                <div v-for="slot in entry.slots" :key="slot.id">
                  <button type="button" class="mb-2 flex items-center gap-1 text-sm font-medium text-gray-700 dark:text-white/80" @click="toggleSlot(entry, slot.id)">
                    <ChevronDown v-if="openSlots[`${entry.modId}:${slot.id}`]" :size="14" />
                    <ChevronRight v-else :size="14" />
                    {{ slot.label || slot.path }}
                    <span class="font-normal text-gray-400">{{ t('pack.overlayCount', { n: (picked[entry.modId]?.[slot.id] || []).length }) }}</span>
                  </button>
                  <div v-if="openSlots[`${entry.modId}:${slot.id}`]" class="space-y-3">
                    <ContentFileList
                      :items="entry.items?.filter((item) => item.slotId === slot.id) || []"
                      :selectable="writable"
                      :selected-ids="picked[entry.modId]?.[slot.id] || []"
                      @toggle="toggle(entry.modId, slot.id, $event)"
                      @changed="loadItems(entry, true)"
                    />
                    <template v-if="writable">
                      <UiChoice v-model="license" class="mb-1">{{ t('mod.license') }}</UiChoice>
                      <label class="drop-zone !min-h-20">
                        <input type="file" accept=".zip" multiple :disabled="Boolean(busy)" @change="submitContents(($event.target as HTMLInputElement).files, $event.target as HTMLInputElement, entry.modId, slot.id)">
                        <span>{{ t('ws.submitContent') }}{{ busy === `${entry.modId}:${slot.id}` ? ' …' : '' }}</span>
                      </label>
                    </template>
                  </div>
                </div>
              </div>
            </li>
          </ul>
        </div>

        <div v-if="!creating" class="surface">
          <header class="p-4">
            <p class="text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('pack.levelReleases') }}</p>
            <h3 class="flex items-center gap-2 text-base font-medium text-gray-800 dark:text-white/90">
              <History :size="16" class="text-gray-400" />
              {{ t('pack.release') }}
            </h3>
          </header>
          <p v-if="!releases.length" class="border-t border-gray-100 px-5 py-8 text-center text-sm text-gray-500 dark:border-gray-800">{{ t('pack.noReleases') }}</p>
          <ul v-else class="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800">
            <li v-for="row in releases" :key="row.id">
              <button
                type="button"
                class="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                :aria-pressed="selectedRelease === row.id"
                :class="selectedRelease === row.id ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-gray-50 dark:hover:bg-white/5'"
                @click="selectedRelease = row.id"
              >
                <span class="min-w-0">
                  <strong class="text-sm text-gray-800 dark:text-white/90">v{{ row.packVersion }}</strong>
                  <span class="block font-mono text-theme-xs text-gray-400">{{ row.id }}</span>
                </span>
                <span class="shrink-0 text-theme-xs" :class="row.revokedAt ? 'text-error-500' : 'text-success-500'">
                  {{ row.revokedAt ? t('pack.revoked') : (pack?.latestReleaseId === row.id ? t('pack.active') : t('pack.release')) }}
                </span>
              </button>
            </li>
          </ul>
        </div>

        <div v-if="writable" class="surface p-4">
          <label class="field" for="pack-reason">{{ t('pack.reason') }}</label>
          <input id="pack-reason" v-model="releaseReason" class="input mb-3" :placeholder="t('pack.phReason')">
          <UiProgress :active="progress.active" :value="progress.percent" :label="progress.label" />
          <div class="mt-3 flex flex-wrap gap-2">
            <button type="button" class="btn-secondary" @click="save(false)">{{ t('content.saveDraft') }}</button>
            <button type="button" class="btn-primary" @click="save(true)">{{ creating ? t('pack.publish') : t('content.publish') }}</button>
            <button v-if="!creating && selectedRelease" type="button" class="btn-danger" @click="revokeRelease">{{ t('pack.revoke') }}</button>
            <button v-if="!creating && selectedRelease" type="button" class="btn-danger" @click="rollbackRelease">{{ t('pack.rollback') }}</button>
          </div>
        </div>
    </HierarchyShell>
  </div>
</template>
