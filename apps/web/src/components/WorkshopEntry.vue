<script setup lang="ts">
import { computed } from 'vue';
import { Check, Download, Gamepad2, HardDrive, Monitor, MonitorCog, Plus, Server } from 'lucide-vue-next';
import { t } from '../i18n';
import { prettyBytes } from '../lib/format';
import { isAdultMod } from '../stores/adult';
import type { ModRow } from '../stores/catalog';
import ModEmblem from './ModEmblem.vue';
import R18Badge from './R18Badge.vue';

const props = defineProps<{
  mod: ModRow;
  layout: 'grid' | 'list' | 'compact';
  selected: boolean;
  active: boolean;
  selectable: boolean;
}>();
defineEmits<{ open: []; toggle: [] }>();
const title = computed(() => props.mod.name || props.mod.id);
const game = computed(() => props.mod.gameVersions?.join(', ') || t('ws.noGame'));
const side = computed(() => props.mod.installSide || 'both');
const slots = computed(() => Object.values(props.mod.contentCounts || {}).reduce((sum, n) => sum + n, 0));
</script>

<template>
  <article class="mod-entry" :class="[layout, { selected, active, selectable }]">
    <button class="entry-main" type="button" :aria-current="active ? 'page' : undefined" :title="title" @click="$emit('open')">
      <ModEmblem v-if="layout !== 'compact'" :mod="mod" />
      <span class="entry-name">
        <span class="flex items-center gap-1.5"><strong class="truncate text-base font-semibold text-white">{{ title }}</strong><R18Badge v-if="isAdultMod(mod)"/></span>
        <span class="mt-1 flex items-center gap-2 text-[13px] text-gray-400">
          <span class="max-w-[55%] truncate font-mono">v{{ mod.latestVersion || '—' }}</span>
          <span aria-hidden="true">·</span>
          <span class="truncate">{{ layout === 'compact' ? prettyBytes(mod.artifactSize || 0) : mod.author || t('ws.unknownAuthor') }}</span>
        </span>
      </span>
      <template v-if="layout !== 'compact'">
        <span v-if="mod.description && !mod.redacted" class="entry-description">{{ mod.description }}</span>
        <span class="entry-tags">
          <span class="side">
            <component :is="side === 'server' ? Server : side === 'client' ? Monitor : MonitorCog" :size="14" aria-hidden="true" />
            {{ t(`ws.${side}`) }}
          </span>
          <span v-if="mod.containsDll" class="rounded bg-brand-500/10 px-1.5 py-1 font-mono text-brand-400">DLL</span>
          <span v-if="slots" class="truncate">{{ t('ws.slotCount', { n: slots }) }}</span>
        </span>
        <span class="entry-meta text-xs text-gray-400 tabular-nums">
          <span class="mr-auto inline-flex min-w-0 items-center gap-1.5" :title="t('ws.selectGame', { version: game })">
            <Gamepad2 class="shrink-0" :size="16" aria-hidden="true"/><span class="truncate">{{ game }}</span>
          </span>
          <span class="inline-flex items-center gap-1.5"><HardDrive :size="14" aria-hidden="true"/>{{ prettyBytes(mod.artifactSize || 0) }}</span>
          <span class="inline-flex items-center gap-1.5" :title="t('ws.downloads', { n: mod.downloads || 0 })">
            <Download :size="14" aria-hidden="true" /><span class="sr-only">{{ t('ws.sortDownloads') }}</span>{{ mod.downloads || 0 }}
          </span>
        </span>
      </template>
    </button>
    <button v-if="selectable" type="button" class="icon-button pick" :aria-pressed="selected"
      :aria-label="`${t(selected ? 'ws.remove' : 'ws.add')} ${title}`" :data-tip="t(selected ? 'ws.remove' : 'ws.add')" @click="$emit('toggle')">
      <component :is="selected ? Check : Plus" :size="18" aria-hidden="true" />
    </button>
  </article>
</template>

<style scoped>
.mod-entry {
  position: relative;
  content-visibility: auto;
  contain-intrinsic-block-size: auto 76px;
  transition: background .15s, border-color .15s;
  --action: 0px;
}
.mod-entry.selectable { --action: 2.75rem; }
.mod-entry.grid {
  display: block;
  border: 1px solid var(--color-gray-800);
  border-radius: .875rem;
  background: var(--surface);
  contain-intrinsic-block-size: auto 166px;
}
.mod-entry:not(.grid) + .mod-entry { border-top: 1px solid var(--color-gray-800); }
.mod-entry:hover, .mod-entry:focus-within { background: var(--surface-hover); border-color: var(--color-gray-700); }
.mod-entry:is(.selected, .active) { background: var(--selected-surface); border-color: var(--color-brand-500); }
.entry-main {
  display: grid;
  width: 100%;
  min-width: 0;
  height: 100%;
  gap: .85rem;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  padding: 1.125rem;
  text-align: left;
  border-radius: inherit;
}
.entry-main:focus-visible { outline-offset: -3px; }
.entry-name { min-width: 0; padding-right: var(--action); }
.entry-description {
  grid-column: 1 / -1;
  color: var(--color-gray-400);
  font-size: .8125rem;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.entry-tags, .entry-meta {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: .85rem;
  font-size: .75rem;
  white-space: nowrap;
  min-width: 0;
  color: var(--color-gray-400);
}
.entry-tags { align-self: end; gap: .5rem; }
.side {
  display: inline-flex;
  align-items: center;
  gap: .4rem;
  padding: .25rem .5rem;
  border-radius: .4rem;
  background: rgb(255 255 255 / .06);
  color: var(--color-gray-300);
}
.entry-meta { align-self: end; border-top: 1px solid var(--color-gray-800); padding-top: .8rem; }
.pick { position: absolute; top: 1.15rem; right: .75rem; }
.pick::before {
  content: '';
  position: absolute;
  inset: .3rem;
  border-radius: .55rem;
  border: 1px solid var(--color-gray-700);
}
.pick[aria-pressed="true"], .pick:hover { color: var(--color-brand-400); background: transparent; }
.pick:focus-visible { outline-offset: -2px; }
.pick[aria-pressed="true"]::before, .pick:hover::before { background: rgb(246 181 71 / .1); border-color: currentColor; }
.compact .entry-main, .list .entry-main { padding: .85rem 1rem; }
.compact .entry-main { grid-template-columns: minmax(0,1fr); }
.compact .pick, .list .pick { top: .85rem; right: .55rem; }
.list .entry-description { display: none; }
@container (min-width: 730px) {
  .list .entry-main { grid-template-columns: auto minmax(0,1.4fr) minmax(0,.85fr) minmax(0,1fr); padding-right: calc(1rem + var(--action)); }
  .list .entry-tags, .list .entry-meta { grid-column: auto; align-self: center; padding: 0; border: none; }
  .list .entry-name { padding: 0; }
  .list .pick { top: calc(50% - 1.375rem); }
}
@container (max-width: 729px) {
  .list .entry-tags { display: none; }
  .list .entry-meta { border: none; padding: 0; }
}
</style>
