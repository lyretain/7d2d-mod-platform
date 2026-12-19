<script setup lang="ts">
import { t } from '../i18n';
import UiModal from './UiModal.vue';
import { adultGate, closeAdultGate, submitAdultGate } from '../stores/adult';
</script>

<template>
  <UiModal :open="adultGate.open" :title="t('r18.title')" :hint="t('r18.hint')" @close="closeAdultGate(false)">
      <label for="birth-year" class="field">{{ t('r18.birthYear') }}</label>
      <input id="birth-year" v-model="adultGate.birthYear" class="input mb-3" inputmode="numeric" maxlength="4" placeholder="1990">
      <label class="mb-4 flex items-start gap-2 text-sm text-gray-500">
        <input v-model="adultGate.confirmed" type="checkbox" class="mt-1">
        <span>{{ t('r18.confirmAge') }}</span>
      </label>
      <div class="flex gap-2">
        <button type="button" class="btn-secondary flex-1" @click="closeAdultGate(false)">{{ t('cancel') }}</button>
        <button type="button" class="btn-primary flex-1" :disabled="adultGate.busy" @click="submitAdultGate">{{ t('r18.enter') }}</button>
      </div>
  </UiModal>
</template>
