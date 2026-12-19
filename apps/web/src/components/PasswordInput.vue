<script setup lang="ts">
import { Eye, EyeOff, LockKeyhole } from 'lucide-vue-next';
import { ref, useTemplateRef } from 'vue';
import { t } from '../i18n';

defineOptions({ inheritAttrs: false });
defineProps<{ id: string; autocomplete: 'current-password' | 'new-password' }>();
const password = defineModel<string>({ required: true });
const visible = ref(false);
const input = useTemplateRef('input');
defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <div class="auth-control">
    <LockKeyhole :size="18" aria-hidden="true" />
    <input
      :id="id" ref="input" v-model="password" class="input pr-12"
      :type="visible ? 'text' : 'password'" :autocomplete="autocomplete"
      autocapitalize="none" autocorrect="off" spellcheck="false" required v-bind="$attrs"
    >
    <button
      type="button" class="icon-button absolute top-1/2 right-0.5 -translate-y-1/2 focus-visible:outline-offset-[-3px]"
      :aria-controls="id" :aria-label="visible ? t('auth.hidePassword') : t('auth.showPassword')"
      @mousedown.prevent @click="visible = !visible"
    >
      <EyeOff v-if="visible" :size="18" aria-hidden="true" />
      <Eye v-else :size="18" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
input::-ms-reveal { display: none; }
</style>
