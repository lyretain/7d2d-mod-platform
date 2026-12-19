<script setup lang="ts">
defineProps<{ compact?: boolean }>();
</script>

<template>
  <span class="inline-flex items-center gap-2.5 text-xl font-bold tracking-tight text-white">
    <svg viewBox="0 0 36 40" class="h-9 w-8 shrink-0 text-brand-500" fill="currentColor" aria-hidden="true">
      <path d="M2 9 16 1v8l-7 4v5l7-4v8l-7 4v3l7 4v6L2 31zM34 9 20 1v8l7 4v3l-7 4v8l7-4v5l-7 4v6l14-8z"/>
    </svg>
    <span v-if="!compact">Hordepin</span>
  </span>
</template>
