<script setup lang="ts">
import { ArrowLeft, Plus, RefreshCw, Search, SearchX, X } from 'lucide-vue-next';
import { computed } from 'vue';
import { t } from '../i18n';

const props = defineProps<{
  listPath?: string;
  selected?: string;
  creating?: boolean;
  searchLabel?: string;
  createLabel?: string;
  count?: number;
  listStatus?: string;
  emptyText?: string;
}>();
const query = defineModel<string>('query', { default: '' });
defineEmits<{ create: []; cancel: []; refresh: [] }>();
const browsing = computed(() => Boolean(props.listPath && !props.selected && !props.creating));
</script>

<template>
  <div class="workspace-split" :class="{ browsing, resources: listPath, subnav: !listPath }">
    <aside class="surface workspace-list" :aria-label="searchLabel">
      <div v-if="listPath" class="resource-toolbar flex flex-wrap items-center gap-2 border-b border-gray-800 p-3">
        <label class="relative min-w-0 flex-1">
          <Search class="pointer-events-none absolute top-3.5 left-3 text-gray-400" :size="16" aria-hidden="true" />
          <input v-model="query" type="search" class="input pl-9" :aria-label="searchLabel" :placeholder="searchLabel">
        </label>
        <button type="button" class="icon-button" :aria-label="t('refresh')" :disabled="listStatus === 'nav.loading'" @click="$emit('refresh')">
          <RefreshCw :size="16" :class="{ 'animate-spin': listStatus === 'nav.loading' }" aria-hidden="true" />
        </button>
        <span v-if="count" class="resource-count text-theme-xs text-gray-400 tabular-nums" role="status">
          {{ listStatus ? t(listStatus) : t('resource.count', { n: count }) }}
        </span>
        <button v-if="createLabel && !creating" type="button" class="btn-primary ml-auto" @click="$emit('create')">
          <Plus :size="16" aria-hidden="true" />{{ createLabel }}
        </button>
      </div>
      <div class="workspace-list-body" :class="{ 'p-2': !listPath }">
        <div v-if="listPath && !count" class="flex flex-col items-center gap-3 p-6 text-center text-sm text-gray-400">
          <SearchX v-if="!listStatus" :size="24" aria-hidden="true" />
          <p role="status">{{ listStatus ? t(listStatus) : query.trim() ? t('resource.noMatches') : emptyText }}</p>
          <button v-if="!listStatus && query.trim()" type="button" class="btn-secondary" @click="query = ''">{{ t('ws.reset') }}</button>
        </div>
        <slot v-else name="list" />
      </div>
      <div v-if="$slots.footer" class="border-t border-gray-100 p-3 dark:border-gray-800">
        <slot name="footer" />
      </div>
    </aside>
    <section v-if="!browsing" class="min-w-0 flex-1 space-y-4" :class="{ 'wrap-anywhere': listPath }">
      <div v-if="listPath" class="flex flex-wrap items-center justify-between gap-2">
        <button v-if="creating" type="button" class="btn-secondary" @click="$emit('cancel')">
          <X :size="16" aria-hidden="true" />{{ t('cancel') }}
        </button>
        <router-link v-else :to="listPath" class="inline-flex min-h-11 items-center gap-2 text-sm text-gray-400 hover:text-white">
          <ArrowLeft :size="16" aria-hidden="true" />{{ t('nav.back') }}
        </router-link>
        <slot name="actions" />
      </div>
      <slot />
    </section>
  </div>
</template>

<style scoped>
.resources { gap: 1rem; }
.resources .workspace-list { container: resources / inline-size; }
.browsing { grid-template-columns: minmax(0, 1fr); }
.browsing .workspace-list { position: static; max-height: none; }
.browsing .workspace-list-body { max-height: none; overflow: visible; }
.resource-count { margin-inline: auto 0.5rem; }

@container resources (width < 580px) {
  .resource-count { flex: 1 0 40%; margin: 0; }
  .resource-toolbar label { flex-basis: calc(100% - 52px); }
}
@container resources (width < 340px) {
  .resource-count { flex-basis: auto; }
  .resource-toolbar .btn-primary { flex: 1 0 auto; }
}
@container (width < 760px) {
  .resources:not(.browsing) .workspace-list { display: none; }
}
</style>
