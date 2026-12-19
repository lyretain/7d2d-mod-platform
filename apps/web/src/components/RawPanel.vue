<script setup lang="ts">
import { i18n, t } from '../i18n';
import { raw } from '../stores/raw';
import { computed, ref } from 'vue';

const open = ref(false);
const json = computed(() => typeof raw.value === 'string' ? raw.value : JSON.stringify(raw.value, (key, value) =>
  /token|password|secret|^code$/i.test(key) ? '••••' : value, 2));
</script>

<template>
  <details v-if="raw != null" class="mt-5 text-xs text-gray-400" :data-lang="i18n.lang" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary class="cursor-pointer py-3">{{ t('rawResponse') }}</summary>
    <pre v-if="open" class="max-h-80 overflow-auto rounded-lg bg-gray-950 p-3 text-theme-xs text-gray-300">{{ json }}</pre>
  </details>
</template>
