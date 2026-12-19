<script setup lang="ts">
import { Boxes, ChevronUp, Plus, X } from 'lucide-vue-next';
import { ref } from 'vue';
import { t } from '../i18n';

defineProps<{ items: Array<{ modId: string; name: string }> }>();
defineEmits<{ remove: [id: string]; clear: []; add: []; create: [] }>();
const open = ref(false);
</script>

<template>
  <aside class="selection-dock" :aria-label="t('ws.selection')" @keydown.esc="open = false">
    <div v-show="open" id="selection-items" class="mb-2 flex max-h-[24dvh] flex-wrap gap-2 overflow-auto border-b border-gray-700 pb-2">
      <button v-for="item in items" :key="item.modId" type="button" class="btn-secondary text-xs"
        :aria-label="`${t('ws.remove')} ${item.name}`" @click="$emit('remove', item.modId)">
        <span class="truncate">{{ item.name }}</span><X :size="15" class="shrink-0" aria-hidden="true" />
      </button>
    </div>
    <div class="dock-actions">
      <button type="button" class="flex min-h-11 items-center gap-2 px-1 text-sm font-semibold"
        :aria-expanded="open" aria-controls="selection-items" @click="open = !open">
        <Boxes :size="18" class="text-brand-400" aria-hidden="true" />
        <span aria-live="polite">{{ t('ws.selected', { n: items.length }) }}</span>
        <ChevronUp :size="16" :class="{ 'rotate-180': open }" aria-hidden="true" />
      </button>
      <button type="button" class="min-h-11 px-2 text-sm text-gray-400 hover:text-white" @click="$emit('clear')">{{ t('ws.clear') }}</button>
      <button type="button" class="btn-secondary" @click="$emit('add')">{{ t('ws.addExisting') }}</button>
      <button type="button" class="btn-primary" @click="$emit('create')"><Plus :size="16" aria-hidden="true" />{{ t('ws.createNew') }}</button>
    </div>
  </aside>
</template>

<style scoped>
.selection-dock {
  position: sticky;
  z-index: 20;
  bottom: max(.75rem, env(safe-area-inset-bottom));
  background: var(--surface-hover);
  padding: .7rem;
  border: 1px solid var(--color-gray-700);
  border-radius: .875rem;
  box-shadow: 0 10px 30px rgb(0 0 0 / 30%);
}
.dock-actions { display: flex; align-items: center; gap: .625rem; }
.dock-actions button:nth-child(2) { margin-right: auto; }
@container (width < 580px) {
  .dock-actions { display: grid; grid-template-columns: 1fr 1fr; gap: .35rem; }
  .dock-actions button:nth-child(2) { margin-right: 0; justify-self: end; }
  .dock-actions button { font-size: .8125rem; padding-inline: .375rem; }
}
@media (max-height: 460px) {
  .selection-dock { position: static; }
}
</style>
