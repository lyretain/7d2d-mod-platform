<script setup lang="ts">
import AppFooter from '../components/AppFooter.vue';
import AppHeader from '../components/AppHeader.vue';
import AppSidebar from '../components/AppSidebar.vue';
import Backdrop from '../components/Backdrop.vue';
import { useSidebarProvider } from '../composables/useSidebar';

import { t } from '../i18n';

const { wide, isMobileOpen } = useSidebarProvider();
</script>

<template>
  <div class="workspace" :class="{ compact: !wide }">
    <a v-if="!isMobileOpen" href="#workspace-main" class="skip-link">{{ t('nav.skip') }}</a>
    <AppSidebar />
    <Backdrop />
    <div class="flex min-h-screen min-w-0 flex-col" :inert="isMobileOpen">
      <AppHeader />
      <div class="mx-auto flex w-full max-w-(--breakpoint-2xl) flex-1 flex-col p-4 md:p-6 xl:p-8">
        <main id="workspace-main" tabindex="-1" class="flex-1">
          <slot />
        </main>
        <AppFooter class="mt-8" />
      </div>
    </div>
  </div>
</template>
