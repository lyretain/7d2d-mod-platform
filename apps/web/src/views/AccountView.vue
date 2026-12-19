<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '../api/client';
import HierarchyItem from '../components/HierarchyItem.vue';
import HierarchyShell from '../components/HierarchyShell.vue';
import UiNumberInput from '../components/UiNumberInput.vue';
import { i18n, t } from '../i18n';
import { fail, ok, setRaw } from '../lib/feedback';
import { can, refreshSession, session } from '../stores/session';
import { ensureAdult, isAdultVerified } from '../stores/adult';
import { showToast } from '../stores/toast';

const route = useRoute();
const router = useRouter();
const activateCode = ref('');
const bootstrapToken = ref('');
const inviteRole = ref(can('invite.community') ? 'community' : 'developer');
const inviteUses = ref<number | ''>(1);
const inviteHours = ref<number | ''>(168);
const inviteResult = ref('');
const inviting = ref(false);

const section = computed(() => sections.value.find(item => item.id === route.params.section)?.id || 'identity');
const sections = computed(() => [
  { id: 'identity', title: t('account.navIdentity'), hint: t('account.title') },
  { id: 'age', title: t('account.navAge'), hint: isAdultVerified() ? t('r18.verified') : t('r18.notVerified') },
  ...(can('invite.community') || can('invite.developer') ? [{ id: 'invite', title: t('account.navInvite'), hint: t('account.createInvite') }] : [])
]);

function selectSection(id: string) {
  if (id === 'identity') {
    if (route.params.section) router.push('/account');
    return;
  }
  if (route.params.section !== id) router.push(`/account/${id}`);
}

async function activateDeveloper() {
  try {
    const result = await api('/api/v1/auth/activate', {
      method: 'POST',
      body: JSON.stringify({ inviteCode: activateCode.value })
    });
    activateCode.value = '';
    ok(result, t('auth.activated'));
    await refreshSession();
  } catch (error) {
    fail(error);
  }
}

async function bindGithub() {
  try {
    const redirect = await api<{ location: string }>('/api/v1/auth/github', { headers: { accept: 'application/json' } })
      .catch(error => {
        if (error instanceof ApiError && error.status === 503) return null;
        throw error;
      });
    if (!redirect) {
      const login = window.prompt(t('auth.githubUser'));
      if (!login) throw new Error(t('cancelled'));
      const result = await api('/api/v1/auth/github/bind', { method: 'POST', body: JSON.stringify({ id: login, login }) });
      ok(result, t('auth.githubBound'));
      await refreshSession();
      return;
    }
    window.location.assign(redirect.location);
  } catch (error) {
    fail(error);
  }
}

async function createInvite() {
  if (inviting.value) return;
  inviting.value = true;
  try {
    if (!bootstrapToken.value.trim() && !localStorage.getItem('modPlatformToken')) {
      throw new Error(t('auth.inviteNeedLogin'));
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const token = bootstrapToken.value.trim() || localStorage.getItem('modPlatformToken') || '';
    if (token) headers.authorization = `Bearer ${token}`;
    const result = await api<{ code: string; invite: unknown }>('/api/v1/invites', {
      method: 'POST',
      headers,
      body: JSON.stringify({ role: inviteRole.value, maxUses: Number(inviteUses.value), expiresInHours: Number(inviteHours.value) })
    });
    const json = JSON.stringify(result.invite, null, 2);
    inviteResult.value = t('auth.inviteOnce', { code: result.code, json });
    setRaw(result);
    showToast(t('auth.inviteCreated'), 'ok');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const text = message === 'Login required' ? t('auth.loginRequired') : message === 'Administrator role required' ? t('auth.notAdmin') : message;
    inviteResult.value = text;
    fail(text);
  } finally {
    inviting.value = false;
  }
}
</script>

<template>
  <div :data-lang="i18n.lang">
    <HierarchyShell>
      <template #list>
        <HierarchyItem
          v-for="item in sections"
          :key="item.id"
          :title="item.title"
          :hint="item.hint"
          :active="section === item.id"
          @click="selectSection(item.id)"
        />
      </template>

      <div v-if="section === 'age'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('account.navAge') }}</p>
        <p class="mb-3 text-sm text-gray-500">{{ t('r18.accountHint') }}</p>
        <p class="mb-3 text-sm text-gray-600 dark:text-gray-300">{{ isAdultVerified() ? t('r18.verified') : t('r18.notVerified') }}</p>
        <button v-if="!session.user?.adultVerified" type="button" class="btn-primary" @click="ensureAdult()">{{ t('r18.enter') }}</button>
      </div>

      <div v-if="section === 'identity'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('account.navIdentity') }}</p>
        <p class="mb-3 text-sm text-gray-500">{{ t('account.hint') }}</p>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn-secondary" @click="bindGithub">{{ t('account.bindGithub') }}</button>
        </div>
        <label for="activate-code" class="field mt-4">{{ t('account.devCode') }}</label>
        <input id="activate-code" v-model="activateCode" class="input" :placeholder="t('account.phActivate')">
        <button type="button" class="btn-secondary mt-3" @click="activateDeveloper">{{ t('account.activate') }}</button>
      </div>

      <form v-if="section === 'invite'" class="surface p-5" @submit.prevent="createInvite">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('account.navInvite') }}</p>
        <p class="mb-3 text-sm text-gray-500">{{ t('account.inviteHint') }}</p>
        <label class="field" for="invite-bootstrap">{{ t('account.bootstrap') }}</label>
        <input id="invite-bootstrap" v-model="bootstrapToken" class="input" type="password" :placeholder="t('account.phBootstrap')">
        <div class="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,156px),1fr))] gap-3">
          <div>
            <label class="field" for="invite-role">{{ t('account.role') }}</label>
            <select id="invite-role" v-model="inviteRole" class="input" :disabled="inviting">
              <option v-if="can('invite.community')" value="community">{{ t('account.roleCommunity') }}</option>
              <option v-if="can('invite.developer')" value="developer">{{ t('account.roleDeveloper') }}</option>
            </select>
          </div>
          <UiNumberInput id="invite-uses" v-model="inviteUses" :label="t('account.uses')" :min="1" :max="100" :disabled="inviting" />
          <UiNumberInput id="invite-hours" v-model="inviteHours" :label="t('account.hours')" :min="1" :max="8760" :disabled="inviting" />
        </div>
        <button type="submit" class="btn-primary mt-4" :disabled="inviting">{{ t('account.createInvite') }}</button>
        <pre class="mt-4 max-h-56 overflow-auto rounded-lg bg-gray-950 p-3 text-theme-xs text-gray-300">{{ inviteResult || t('account.inviteOnce') }}</pre>
      </form>
    </HierarchyShell>
  </div>
</template>
