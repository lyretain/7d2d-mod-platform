<script setup lang="ts">
import { ref, useId, watchPostEffect } from 'vue';
import { X } from 'lucide-vue-next';
import { t } from '../i18n';
import { toast } from '../stores/toast';
const props = defineProps<{ open: boolean; title: string; hint?: string }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
watchPostEffect(() => {
  if (props.open) dialog.value?.showModal();
  else dialog.value?.close();
});
</script>

<template>
  <dialog ref="dialog" :aria-labelledby="titleId" class="m-auto max-h-[90dvh] w-[min(28rem,92vw)] rounded-xl border border-gray-700 bg-gray-900 text-gray-100 backdrop:bg-black/70"
    @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div v-if="open" class="p-5">
      <div class="mb-3 flex items-center justify-between gap-3">
        <h2 :id="titleId" class="text-lg font-semibold">{{ title }}</h2>
        <button type="button" class="icon-button" :aria-label="t('nav.close')" @click="emit('close')"><X :size="18"/></button>
      </div>
      <p v-if="hint" class="mb-4 text-sm text-gray-400">{{ hint }}</p>
      <slot />
      <p v-if="toast.visible && toast.kind === 'err'" class="mt-3 text-sm text-error-500" role="alert">{{ toast.text }}</p>
    </div>
  </dialog>
</template>
