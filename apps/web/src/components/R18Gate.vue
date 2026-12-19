<script setup lang="ts">
import { t } from '../i18n';
import UiModal from './UiModal.vue';
import UiChoice from './UiChoice.vue';
import { adultGate, closeAdultGate, submitAdultGate } from '../stores/adult';
</script>

<template>
  <UiModal :open="adultGate.open" :title="t('r18.title')" :hint="t('r18.hint')" @close="closeAdultGate(false)">
      <label for="birth-year" class="field">{{ t('r18.birthYear') }}</label>
      <input id="birth-year" v-model="adultGate.birthYear" class="input mb-3" inputmode="numeric" maxlength="4" placeholder="1990">
      <UiChoice v-model="adultGate.confirmed" class="mb-4" :disabled="adultGate.busy">{{ t('r18.confirmAge') }}</UiChoice>
      <div class="flex gap-2">
        <button type="button" class="btn-secondary flex-1" @click="closeAdultGate(false)">{{ t('cancel') }}</button>
        <button type="button" class="btn-primary flex-1" :disabled="adultGate.busy" @click="submitAdultGate">{{ t('r18.enter') }}</button>
      </div>
  </UiModal>
</template>
