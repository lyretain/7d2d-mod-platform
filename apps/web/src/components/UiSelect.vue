<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import { Search, X } from 'lucide-vue-next';
import { t } from '../i18n';

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  id?: string;
  label: string;
  placeholder?: string;
  options: { value: string; label: string }[];
  disabled?: boolean;
}>();
const model = defineModel<string>({ required: true });
const fallbackId = useId();
const select = useTemplateRef('select');
const query = ref('');
const searchable = computed(() => !props.disabled && props.options.length > 8);
const term = computed(() => query.value.trim().toLowerCase());
const matches = computed(() => term.value
  ? props.options.filter(item => `${item.label} ${item.value}`.toLowerCase().includes(term.value))
  : props.options);
const current = computed(() => props.options.find(item => item.value === model.value));
watch([model, searchable], () => { query.value = ''; });

function clearSearch(event: KeyboardEvent) {
  if (!query.value) return;
  event.preventDefault();
  event.stopPropagation();
  query.value = '';
}

function acceptSearch(event: KeyboardEvent) {
  if (event.isComposing) return;
  event.preventDefault();
  if (matches.value.length === 1) {
    model.value = matches.value[0].value;
    query.value = '';
  }
  select.value?.focus();
}
</script>

<template>
  <div v-if="searchable" class="mb-2">
    <div class="relative">
      <Search :size="16" aria-hidden="true" class="pointer-events-none absolute top-3.5 left-3 text-gray-400" />
      <input v-model="query" class="input pr-11 pl-9" type="search" autocomplete="off"
        :placeholder="t('control.search', { field: label })" :aria-label="t('control.search', { field: label })"
        :aria-controls="id || fallbackId"
        @keydown.down.prevent="select?.focus()"
        @keydown.enter="acceptSearch"
        @keydown.esc="clearSearch">
      <button v-if="query" type="button" class="icon-button absolute top-0 right-0" :aria-label="t('control.reset')" @click="query = ''">
        <X :size="16" aria-hidden="true" />
      </button>
    </div>
    <p v-if="term" class="mt-1 text-xs text-gray-400" role="status">
      {{ matches.length ? t('resource.count', { n: matches.length }) : t('resource.noMatches') }}
    </p>
  </div>
  <select ref="select" v-model="model" v-bind="$attrs" :id="id || fallbackId" class="input"
    :disabled="disabled" :aria-label="label" @change="query = ''">
    <option v-if="placeholder" value="">{{ placeholder }}</option>
    <!-- Keep an unmatched selection valid without listing it as a result. -->
    <option v-if="current && !matches.includes(current)" :value="current.value" hidden>{{ current.label }}</option>
    <option v-for="item in matches" :key="item.value" :value="item.value">{{ item.label }}</option>
  </select>
</template>

<style scoped>
input::-webkit-search-cancel-button { appearance: none; }
</style>
