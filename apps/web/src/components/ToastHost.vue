<script setup lang="ts">
import { toast } from '../stores/toast';
</script>

<template>
  <div
    v-if="toast.visible"
    :role="toast.kind === 'err' ? 'alert' : 'status'"
    class="pointer-events-none fixed top-4 left-1/2 z-99999 min-w-60 max-w-[min(560px,calc(100%_-_32px))] -translate-x-1/2 rounded-lg border bg-gray-950 px-4 py-3 text-theme-sm wrap-anywhere shadow-theme-lg"
    :class="{
      'border-success-500/50 text-success-500': toast.kind === 'ok',
      'border-error-500/50 text-error-500': toast.kind === 'err',
      'border-warning-500/50 text-warning-500': toast.kind === 'warn'
    }"
  >
    {{ toast.text }}
  </div>
</template>
