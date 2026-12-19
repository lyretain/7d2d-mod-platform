<script setup lang="ts">
import { i18n, t } from '../i18n';
import { fmt } from '../lib/format';

defineProps<{
  rows: Record<string, unknown>[];
  cols: string[];
  selected?: number;
  onPick?: (row: Record<string, unknown>, index: number) => void;
}>();
</script>

<template>
  <div class="max-h-[65dvh] overflow-auto rounded-xl border border-gray-800">
    <p v-if="!rows.length" class="px-4 py-8 text-center text-sm text-gray-500">{{ t('empty') }}</p>
    <table v-else class="w-full text-left text-theme-sm">
      <thead class="sticky top-0 bg-gray-800 text-gray-400">
        <tr>
          <th v-for="col in cols" :key="col + i18n.lang" scope="col" class="whitespace-nowrap px-3 py-2.5 font-semibold">{{ t('col.' + col) }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in rows"
          :key="index"
          class="border-t border-gray-800"
          :tabindex="onPick ? 0 : undefined"
          :style="{ cursor: onPick ? 'pointer' : undefined }"
          :class="selected === index ? 'bg-brand-500/10' : 'hover:bg-gray-50 dark:hover:bg-white/5'"
          @click="onPick?.(row, index)"
          @keydown.enter="onPick?.(row, index)"
        >
          <td v-for="col in cols" :key="col" class="whitespace-nowrap px-3 py-2.5 text-gray-700 dark:text-gray-300">
            {{ fmt(col, row[col], t('yes'), t('no')) }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
