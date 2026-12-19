<script setup lang="ts">
import { useTemplateRef } from 'vue';
import { Minus, Plus } from 'lucide-vue-next';
import { t } from '../i18n';

defineProps<{ id: string; label: string; min: number; max: number; disabled?: boolean }>();
const model = defineModel<number | ''>({ required: true });
const input = useTemplateRef('number');

function step(direction: number) {
  const field = input.value;
  if (!field || field.disabled) return;
  if (direction < 0) field.stepDown();
  else field.stepUp();
  model.value = field.valueAsNumber;
}
</script>

<template>
  <div>
    <label class="field" :for="id">{{ label }}</label>
    <div class="number-stepper">
      <button type="button" :disabled="disabled || (model !== '' && model <= min)" :aria-label="t('control.decrease', { field: label })" :aria-controls="id" @click="step(-1)">
        <Minus :size="16" aria-hidden="true" />
      </button>
      <input :id="id" ref="number" v-model.number="model" type="number" inputmode="numeric" required :min="min" :max="max" :disabled="disabled">
      <button type="button" :disabled="disabled || (model !== '' && model >= max)" :aria-label="t('control.increase', { field: label })" :aria-controls="id" @click="step(1)">
        <Plus :size="16" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
