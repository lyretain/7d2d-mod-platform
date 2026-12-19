<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import { ArrowLeft, Boxes, LayoutGrid, List, RefreshCw, Search, SlidersHorizontal, Upload, X } from 'lucide-vue-next';
import UiModal from '../components/UiModal.vue';
import UiChoice from '../components/UiChoice.vue';
import UiSelect from '../components/UiSelect.vue';
import { useLatestRequest } from '../composables/useLatestRequest';
import { useSidebar } from '../composables/useSidebar';
import { i18n, localeTag, t } from '../i18n';
import { fail, ok } from '../lib/feedback';
import { catalog, invalidatePacks, loadMods, loadPacks, packOptions, type ModRow } from '../stores/catalog';
import { can } from '../stores/session';
import { ensureAdult, isAdultMod, isAdultVerified } from '../stores/adult';
import { showToast } from '../stores/toast';
import WorkshopEntry from '../components/WorkshopEntry.vue';
import SelectionDock from '../components/SelectionDock.vue';

const WorkshopModView = defineAsyncComponent(() => import('./WorkshopModView.vue'));
const search = useLatestRequest();
const interaction = useLatestRequest();
const { isDesktop } = useSidebar();
const route = useRoute();
const router = useRouter();
const query = ref('');
const game = ref('');
const dll = ref('');
const side = ref('');
const r18Filter = ref('all');
const sort = ref('name');
const sorts = [
  { id: 'name', label: 'ws.sortAll' },
  { id: 'updated', label: 'ws.sortUpdated' },
  { id: 'downloads', label: 'ws.popular' }
];
const views = ['grid', 'list'] as const;
const view = ref<typeof views[number]>(localStorage.getItem('hordepin.workshopView') === 'list' ? 'list' : 'grid');
watch(view, value => localStorage.setItem('hordepin.workshopView', value));
const searchBox = useTemplateRef('searchBox');
const mods = shallowRef<ModRow[]>([]);
const loading = ref(true);
const loadFailed = ref(false);
const submitting = ref(false);
const filters = computed(() => [
  { control: game, label: game.value.trim() ? t('ws.selectGame', { version: game.value.trim() }) : '' },
  { control: dll, label: dll.value ? t(dll.value === 'yes' ? 'ws.dllYes' : 'ws.dllNo') : '' },
  { control: side, label: side.value ? t(`ws.${side.value}`) : '' },
  { control: r18Filter, label: r18Filter.value !== 'all' ? t(`r18.${r18Filter.value}`) : '' }
].filter(filter => filter.label));
const filtering = computed(() => !!(query.value.trim() || filters.value.length));
const filtersOpen = ref(false);
const cart = ref<Array<{ modId: string; version: string; name: string; gameVersions: string[] }>>([]);
const dialogOpen = ref(false);
const dialogMode = ref<'create' | 'add'>('create');
const packName = ref('');
const packGame = ref('');
const packId = ref('');
const publish = ref(true);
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
    if (side.value && (mod.installSide || 'both') !== side.value) return false;
    const adult = isAdultMod(mod);
    if (r18Filter.value === 'hide' && adult) return false;
    if (r18Filter.value === 'only' && !adult) return false;
    return true;
  }).sort((a, b) => {
    if (sort.value === 'downloads' && a.downloads !== b.downloads) return (b.downloads || 0) - (a.downloads || 0);
    if (sort.value === 'updated' && a.updatedAt !== b.updatedAt) return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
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
  packName.value = packGame.value = packId.value = '';
}

function focusSearch(event: KeyboardEvent) {
  if (event.key !== '/' || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
  if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]')) return;
  if (!searchBox.value?.getClientRects().length || document.querySelector('dialog[open], [aria-modal="true"]')) return;
  event.preventDefault();
  searchBox.value.focus();
}
onMounted(() => window.addEventListener('keydown', focusSearch));
onScopeDispose(() => window.removeEventListener('keydown', focusSearch));

function scheduleSearch() {
  search.cancel();
  clearTimeout(timer);
  timer = setTimeout(() => load({ silent: true }), 250);
}

function resetFilters() {
  const reload = !!(query.value || game.value || dll.value);
  query.value = game.value = dll.value = side.value = '';
  r18Filter.value = 'all';
  if (reload) void load({ silent: true });
}

function removeFilter(filter: typeof filters.value[number]) {
  filter.control.value = filter.control === r18Filter ? 'all' : '';
  if (filter.control === game || filter.control === dll) void load({ silent: true });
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
      <section :class="{ 'surface workspace-list workshop-list': currentId }" :aria-label="t('ws.browse')">
        <div class="search-bar flex items-center gap-2" :class="{ 'p-3': currentId }">
          <label class="relative min-w-24 flex-1">
            <Search class="pointer-events-none absolute top-3 left-3.5 text-gray-400" :size="19" aria-hidden="true"/>
            <input ref="searchBox" v-model="query" type="search" class="input pl-11" :aria-label="t('ws.search')" aria-keyshortcuts="/" :placeholder="currentId || !isDesktop ? t('ws.search') : t('ws.phSearch')" @input="scheduleSearch">
            <kbd v-if="!query && !currentId" aria-hidden="true" class="pointer-events-none absolute top-2.5 right-3 hidden size-6 place-items-center rounded border border-gray-700 text-sm text-gray-400 sm:grid">/</kbd>
          </label>
          <button type="button" class="btn-secondary shrink-0" :aria-label="t('ws.filters')" :aria-expanded="filtersOpen" aria-controls="workshop-filters" @click="filtersOpen = !filtersOpen">
            <SlidersHorizontal :size="17" :class="{ 'text-brand-400': filters.length || filtersOpen }" aria-hidden="true"/>
            <span v-if="!currentId" class="hidden sm:block">{{ t('ws.filters') }}</span>
          </button>
          <button type="button" class="icon-button" :aria-label="t('refresh')" :disabled="loading" @click="load()"><RefreshCw :size="17" :class="{ 'animate-spin': loading }" aria-hidden="true"/></button>
          <router-link v-if="!currentId && can('catalog.write')" class="btn-primary shrink-0" to="/mods?create=1" :aria-label="t('ws.upload')">
            <Upload :size="17" aria-hidden="true" /><span class="hidden sm:block">{{ t('ws.upload') }}</span>
          </router-link>
        </div>
        <div v-show="filtersOpen" id="workshop-filters" class="grid grid-cols-2 gap-3" :class="currentId ? 'overflow-auto px-3 pb-3' : 'surface mt-3 p-4 md:grid-cols-4'">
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
            <label class="field" for="filter-side">{{ t('ws.side') }}</label>
            <select id="filter-side" v-model="side" class="input">
              <option value="">{{ t('ws.all') }}</option>
              <option v-for="value in ['both','client','server']" :key="value" :value="value">{{ t(`ws.${value}`) }}</option>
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
        <div v-if="filters.length" class="mt-2 flex flex-wrap items-center gap-2 text-xs" :class="{ 'px-3 pb-2': currentId }">
          <button v-for="filter in filters" :key="filter.label" type="button" class="chip min-h-9" @click="removeFilter(filter)">
            <span class="truncate">{{ filter.label }}</span><X :size="14" class="shrink-0" aria-hidden="true"/>
          </button>
          <button type="button" class="min-h-11 px-1 text-gray-400 hover:text-white" @click="resetFilters">{{ t('ws.reset') }}</button>
        </div>
        <div v-if="!currentId" class="catalog-toolbar">
          <div class="sorts" role="group" :aria-label="t('ws.sort')">
            <button v-for="option in sorts" :key="option.id" type="button" :aria-pressed="sort === option.id" @click="sort = option.id">
              {{ t(option.label) }}
              <span v-if="option.id === 'name' && !loadFailed && !loading" class="count">{{ sorted.length }}</span>
            </button>
          </div>
          <div class="views" role="group" :aria-label="t('ws.browse')">
            <button v-for="mode in views" :key="mode" type="button" class="icon-button" :aria-label="t(`ws.${mode}`)" :aria-pressed="view === mode" @click="view = mode">
              <component :is="mode === 'grid' ? LayoutGrid : List" :size="18" aria-hidden="true"/>
            </button>
          </div>
        </div>
        <p role="status" :class="currentId ? 'border-y border-gray-800 bg-gray-950/30 px-4 py-2 text-xs text-gray-400' : 'sr-only'">
          {{ loading ? t('nav.loading') : loadFailed ? t('nav.loadError') : t('ws.found', { n: sorted.length }) }}
        </p>
        <div :class="currentId ? 'workspace-list-body' : view === 'grid' ? 'catalog-grid' : 'surface'" :aria-busy="loading">
          <div v-if="loadFailed" class="col-span-full p-6 text-center">
            <p class="mb-3 text-sm text-gray-400">{{ t('nav.loadError') }}</p>
            <button class="btn-secondary" @click="load()">{{ t('nav.retry') }}</button>
          </div>
          <template v-else-if="loading && !mods.length">
            <div v-for="n in 6" :key="n" class="surface animate-pulse p-4" aria-hidden="true">
              <div class="mb-3 h-5 w-1/2 rounded bg-white/10"></div>
              <div class="h-3 w-3/4 rounded bg-white/5"></div>
              <div v-if="!currentId && view === 'grid'" class="mt-12 h-3 rounded bg-white/5"></div>
            </div>
          </template>
          <div v-else-if="!sorted.length" class="col-span-full flex flex-col items-center gap-3 px-5 py-16 text-center">
            <Boxes class="mb-1 text-brand-500" :size="36" :stroke-width="1.5" />
            <h2 class="text-lg font-semibold">{{ filtering ? t('ws.none') : t('ws.first') }}</h2>
            <p v-if="!filtering" class="max-w-sm text-sm text-gray-400">{{ can('catalog.write') ? t('ws.firstHint') : t('ws.noneMods') }}</p>
            <button v-if="filtering" class="btn-secondary" @click="resetFilters">{{ t('ws.reset') }}</button>
            <a v-else class="btn-secondary mt-2" :href="`/guide?lang=${i18n.lang}`">{{ t('guide') }}</a>
          </div>
          <template v-else>
            <WorkshopEntry v-for="mod in sorted" :key="mod.id" :mod="mod" :layout="currentId ? 'compact' : view"
              :selected="pickedIds.has(mod.id)" :selectable="can('pack.publish')" :active="currentId === mod.id"
              @open="openDetails(mod)" @toggle="toggle(mod.id)" />
          </template>
        </div>
      </section>
      <div v-if="currentId" class="min-w-0">
        <router-link to="/workshop" class="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-gray-400 hover:text-white"><ArrowLeft :size="16"/>{{ t('nav.back') }}</router-link>
        <WorkshopModView :key="currentId" :selected="pickedIds.has(currentId)" @toggle="toggle" />
      </div>
    </div>
    <SelectionDock v-if="cart.length && can('pack.publish')" :items="cart"
      @remove="toggle" @clear="clearCart" @add="openDialog('add')" @create="openDialog('create')" />
    <UiModal
      :open="dialogOpen"
      :title="dialogMode === 'create' ? t('ws.dlgCreate') : t('ws.dlgAdd')"
      :hint="dialogMode === 'create' ? t('ws.dlgCreateHint', { n: cart.length }) : t('ws.dlgAddHint')"
      @close="dialogOpen = false"
    >
      <div v-if="dialogMode === 'create'">
        <label class="field" for="cart-name">{{ t('ws.dlgName') }}</label>
        <input id="cart-name" v-model="packName" class="input mb-3" :placeholder="t('ws.phName')">
        <label class="field" for="cart-game">{{ t('ws.dlgGame') }}</label>
        <input id="cart-game" v-model="packGame" class="input mb-3" placeholder="3.5.0">
      </div>
      <div v-else>
        <label class="field" for="cart-pack">{{ t('ws.dlgPack') }}</label>
        <UiSelect id="cart-pack" v-model="packId" class="mb-3" :options="packOptions"
          :label="t('ws.dlgPack')" :placeholder="t('pack.select')" />
      </div>
      <UiChoice v-model="publish" kind="switch" class="mb-4" :disabled="cartHasSlots || submitting">
        {{ cartHasSlots ? t('content.pickHint') : t('ws.dlgPublish') }}
      </UiChoice>
      <div class="flex gap-2">
        <button type="button" class="btn-secondary flex-1" @click="dialogOpen = false">{{ t('cancel') }}</button>
        <button type="button" class="btn-primary flex-1" :disabled="submitting" @click="submitDialog">{{ t('confirm') }}</button>
      </div>
    </UiModal>
  </div>
</template>

<style scoped>
.search-bar input { background: var(--surface); }
.search-bar .btn-secondary { border: 1px solid var(--color-gray-700); }
.search-bar .btn-secondary[aria-expanded=true] { border-color: var(--color-brand-500); }
.catalog-toolbar, .sorts, .views { display: flex; align-items: center; }
.catalog-toolbar { justify-content: space-between; gap: .5rem; margin: 1.125rem 0; border-bottom: 1px solid var(--color-gray-800); }
.sorts { gap: clamp(.8rem, 3cqw, 2rem); min-width: 0; }
.sorts button {
  display: inline-flex;
  align-items: center;
  gap: .5rem;
  min-height: 3.5rem;
  margin-bottom: -1px;
  font-size: .875rem;
  font-weight: 500;
  color: var(--color-gray-400);
  border-bottom: 2px solid transparent;
}
.sorts button:hover { color: white; }
.sorts button[aria-pressed=true] { border-color: var(--color-brand-500); color: var(--color-brand-400); }
.count { background: rgb(255 255 255 / 7%); border-radius: .4rem; font-size: .75rem; padding: .1rem .45rem; font-variant-numeric: tabular-nums; }
.views button[aria-pressed=true] { color: var(--color-brand-400); background: rgb(246 181 71 / .1); }
.catalog-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 18.75rem), 1fr)); gap: 1rem; }
@container (max-width: 560px) {
  .catalog-toolbar { margin: .65rem 0 .85rem; }
  .sorts { gap: .85rem; }
  .sorts button { font-size: .8125rem; min-height: 3rem; }
  .count { display: none; }
  .views button { width: 2.75rem; }
  .catalog-grid { gap: .75rem; }
  .search-bar .btn-secondary, .search-bar .btn-primary { width: 2.75rem; }
}
@container (max-width: 370px) {
  .sorts { gap: .6rem; }
  .sorts button { font-size: .75rem; }
}
@container (max-width: 759px) {
  .workshop-list { display: none; }
}
</style>
