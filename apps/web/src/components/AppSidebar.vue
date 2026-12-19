<script setup lang="ts">
import { Boxes, BookOpen, Download, Package, Server, Activity, LayoutGrid, UserRound, X } from 'lucide-vue-next';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useSidebar } from '../composables/useSidebar';
import { i18n, t } from '../i18n';
import { can, roleLabel, session } from '../stores/session';
import BrandMark from './BrandMark.vue';
import { sections } from '../router/sections';

const route = useRoute();
const { wide, isMobileOpen, isDesktop, close } = useSidebar();
const icons = { workshop: LayoutGrid, mods: Package, packs: Boxes, servers: Server, ops: Activity, account: UserRound };
const groups = computed(() => ['library', 'manage'].map(group => ({
  group,
  items: sections.filter(item => item.group === group && (!('perm' in item) || can(item.perm)))
})));
</script>

<template>
  <aside v-if="isDesktop || isMobileOpen" id="workspace-nav" class="workspace-nav"
    :role="isMobileOpen ? 'dialog' : undefined" :aria-modal="isMobileOpen || undefined"
    :aria-label="t('nav.menu')" @keydown.esc="close">
    <div class="flex h-20 shrink-0 items-center justify-between" :class="wide ? 'pl-2' : 'px-2'">
      <router-link to="/workshop" aria-label="Hordepin" class="flex" @click="close"><BrandMark :compact="!wide" /></router-link>
      <button v-if="isMobileOpen" id="nav-close" class="icon-button" :aria-label="t('nav.close')" @click="close"><X :size="18"/></button>
    </div>
    <nav class="flex-1 overflow-y-auto">
      <div v-for="{ group, items } in groups" :key="group" class="mb-6 space-y-1">
        <p v-if="wide" class="px-3 pt-2 pb-1.5 text-xs font-medium tracking-wider text-gray-500">{{ t(`nav.${group}`) }}</p>
        <router-link v-for="item in items" :key="item.id" :to="`/${item.id}`"
          :aria-current="route.name === item.id ? 'page' : undefined" :title="t(`nav.${item.id}`)"
          :aria-label="t(`nav.${item.id}`)" class="menu-item" :class="route.name === item.id ? 'menu-item-active' : 'menu-item-inactive'" @click="close">
          <component :is="icons[item.id]" :size="18" aria-hidden="true"/>
          <span v-if="wide">{{ t(`nav.${item.id}`) }}</span>
        </router-link>
      </div>
      <div class="space-y-1 border-t border-gray-800 pt-4">
        <router-link to="/about" class="menu-item" :class="route.path === '/about' ? 'menu-item-active' : 'menu-item-inactive'" :title="t('about.downloads')" :aria-label="t('about.downloads')" @click="close">
          <Download :size="18"/><span v-if="wide">{{ t('about.downloads') }}</span>
        </router-link>
        <a :href="`/guide?lang=${i18n.lang}`" class="menu-item menu-item-inactive" :title="t('guide')" :aria-label="t('guide')">
          <BookOpen :size="18"/><span v-if="wide">{{ t('guide') }}</span>
        </a>
      </div>
    </nav>
    <router-link v-if="session.user" to="/account" class="flex items-center gap-3 border-t border-gray-800 px-1.5 py-5" :aria-label="t('nav.account')" @click="close">
      <span class="grid size-9 shrink-0 place-items-center rounded-full bg-brand-500/15 font-semibold text-brand-400">{{ session.user.username.slice(0,1).toUpperCase() }}</span>
      <span v-if="wide" class="min-w-0"><strong class="block truncate text-sm">{{ session.user.username }}</strong><span class="text-xs text-gray-400">{{ roleLabel(session.user.role) }}</span></span>
    </router-link>
  </aside>
</template>
