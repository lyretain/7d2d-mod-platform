<script setup lang="ts">
import { BookOpen, Download } from 'lucide-vue-next';
import BrandMark from '../components/BrandMark.vue';
import OutpostScene from '../components/OutpostScene.vue';
import GitHubRepoLink from '../components/GitHubRepoLink.vue';
import LangSwitch from '../components/LangSwitch.vue';
import { i18n, t } from '../i18n';

defineProps<{ title: string; lead?: string }>();
</script>

<template>
  <div class="auth-page relative grid min-h-dvh grid-rows-[auto_1fr] bg-gray-950 lg:grid-cols-[53fr_47fr] lg:grid-rows-1" :data-lang="i18n.lang">
    <header class="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3">
      <BrandMark />
      <LangSwitch class="language bg-gray-950/80" />
    </header>
    <div class="landscape relative flex min-w-0 flex-col overflow-hidden bg-[#181e23]">
      <div class="intro hidden lg:block">
        <p class="text-[clamp(2.25rem,3.5vw,4rem)] leading-[1.15] font-semibold tracking-tight text-balance text-white">{{ t('gate.headline') }}</p>
        <p class="mt-4 max-w-md text-base leading-relaxed text-pretty text-gray-300">{{ t('gate.description') }}</p>
      </div>
      <div class="scene relative mt-auto w-full" aria-hidden="true">
        <OutpostScene class="absolute inset-0 size-full" preserveAspectRatio="xMidYMid slice" />
      </div>
    </div>
    <div class="panel flex min-w-0 flex-col gap-5 lg:gap-8">
      <main class="mx-auto my-auto w-full max-w-[26rem]">
        <div class="mb-4 sm:mb-7">
          <div class="flex flex-wrap items-center justify-between gap-x-3">
            <h1 class="text-[clamp(1.625rem,3vw,2.125rem)] leading-tight font-semibold tracking-tight text-white">{{ title }}</h1>
            <slot name="action" />
          </div>
          <p v-if="lead" class="mt-1.5 text-sm leading-relaxed text-pretty text-gray-400">{{ lead }}</p>
        </div>
        <slot />
      </main>
      <footer class="flex flex-wrap items-center justify-center gap-x-3 text-sm text-gray-400 sm:gap-x-5">
        <router-link to="/about"><Download :size="16" aria-hidden="true" />{{ t('about.downloads') }}</router-link>
        <a :href="`/guide?lang=${i18n.lang}`"><BookOpen :size="16" aria-hidden="true" />{{ t('guide') }}</a>
        <GitHubRepoLink :labeled="false" :size="18" />
      </footer>
    </div>
  </div>
</template>

<style scoped>
.auth-page {
  --gutter: clamp(1.25rem, 5vw, 5.5rem);
  --top: max(0.75rem, env(safe-area-inset-top));
}
header {
  padding: var(--top) var(--gutter) 0;
}
.language :deep(button:focus-visible) { outline-offset: -3px; }
.landscape { padding-top: calc(var(--top) + 1.5rem); }
.scene { height: clamp(5.5rem, 17svh, 11rem); }
.scene::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(#181e23, transparent 40%, transparent 75%, var(--color-gray-950));
}
.panel {
  padding: 1rem var(--gutter) max(.75rem, env(safe-area-inset-bottom));
}
footer a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: .45rem;
  min-height: 2.75rem;
  min-width: 2.75rem;
  transition: color .15s;
}
footer a:hover { color: var(--color-brand-400); }
@media (max-width: 359px) {
  .auth-page[data-lang="en"] h1 { font-size: 1.3125rem; }
  footer :deep(.lucide-download), footer :deep(.lucide-book-open) { display: none; }
}
@media (min-width: 640px) and (max-width: 1023px) and (max-height: 500px) {
  .auth-page {
    --gutter: 1.25rem;
    grid-template-columns: 44fr 56fr;
    grid-template-rows: 1fr;
  }
  header { width: 44%; }
  .scene { height: auto; aspect-ratio: 4 / 3; }
  .scene::after { background: linear-gradient(#181e23, transparent 25%); }
}
@media (min-width: 1024px) {
  .auth-page { --top: clamp(1.5rem, 4vh, 3rem); }
  .landscape {
    container-type: inline-size;
    padding-top: clamp(8rem, 18vh, 14rem);
  }
  .intro { padding-inline: var(--gutter); }
  .scene {
    flex: 1;
    min-height: 18rem;
    max-height: 100cqw;
  }
  .scene::after { background: linear-gradient(#181e23, transparent 26%); }
  .panel { padding-block: calc(var(--top) + 4rem) var(--top); }
}

/* Shared only by the slotted authentication forms. */
main :deep(.field) {
  color: var(--color-gray-200);
  font-size: .875rem;
  line-height: 1.25rem;
  font-weight: 500;
}
main :deep(.auth-control) { position: relative; }
main :deep(.auth-control > svg) {
  position: absolute;
  left: .875rem;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-gray-500);
  pointer-events: none;
}
main :deep(.auth-control:focus-within > svg) { color: var(--color-brand-400); }
main :deep(.input) {
  min-height: 3rem;
  padding-left: 2.75rem;
  font-size: 1rem;
  background: var(--color-gray-900);
  transition: border-color .15s;
}
main :deep(.input::placeholder) { font-size: .875rem; }
main :deep(.input:hover:not(:focus)) { border-color: var(--color-gray-500); }
main :deep(.input[aria-invalid="true"]) { border-color: var(--color-error-500); }
main :deep(.btn-primary) {
  min-height: 3rem;
  font-size: 1rem;
}
</style>
