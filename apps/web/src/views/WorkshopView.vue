<script setup lang="ts">
import { computed, defineAsyncComponent, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import { ArrowLeft, Boxes, Check, ChevronRight, Package, Plus, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-vue-next';
import UiModal from '../components/UiModal.vue';
import { useLatestRequest } from '../composables/useLatestRequest';
import { i18n, localeTag, t } from '../i18n';
import { fail, ok } from '../lib/feedback';
import { prettyBytes } from '../lib/format';
import { catalog, invalidatePacks, loadMods, loadPacks, packOptionLabel, type ModRow } from '../stores/catalog';
import { can } from '../stores/session';
import { ensureAdult, isAdultMod, isAdultVerified } from '../stores/adult';
import { showToast } from '../stores/toast';
import R18Badge from '../components/R18Badge.vue';

const WorkshopModView = defineAsyncComponent(() => import('./WorkshopModView.vue'));
const search = useLatestRequest();
const interaction = useLatestRequest();
const route = useRoute();
const router = useRouter();
const query = ref('');
const game = ref('');
const dll = ref('');
const sort = ref('name');
const mods = shallowRef<ModRow[]>([]);
const loading = ref(true);
const loadFailed = ref(false);
const submitting = ref(false);
const filtering = computed(() => !!(query.value || game.value || dll.value || r18Filter.value !== 'all'));
const filtersOpen = ref(false);
const cart = ref<Array<{ modId: string; version: string; name: string; gameVersions: string[] }>>([]);
const dialogOpen = ref(false);
const dialogMode = ref<'create' | 'add'>('create');
const packName = ref('');
const packGame = ref('');
const packId = ref('');
const publish = ref(true);
const r18Filter = ref('all');
let timer: ReturnType<typeof setTimeout> | undefined;
const currentId = computed(() => String(route.params.id || ''));
const modsById = computed(() => {
  const index = new Map(catalog.mods.map((item) => [item.id, item]));
  for (const item of mods.value) index.set(item.id, item);
  return index;
});
const pickedIds = computed(() => new Set(cart.value.map((item) => item.modId)));
const cartHasSlots = computed(() => cart.value.some((item) => modsById.value.get(item.modId)?.contentSlots?.length));

const sorted = computed(() => {
  const collator = new Intl.Collator(localeTag());
  const rows = mods.value.filter((mod) => {
    const adult = isAdultMod(mod);
    if (r18Filter.value === 'hide' && adult) return false;
    if (r18Filter.value === 'only' && !adult) return false;
    return true;
  }).sort((a, b) => {
    if (sort.value === 'downloads') return (b.downloads || 0) - (a.downloads || 0);
    if (sort.value === 'updated') return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    return collator.compare(a.name || a.id, b.name || b.id);
  });
  return rows;
});

function addToCart(modId: string, seen = new Set(pickedIds.value)) {
  if (seen.has(modId)) return;
  seen.add(modId);
  const mod = modsById.value.get(modId);
  if (!mod || !mod.latestVersion) return;
  for (const depId of mod.dependsOn || []) addToCart(depId, seen);
  cart.value.push({
    modId: mod.id,
    version: mod.latestVersion,
    name: mod.name || mod.id,
    gameVersions: mod.gameVersions || []
  });
}

async function toggle(modId: string) {
  const existing = cart.value.findIndex((item) => item.modId === modId);
  if (existing >= 0) {
    cart.value.splice(existing, 1);
    return;
  }
  const mod = modsById.value.get(modId);
  if (!mod || !mod.latestVersion) return showToast(t('ws.noVersion'), 'warn');
  if (isAdultMod(mod) && !isAdultVerified()) {
    if (!await ensureAdult()) return;
  }
  addToCart(modId);
}

async function openDetails(mod: ModRow) {
  const signal = interaction.begin();
  if (isAdultMod(mod) && !isAdultVerified()) {
    if (!await ensureAdult() || signal.aborted) return;
  }
  await router.push(`/workshop/${encodeURIComponent(mod.id)}`);
}

function clearCart() {
  cart.value = [];
}

function scheduleSearch() {
  search.cancel();
  clearTimeout(timer);
  timer = setTimeout(() => load({ silent: true }), 250);
}

function resetFilters() {
  query.value = game.value = dll.value = '';
  r18Filter.value = 'all';
  void load({ silent: true });
}

async function load(opts?: { silent?: boolean }) {
  clearTimeout(timer);
  const signal = search.begin();
  loading.value = true;
  loadFailed.value = false;
  try {
    const params = new URLSearchParams();
    if (query.value.trim()) params.set('q', query.value.trim());
    if (game.value.trim()) params.set('gameVersion', game.value.trim());
    if (dll.value) params.set('dll', dll.value);
    const data = params.size
      ? await api<{ mods: ModRow[] }>(`/api/v1/mods?${params}`, { signal })
      : await loadMods({ silent: true, force: !opts?.silent });
    if (signal.aborted) return;
    if (!data) { loadFailed.value = true; return; }
    mods.value = data.mods || [];
    if (!opts?.silent) showToast(t('ws.loaded'), 'ok');
  } catch (error) {
    if (!signal.aborted) { loadFailed.value = true; fail(error); }
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}

async function openDialog(mode: 'create' | 'add') {
  if (!cart.value.length) return showToast(t('ws.needPick'), 'warn');
  if (!can('pack.publish')) return showToast(t('ws.needAdmin'), 'warn');
  const signal = interaction.begin();
  dialogMode.value = mode;
  if (mode === 'create') {
    if (!packName.value) packName.value = cart.value.map((item) => item.name).slice(0, 2).join(' + ');
    if (!packGame.value) packGame.value = game.value || cart.value[0].gameVersions[0] || '';
    publish.value = !cartHasSlots.value;
  } else {
    if (!await loadPacks({ silent: true }) || signal.aborted || !cart.value.length) return;
    publish.value = false;
  }
  dialogOpen.value = true;
}

async function submitDialog() {
  if (submitting.value) return;
  submitting.value = true;
  const signal = interaction.signal;
  try {
    const entries = cart.value.map((item) => ({ modId: item.modId, version: item.version, required: true }));
    if (!entries.length) throw new Error(t('ws.needPick'));
    let pack;
    if (dialogMode.value === 'create') {
      if (!packName.value.trim() || !packGame.value.trim()) throw new Error(t('ws.needNameGame'));
      pack = await api<{ id: string; name?: string; gameVersion?: string }>('/api/v1/packs', {
        method: 'POST',
        body: JSON.stringify({ name: packName.value.trim(), gameVersion: packGame.value.trim(), entries })
      });
    } else {
      const current = catalog.packs.find((item) => item.id === packId.value);
      if (!current) throw new Error(t('ws.needPack'));
      const merged = new Map((current.entries || []).map((entry) => [entry.modId, entry]));
      entries.forEach((entry) => {
        const prev = merged.get(entry.modId);
        merged.set(entry.modId, { ...entry, contents: prev?.contents });
      });
      pack = await api<{ id: string; name?: string; gameVersion?: string }>('/api/v1/packs', {
        method: 'POST',
        body: JSON.stringify({ id: current.id, name: current.name, gameVersion: current.gameVersion, entries: [...merged.values()] })
      });
    }
    invalidatePacks();
    if (signal.aborted) return;
    const goPick = cartHasSlots.value;
    if (publish.value && !goPick) {
      const release = await api(`/api/v1/packs/${encodeURIComponent(pack.id)}/releases`, {
        method: 'POST',
        body: JSON.stringify({ reason: dialogMode.value === 'create' ? 'workshop.create' : 'workshop.add' })
      });
      if (signal.aborted) return;
      ok(release, dialogMode.value === 'create' ? t('ws.createdPublished') : t('ws.addedPublished'));
    } else {
      ok(pack, dialogMode.value === 'create' ? t('ws.createdDraft') : t('ws.addedDraft'));
    }
    invalidatePacks();
    dialogOpen.value = false;
    clearCart();
    if (goPick) await router.push(`/packs/${encodeURIComponent(pack.id)}`);
  } catch (error) {
    fail(error);
  } finally {
    submitting.value = false;
  }
}

watch(isAdultVerified, (verified, previous) => {
  if (previous !== undefined && !verified) return;
  if (!catalog.mods.length && (query.value.trim() || game.value.trim() || dll.value)) {
    // Filtered results alone cannot resolve dependencies outside the search.
    void loadMods({ silent: true });
  }
  void load({ silent: true });
}, { immediate: true });
onScopeDispose(() => clearTimeout(timer));
</script>

<template>
  <div class="space-y-4" :data-lang="i18n.lang">
    <div :class="{ 'workspace-split': currentId }">
      <section class="surface" :class="{ 'workspace-list workshop-list': currentId }" :aria-label="t('ws.browse')">
        <div class="flex flex-wrap items-center gap-2 p-3 sm:p-4">
          <label class="relative min-w-24 flex-1">
            <Search class="absolute top-3.5 left-3 text-gray-400" :size="16" aria-hidden="true"/>
            <input v-model="query" type="search" class="input pl-9" :aria-label="t('ws.search')" :placeholder="t('ws.phSearch')" @input="scheduleSearch">
          </label>
          <button type="button" class="btn-secondary" :aria-label="t('ws.filters')" :aria-expanded="filtersOpen" aria-controls="workshop-filters" @click="filtersOpen = !filtersOpen">
            <SlidersHorizontal :size="16" :class="{ 'text-brand-400': filtering || filtersOpen }"/>
            <span v-if="!currentId" class="hidden sm:block">{{ t('ws.filters') }}</span>
          </button>
          <button type="button" class="icon-button" :aria-label="t('refresh')" :title="t('refresh')" :disabled="loading" @click="load()"><RefreshCw :size="17" :class="{ 'animate-spin': loading }"/></button>
        </div>
        <div v-show="filtersOpen" id="workshop-filters" class="grid grid-cols-2 gap-3 px-4 pb-4" :class="currentId ? 'overflow-auto' : 'md:grid-cols-4'">
          <div>
            <label class="field" for="filter-game">{{ t('ws.game') }}</label>
            <input id="filter-game" v-model="game" class="input" :placeholder="t('ws.phGame')" @input="scheduleSearch">
          </div>
          <div>
            <label class="field" for="filter-dll">{{ t('ws.type') }}</label>
            <select id="filter-dll" v-model="dll" class="input" @change="load({ silent: true })">
              <option value="">{{ t('ws.all') }}</option>
              <option value="yes">{{ t('ws.dllYes') }}</option>
              <option value="no">{{ t('ws.dllNo') }}</option>
            </select>
          </div>
          <div>
            <label class="field" for="filter-sort">{{ t('ws.sort') }}</label>
            <select id="filter-sort" v-model="sort" class="input">
              <option value="name">{{ t('ws.sortName') }}</option>
              <option value="downloads">{{ t('ws.sortDownloads') }}</option>
              <option value="updated">{{ t('ws.sortUpdated') }}</option>
            </select>
          </div>
          <div>
            <label class="field" for="filter-age">{{ t('r18.filter') }}</label>
            <select id="filter-age" v-model="r18Filter" class="input">
              <option value="all">{{ t('ws.all') }}</option>
              <option value="hide">{{ t('r18.hide') }}</option>
              <option value="only">{{ t('r18.only') }}</option>
            </select>
          </div>
        </div>
        <div class="flex min-h-11 items-center justify-between gap-2 border-y border-gray-800 bg-gray-950/30 px-4 text-xs text-gray-400">
          <span role="status">{{ loading ? t('nav.loading') : loadFailed ? t('nav.loadError') : t('ws.found', { n: sorted.length }) }}</span>
          <button v-if="filtering" class="min-h-11 text-brand-400" @click="resetFilters">{{ t('ws.reset') }}</button>
          <router-link v-else-if="!currentId && can('catalog.write')" to="/mods" class="inline-flex min-h-11 items-center gap-2 text-brand-400">{{ t('nav.mods') }} <ChevronRight :size="14"/></router-link>
        </div>
        <div :class="{ 'workspace-list-body': currentId }" :aria-busy="loading">
          <div v-if="loadFailed" class="p-6 text-center"><button class="btn-secondary" @click="load()">{{ t('nav.retry') }}</button></div>
          <div v-else-if="!loading && !sorted.length" class="flex flex-col items-center gap-3 px-5 py-16 text-center">
            <Boxes class="mb-1 text-brand-500" :size="36" :stroke-width="1.5" />
            <h2 class="text-lg font-semibold">{{ filtering ? t('ws.none') : t('ws.first') }}</h2>
            <p v-if="!filtering" class="max-w-sm text-sm text-gray-400">{{ can('catalog.write') ? t('ws.firstHint') : t('ws.noneMods') }}</p>
            <button v-if="filtering" class="btn-secondary" @click="resetFilters">{{ t('ws.reset') }}</button>
            <a v-else class="btn-secondary mt-2" :href="`/guide?lang=${i18n.lang}`">{{ t('guide') }}</a>
          </div>
          <div v-for="mod in sorted" :key="mod.id" class="mod-entry flex items-center gap-2 border-b border-gray-800 px-3 last:border-0 sm:px-4" :class="currentId === mod.id ? 'bg-brand-500/10' : 'hover:bg-white/[0.035]'">
            <button type="button" class="flex min-w-0 flex-1 items-center gap-3 py-4 text-left" :aria-current="currentId === mod.id ? 'page' : undefined" @click="openDetails(mod)">
              <span v-if="!currentId" class="grid size-11 shrink-0 place-items-center rounded-lg bg-white/5 text-brand-400">
                <component :is="mod.contentSlots?.length ? Boxes : Package" :size="21"/>
              </span>
              <span class="min-w-0 flex-1 space-y-1">
                <span class="flex items-center gap-2 text-sm font-semibold"><span class="truncate">{{ mod.name || mod.id }}</span><R18Badge v-if="isAdultMod(mod)" /></span>
                <span class="block truncate text-xs text-gray-400">
                  v{{ mod.latestVersion || '—' }} · {{ prettyBytes(mod.artifactSize || 0) }}
                  <template v-if="mod.contentSlots?.length"> · {{ t('ws.slotCount', { n: Object.values(mod.contentCounts || {}).reduce((sum, n) => sum + n, 0) }) }}</template>
                  <template v-if="!currentId && mod.author"> · {{ mod.author }}</template>
                </span>
              </span>
              <template v-if="!currentId">
                <span class="hidden max-w-36 truncate text-xs text-gray-400 md:block">{{ mod.gameVersions?.join(', ') || t('ws.noGame') }}</span>
                <span class="hidden w-28 text-right text-xs text-gray-400 tabular-nums sm:block">{{ t('ws.downloads', { n: mod.downloads || 0 }) }}</span>
              </template>
              <ChevronRight :size="15" class="shrink-0 text-gray-500" />
            </button>
            <button v-if="can('pack.publish')" type="button" class="icon-button" :aria-pressed="pickedIds.has(mod.id)" :aria-label="`${t(pickedIds.has(mod.id) ? 'ws.remove' : 'ws.add')} ${mod.name || mod.id}`" :title="t(pickedIds.has(mod.id) ? 'ws.remove' : 'ws.add')" @click="toggle(mod.id)">
              <Check v-if="pickedIds.has(mod.id)" :size="18" class="text-brand-400"/><Plus v-else :size="18"/>
            </button>
          </div>
        </div>
      </section>
      <div v-if="currentId" class="min-w-0">
        <router-link to="/workshop" class="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-gray-400 hover:text-white"><ArrowLeft :size="16"/>{{ t('nav.back') }}</router-link>
        <WorkshopModView :key="currentId" />
      </div>
    </div>
    <div v-if="cart.length" class="sticky bottom-3 z-20 flex flex-col gap-3 rounded-xl border border-brand-500/40 bg-gray-900 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="min-w-0">
        <strong class="text-sm text-gray-800 dark:text-white/90">{{ cart.length ? t('ws.picked', { n: cart.length }) : t('ws.nonePicked') }}</strong>
        <div class="mt-2 flex max-h-24 flex-wrap gap-1.5 overflow-auto">
          <span v-for="item in cart" :key="item.modId" class="chip">
            {{ item.name }}
            <button type="button" class="p-2 text-gray-400" :aria-label="`${t('ws.remove')} ${item.name}`" @click="toggle(item.modId)"><X :size="14"/></button>
          </span>
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn-secondary" @click="clearCart">{{ t('ws.clear') }}</button>
        <button type="button" class="btn-secondary" @click="openDialog('add')">{{ t('ws.addExisting') }}</button>
        <button type="button" class="btn-primary" @click="openDialog('create')">{{ t('ws.createNew') }}</button>
      </div>
    </div>
    <UiModal
      :open="dialogOpen"
      :title="dialogMode === 'create' ? t('ws.dlgCreate') : t('ws.dlgAdd')"
      :hint="dialogMode === 'create' ? t('ws.dlgCreateHint', { n: cart.length }) : t('ws.dlgAddHint')"
      @close="dialogOpen = false"
    >
      <div v-if="dialogMode === 'create'">
        <label class="field">{{ t('ws.dlgName') }}</label>
        <input v-model="packName" class="input mb-3" :placeholder="t('ws.phName')">
        <label class="field">{{ t('ws.dlgGame') }}</label>
        <input v-model="packGame" class="input mb-3" placeholder="3.5.0">
      </div>
      <div v-else>
        <label class="field">{{ t('ws.dlgPack') }}</label>
        <select v-model="packId" class="input mb-3">
          <option value="">{{ t('pack.select') }}</option>
          <option v-for="pack in catalog.packs" :key="pack.id" :value="pack.id">{{ packOptionLabel(pack) }}</option>
        </select>
      </div>
      <label class="mb-4 flex items-center gap-2 text-sm text-gray-500">
        <input v-model="publish" type="checkbox" :disabled="cartHasSlots">
        <span>{{ cartHasSlots ? t('content.pickHint') : t('ws.dlgPublish') }}</span>
      </label>
      <div class="flex gap-2">
        <button type="button" class="btn-secondary flex-1" @click="dialogOpen = false">{{ t('cancel') }}</button>
        <button type="button" class="btn-primary flex-1" :disabled="submitting" @click="submitDialog">{{ t('confirm') }}</button>
      </div>
    </UiModal>
  </div>
</template>

<style scoped>
.mod-entry { content-visibility: auto; contain-intrinsic-size: auto 72px; }
@container (max-width: 759px) {
  .workshop-list { display: none; }
}
</style>
