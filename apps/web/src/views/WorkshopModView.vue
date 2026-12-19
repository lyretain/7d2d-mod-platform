<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue';
import { Check, ChevronDown, Plus, Upload } from 'lucide-vue-next';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import { uploadContentZips, zipFilesFrom } from '../lib/content-upload';
import type { UploadProgress } from '../api/client';
import UiModal from '../components/UiModal.vue';
import UiChoice from '../components/UiChoice.vue';
import UiSelect from '../components/UiSelect.vue';
import UiProgress from '../components/UiProgress.vue';
import ContentFileList from '../components/ContentFileList.vue';
import { useLatestRequest } from '../composables/useLatestRequest';
import { i18n, t } from '../i18n';
import { fail, ok } from '../lib/feedback';
import { prettyBytes } from '../lib/format';
import { catalog, fetchMod, invalidatePacks, loadPacks, packOptions, type ContentItem, type ModRow } from '../stores/catalog';
import { can } from '../stores/session';
import { ensureAdult, isAdultMod, isAdultVerified } from '../stores/adult';
import { showToast } from '../stores/toast';
import R18Badge from '../components/R18Badge.vue';
import ModEmblem from '../components/ModEmblem.vue';

defineProps<{ selected: boolean }>();
defineEmits<{ toggle: [id: string] }>();
const route = useRoute();
const router = useRouter();
const id = String(route.params.id);
const detailRequest = useLatestRequest();
const mod = shallowRef<ModRow | null>(null);
const failed = ref(false);
const contents = shallowRef<ContentItem[]>([]);
const picked = reactive<Record<string, string[]>>({});
const license = ref(false);
const busy = ref('');
const progress = ref({ active: false, percent: 0, label: '' });
const upload = reactive({ slotId: '', name: '', description: '', r18: false });
const dialogOpen = ref(false);
const dialogMode = ref<'create' | 'add'>('create');
const packName = ref('');
const packGame = ref('');
const packId = ref('');

const slots = computed(() => mod.value?.contentSlots || []);
const slotOptions = computed(() => slots.value.map(slot => ({ value: slot.id, label: slot.label || slot.path })));
const slotTotal = computed(() => Object.values(mod.value?.contentCounts || {}).reduce((sum, n) => sum + n, 0));

function itemsFor(slotId: string) {
  return contents.value.filter((item) => item.slotId === slotId);
}

async function toggleContent(slotId: string, contentId: string) {
  const item = contents.value.find((row) => row.id === contentId);
  if (item?.r18 && !isAdultVerified()) {
    if (!await ensureAdult() || detailRequest.signal.aborted || !await load()) return;
  }
  const current = picked[slotId] || [];
  picked[slotId] = current.includes(contentId) ? current.filter((id) => id !== contentId) : current.concat(contentId);
}

async function load() {
  const signal = detailRequest.begin();
  failed.value = false;
  try {
    const detail = await fetchMod(id, signal);
    if (signal.aborted) return false;
    mod.value = detail;
    contents.value = detail.contents || [];
    if (!upload.slotId && slots.value[0]) upload.slotId = slots.value[0].id;
    return true;
  } catch (error) {
    if (!signal.aborted) {
      failed.value = true;
      fail(error);
    }
    return false;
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

async function submitContents(list: FileList | null, input?: HTMLInputElement) {
  try {
    if (!license.value) throw new Error(t('mod.needLicense'));
    const files = zipFilesFrom(list);
    if (!files.length) throw new Error(t('mod.needZip'));
    const slotId = upload.slotId || slots.value[0]?.id;
    if (!slotId) throw new Error(t('mod.slotsEmpty'));
    busy.value = slotId;
    const result = await uploadContentZips({
      files,
      modId: id,
      slotId,
      name: upload.name,
      description: upload.description,
      r18: upload.r18,
      onProgress: trackBatch
    });
    if (detailRequest.signal.aborted) return;
    upload.name = '';
    upload.description = '';
    upload.r18 = false;
    progress.value = { active: false, percent: 100, label: '' };
    if (!result.created.length) throw new Error(result.errors.map((item) => t('content.batchFail', { name: item.name, error: item.message })).join('\n') || t('mod.needZip'));
    ok(result.created, result.errors.length ? t('content.batchPartial', { ok: result.created.length, fail: result.errors.length }) : t('content.uploadedN', { n: result.created.length }));
    if (await load()) {
      for (const item of result.created) await toggleContent(slotId, item.id);
    }
  } catch (error) {
    progress.value.active = false;
    fail(error);
  } finally {
    busy.value = '';
    if (input) input.value = '';
  }
}

function selectedContents() {
  const out: Record<string, string[]> = {};
  for (const [slotId, ids] of Object.entries(picked)) {
    if (ids?.length) out[slotId] = ids.slice();
  }
  return Object.keys(out).length ? out : undefined;
}

async function openDialog(mode: 'create' | 'add') {
  if (!can('pack.publish')) return showToast(t('ws.needAdmin'), 'warn');
  if (!mod.value?.latestVersion) return showToast(t('ws.noVersion'), 'warn');
  dialogMode.value = mode;
  if (mode === 'create') {
    if (!packName.value) packName.value = mod.value.name || mod.value.id;
    if (!packGame.value) packGame.value = (mod.value.gameVersions || [])[0] || '';
  } else if (!await loadPacks({ silent: true }) || detailRequest.signal.aborted || dialogMode.value !== mode) {
    return;
  }
  dialogOpen.value = true;
}

async function submitDialog() {
  try {
    if (!mod.value?.latestVersion) throw new Error(t('ws.noVersion'));
    const entry = { modId: mod.value.id, version: mod.value.latestVersion, required: true, contents: selectedContents() };
    let pack;
    if (dialogMode.value === 'create') {
      if (!packName.value.trim() || !packGame.value.trim()) throw new Error(t('ws.needNameGame'));
      pack = await api<{ id: string }>('/api/v1/packs', {
        method: 'POST',
        body: JSON.stringify({ name: packName.value.trim(), gameVersion: packGame.value.trim(), entries: [entry] })
      });
    } else {
      const current = catalog.packs.find((item) => item.id === packId.value);
      if (!current) throw new Error(t('ws.needPack'));
      const merged = new Map((current.entries || []).map((item) => [item.modId, item]));
      merged.set(entry.modId, { ...merged.get(entry.modId), ...entry });
      pack = await api<{ id: string }>('/api/v1/packs', {
        method: 'POST',
        body: JSON.stringify({ id: current.id, name: current.name, gameVersion: current.gameVersion, entries: [...merged.values()] })
      });
    }
    dialogOpen.value = false;
    if (detailRequest.signal.aborted) return;
    invalidatePacks();
    ok(pack, t('ws.createdPick'));
    await router.push(`/packs/${encodeURIComponent(pack.id)}`);
  } catch (error) {
    fail(error);
  }
}

async function openMod() {
  if (!await load()) return;
  if (isAdultMod(mod.value) && !isAdultVerified()) {
    const verified = await ensureAdult();
    if (detailRequest.signal.aborted) return;
    if (!verified) {
      await router.push('/workshop');
      return;
    }
    await load();
  }
}
onMounted(openMod);
</script>

<template>
  <div v-if="failed || !mod" class="surface p-6 text-center text-sm text-gray-400">
    <p role="status">{{ t(failed ? 'nav.loadError' : 'nav.loading') }}</p>
    <button v-if="failed" class="btn-secondary mt-3" @click="openMod">{{ t('nav.retry') }}</button>
  </div>
  <div v-else class="space-y-4 wrap-anywhere" :data-lang="i18n.lang">
    <section class="surface p-5">
      <div class="flex flex-wrap items-center gap-3">
        <ModEmblem :mod="mod" />
        <div class="min-w-32 flex-1">
          <h2 class="text-xl font-semibold text-white">
            {{ mod.name || id }}
            <R18Badge v-if="isAdultMod(mod)" class="ml-2 align-middle" />
          </h2>
          <p class="mt-1 text-sm text-gray-400">{{ mod.author || t('ws.unknownAuthor') }} · v{{ mod.latestVersion || '—' }}</p>
        </div>
        <button v-if="can('pack.publish')" class="btn-secondary" :aria-pressed="selected" @click="$emit('toggle', id)">
          <component :is="selected ? Check : Plus" :size="17" class="text-brand-400" aria-hidden="true" />
          {{ t(selected ? 'ws.remove' : 'ws.add') }}
        </button>
      </div>
      <dl class="mt-5 grid grid-cols-2 gap-4 border-t border-gray-800 pt-4 text-sm xl:grid-cols-4">
        <div><dt class="field">{{ t('ws.game') }}</dt><dd>{{ mod.gameVersions?.join(', ') || t('ws.noGame') }}</dd></div>
        <div><dt class="field">{{ t('ws.side') }}</dt><dd>{{ t(`ws.${mod.installSide || 'both'}`) }} {{ mod.containsDll ? '· DLL' : '' }}</dd></div>
        <div><dt class="field">{{ t('col.size') }}</dt><dd>{{ prettyBytes(mod.artifactSize || 0) }}</dd></div>
        <div><dt class="field">{{ t('ws.sortDownloads') }}</dt><dd>{{ mod.downloads || 0 }}</dd></div>
      </dl>
      <p v-if="mod.redacted || mod.description" class="mt-5 text-sm leading-relaxed whitespace-pre-line text-gray-300">{{ mod.redacted ? t('r18.hidden') : mod.description }}</p>
      <div v-if="mod.dependsOn?.length" class="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span class="text-gray-400">{{ t('mod.depends') }}</span>
        <router-link v-for="dep in mod.dependsOn" :key="dep" :to="`/workshop/${encodeURIComponent(dep)}`" class="chip min-h-9 hover:underline">
          {{ catalog.mods.find(row => row.id === dep)?.name || dep }}
        </router-link>
      </div>
      <p v-if="slotTotal" class="mt-2 text-theme-xs text-gray-500">{{ t('ws.slotCount', { n: slotTotal }) }}</p>
    </section>
    <div v-if="slots.length" class="surface p-5">
      <h3 class="mb-3 text-base font-semibold">{{ t('mod.slots') }}</h3>
      <div v-for="slot in slots" :key="slot.id" class="mb-4 last:mb-0">
        <h4 class="mb-1 text-sm font-medium text-gray-800 dark:text-white/90">{{ slot.label || slot.path }}</h4>
        <p class="mb-2 text-theme-xs text-gray-400">{{ slot.path }}</p>
        <ContentFileList
          :items="itemsFor(slot.id)"
          selectable
          :selected-ids="picked[slot.id] || []"
          @toggle="toggleContent(slot.id, $event)"
        />
      </div>
    </div>
    <details v-if="slots.length" class="surface group px-5 pb-4">
      <summary class="flex min-h-11 cursor-pointer items-center gap-2 pt-4 text-sm font-semibold">
        <Upload :size="16" class="text-brand-400" aria-hidden="true"/>{{ t('ws.uploadModel') }}
        <ChevronDown :size="16" class="ml-auto text-gray-400 group-open:rotate-180" aria-hidden="true"/>
      </summary>
      <p class="mb-3 text-theme-xs text-gray-500">{{ t('ws.uniqueHint') }}</p>
      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label for="upload-slot" class="field">{{ t('mod.slots') }}</label>
          <UiSelect id="upload-slot" v-model="upload.slotId" :options="slotOptions" :label="t('mod.slots')" />
        </div>
        <div>
          <label for="upload-name" class="field">{{ t('content.name') }}</label>
          <input id="upload-name" v-model="upload.name" class="input" :placeholder="t('ws.phModelName')">
        </div>
      </div>
      <label for="upload-desc" class="field mt-3">{{ t('content.desc') }}</label>
      <textarea id="upload-desc" v-model="upload.description" class="input min-h-20" :placeholder="t('ws.phModelDesc')"></textarea>
      <UiChoice v-model="upload.r18" class="mt-3">{{ t('r18.declare') }}</UiChoice>
      <UiChoice v-model="license" class="mb-3">{{ t('mod.license') }}</UiChoice>
      <p class="mb-3 text-theme-xs text-gray-500">{{ t('content.batchHint') }}</p>
      <label class="drop-zone mb-3">
        <input type="file" accept=".zip" multiple :disabled="Boolean(busy)" @change="submitContents(($event.target as HTMLInputElement).files, $event.target as HTMLInputElement)">
        <span>{{ t('ws.submitContent') }}{{ busy ? ' …' : '' }}</span>
      </label>
      <UiProgress :active="progress.active" :value="progress.percent" :label="progress.label" />
    </details>
    <div v-if="can('pack.publish') && slots.length" class="flex flex-wrap gap-2">
      <button type="button" class="btn-primary" @click="openDialog('create')">{{ t('ws.joinAndPick') }}</button>
      <button type="button" class="btn-secondary" @click="openDialog('add')">{{ t('ws.addExisting') }}</button>
    </div>
    <UiModal
      :open="dialogOpen"
      :title="dialogMode === 'create' ? t('ws.dlgCreate') : t('ws.dlgAdd')"
      :hint="t('content.pickHint')"
      @close="dialogOpen = false"
    >
      <div v-if="dialogMode === 'create'">
        <label for="detail-name" class="field">{{ t('ws.dlgName') }}</label>
        <input id="detail-name" v-model="packName" class="input mb-3" :placeholder="t('ws.phName')">
        <label for="detail-game" class="field">{{ t('ws.dlgGame') }}</label>
        <input id="detail-game" v-model="packGame" class="input mb-3" placeholder="3.5.0">
      </div>
      <div v-else>
        <label for="detail-pack" class="field">{{ t('ws.dlgPack') }}</label>
        <UiSelect id="detail-pack" v-model="packId" class="mb-3" :options="packOptions"
          :label="t('ws.dlgPack')" :placeholder="t('pack.select')" />
      </div>
      <div class="flex gap-2">
        <button type="button" class="btn-secondary flex-1" @click="dialogOpen = false">{{ t('cancel') }}</button>
        <button type="button" class="btn-primary flex-1" @click="submitDialog">{{ t('confirm') }}</button>
      </div>
    </UiModal>
  </div>
</template>
