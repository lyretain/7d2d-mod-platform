<script setup lang="ts">
import { computed } from 'vue';
import { currentLang, i18n, setLang, t } from '../i18n';

const lang = computed(() => i18n.lang || currentLang());
</script>

<template>
  <div class="inline-flex overflow-hidden rounded-lg border border-gray-200 dark:border-gray-800">
    <button type="button" lang="zh-CN" :aria-pressed="lang === 'zh'" class="min-h-11 min-w-11 px-2 text-xs font-semibold" :class="lang === 'zh' ? 'bg-brand-500/15 text-brand-500' : 'text-gray-400'" @click="setLang('zh')">{{ t('langZh') }}</button>
    <button type="button" lang="en" :aria-pressed="lang === 'en'" class="min-h-11 min-w-11 px-2 text-xs font-semibold" :class="lang === 'en' ? 'bg-brand-500/15 text-brand-500' : 'text-gray-400'" @click="setLang('en')">{{ t('langEn') }}</button>
  </div>
</template>
