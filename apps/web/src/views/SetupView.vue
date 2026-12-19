<script setup lang="ts">
import { ArrowRight, CircleAlert, KeyRound, LoaderCircle, UserRound } from 'lucide-vue-next';
import { computed, ref, useTemplateRef } from 'vue';
import { useRouter } from 'vue-router';
import { api, friendlyError } from '../api/client';
import PasswordInput from '../components/PasswordInput.vue';
import AuthLayout from '../layouts/AuthLayout.vue';
import { setRaw } from '../lib/feedback';
import { t } from '../i18n';
import { refreshSession, setToken } from '../stores/session';
import { showToast } from '../stores/toast';

const router = useRouter();
const token = ref('');
const username = ref('');
const password = ref('');
const password2 = ref('');
const busy = ref(false);
const tokenField = useTemplateRef('tokenField');
const repeatField = useTemplateRef('repeatField');
const repeatChecked = ref(false);
const mismatch = computed(() => repeatChecked.value && !!password2.value && password.value !== password2.value);
const problem = ref('');
const badToken = computed(() => problem.value === 'Invalid setup token');
const feedback = computed(() => {
  if (badToken.value) return t('setup.badToken');
  if (problem.value === 'Platform is already initialized') return t('setup.already');
  return friendlyError(problem.value);
});

async function submit() {
  if (busy.value) return;
  problem.value = '';
  repeatChecked.value = true;
  if (mismatch.value) {
    repeatField.value?.focus();
    return;
  }
  try {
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
    problem.value = error instanceof Error ? error.message : String(error);
    setRaw(feedback.value);
    if (badToken.value) tokenField.value?.focus();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout :title="t('setup.brand')">
    <form class="grid gap-3 sm:gap-4" :aria-busy="busy" @input="problem = ''" @submit.prevent="submit">
      <div>
        <label for="setup-token" class="field">{{ t('setup.token') }}</label>
        <div class="auth-control">
          <KeyRound :size="18" aria-hidden="true" />
          <input
            id="setup-token" ref="tokenField" v-model="token" class="input" type="password" autocomplete="off"
            :placeholder="t('setup.phToken')" :readonly="busy" required
            :aria-invalid="badToken" :aria-describedby="badToken ? 'token-error token-hint' : 'token-hint'"
          >
        </div>
        <p v-if="badToken" id="token-error" class="mt-2 flex items-start gap-2 text-sm text-error-500" role="alert">
          <CircleAlert class="mt-0.5 shrink-0" :size="16" aria-hidden="true" />{{ feedback }}
        </p>
        <p id="token-hint" class="mt-1.5 text-sm text-gray-400 sm:mt-2 sm:leading-relaxed">{{ t('setup.hint') }}</p>
      </div>
      <div>
        <label for="setup-user" class="field">{{ t('setup.user') }}</label>
        <div class="auth-control">
          <UserRound :size="18" aria-hidden="true" />
          <input
            id="setup-user" v-model.trim="username" class="input" name="username" autocomplete="username"
            autocapitalize="none" autocorrect="off" spellcheck="false" minlength="3" maxlength="32"
            :placeholder="t('setup.phUser')" :readonly="busy" required
          >
        </div>
      </div>
      <div>
        <label for="setup-password" class="field">{{ t('setup.password') }}</label>
        <PasswordInput
          id="setup-password" v-model="password" name="password" autocomplete="new-password"
          :placeholder="t('setup.phPassword')" minlength="10" :readonly="busy"
        />
      </div>
      <div>
        <label for="setup-repeat" class="field">{{ t('setup.password2') }}</label>
        <PasswordInput
          id="setup-repeat" ref="repeatField" v-model="password2" name="repeat" autocomplete="new-password"
          :placeholder="t('setup.phPassword2')" :readonly="busy" :aria-invalid="mismatch"
          :aria-describedby="mismatch ? 'repeat-error' : undefined" @blur="repeatChecked = true"
        />
        <p v-if="mismatch" id="repeat-error" role="alert" class="mt-2 flex items-start gap-2 text-sm text-error-500">
          <CircleAlert class="mt-0.5 shrink-0" :size="16" aria-hidden="true" />{{ t('setup.mismatch') }}
        </p>
      </div>
      <p v-if="problem && !badToken" role="alert" class="flex items-start gap-2 text-sm text-error-500">
        <CircleAlert class="mt-0.5 shrink-0" :size="16" aria-hidden="true" />{{ feedback }}
      </p>
      <button type="submit" class="btn-primary mt-1 w-full" :disabled="busy">
        <LoaderCircle v-if="busy" class="motion-safe:animate-spin" :size="18" aria-hidden="true" />
        {{ busy ? t('nav.loading') : t('setup.submit') }}
        <ArrowRight v-if="!busy" :size="18" aria-hidden="true" />
      </button>
    </form>
  </AuthLayout>
</template>
