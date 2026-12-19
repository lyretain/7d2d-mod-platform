<script setup lang="ts">
import BrandMark from '../components/BrandMark.vue';
import OutpostScene from '../components/OutpostScene.vue';
import GitHubRepoLink from '../components/GitHubRepoLink.vue';
import LangSwitch from '../components/LangSwitch.vue';
import { i18n, t } from '../i18n';

defineProps<{ title: string; lead?: string }>();
</script>

<template>
  <div class="grid min-h-dvh bg-gray-950 lg:grid-cols-2" :data-lang="i18n.lang">
    <aside class="relative hidden flex-col overflow-hidden bg-[#181e23] lg:flex">
      <div class="relative z-10 p-[5vw] pb-0">
        <BrandMark/>
        <h2 class="mt-[8vh] text-balance text-[clamp(32px,3.2vw,60px)] leading-tight font-semibold tracking-tight">{{ t('gate.headline') }}</h2>
        <p class="mt-5 max-w-md text-base leading-relaxed text-gray-300">{{ t('gate.description') }}</p>
      </div>
      <OutpostScene class="min-h-80 w-full flex-1" />
    </aside>
    <div class="flex min-w-0 flex-col gap-8 px-6 py-6 sm:px-10">
      <header class="flex items-center justify-between gap-3 lg:justify-end">
        <BrandMark class="lg:hidden"/>
        <LangSwitch />
      </header>
      <main class="mx-auto my-auto w-full max-w-[25rem]">
        <h1 class="text-title-sm font-semibold tracking-tight text-white">{{ title }}</h1>
        <p v-if="lead" class="mt-2 mb-7 text-sm text-gray-400">{{ lead }}</p>
        <slot />
      </main>
      <footer class="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-gray-400">
        <router-link to="/about" class="hover:text-brand-400">{{ t('about.downloads') }}</router-link>
        <a :href="`/guide?lang=${i18n.lang}`" class="hover:text-brand-400">{{ t('guide') }}</a>
        <GitHubRepoLink :labeled="false" />
      </footer>
    </div>
  </div>
</template>
