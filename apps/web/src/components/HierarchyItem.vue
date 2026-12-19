<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next';
import type { Component } from 'vue';

defineProps<{
  title: string;
  hint?: string;
  active?: boolean;
  icon?: Component;
  identifier?: string;
  badge?: string;
  positive?: boolean;
}>();
</script>

<template>
  <button
    v-if="icon"
    type="button"
    class="resource-row grid w-full items-center gap-x-3 gap-y-1 border-b border-gray-800 p-4 text-left transition-colors last:border-0 focus-visible:-outline-offset-2"
    :class="active ? 'bg-brand-500/10 text-brand-400' : 'text-gray-100 hover:bg-white/5'"
    :aria-current="active ? 'page' : undefined"
    :title="title"
  >
    <span class="resource-icon grid size-10 place-items-center rounded-lg bg-white/5 text-brand-400">
      <component :is="icon" :size="20" aria-hidden="true" />
    </span>
    <span class="resource-name min-w-0">
      <span class="block truncate text-sm font-semibold">{{ title }}</span>
      <span v-if="identifier && identifier !== title" class="resource-id mt-1 block truncate font-mono text-theme-xs text-gray-500">{{ identifier }}</span>
    </span>
    <span class="resource-hint min-w-0 wrap-anywhere text-theme-xs text-gray-400">{{ hint }}</span>
    <span v-if="badge" :title="badge" class="resource-badge max-w-full truncate justify-self-end rounded-full px-2 py-1 text-theme-xs font-medium tabular-nums"
      :class="positive ? 'bg-success-500/10 text-success-500' : 'bg-white/5 text-gray-300'">
      {{ badge }}
    </span>
    <ChevronRight class="resource-arrow text-gray-500" :size="16" aria-hidden="true" />
  </button>
  <button
    v-else
    type="button"
    class="mb-1 flex min-h-11 w-full flex-col justify-center gap-1 rounded-lg px-3 py-2.5 text-left transition-colors"
    :aria-current="active ? 'page' : undefined"
    :class="active ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-gray-50 dark:hover:bg-white/5'"
  >
    <span class="max-w-full truncate text-sm font-medium" :class="active ? 'text-brand-400' : 'text-gray-100'">{{ title }}</span>
    <span v-if="hint" class="text-theme-xs text-gray-500">{{ hint }}</span>
  </button>
</template>

<style scoped>
.resource-row {
  grid-template-columns: 2.5rem minmax(0, 1fr) minmax(0, 1fr) 9rem 1rem;
  grid-template-areas: "icon name hint badge arrow";
}
.resource-icon { grid-area: icon; }
.resource-name { grid-area: name; }
.resource-hint { grid-area: hint; }
.resource-badge { grid-area: badge; }
.resource-arrow { grid-area: arrow; }

@container resources (width < 640px) {
  .resource-row {
    grid-template-columns: minmax(0, 1fr) fit-content(58%) 1rem;
    grid-template-areas: "name badge arrow" "hint hint arrow";
    gap: .25rem .5rem;
    padding: .75rem;
  }
  .resource-icon, .resource-id { display: none; }
  .resource-hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
</style>
