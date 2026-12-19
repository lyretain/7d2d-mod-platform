<script setup lang="ts">
import { PanelLeft, LogOut } from 'lucide-vue-next';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import { useSidebar } from '../composables/useSidebar';
import { i18n, t } from '../i18n';
import { clearToken } from '../stores/session';
import { showToast } from '../stores/toast';
import LangSwitch from './LangSwitch.vue';

const route = useRoute();
const router = useRouter();
const { toggleSidebar, expanded } = useSidebar();
const title = computed(() => {
  void i18n.lang;
  const key = String(route.meta.titleKey || '');
  return key ? t(key) : '';
});
const hint = computed(() => {
  void i18n.lang;
  const key = String(route.meta.hintKey || '');
  return key ? t(key) : '';
});

async function logout() {
  try { await api('/api/v1/auth/logout', { method: 'POST', body: '{}' }); } catch { /* ignore */ }
  clearToken();
  showToast(t('auth.logoutOk'), 'ok');
  router.push('/signin');
}
</script>

<template>
  <header class="sticky top-0 z-30 flex w-full border-b border-gray-800 bg-gray-900">
    <div class="mx-auto flex w-full max-w-(--breakpoint-2xl) items-center justify-between gap-2 px-3 py-3 md:px-6 xl:px-8">
      <div class="flex min-w-0 items-center gap-3">
        <button type="button" id="nav-trigger" class="icon-button" :aria-label="t('nav.menu')" :aria-expanded="expanded" aria-controls="workspace-nav" @click="toggleSidebar">
          <PanelLeft :size="19" />
        </button>
        <div class="min-w-0">
          <h1 class="truncate text-lg font-semibold text-gray-800 dark:text-white/90">{{ title }}</h1>
          <p v-if="hint" class="hidden truncate text-theme-xs text-gray-400 md:block">{{ hint }}</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <LangSwitch />
        <button type="button" class="icon-button" :aria-label="t('logout')" :title="t('logout')" @click="logout"><LogOut :size="18" /></button>
      </div>
    </div>
  </header>
</template>
