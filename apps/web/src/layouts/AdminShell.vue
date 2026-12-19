<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { raw } from '../stores/raw';
import R18Gate from '../components/R18Gate.vue';
import RawPanel from '../components/RawPanel.vue';
import { t } from '../i18n';
import { session } from '../stores/session';
import { showToast } from '../stores/toast';
import AdminLayout from './AdminLayout.vue';

const route = useRoute();
watch([() => route.path, () => session.user?.id], () => { raw.value = null; }, { immediate: true });
onMounted(() => {
  if (session.user?.role === 'community' && !session.user.githubBound) showToast(t('auth.needGithub'), 'warn');
});
</script>

<template>
  <AdminLayout>
    <router-view />
    <RawPanel v-if="route.name !== 'workshop'" />
    <R18Gate />
  </AdminLayout>
</template>
