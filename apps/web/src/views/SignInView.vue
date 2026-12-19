<script setup lang="ts">
import { ArrowLeft, ArrowRight, ArrowUpRight, CircleAlert, LoaderCircle, ShieldCheck, Ticket, UserRound } from 'lucide-vue-next';
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, friendlyError } from '../api/client';
import PasswordInput from '../components/PasswordInput.vue';
import AuthLayout from '../layouts/AuthLayout.vue';
import { setRaw } from '../lib/feedback';
import { t } from '../i18n';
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
const loginName = useTemplateRef('loginName');
const loginSecret = useTemplateRef('loginSecret');
const registerName = useTemplateRef('registerName');
const otp = useTemplateRef('otp');
const problem = ref('');
const feedback = computed(() => {
  switch (problem.value) {
    case 'Invalid username or password': return t('auth.invalidCredentials');
    case 'Invalid TOTP code': return t('auth.invalidCode');
    case 'TOTP ticket is invalid': return t('auth.expiredCode');
    case 'Username is already registered': return t('auth.userTaken');
    case 'Invitation code is invalid, expired or fully used': return t('auth.invalidInvite');
    default: return friendlyError(problem.value);
  }
});

onMounted(() => {
  if (window.matchMedia('(pointer: fine)').matches && document.activeElement === document.body) {
    loginName.value?.focus({ preventScroll: true });
  }
});

async function switchForm(next: 'login' | 'register') {
  tab.value = next;
  ticket.value = code.value = problem.value = '';
  await nextTick();
  if (next === 'register') registerName.value?.focus();
  else if (loginUser.value) loginSecret.value?.focus();
  else loginName.value?.focus();
}

function report(error: unknown) {
  problem.value = error instanceof Error ? error.message : String(error);
  setRaw(feedback.value);
}

async function login() {
  if (busy.value) return;
  problem.value = '';
  try {
    busy.value = true;
    const result = await api<{ token?: string; requiresTotp?: boolean; ticket?: string }>(ticket.value ? '/api/v1/auth/login/totp' : '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(ticket.value ? { ticket: ticket.value, code: code.value } : { username: loginUser.value, password: loginPassword.value })
    });
    if (result.requiresTotp && result.ticket) {
      ticket.value = result.ticket;
      loginPassword.value = '';
      await nextTick();
      otp.value?.focus();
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
    if (error instanceof Error && error.message === 'TOTP ticket is invalid') await switchForm('login');
    report(error);
    if (ticket.value) {
      otp.value?.focus();
      otp.value?.select();
    } else if (problem.value === 'Invalid username or password') {
      loginSecret.value?.focus();
    }
  } finally {
    busy.value = false;
  }
}

async function register() {
  if (busy.value) return;
  problem.value = '';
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
    loginPassword.value = '';
    registerPassword.value = '';
    registerInvite.value = '';
    setRaw(result);
    showToast(t('auth.registerOk'), 'ok');
    await switchForm('login');
  } catch (error) {
    report(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout
    :title="tab === 'register' ? t('gate.regTitle') : t('gate.brand')"
    :lead="ticket ? loginUser : tab === 'register' ? t('gate.regHint') : t('gate.brandSub')"
  >
    <template #action>
      <button
        v-if="!ticket" type="button" :disabled="busy"
        class="inline-flex min-h-11 min-w-11 items-center justify-end gap-1 rounded text-sm font-semibold text-brand-400 transition-colors hover:text-brand-200"
        @click="switchForm(tab === 'login' ? 'register' : 'login')"
      >
        <template v-if="tab === 'login'">{{ t('gate.register') }}<ArrowUpRight :size="16" aria-hidden="true" /></template>
        <template v-else><ArrowLeft :size="16" aria-hidden="true" />{{ t('gate.login') }}</template>
      </button>
    </template>
    <form
      :key="tab" class="grid gap-4" :aria-busy="busy" :aria-describedby="problem ? 'auth-error' : undefined"
      @input="problem = ''" @submit.prevent="tab === 'login' ? login() : register()"
    >
      <div v-if="ticket">
        <label for="otp" class="field">{{ t('auth.totp') }}</label>
        <div class="auth-control">
          <ShieldCheck :size="18" aria-hidden="true" />
          <input
            id="otp" ref="otp" v-model.trim="code" class="input tracking-widest" name="code"
            autocomplete="one-time-code" autocapitalize="none" autocorrect="off" spellcheck="false"
            :aria-invalid="problem === 'Invalid TOTP code'" :aria-describedby="problem ? 'auth-error' : undefined"
            :readonly="busy" required
          >
        </div>
      </div>
      <template v-else-if="tab === 'login'">
        <div>
          <label for="login-user" class="field">{{ t('gate.user') }}</label>
          <div class="auth-control">
            <UserRound :size="18" aria-hidden="true" />
            <input
              id="login-user" ref="loginName" v-model.trim="loginUser" class="input" name="username"
              autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" :readonly="busy" required
            >
          </div>
        </div>
        <div>
          <label for="login-pass" class="field">{{ t('gate.password') }}</label>
          <PasswordInput
            id="login-pass" ref="loginSecret" v-model="loginPassword" name="password" autocomplete="current-password"
            :aria-describedby="problem ? 'auth-error' : undefined" :readonly="busy"
          />
        </div>
      </template>
      <template v-else>
        <div>
          <label for="reg-user" class="field">{{ t('gate.user') }}</label>
          <div class="auth-control">
            <UserRound :size="18" aria-hidden="true" />
            <input
              id="reg-user" ref="registerName" v-model.trim="registerUser" class="input" name="username"
              autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"
              :placeholder="t('gate.phRegUser')" minlength="3" maxlength="32" :readonly="busy" required
            >
          </div>
        </div>
        <div>
          <label for="reg-pass" class="field">{{ t('gate.password') }}</label>
          <PasswordInput
            id="reg-pass" v-model="registerPassword" name="password" autocomplete="new-password"
            :placeholder="t('gate.phRegPassword')" minlength="10" :readonly="busy"
          />
        </div>
        <div>
          <label for="reg-invite" class="field">{{ t('gate.invite') }}</label>
          <div class="auth-control">
            <Ticket :size="18" aria-hidden="true" />
            <input
              id="reg-invite" v-model.trim="registerInvite" class="input" name="inviteCode" autocomplete="off"
              autocapitalize="none" autocorrect="off" spellcheck="false" :placeholder="t('gate.phInvite')" :readonly="busy"
            >
          </div>
        </div>
      </template>
      <p v-if="problem" id="auth-error" role="alert" class="flex items-start gap-2 text-sm text-error-500">
        <CircleAlert class="mt-0.5 shrink-0" :size="16" aria-hidden="true" />{{ feedback }}
      </p>
      <button type="submit" class="btn-primary mt-1 w-full" :disabled="busy">
        <LoaderCircle v-if="busy" class="motion-safe:animate-spin" :size="18" aria-hidden="true" />
        {{ busy ? t('nav.loading') : tab === 'login' ? t('gate.login') : t('gate.join') }}
        <ArrowRight v-if="!busy" :size="18" aria-hidden="true" />
      </button>
      <button v-if="ticket" type="button" class="btn-secondary w-full" :disabled="busy" @click="switchForm('login')">
        {{ t('cancel') }}
      </button>
    </form>
  </AuthLayout>
</template>
