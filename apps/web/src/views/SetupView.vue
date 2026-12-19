<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api/client';
import AuthLayout from '../layouts/AuthLayout.vue';
import { fail } from '../lib/feedback';
import { i18n, t } from '../i18n';
import { refreshSession, setToken } from '../stores/session';
import { showToast } from '../stores/toast';

const router = useRouter();
const token = ref('');
const username = ref('');
const password = ref('');
const password2 = ref('');
const busy = ref(false);

async function submit() {
  if (busy.value) return;
  try {
    if (password.value !== password2.value) throw new Error(t('setup.mismatch'));
    busy.value = true;
    await api('/api/v1/setup', {
      method: 'POST',
      headers: { authorization: `Bearer ${token.value}` },
      body: JSON.stringify({ token: token.value, username: username.value, password: password.value })
    });
    const login = await api<{ token: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: username.value, password: password.value })
    });
    setToken(login.token);
    token.value = '';
    password.value = '';
    password2.value = '';
    await refreshSession();
    showToast(t('setup.done'), 'ok');
    router.push('/workshop');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(message === 'Invalid setup token' ? t('setup.badToken') : message === 'Platform is already initialized' ? t('setup.already') : error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout :title="t('setup.brand')" :lead="t('setup.sub')" :data-lang="i18n.lang">
    <form @submit.prevent="submit">
    <p class="mb-2 text-theme-xs text-brand-500">{{ t('setup.steps') }}</p>
    <p class="mb-5 text-sm text-gray-500">{{ t('setup.hint') }}</p>
    <label for="setup-token" class="field">{{ t('setup.token') }}</label>
    <input id="setup-token" v-model="token" class="input mb-3" type="password" :placeholder="t('setup.phToken')" required>
    <label for="setup-user" class="field">{{ t('setup.user') }}</label>
    <input id="setup-user" v-model="username" class="input mb-3" autocomplete="username" :placeholder="t('setup.phUser')" required>
    <label for="setup-password" class="field">{{ t('setup.password') }}</label>
    <input id="setup-password" v-model="password" class="input mb-3" type="password" autocomplete="new-password" :placeholder="t('setup.phPassword')" required>
    <label for="setup-repeat" class="field">{{ t('setup.password2') }}</label>
    <input id="setup-repeat" v-model="password2" class="input mb-5" type="password" autocomplete="new-password" :placeholder="t('setup.phPassword2')" required>
    <button type="submit" class="btn-primary w-full" :disabled="busy">{{ busy ? t('nav.loading') : t('setup.submit') }}</button>
    </form>
  </AuthLayout>
</template>
