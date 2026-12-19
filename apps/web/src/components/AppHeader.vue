<script setup lang="ts">
import { PanelLeft, LogOut, Menu, Gamepad2 } from 'lucide-vue-next';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import { useSidebar } from '../composables/useSidebar';
import { t } from '../i18n';
import { clearToken } from '../stores/session';
import { showToast } from '../stores/toast';
import LangSwitch from './LangSwitch.vue';
import OutpostScene from './OutpostScene.vue';

const route = useRoute();
const router = useRouter();
const { toggleSidebar, expanded, isDesktop } = useSidebar();
const workshop = computed(() => route.name === 'workshop' && !route.params.id);
const title = computed(() => t(String(route.meta.titleKey || '')));
const hint = computed(() => t(String(route.meta.hintKey || '')));

async function logout() {
  try { await api('/api/v1/auth/logout', { method: 'POST', body: '{}' }); } catch { /* ignore */ }
  clearToken();
  showToast(t('auth.logoutOk'), 'ok');
  router.push('/signin');
}
</script>

<template>
  <header class="top-0 z-30 border-b border-gray-800 bg-gray-900" :class="workshop ? 'workshop-header relative isolate' : 'sticky'">
    <div v-if="workshop" class="panorama">
      <OutpostScene class="size-full" viewBox="0 134 800 336" preserveAspectRatio="xMidYMid slice" />
    </div>
    <div class="mx-auto max-w-(--breakpoint-2xl) px-4 md:px-6 xl:px-8">
      <div class="flex min-h-[72px] items-center justify-between gap-2">
        <div class="-ml-2.5 flex min-w-0 items-center gap-1 min-[380px]:gap-2">
          <button type="button" id="nav-trigger" class="icon-button" :aria-label="t('nav.menu')" :aria-expanded="expanded" aria-controls="workspace-nav" @click="toggleSidebar">
            <component :is="isDesktop ? PanelLeft : Menu" :size="20" aria-hidden="true" />
          </button>
          <span class="mr-2 hidden h-5 border-l border-white/15 min-[380px]:block" aria-hidden="true"></span>
          <span v-if="workshop" class="flex items-center gap-2 truncate text-xs font-semibold tracking-[.12em] text-brand-400 uppercase">
            <Gamepad2 :size="18" class="hidden sm:block" aria-hidden="true" />7 Days to Die
          </span>
          <div v-else class="min-w-0 py-3">
            <h1 class="truncate text-base font-semibold tracking-tight text-white min-[380px]:text-lg">{{ title }}</h1>
            <p v-if="hint" class="hidden truncate text-[13px] text-gray-400 md:block">{{ hint }}</p>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2" :class="{ 'header-actions': workshop }">
          <LangSwitch />
          <button type="button" class="icon-button" :aria-label="t('logout')" @click="logout"><LogOut :size="18" aria-hidden="true" /></button>
        </div>
      </div>
      <div v-if="workshop" class="pb-6 sm:pb-8">
        <h1 class="text-[clamp(1.75rem,3vw,2.4rem)] leading-tight font-bold tracking-tight text-white">{{ title }}</h1>
        <p class="mt-2 hidden max-w-[52%] text-sm text-gray-300 sm:block">{{ hint }}</p>
      </div>
    </div>
  </header>
</template>

<style scoped>
.workshop-header { background: #191e23; }
.panorama {
  position: absolute;
  inset: 0 max(5.5rem, (100% - 96rem) / 2 + 5.5rem) 0 auto;
  z-index: -1;
  width: min(62%, 36rem);
  mask-image: linear-gradient(90deg, transparent, black 35%, black 80%, transparent);
  overflow: hidden;
  pointer-events: none;
}
.panorama::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(#0d1115a8, transparent 60%, #0d11154d);
}
.header-actions { border-radius: .65rem; background: rgb(13 17 21 / 87%); }
@media (max-width: 639px) {
  .panorama { right: 0; width: 66%; mask-image: linear-gradient(90deg, transparent, black 66%); }
  .panorama svg { transform: translateY(1.4rem); }
  .panorama::after { background: linear-gradient(#191e23 22%, transparent 78%); }
}
</style>
