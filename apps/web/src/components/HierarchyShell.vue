<script setup lang="ts">
import { MousePointerClick } from 'lucide-vue-next';
defineProps<{
  empty?: boolean;
  emptyText?: string;
}>();
</script>

<template>
  <div class="workspace-split" :class="{ empty, subnav: !$slots.toolbar }">
    <aside class="surface workspace-list">
      <div v-if="$slots.toolbar" class="flex items-center gap-2 border-b border-gray-800 p-3">
        <slot name="toolbar" />
      </div>
      <div class="workspace-list-body p-2">
        <slot name="list" />
      </div>
      <div v-if="$slots.footer" class="border-t border-gray-100 p-3 dark:border-gray-800">
        <slot name="footer" />
      </div>
    </aside>
    <section class="min-w-0 flex-1 space-y-4">
      <div v-if="empty" class="workspace-placeholder flex min-h-60 flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-gray-700 px-6 text-center text-sm text-gray-400">
        <MousePointerClick :size="28" class="text-brand-500" aria-hidden="true"/>
        {{ emptyText }}
      </div>
      <slot v-else />
    </section>
  </div>
</template>
