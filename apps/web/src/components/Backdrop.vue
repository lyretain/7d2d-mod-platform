<script setup lang="ts">
import { useSidebar } from '../composables/useSidebar';
const { isMobileOpen, close } = useSidebar();
</script>

<template>
  <div v-if="isMobileOpen" class="fixed inset-0 z-40 bg-black/60 lg:hidden" @click="close" />
</template>
