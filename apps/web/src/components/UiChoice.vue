<script setup lang="ts">
withDefaults(defineProps<{
  kind?: 'checkbox' | 'radio' | 'switch';
  name?: string;
  value?: string;
  disabled?: boolean;
}>(), { kind: 'checkbox' });
const model = defineModel<boolean | string[] | string>({ required: true });
</script>

<template>
  <label class="text-sm">
    <input v-if="kind === 'radio'" v-model="model" type="radio" :name="name" :value="value" :disabled="disabled">
    <input v-else v-model="model" type="checkbox" :role="kind === 'switch' ? 'switch' : undefined"
      :name="name" :value="value" :disabled="disabled">
    <span class="min-w-0"><slot /></span>
  </label>
</template>
