<script setup lang="ts">
defineProps<{
  title: string;
  hint?: string;
  active?: boolean;
}>();
</script>

<template>
  <button
    type="button"
    class="mb-1 flex min-h-11 w-full flex-col justify-center gap-1 rounded-lg px-3 py-2.5 text-left transition-colors"
    :aria-current="active ? 'page' : undefined"
    :class="active ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-gray-50 dark:hover:bg-white/5'"
  >
    <span class="max-w-full truncate text-sm font-medium" :class="active ? 'text-brand-400' : 'text-gray-100'">{{ title }}</span>
    <span v-if="hint" class="text-theme-xs text-gray-500">{{ hint }}</span>
  </button>
</template>
