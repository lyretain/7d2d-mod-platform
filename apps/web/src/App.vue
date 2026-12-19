<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { navigationFailed } from './router';
import ToastHost from './components/ToastHost.vue';
import ConfirmHost from './components/ConfirmHost.vue';
import UiTooltip from './components/UiTooltip.vue';
import { t } from './i18n';
import { showToast } from './stores/toast';

const router = useRouter();
const reload = () => window.location.reload();

onMounted(() => {
  const url = new URL(window.location.href);
  if (url.searchParams.get('github') === 'bound') {
    showToast(t('auth.githubBound'), 'ok');
    url.searchParams.delete('github');
    const next = url.pathname === '/' ? '/account' : url.pathname;
    router.replace(next + url.search);
  }
});
</script>

<template>
  <div v-if="navigationFailed" class="flex min-h-screen flex-col items-center justify-center gap-4" role="alert">
    <p>{{ t('nav.loadError') }}</p>
    <button class="btn-primary" @click="reload">{{ t('nav.retry') }}</button>
  </div>
  <router-view v-else-if="router.currentRoute.value.matched.length" />
  <div v-else class="grid min-h-screen place-items-center text-sm text-gray-400" role="status">{{ t('nav.loading') }}</div>
  <ConfirmHost />
  <ToastHost />
  <UiTooltip />
</template>
