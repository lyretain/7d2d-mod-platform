<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import AuthLayout from '../layouts/AuthLayout.vue';
import { fail, setRaw } from '../lib/feedback';
import { i18n, t } from '../i18n';
import { refreshSession, session, setToken } from '../stores/session';
import { showToast } from '../stores/toast';

const router = useRouter();
const route = useRoute();
const tab = ref<'login' | 'register'>('login');
const loginUser = ref('');
const loginPassword = ref('');
const registerUser = ref('');
const registerPassword = ref('');
const registerInvite = ref('');
const busy = ref(false);
const ticket = ref('');
const code = ref('');

async function login() {
  if (busy.value) return;
  try {
    busy.value = true;
    const result = await api<{ token?: string; requiresTotp?: boolean; ticket?: string }>(ticket.value ? '/api/v1/auth/login/totp' : '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(ticket.value ? { ticket: ticket.value, code: code.value } : { username: loginUser.value, password: loginPassword.value })
    });
    if (result.requiresTotp && result.ticket) {
      ticket.value = result.ticket;
      loginPassword.value = '';
      return;
    }
    if (!result.token) throw new Error(t('nav.loadError'));
    setToken(result.token);
    ticket.value = code.value = '';
    loginPassword.value = '';
    if (!await refreshSession()) throw new Error(t('nav.loadError'));
    showToast(t('auth.loginOk'), 'ok');
    if (session.user?.role === 'community' && !session.user.githubBound) showToast(t('auth.needGithub'), 'warn');
    const next = route.query.next;
    router.replace(typeof next === 'string' && /^\/(?![\\/])/.test(next) ? next : '/workshop');
  } catch (error) {
    fail(error);
  } finally {
    busy.value = false;
  }
}

async function register() {
  if (busy.value) return;
  try {
    busy.value = true;
    const result = await api('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: registerUser.value,
        password: registerPassword.value,
        inviteCode: registerInvite.value || undefined
      })
    });
    loginUser.value = registerUser.value;
    registerPassword.value = '';
    registerInvite.value = '';
    setRaw(result);
    showToast(t('auth.registerOk'), 'ok');
    tab.value = 'login';
  } catch (error) {
    fail(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout :title="t('gate.brand')" :lead="t('gate.brandSub')" :data-lang="i18n.lang">
    <div v-if="!ticket" class="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1">
      <button type="button" :disabled="busy" :aria-pressed="tab === 'login'" class="min-h-11 rounded-lg px-3 text-sm font-semibold" :class="tab === 'login' ? 'bg-gray-800 text-brand-400' : 'text-gray-400'" @click="tab = 'login'">{{ t('gate.login') }}</button>
      <button type="button" :disabled="busy" :aria-pressed="tab === 'register'" class="min-h-11 rounded-lg px-3 text-sm font-semibold" :class="tab === 'register' ? 'bg-gray-800 text-brand-400' : 'text-gray-400'" @click="tab = 'register'">{{ t('gate.register') }}</button>
    </div>
    <form v-if="tab === 'login'" @submit.prevent="login">
      <template v-if="ticket">
        <label for="otp" class="field">{{ t('auth.totp') }}</label>
        <input id="otp" v-model.trim="code" class="input mb-4" autocomplete="one-time-code" required>
        <button type="button" class="btn-secondary mb-3 w-full" :disabled="busy" @click="ticket = code = ''">{{ t('cancel') }}</button>
      </template>
      <template v-else>
        <label for="login-user" class="field">{{ t('gate.user') }}</label>
        <input id="login-user" v-model.trim="loginUser" class="input mb-4" autocomplete="username" required>
        <label for="login-pass" class="field">{{ t('gate.password') }}</label>
        <input id="login-pass" v-model="loginPassword" class="input mb-6" type="password" autocomplete="current-password" required>
      </template>
      <button type="submit" class="btn-primary w-full" :disabled="busy">{{ busy ? t('nav.loading') : t('gate.login') }}</button>
    </form>
    <form v-else @submit.prevent="register">
      <p class="mb-4 text-sm text-gray-500">{{ t('gate.regHint') }}</p>
      <label for="reg-user" class="field">{{ t('gate.user') }}</label>
      <input id="reg-user" v-model.trim="registerUser" class="input mb-3" autocomplete="username" :placeholder="t('gate.phRegUser')" required>
      <label for="reg-pass" class="field">{{ t('gate.password') }}</label>
      <input id="reg-pass" v-model="registerPassword" class="input mb-3" type="password" autocomplete="new-password" :placeholder="t('gate.phRegPassword')" required>
      <label for="reg-invite" class="field">{{ t('gate.invite') }}</label>
      <input id="reg-invite" v-model.trim="registerInvite" class="input mb-5" :placeholder="t('gate.phInvite')">
      <button type="submit" class="btn-primary w-full" :disabled="busy">{{ busy ? t('nav.loading') : t('gate.join') }}</button>
    </form>
  </AuthLayout>
</template>
