<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client';
import HierarchyItem from '../components/HierarchyItem.vue';
import HierarchyShell from '../components/HierarchyShell.vue';
import UiTable from '../components/UiTable.vue';
import { useLatestRequest } from '../composables/useLatestRequest';
import { i18n, t } from '../i18n';
import { confirmAction, fail, ok } from '../lib/feedback';
import { prettyBytes } from '../lib/format';
import { can } from '../stores/session';

const route = useRoute();
const router = useRouter();
const stats = ref({ downloads: '—', bytes: '—', mods: '—', packs: '—', servers: '—', users: '—' });
const tableTitle = ref('');
const rows = shallowRef<Record<string, unknown>[]>([]);
const cols = ref<string[]>([]);
const auditAction = ref('');
const reviewSha = ref('');
const launcherVersion = ref('');
const launcherPlatform = ref('win32');
const launcherSha = ref('');
const launcherNotes = ref('');
const launcherStatus = ref(t('ln.none'));
const pauseReason = ref('');
const paused = ref<boolean | null>(null);
const pauseText = computed(() => paused.value === null ? '—' : paused.value ? t('srv.pauseOn') : t('srv.pauseOff'));
const sectionRequest = useLatestRequest();
const stateRequest = useLatestRequest();

const section = computed(() => sections.value.find(item => item.id === route.params.section)?.id || 'overview');
const sections = computed(() => [
  { id: 'overview', title: t('ops.navOverview'), hint: t('ops.stats') },
  ...(can('distribution.pause') ? [{ id: 'pause', title: t('ops.navPause'), hint: pauseText.value }] : []),
  { id: 'reviews', title: t('ops.navReviews'), hint: t('ops.reviews') },
  { id: 'matrix', title: t('ops.navMatrix'), hint: t('ops.matrix') },
  ...(can('users.manage') ? [{ id: 'users', title: t('ops.navUsers'), hint: t('ops.usersTitle') }] : []),
  { id: 'sessions', title: t('ops.navSessions'), hint: t('ops.sessionsTitle') },
  { id: 'audit', title: t('ops.navAudit'), hint: t('ops.audit') },
  ...(can('platform.manage') ? [{ id: 'launcher', title: t('ops.navLauncher'), hint: t('ln.title') }] : [])
]);

function setTable(nextRows: unknown, nextCols: string[], title: string) {
  rows.value = Array.isArray(nextRows) ? nextRows as Record<string, unknown>[] : [];
  cols.value = nextCols;
  tableTitle.value = title;
}

function selectSection(id: string) {
  if (id === 'overview') {
    if (route.params.section) router.push('/ops');
    return;
  }
  if (route.params.section !== id) router.push(`/ops/${id}`);
}

async function readSection<T>(path: string, apply: (data: T) => void, quiet = false) {
  const signal = sectionRequest.begin();
  try {
    const data = await api<T>(path, { signal });
    if (!signal.aborted) apply(data);
  } catch (error) {
    if (!signal.aborted && !quiet) fail(error);
  }
}

function loadStats() {
  return readSection<Record<string, any>>('/api/v1/admin/stats', (data) => {
    stats.value = {
      downloads: String(data.downloads ?? '—'),
      bytes: prettyBytes(data.bytes || 0),
      mods: String(data.mods ?? '—'),
      packs: String(data.packs ?? '—'),
      servers: String(data.servers ?? '—'),
      users: String(data.users ?? '—')
    };
    if (!tableTitle.value) {
      setTable(data.topArtifacts, ['sha256', 'count'], t('ops.hot'));
      ok(data, t('ops.loadedStats'), true);
    }
  });
}

function loadReviews() {
  return readSection<{ reviews: unknown[] }>('/api/v1/reviews', (data) => {
    setTable(data.reviews, ['sha256', 'fileName', 'status', 'size', 'createdAt'], t('ops.reviews'));
    ok(data, t('ops.loadedReviews'));
  });
}

function loadMatrix() {
  return readSection<{ rows: unknown[]; block?: { blocked?: boolean; alert?: boolean } }>('/api/v1/diagnostics/matrix', (data) => {
    const title = data.block?.blocked ? 'ops.matrixBlocked' : data.block?.alert ? 'ops.matrixAlert' : 'ops.matrix';
    setTable(data.rows, ['gameVersion', 'mod', 'events', 'failCount', 'successCount', 'crashRate', 'conclusion'], t(title));
    ok(data, t('ops.loadedMatrix'));
  });
}

function loadUsers() {
  return readSection<{ users: unknown[] }>('/api/v1/users', (data) => {
    setTable(data.users, ['username', 'role', 'totpEnabled', 'disabledAt', 'createdAt'], t('ops.usersTitle'));
    ok(data, t('ops.loadedUsers'));
  });
}

function loadSessions() {
  return readSection<{ sessions: unknown[] }>('/api/v1/sessions', (data) => {
    setTable(data.sessions, ['userId', 'createdAt', 'expiresAt'], t('ops.sessionsTitle'));
    ok(data, t('ops.loadedSessions'));
  });
}

async function loadState() {
  const signal = stateRequest.begin();
  try {
    const data = await api('/api/v1/admin/state', { signal });
    if (signal.aborted) return;
    setTable([], [], t('ops.stateTitle'));
    ok(data, t('ops.loadedState'));
  } catch (error) {
    if (!signal.aborted) fail(error);
  }
}

function loadAudit() {
  const path = `/api/v1/admin/audit${auditAction.value ? `?action=${encodeURIComponent(auditAction.value)}` : ''}`;
  return readSection<{ audit: unknown[] }>(path, (data) => {
    setTable(data.audit, ['at', 'actor', 'action', 'target'], t('ops.audit'));
    ok(data, t('ops.loadedAudit'));
  });
}

function launcherStatusText(channels: Record<string, any>) {
  const items = Object.values(channels || {}).filter((item) => !item.revokedAt);
  if (!items.length) return t('ln.none');
  return items.map((item) => t('ln.current', { platform: item.platform, version: item.version })).join(' · ');
}

function loadLauncher(opts?: { silent?: boolean }) {
  return readSection<{ channels?: Record<string, any> }>('/api/v1/admin/launcher', (data) => {
    launcherStatus.value = launcherStatusText(data.channels || {});
    const current = data.channels?.[launcherPlatform.value];
    if (current && !current.revokedAt) {
      if (!launcherVersion.value) launcherVersion.value = current.version || '';
      if (!launcherSha.value) launcherSha.value = current.sha256 || '';
    }
    if (!opts?.silent) ok(data, t('ln.loaded'));
  }, opts?.silent);
}

async function publishLauncher() {
  try {
    const token = await confirmAction('launcher.publish', t('ln.confirmPublish'));
    const result = await api('/api/v1/admin/launcher', {
      method: 'POST',
      body: JSON.stringify({
        sha256: launcherSha.value.trim(),
        version: launcherVersion.value.trim(),
        platform: launcherPlatform.value,
        notes: launcherNotes.value.trim() || undefined,
        confirmToken: token
      })
    });
    ok(result, t('ln.published'));
    if (section.value === 'launcher') await loadLauncher({ silent: true });
  } catch (error) {
    fail(error);
  }
}

async function revokeLauncher() {
  try {
    const token = await confirmAction('launcher.revoke', t('ln.confirmRevoke'));
    const result = await api('/api/v1/admin/launcher/revoke', {
      method: 'POST',
      body: JSON.stringify({ platform: launcherPlatform.value, confirmToken: token })
    });
    ok(result, t('ln.revoked'));
    if (section.value === 'launcher') await loadLauncher({ silent: true });
  } catch (error) {
    fail(error);
  }
}

async function approveReview() {
  try {
    const result = await api(`/api/v1/reviews/${reviewSha.value}`, {
      method: 'POST',
      body: JSON.stringify({ status: 'approved', licenseConfirmed: true })
    });
    ok(result, t('ops.approved'));
    if (section.value === 'reviews') await loadReviews();
  } catch (error) {
    fail(error);
  }
}

function loadPauseState() {
  return readSection<{ distributionPaused?: boolean }>('/status', (status) => {
    paused.value = Boolean(status.distributionPaused);
  }, true);
}

async function pause(next: boolean) {
  try {
    const token = await confirmAction(next ? 'distribution.pause' : 'distribution.resume', next ? t('srv.confirmPause') : t('srv.confirmResume'));
    const result = await api('/api/v1/admin/distribution', {
      method: 'POST',
      body: JSON.stringify({ paused: next, reason: pauseReason.value || undefined, confirmToken: token })
    });
    ok(result, next ? t('srv.paused') : t('srv.resumed'));
    if (section.value === 'pause') await loadPauseState();
    else paused.value = null;
  } catch (error) {
    fail(error);
  }
}

function pickRow(row: Record<string, unknown>) {
  if (row.sha256) {
    reviewSha.value = String(row.sha256);
    launcherSha.value = String(row.sha256);
  }
}

watch(section, async (id) => {
  sectionRequest.cancel();
  stateRequest.cancel();
  setTable([], [], '');
  if (id === 'overview') await loadStats();
  else if (id === 'pause' && can('distribution.pause')) await loadPauseState();
  else if (id === 'reviews') await loadReviews();
  else if (id === 'matrix') await loadMatrix();
  else if (id === 'users') await loadUsers();
  else if (id === 'sessions') await loadSessions();
  else if (id === 'audit') await loadAudit();
  else if (id === 'launcher' && can('platform.manage')) await loadLauncher({ silent: true });
}, { immediate: true });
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

      <div v-if="section === 'overview'" class="grid grid-cols-2 gap-3 md:grid-cols-3">
        <div v-for="item in [
          { value: stats.downloads, label: t('ops.downloads') },
          { value: stats.bytes, label: t('ops.bytes') },
          { value: stats.mods, label: t('nav.mods') },
          { value: stats.packs, label: t('nav.packs') },
          { value: stats.servers, label: t('nav.servers') },
          { value: stats.users, label: t('ops.usersTitle') }
        ]" :key="item.label" class="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-white/[0.03]">
          <b class="block text-2xl text-brand-500">{{ item.value }}</b>
          <span class="text-theme-xs text-gray-500">{{ item.label }}</span>
        </div>
      </div>

      <div v-if="section === 'overview'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ tableTitle || t('ops.hot') }}</p>
        <UiTable :rows="rows" :cols="cols.length ? cols : ['id']" @pick="pickRow" />
        <p v-if="!rows.length" class="text-sm text-gray-500">{{ t('ops.pickOp') }}</p>
        <button type="button" class="btn-secondary mt-3" @click="loadState">{{ t('ops.state') }}</button>
      </div>

      <div v-if="section === 'pause' && can('distribution.pause')" class="rounded-2xl border border-error-500/30 bg-white p-5 dark:border-error-500/20 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('ops.navPause') }}</p>
        <p class="mb-3 text-sm text-gray-500">{{ t('srv.pauseHint') }}</p>
        <p class="rounded-lg px-3 py-2 text-sm" :class="paused ? 'bg-error-500/10 text-error-500' : 'bg-success-500/10 text-success-500'">
          {{ pauseText }}
        </p>
        <label for="pause-reason" class="field mt-3">{{ t('srv.pauseReason') }}</label>
        <input id="pause-reason" v-model="pauseReason" class="input" :placeholder="t('srv.phReason')">
        <div class="mt-3 flex flex-wrap gap-2">
          <button type="button" class="btn-danger" @click="pause(true)">{{ t('srv.pause') }}</button>
          <button type="button" class="btn-ok" @click="pause(false)">{{ t('srv.resume') }}</button>
        </div>
      </div>

      <div v-if="section === 'reviews'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('ops.navReviews') }}</p>
        <label for="review-sha" class="field">{{ t('ops.reviewSha') }}</label>
        <input id="review-sha" v-model="reviewSha" class="input" :placeholder="t('ops.phSha')">
        <div class="mt-3 flex flex-wrap gap-2">
          <button type="button" class="btn-secondary" @click="loadReviews">{{ t('ops.reviews') }}</button>
          <button v-if="can('review.approve')" type="button" class="btn-ok" @click="approveReview">{{ t('ops.approve') }}</button>
        </div>
        <p class="mt-3 text-theme-xs text-gray-500">{{ t('ops.pickSha') }}</p>
        <UiTable class="mt-3" :rows="rows" :cols="cols.length ? cols : ['id']" @pick="pickRow" />
      </div>

      <div v-if="section === 'matrix'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ tableTitle || t('ops.navMatrix') }}</p>
        <button type="button" class="btn-secondary mb-3" @click="loadMatrix">{{ t('ops.matrix') }}</button>
        <UiTable :rows="rows" :cols="cols.length ? cols : ['id']" @pick="pickRow" />
      </div>

      <div v-if="section === 'users'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('ops.navUsers') }}</p>
        <button type="button" class="btn-secondary mb-3" @click="loadUsers">{{ t('ops.users') }}</button>
        <UiTable :rows="rows" :cols="cols.length ? cols : ['id']" />
      </div>

      <div v-if="section === 'sessions'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('ops.navSessions') }}</p>
        <button type="button" class="btn-secondary mb-3" @click="loadSessions">{{ t('ops.sessions') }}</button>
        <UiTable :rows="rows" :cols="cols.length ? cols : ['id']" />
      </div>

      <div v-if="section === 'audit'" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('ops.navAudit') }}</p>
        <label for="audit-action" class="field">{{ t('ops.auditAction') }}</label>
        <input id="audit-action" v-model="auditAction" class="input mb-3" :placeholder="t('ops.phAction')">
        <button type="button" class="btn-secondary mb-3" @click="loadAudit">{{ t('ops.queryAudit') }}</button>
        <UiTable :rows="rows" :cols="cols.length ? cols : ['id']" />
      </div>

      <div v-if="section === 'launcher' && can('platform.manage')" class="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
        <p class="mb-3 text-theme-xs font-medium uppercase tracking-wide text-gray-400">{{ t('ops.navLauncher') }}</p>
        <p class="mb-3 text-sm text-gray-500">{{ t('ln.hint') }}</p>
        <p class="text-sm text-gray-500">{{ launcherStatus }}</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <div><label for="launcher-version" class="field">{{ t('ln.version') }}</label><input id="launcher-version" v-model="launcherVersion" class="input" placeholder="0.3.1"></div>
          <div>
            <label for="launcher-platform" class="field">{{ t('ln.platform') }}</label>
            <select id="launcher-platform" v-model="launcherPlatform" class="input">
              <option value="win32">win32</option>
              <option value="linux">linux</option>
              <option value="darwin">darwin</option>
            </select>
          </div>
        </div>
        <label for="launcher-sha" class="field mt-3">{{ t('ln.sha') }}</label>
        <input id="launcher-sha" v-model="launcherSha" class="input" :placeholder="t('ln.phSha')">
        <label for="launcher-notes" class="field mt-3">{{ t('ln.notes') }}</label>
        <input id="launcher-notes" v-model="launcherNotes" class="input" :placeholder="t('ln.phNotes')">
        <div class="mt-3 flex flex-wrap gap-2">
          <button type="button" class="btn-secondary" @click="loadLauncher()">{{ t('ln.refresh') }}</button>
          <button type="button" class="btn-primary" @click="publishLauncher">{{ t('ln.publish') }}</button>
          <button type="button" class="btn-secondary" @click="revokeLauncher">{{ t('ln.revoke') }}</button>
        </div>
      </div>
    </HierarchyShell>
  </div>
</template>
