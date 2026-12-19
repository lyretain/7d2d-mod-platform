<script setup lang="ts">
import { ChevronDown, ChevronRight, Package, Upload } from 'lucide-vue-next';
import { computed, defineAsyncComponent, reactive, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, hashAndUploadZip, type UploadProgress } from '../api/client';
import { useLatestRequest } from '../composables/useLatestRequest';
import HierarchyItem from '../components/HierarchyItem.vue';
import HierarchyShell from '../components/HierarchyShell.vue';
import UiChoice from '../components/UiChoice.vue';
import UiProgress from '../components/UiProgress.vue';
import { uploadContentZips, zipFilesFrom } from '../lib/content-upload';
import { i18n, t } from '../i18n';
import { fail, ok } from '../lib/feedback';
import { prettyBytes } from '../lib/format';
import { askConfirm } from '../stores/confirm';
import { catalog, fetchMod, loadMods, type ContentItem, type ModRow } from '../stores/catalog';
import { can } from '../stores/session';

type Slot = { id: string; path: string; label?: string };

const ContentFileList = defineAsyncComponent(() => import('../components/ContentFileList.vue'));
const detailRequest = useLatestRequest();
const route = useRoute();
const router = useRouter();
const query = ref('');
const listStatus = ref('');
const creating = ref(false);
const file = ref<File | null>(null);
const over = ref(false);
const dropHint = ref('');
const uploadResult = ref('');
const form = ref({
  id: '',
  name: '',
  version: '',
  artifactSha: '',
  gameVersions: '',
  generic: false,
  installRoots: '',
  containsDll: false,
  license: false,
  dependsOn: [] as string[],
  slots: [] as string[],
  extraSlot: '',
  r18: false,
  installSide: 'both'
});
const suggestedSlots = ref<Slot[]>([]);
const reviewHint = ref('');
const uploading = ref(false);
const progress = ref({ active: false, percent: 0, label: '' });
const mod = ref<ModRow | null>(null);
const contents = shallowRef<ContentItem[]>([]);
const newPath = ref('');
const newLabel = ref('');
const contentLicense = ref(false);
const busy = ref('');
const contentUpload = reactive({ slotId: '', name: '', description: '', r18: false });
const openVersions = ref(true);
const openSlots = reactive<Record<string, boolean>>({});

const currentId = computed(() => (creating.value ? '' : String(route.params.id || '')));
const filteredMods = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return catalog.mods;
  return catalog.mods.filter((item) => [item.name, item.id, item.latestVersion, item.gameVersions].join(' ').toLowerCase().includes(needle));
});
const selectedSlots = computed(() => suggestedSlots.value.filter((item) => form.value.slots.includes(item.path) || form.value.slots.includes(item.id)));
const dependOptions = computed(() => catalog.mods.filter((item) => item.id && item.id !== form.value.id));
const slots = computed(() => mod.value?.contentSlots || []);
const versions = computed(() => mod.value?.versions || []);

function modHint(item: ModRow) {
  const parts = [];
  if (item.gameVersions?.length) parts.push(t('pack.gameHint', { games: item.gameVersions.join(' / ') }));
  if (item.versionCount != null) parts.push(t('mod.versionCount', { n: item.versionCount }));
  if (item.contentSlots) parts.push(t('mod.slotCount', { n: item.contentSlots.length }));
  if (item.installSide === 'server') parts.push(t('mod.sideServer'));
  if (item.installSide === 'client') parts.push(t('mod.sideClient'));
  return parts.join(' · ');
}

async function refreshList() {
  listStatus.value = 'nav.loading';
  listStatus.value = await loadMods({ silent: true }) ? '' : 'nav.loadError';
}

function itemsFor(slotId: string) {
  return contents.value.filter((item) => item.slotId === slotId);
}

function refreshHint() {
  dropHint.value = file.value ? t('mod.chosen', { name: file.value.name, size: prettyBytes(file.value.size) }) : t('mod.drop');
}

function onFile(list: FileList | null) {
  file.value = list?.[0] || null;
  refreshHint();
}

function resetForm() {
  form.value = {
    id: '',
    name: '',
    version: '',
    artifactSha: '',
    gameVersions: '',
    generic: false,
    installRoots: '',
    containsDll: false,
    license: false,
    dependsOn: [],
    slots: [],
    extraSlot: '',
    r18: false,
    installSide: 'both'
  };
  suggestedSlots.value = [];
  file.value = null;
  contentUpload.slotId = '';
  progress.value.active = false;
  newPath.value = '';
  newLabel.value = '';
  uploadResult.value = t('mod.uploadIdle');
  reviewHint.value = t('mod.reviewHint');
  refreshHint();
}

function fillForm(row: ModRow) {
  form.value.id = row.id;
  form.value.name = row.name || '';
  if (row.latestVersion) form.value.version = row.latestVersion;
  const latest = row.versions?.[0];
  if (latest) {
    form.value.artifactSha = latest.artifactSha || '';
    form.value.gameVersions = (latest.gameVersions || []).join(',');
    form.value.generic = latest.gameVersionRange === 'major';
    form.value.dependsOn = latest.dependsOn || [];
    form.value.installSide = latest.installSide || 'both';
  } else {
    form.value.dependsOn = [];
    form.value.installSide = row.installSide || 'both';
  }
  form.value.slots = (row.contentSlots || []).map((item) => item.path);
  suggestedSlots.value = row.contentSlots || [];
  form.value.r18 = Boolean(row.r18);
}

function applyVersion(ver: NonNullable<ModRow['versions']>[number]) {
  form.value.version = ver.version;
  form.value.artifactSha = ver.artifactSha || '';
  form.value.gameVersions = (ver.gameVersions || []).join(',');
  form.value.generic = ver.gameVersionRange === 'major';
  form.value.dependsOn = ver.dependsOn || [];
}

function trackProgress(event: UploadProgress) {
  const percent = event.total ? Math.round((event.loaded / event.total) * 100) : 0;
  if (event.phase === 'hash') progress.value = { active: true, percent, label: t('mod.hashing', { percent }) };
  else if (event.phase === 'upload') progress.value = { active: true, percent, label: t('mod.uploadProgress', { percent, loaded: prettyBytes(event.loaded), total: prettyBytes(event.total) }) };
  else progress.value = { active: true, percent: 100, label: t('mod.analyzing') };
}

async function upload() {
  const target = form.value;
  try {
    if (!file.value) throw new Error(t('mod.needZip'));
    uploading.value = true;
    uploadResult.value = t('mod.uploading', { name: file.value.name });
    trackProgress({ phase: 'hash', loaded: 0, total: file.value.size || 1 });
    const result = await hashAndUploadZip(file.value, (event) => {
      if (form.value === target) trackProgress(event);
    });
    if (form.value !== target) return;
    form.value.artifactSha = result.hash;
    const analysis = result.review?.analysis;
    if (analysis) {
      if (analysis.roots?.length && !form.value.installRoots) form.value.installRoots = analysis.roots.join(',');
      if (analysis.containsDll) form.value.containsDll = true;
      if (analysis.suggestedSlots?.length) {
        suggestedSlots.value = analysis.suggestedSlots;
        if (!form.value.slots.length) form.value.slots = analysis.suggestedSlots.map((item: { path: string }) => item.path);
      }
      if (analysis.modInfo) {
        if (!form.value.id && analysis.modInfo.name) form.value.id = String(analysis.modInfo.name).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
        if (!form.value.name && (analysis.modInfo.displayName || analysis.modInfo.name)) form.value.name = analysis.modInfo.displayName || analysis.modInfo.name;
        if (!form.value.version && analysis.modInfo.version) form.value.version = analysis.modInfo.version;
      }
    }
    const status = result.review?.status || t('mod.uploaded');
    const nextKey = status === 'pending' ? 'mod.pendingHint' : 'mod.readyHint';
    reviewHint.value = t(nextKey);
    uploadResult.value = t('mod.uploadResult', { hash: result.hash, status, size: prettyBytes(result.size), next: t(nextKey) });
    progress.value = { active: false, percent: 100, label: '' };
    ok(result, t('mod.uploadOk'));
  } catch (error) {
    if (form.value !== target) return;
    progress.value.active = false;
    uploadResult.value = error instanceof Error ? error.message : String(error);
    fail(error);
  } finally {
    uploading.value = false;
  }
}

async function registerMod() {
  const target = form.value;
  const id = target.id;
  try {
    if (!form.value.license) throw new Error(t('mod.needLicense'));
    if (can('review.approve') && form.value.artifactSha) {
      await api(`/api/v1/reviews/${form.value.artifactSha}`, {
        method: 'POST',
        body: JSON.stringify({ status: 'approved', licenseConfirmed: true })
      });
      if (detailRequest.signal.aborted || form.value !== target || form.value.id !== id) return;
    }
    const result = await api('/api/v1/mods', {
      method: 'POST',
      body: JSON.stringify({
        id: form.value.id,
        name: form.value.name,
        version: form.value.version,
        artifactSha: form.value.artifactSha,
        gameVersions: form.value.gameVersions.split(',').map((item) => item.trim()).filter(Boolean),
        gameVersionRange: form.value.generic ? 'major' : 'exact',
        installRoots: form.value.installRoots.split(',').map((item) => item.trim()).filter(Boolean),
        containsDll: form.value.containsDll,
        requiresRestart: form.value.containsDll,
        installSide: form.value.installSide,
        dependsOn: form.value.dependsOn,
        contentSlots: selectedSlots.value,
        r18: form.value.r18
      })
    });
    if (detailRequest.signal.aborted) return;
    ok(result, t('mod.registered'));
    await loadMods({ silent: true, force: true });
    if (form.value === target && !detailRequest.signal.aborted) await selectMod(id);
  } catch (error) {
    fail(error);
  }
}

function addExtraSlot() {
  const pathName = form.value.extraSlot.trim();
  if (!pathName) return;
  if (!suggestedSlots.value.some((item) => item.path === pathName || item.id === pathName.toLocaleLowerCase('en-US'))) {
    suggestedSlots.value = suggestedSlots.value.concat([{ id: pathName.toLocaleLowerCase('en-US'), path: pathName, label: pathName }]);
  }
  if (!form.value.slots.includes(pathName)) form.value.slots = form.value.slots.concat(pathName);
  form.value.extraSlot = '';
}

async function loadDetail(id: string) {
  if (!id || id !== currentId.value) return;
  const signal = detailRequest.begin();
  try {
    const detail = await fetchMod(id, signal);
    if (signal.aborted) return;
    mod.value = detail;
    contents.value = detail.contents || [];
    fillForm(detail);
    if (!contentUpload.slotId && slots.value[0]) contentUpload.slotId = slots.value[0].id;
    for (const slot of slots.value) {
      if (openSlots[slot.id] == null) openSlots[slot.id] = true;
    }
  } catch (error) {
    if (!signal.aborted) fail(error);
  }
}

async function selectMod(id: string) {
  creating.value = false;
  if (route.params.id !== id) await router.push(`/mods/${encodeURIComponent(id)}`);
  else await loadDetail(id);
}

function startCreate() {
  detailRequest.begin();
  creating.value = true;
  mod.value = null;
  contents.value = [];
  resetForm();
  if (route.params.id) router.push('/mods');
}

function cancelCreate() {
  detailRequest.cancel();
  resetForm();
  creating.value = false;
}

async function saveSlots(next: Slot[], messageKey = 'mod.slotSaved') {
  const id = currentId.value;
  const result = await api(`/api/v1/mods/${encodeURIComponent(id)}/slots`, {
    method: 'PUT',
    body: JSON.stringify({ slots: next })
  });
  if (detailRequest.signal.aborted) return;
  if (mod.value?.id === id) mod.value.contentSlots = result.contentSlots || next;
  ok(result, t(messageKey));
  await Promise.all([loadDetail(id), loadMods({ silent: true, force: true })]);
}

async function addSlot() {
  const target = form.value;
  try {
    const pathName = newPath.value.trim();
    if (!pathName) return;
    const next = slots.value.concat([{ id: pathName.toLocaleLowerCase('en-US'), path: pathName, label: newLabel.value.trim() || pathName }]);
    await saveSlots(next);
    if (form.value !== target) return;
    newPath.value = '';
    newLabel.value = '';
  } catch (error) {
    fail(error);
  }
}

async function removeSlot(slotId: string) {
  const id = currentId.value;
  const slot = slots.value.find((item) => item.id === slotId);
  const name = slot?.label || slot?.path || slotId;
  if (!await askConfirm({
    title: t('mod.slotDelete'),
    hint: t('mod.slotDeleteConfirm', { name }),
    confirmLabel: t('content.deleteAgain')
  }) || id !== currentId.value) return;
  try {
    const result = await api(`/api/v1/mods/${encodeURIComponent(id)}/slots/${encodeURIComponent(slotId)}`, { method: 'DELETE' });
    if (detailRequest.signal.aborted) return;
    if (mod.value?.id === id) mod.value.contentSlots = result.contentSlots || [];
    ok(result, t('mod.slotRemoved'));
    await Promise.all([loadDetail(id), loadMods({ silent: true, force: true })]);
  } catch (error) {
    fail(error);
  }
}

function trackBatch(state: { index: number; total: number; file: File; event: UploadProgress }) {
  const percent = state.event.total ? Math.round((state.event.loaded / state.event.total) * 100) : 0;
  const prefix = t('content.batchItem', { current: state.index + 1, total: state.total, name: state.file.name });
  let phase = t('mod.analyzing');
  if (state.event.phase === 'hash') phase = t('mod.hashing', { percent });
  else if (state.event.phase === 'upload') phase = t('mod.uploadProgress', { percent, loaded: prettyBytes(state.event.loaded), total: prettyBytes(state.event.total) });
  progress.value = { active: true, percent, label: `${prefix} · ${phase}` };
}

async function submitContents(list: FileList | null, input?: HTMLInputElement, slotId?: string) {
  const id = currentId.value;
  try {
    if (!contentLicense.value) throw new Error(t('mod.needLicense'));
    const files = zipFilesFrom(list);
    if (!files.length) throw new Error(t('mod.needZip'));
    const target = slotId || contentUpload.slotId || slots.value[0]?.id;
    if (!target) throw new Error(t('mod.slotsEmpty'));
    busy.value = target;
    const result = await uploadContentZips({
      files,
      modId: id,
      slotId: target,
      name: contentUpload.name,
      description: contentUpload.description,
      r18: contentUpload.r18,
      onProgress: (event) => {
        if (id === currentId.value) trackBatch(event);
      }
    });
    if (id !== currentId.value || detailRequest.signal.aborted) return;
    contentUpload.name = '';
    contentUpload.description = '';
    contentUpload.r18 = false;
    progress.value = { active: false, percent: 100, label: '' };
    if (!result.created.length) throw new Error(result.errors.map((item) => t('content.batchFail', { name: item.name, error: item.message })).join('\n') || t('mod.needZip'));
    ok(result.created, result.errors.length ? t('content.batchPartial', { ok: result.created.length, fail: result.errors.length }) : t('content.uploadedN', { n: result.created.length }));
    await loadDetail(currentId.value);
  } catch (error) {
    progress.value.active = false;
    fail(error);
  } finally {
    busy.value = '';
    if (input) input.value = '';
  }
}

watch(() => route.params.id, (id) => {
  if (!id && creating.value) return;
  creating.value = false;
  mod.value = null;
  contents.value = [];
  resetForm();
  if (id) void loadDetail(String(id));
  else detailRequest.begin();
}, { immediate: true });
if (!route.params.id && route.query.create === '1') {
  startCreate();
  void router.replace('/mods');
}
void refreshList();
</script>

<template>
  <div :data-lang="i18n.lang">
    <HierarchyShell
      v-model:query="query" list-path="/mods" :selected="currentId" :creating="creating"
      :search-label="t('mod.search')" :create-label="t('mod.creating')" :empty-text="t('mod.noneMods')"
      :count="filteredMods.length" :list-status="listStatus"
      @create="startCreate" @cancel="cancelCreate" @refresh="refreshList"
    >
      <template #list>
        <HierarchyItem
          v-for="item in filteredMods"
          :key="item.id"
          :icon="Package"
          :title="item.name || item.id"
          :identifier="item.id"
          :hint="modHint(item)"
          :badge="item.latestVersion ? `${t('col.latestVersion')} ${item.latestVersion}` : '—'"
          :positive="Boolean(item.latestVersion)"
          :active="!creating && currentId === item.id"
          @click="selectMod(item.id)"
        />
      </template>

      <div class="surface space-y-4 p-4">
        <h2 class="text-base font-semibold">{{ creating ? t('mod.creating') : mod?.name || currentId }}</h2>
        <label class="drop-zone gap-2 p-3" :class="{ over }" @dragenter.prevent="over = true" @dragover.prevent="over = true" @dragleave.prevent="over = false" @drop.prevent="over = false; onFile(($event as DragEvent).dataTransfer?.files || null)">
          <input type="file" accept=".zip" :disabled="uploading" @change="onFile(($event.target as HTMLInputElement).files)">
          <Upload :size="18" class="shrink-0 text-brand-400" aria-hidden="true" />
          <span>{{ dropHint }}</span>
        </label>
        <button type="button" class="btn-secondary" :disabled="uploading" @click="upload">{{ t('mod.upload') }}</button>
        <UiProgress :active="progress.active && !busy" :value="progress.percent" :label="progress.label" />
        <pre class="max-h-40 overflow-auto rounded-lg bg-gray-950 p-3 text-theme-xs whitespace-pre-wrap text-gray-300">{{ uploadResult }}</pre>
        <div class="grid gap-3 sm:grid-cols-2">
          <div><label class="field" for="mod-id">{{ t('mod.id') }}</label><input id="mod-id" v-model="form.id" class="input" placeholder="example-vehicles"></div>
          <div><label class="field" for="mod-name">{{ t('mod.name') }}</label><input id="mod-name" v-model="form.name" class="input" placeholder="Example Vehicles"></div>
          <div><label class="field" for="mod-version">{{ t('mod.version') }}</label><input id="mod-version" v-model="form.version" class="input" placeholder="1.0.0"></div>
          <div><label class="field" for="mod-sha">{{ t('mod.sha') }}</label><input id="mod-sha" v-model="form.artifactSha" class="input" :placeholder="t('mod.phSha')"></div>
        </div>
        <div class="space-y-2">
          <label class="field" for="mod-games">{{ t('mod.game') }}</label>
          <input id="mod-games" v-model="form.gameVersions" class="input" :placeholder="t('mod.phGames')">
          <UiChoice v-model="form.generic">{{ t('mod.generic') }}</UiChoice>
        </div>
        <div class="space-y-2">
          <label class="field" for="mod-roots">{{ t('mod.roots') }}</label>
          <input id="mod-roots" v-model="form.installRoots" class="input" :placeholder="t('mod.phRoots')">
          <UiChoice v-model="form.containsDll">{{ t('mod.containsDll') }}</UiChoice>
        </div>
        <div>
          <label class="field" for="mod-side">{{ t('mod.installSide') }}</label>
          <select id="mod-side" v-model="form.installSide" class="input" aria-describedby="mod-side-hint">
            <option value="both">{{ t('mod.sideBoth') }}</option>
            <option value="server">{{ t('mod.sideServer') }}</option>
            <option value="client">{{ t('mod.sideClient') }}</option>
          </select>
          <p id="mod-side-hint" class="mt-2 text-theme-xs text-gray-500">{{ t('mod.installSideHint') }}</p>
        </div>
        <fieldset class="space-y-2">
          <legend class="field">{{ t('mod.depends') }}</legend>
          <p class="text-theme-xs text-gray-500">{{ t('mod.dependsHint') }}</p>
          <div class="choice-list">
            <p v-if="!dependOptions.length" class="p-2 text-theme-xs text-gray-500">{{ t('mod.dependsEmpty') }}</p>
            <UiChoice v-for="dep in dependOptions" :key="dep.id" v-model="form.dependsOn" :value="dep.id">
              {{ dep.name || dep.id }} <span class="ml-1 font-mono text-theme-xs text-gray-500">{{ dep.id }}</span>
            </UiChoice>
          </div>
        </fieldset>
        <fieldset v-if="creating" class="space-y-2">
          <legend class="field">{{ t('mod.slots') }}</legend>
          <p class="text-theme-xs text-gray-500">{{ t('mod.slotsHint') }}</p>
          <div class="choice-list">
            <p v-if="!suggestedSlots.length" class="p-2 text-theme-xs text-gray-500">{{ t('mod.slotsEmpty') }}</p>
            <UiChoice v-for="slot in suggestedSlots" :key="slot.id || slot.path" v-model="form.slots" :value="slot.path">
              {{ slot.label || slot.path }} <span v-if="slot.label && slot.label !== slot.path" class="ml-1 font-mono text-theme-xs text-gray-500">{{ slot.path }}</span>
            </UiChoice>
          </div>
          <label class="field" for="mod-extra-slot">{{ t('mod.slotPath') }}</label>
          <div class="flex gap-2">
            <input id="mod-extra-slot" v-model="form.extraSlot" class="input" placeholder="Avatars">
            <button type="button" class="btn-secondary shrink-0" @click="addExtraSlot">{{ t('mod.slotAdd') }}</button>
          </div>
        </fieldset>
        <UiChoice v-model="form.r18">{{ t('r18.declareMod') }}</UiChoice>
        <UiChoice v-model="form.license">{{ t('mod.license') }}</UiChoice>
        <p class="text-theme-xs text-gray-500">{{ reviewHint }}</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <button type="button" class="btn-primary" @click="registerMod">{{ t('mod.register') }}</button>
          <button type="button" class="btn-secondary" @click="loadMods()">{{ t('mod.refresh') }}</button>
        </div>
      </div>

      <div v-if="!creating && mod" class="surface">
        <header class="flex items-center justify-between gap-3 p-4">
          <div>
            <p class="text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('mod.levelVersions') }}</p>
            <h3 class="text-base font-medium text-gray-800 dark:text-white/90">{{ t('mod.versionCount', { n: versions.length }) }}</h3>
          </div>
          <button type="button" class="icon-button" :aria-label="t('mod.levelVersions')" :aria-expanded="openVersions" @click="openVersions = !openVersions">
            <ChevronDown v-if="openVersions" :size="16" />
            <ChevronRight v-else :size="16" />
          </button>
        </header>
        <ul v-if="openVersions" class="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800">
          <li v-if="!versions.length" class="px-5 py-8 text-center text-sm text-gray-500">{{ t('ws.noVersion') }}</li>
          <li v-for="ver in versions" :key="ver.version">
            <button type="button" class="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/5" @click="applyVersion(ver)">
              <span>
                <strong class="text-sm text-gray-800 dark:text-white/90">{{ ver.version }}</strong>
                <span class="ml-2 text-theme-xs text-gray-400">{{ (ver.gameVersions || []).join(' / ') || '—' }}</span>
              </span>
              <span v-if="ver.version === mod.latestVersion" class="shrink-0 text-theme-xs text-success-500">{{ t('pack.active') }}</span>
            </button>
          </li>
        </ul>
      </div>

      <div v-if="!creating && mod" class="surface">
        <header class="p-4">
          <p class="text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('mod.levelSlots') }}</p>
          <h3 class="text-base font-medium text-gray-800 dark:text-white/90">{{ t('mod.slotCount', { n: slots.length }) }}</h3>
        </header>
        <div class="space-y-4 border-t border-gray-800 p-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <div><label class="field" for="slot-path">{{ t('mod.slotPath') }}</label><input id="slot-path" v-model="newPath" class="input" placeholder="Avatars"></div>
            <div><label class="field" for="slot-label">{{ t('mod.slotLabel') }}</label><input id="slot-label" v-model="newLabel" class="input" placeholder="Avatars"></div>
          </div>
          <button type="button" class="btn-secondary" @click="addSlot">{{ t('mod.slotAdd') }}</button>
          <p v-if="!slots.length" class="py-4 text-center text-sm text-gray-500">{{ t('mod.slotsEmpty') }}</p>
          <div v-for="slot in slots" :key="slot.id">
            <button type="button" class="mb-2 flex min-h-11 items-center gap-2 text-sm font-medium text-gray-300" :aria-expanded="openSlots[slot.id]" @click="openSlots[slot.id] = !openSlots[slot.id]">
              <ChevronDown v-if="openSlots[slot.id]" :size="14" />
              <ChevronRight v-else :size="14" />
              {{ slot.label || slot.path }}
              <span class="font-normal text-gray-400">{{ slot.path }}</span>
            </button>
            <div v-if="openSlots[slot.id]" class="ml-5 space-y-3">
              <ContentFileList :items="itemsFor(slot.id)" editable @changed="loadDetail(currentId)" />
              <UiChoice v-model="contentLicense">{{ t('mod.license') }}</UiChoice>
              <label class="drop-zone !min-h-20">
                <input type="file" accept=".zip" multiple :disabled="Boolean(busy)" @change="submitContents(($event.target as HTMLInputElement).files, $event.target as HTMLInputElement, slot.id)">
                <span>{{ t('mod.slotUpload') }}{{ busy === slot.id ? ' …' : '' }}</span>
              </label>
              <button type="button" class="btn-secondary" @click="removeSlot(slot.id)">{{ t('mod.slotDelete') }}</button>
            </div>
          </div>
          <UiProgress :active="progress.active && Boolean(busy)" :value="progress.percent" :label="progress.label" />
        </div>
      </div>
    </HierarchyShell>
  </div>
</template>
