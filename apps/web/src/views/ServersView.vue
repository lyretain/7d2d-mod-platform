<script setup lang="ts">
import { Copy, Download, KeyRound, RefreshCw, Save, Server, Trash2, TriangleAlert } from 'lucide-vue-next';
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, request } from '../api/client';
import { askConfirm } from '../stores/confirm';
import HierarchyItem from '../components/HierarchyItem.vue';
import HierarchyShell from '../components/HierarchyShell.vue';
import UiSelect from '../components/UiSelect.vue';
import { useLatestRequest } from '../composables/useLatestRequest';
import { i18n, localeTag, t } from '../i18n';
import { fail, ok } from '../lib/feedback';
import { catalog, loadPacks, packOptions } from '../stores/catalog';
import { can, session } from '../stores/session';

type ServerRow = {
  id: string;
  name?: string;
  packId?: string;
  ownerId?: string | null;
  publicAddress?: string | null;
  publicAddresses?: string[];
  online: boolean;
  lastSeenAt?: string | null;
};

const route = useRoute();
const router = useRouter();
const query = ref('');
const listStatus = ref('');
const creating = ref(false);
const name = ref('');
const serverId = ref('');
const packId = ref('');
const addresses = ref('');
const configJson = ref('');
const configServerId = ref('');
const bundling = ref(false);
const servers = shallowRef<ServerRow[]>([]);
const serverRequest = useLatestRequest();
const selection = useLatestRequest();

const currentId = computed(() => (creating.value ? '' : String(route.params.id || '')));
const current = computed(() => servers.value.find((item) => item.id === currentId.value) || null);
const canManage = computed(() => {
  const row = current.value;
  if (!row || row.id !== serverId.value) return false;
  return can('server.manage') || Boolean(session.user?.id && row.ownerId === session.user.id);
});
const filteredServers = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return servers.value;
  return servers.value.filter((item) => [item.id, item.name, item.packId, item.publicAddress, item.publicAddresses].join(' ').toLowerCase().includes(needle));
});

function serverHint(row: ServerRow) {
  return [row.publicAddress, row.packId && `${t('srv.pack')} ${row.packId}`].filter(Boolean).join(' · ');
}

function pluginConfig(created: any) {
  if (created?.config) return created.config;
  const pack = catalog.packs.find((item) => item.id === created?.packId);
  return {
    BaseUrl: location.origin,
    ServerId: created.serverId,
    ServerToken: created.token,
    GameVersion: pack?.gameVersion || '3.5.0',
    RefreshSeconds: 60,
    HandshakeTimeoutSeconds: 180,
    AutoSync: true,
    AutoRestart: false
  };
}

function showConfig(created: any) {
  configJson.value = JSON.stringify(pluginConfig(created), null, 2);
  configServerId.value = String(created?.serverId || created?.config?.ServerId || serverId.value || '');
}

function resetForm() {
  name.value = '';
  serverId.value = '';
  packId.value = '';
  addresses.value = '';
  configJson.value = '';
  configServerId.value = '';
}

function fillForm(row: ServerRow) {
  serverId.value = row.id;
  name.value = row.name || '';
  packId.value = row.packId || '';
  const list = Array.isArray(row.publicAddresses) && row.publicAddresses.length
    ? row.publicAddresses
    : (row.publicAddress ? [row.publicAddress] : []);
  addresses.value = list.join('\n');
  if (configServerId.value !== row.id) configJson.value = '';
}

async function loadServers(opts?: { silent?: boolean }) {
  const signal = serverRequest.begin();
  listStatus.value = 'nav.loading';
  try {
    const data = await api<{ servers: ServerRow[] }>('/api/v1/servers', { signal });
    if (signal.aborted) return;
    listStatus.value = '';
    servers.value = data.servers || [];
    if (!opts?.silent) ok(data, t('srv.loaded'));
  } catch (error) {
    if (signal.aborted) return;
    listStatus.value = 'nav.loadError';
    fail(error);
  }
}

async function selectServer(id: string) {
  creating.value = false;
  if (route.params.id !== id) await router.push(`/servers/${encodeURIComponent(id)}`);
  else {
    const row = servers.value.find((item) => item.id === id);
    if (row) fillForm(row);
  }
}

function startCreate() {
  selection.begin();
  creating.value = true;
  resetForm();
  if (route.params.id) router.push('/servers');
}

function cancelCreate() {
  selection.cancel();
  resetForm();
  creating.value = false;
}

async function createServer() {
  const signal = selection.signal;
  try {
    const created = await api<any>('/api/v1/servers', {
      method: 'POST',
      body: JSON.stringify({ name: name.value, packId: packId.value, publicAddresses: addresses.value })
    });
    if (signal.aborted) return;
    const id = created.serverId || created.config?.ServerId || '';
    serverId.value = id;
    showConfig(created);
    ok(created, t('srv.created'));
    await loadServers({ silent: true });
    if (id && !signal.aborted) await selectServer(id);
  } catch (error) {
    fail(error);
  }
}

async function updateServer() {
  if (!canManage.value) return;
  try {
    const result = await api(`/api/v1/servers/${encodeURIComponent(serverId.value)}`, {
      method: 'PATCH',
      body: JSON.stringify({ packId: packId.value || undefined, publicAddresses: addresses.value })
    });
    ok(result, t('srv.updated'));
    await loadServers({ silent: true });
  } catch (error) {
    fail(error);
  }
}

async function resetServerToken() {
  const signal = selection.begin();
  try {
    if (!serverId.value) throw new Error(t('srv.needSelect'));
    if (!await askConfirm({ title: t('srv.resetToken'), hint: t('srv.confirmReset') }) || signal.aborted) return;
    const result = await api<any>(`/api/v1/servers/${encodeURIComponent(serverId.value)}/reset-token`, { method: 'POST' });
    if (signal.aborted) return;
    showConfig(result);
    ok(result, t('srv.tokenReset'));
  } catch (error) {
    fail(error);
  }
}

async function deleteServer() {
  const signal = selection.begin();
  try {
    if (!serverId.value) throw new Error(t('srv.needSelect'));
    if (!await askConfirm({ title: t('srv.delete'), hint: t('srv.confirmDelete') }) || signal.aborted) return;
    const result = await api(`/api/v1/servers/${encodeURIComponent(serverId.value)}`, { method: 'DELETE' });
    if (signal.aborted) return;
    ok(result, t('srv.deleted'));
    creating.value = false;
    resetForm();
    await loadServers({ silent: true });
    if (!signal.aborted) await router.push('/servers');
  } catch (error) {
    fail(error);
  }
}

async function copyConfig() {
  if (!configJson.value) return fail(t('srv.noCopy'));
  try {
    await navigator.clipboard.writeText(configJson.value);
    ok({ copied: true }, t('srv.copied'));
  } catch (error) {
    fail(error instanceof Error ? error.message : t('srv.copyFail'));
  }
}

function currentServerToken() {
  try {
    const parsed = JSON.parse(configJson.value || '');
    return typeof parsed.ServerToken === 'string' ? parsed.ServerToken : '';
  } catch {
    return '';
  }
}

function decodeServerConfigHeader(value: string | null) {
  if (!value) return null;
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  return JSON.parse(atob(padded));
}

async function downloadBundle() {
  const signal = selection.begin();
  try {
    if (creating.value || !serverId.value) throw new Error(t('srv.needSelect'));
    const token = currentServerToken();
    if (!token && !await askConfirm({ title: t('srv.bundle'), hint: t('srv.confirmBundleRotate') })) return;
    if (signal.aborted) return;
    bundling.value = true;
    const response = await request(`/api/v1/servers/${encodeURIComponent(serverId.value)}/bundle`, {
      method: 'POST',
      body: JSON.stringify(token ? { token } : { rotateToken: true })
    });
    const config = decodeServerConfigHeader(response.headers.get('x-server-config'));
    if (config && !signal.aborted) showConfig({ config, serverId: serverId.value });
    const blob = await response.blob();
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const match = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') || '');
    link.href = href;
    link.download = match?.[1] || 'server-plugin.zip';
    link.click();
    URL.revokeObjectURL(href);
    ok({ downloaded: true }, t('srv.bundleOk'));
  } catch (error) {
    fail(error);
  } finally {
    bundling.value = false;
  }
}

watch(() => route.params.id, (id) => {
  selection.begin();
  if (id) creating.value = false;
  if (!creating.value && !current.value) resetForm();
});

watch(current, (row, previous) => {
  if (row && row.id !== previous?.id) fillForm(row);
  else if (!row && !creating.value) resetForm();
});

let packsReady = false;
watch([currentId, creating], async ([id, create]) => {
  if ((id || create) && !packsReady) packsReady = Boolean(await loadPacks({ silent: true }));
}, { immediate: true });
void loadServers({ silent: true });
</script>

<template>
  <div :data-lang="i18n.lang">
    <HierarchyShell
      v-model:query="query" list-path="/servers" :selected="currentId" :creating="creating"
      :search-label="t('srv.search')" :create-label="can('server.create') ? t('srv.creating') : undefined" :empty-text="t('srv.noneServers')"
      :count="filteredServers.length" :list-status="listStatus"
      @create="startCreate" @cancel="cancelCreate" @refresh="loadServers()"
    >
      <template #list>
        <HierarchyItem
          v-for="item in filteredServers"
          :key="item.id"
          :icon="Server"
          :title="item.name || item.id"
          :identifier="item.id"
          :hint="serverHint(item)"
          :badge="item.online ? t('srv.online') : t('srv.offline')"
          :positive="item.online"
          :active="currentId === item.id"
          @click="selectServer(item.id)"
        />
      </template>
      <template #actions>
        <button v-if="!creating" type="button" class="btn-secondary" :disabled="listStatus === 'nav.loading'" @click="loadServers()">
          <RefreshCw :size="16" aria-hidden="true" />{{ t('srv.refresh') }}
        </button>
      </template>

      <p v-if="!creating && !current" class="surface p-4 text-sm text-gray-400" role="status">{{ t(listStatus || 'nav.loadError') }}</p>
      <form v-else class="surface space-y-4 p-4" @submit.prevent="creating ? createServer() : updateServer()">
        <header>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="min-w-0 text-base font-semibold">{{ creating ? t('srv.creating') : name || currentId }}</h2>
            <span v-if="current" class="rounded-full px-2 py-1 text-theme-xs font-medium" :class="current.online ? 'bg-success-500/10 text-success-500' : 'bg-white/5 text-gray-300'">
              {{ current.online ? t('srv.online') : t('srv.offline') }}
            </span>
          </div>
          <p v-if="creating" class="mt-2 text-sm text-gray-400">{{ t('srv.hint') }}</p>
          <p v-else-if="current?.lastSeenAt" class="mt-2 text-theme-xs text-gray-400">
            {{ t('col.lastSeenAt') }}: <time :datetime="current.lastSeenAt">{{ new Date(current.lastSeenAt).toLocaleString(localeTag()) }}</time>
          </p>
        </header>
        <div class="grid gap-3 sm:grid-cols-2">
          <div v-if="creating">
            <label class="field" for="server-name">{{ t('srv.name') }}</label>
            <input id="server-name" v-model="name" class="input" required :placeholder="t('srv.phName')">
          </div>
          <div v-else>
            <label class="field" for="server-id">{{ t('srv.id') }}</label>
            <input id="server-id" :value="serverId" class="input font-mono" readonly>
          </div>
          <div>
            <label class="field" for="server-pack">{{ t('srv.pack') }}</label>
            <UiSelect id="server-pack" v-model="packId" required :disabled="!creating && !canManage"
              :label="t('srv.pack')" :placeholder="t('pack.selectPublished')" :options="packOptions" />
          </div>
        </div>
        <div>
          <label class="field" for="server-addresses">{{ t('srv.addresses') }}</label>
          <textarea id="server-addresses" v-model="addresses" class="input min-h-28" aria-describedby="server-address-hint" :readonly="!creating && !canManage" :placeholder="t('srv.phAddr')"></textarea>
          <p id="server-address-hint" class="mt-2 text-theme-xs text-gray-400">{{ t('srv.addrHint') }}</p>
        </div>
        <button v-if="creating || canManage" type="submit" class="btn-primary">
          <Save :size="16" aria-hidden="true" />{{ creating ? t('srv.create') : t('srv.update') }}
        </button>
      </form>

      <div v-if="canManage" class="surface space-y-3 p-4">
        <h3 class="font-semibold">server.config.json</h3>
        <p class="text-sm text-gray-400">{{ configJson ? t('srv.configPrefix') : t('srv.tokenIdle') }}</p>
        <pre v-if="configJson" class="max-h-64 overflow-auto rounded-lg bg-gray-950 p-3 text-theme-xs whitespace-pre-wrap text-gray-300">{{ configJson }}</pre>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn-secondary" :disabled="bundling" @click="downloadBundle">
            <Download :size="16" aria-hidden="true" />{{ bundling ? t('srv.bundling') : t('srv.bundle') }}
          </button>
          <button v-if="configJson" type="button" class="btn-secondary" @click="copyConfig">
            <Copy :size="16" aria-hidden="true" />{{ t('srv.copy') }}
          </button>
        </div>
        <p class="text-theme-xs text-gray-400">{{ t('srv.bundleHint') }}</p>
      </div>

      <div v-if="canManage" class="space-y-3 rounded-xl border border-error-500/30 bg-error-500/5 p-4">
        <h3 class="flex items-center gap-2 font-semibold text-error-500"><TriangleAlert :size="16" aria-hidden="true" />{{ t('srv.danger') }}</h3>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn-secondary" @click="resetServerToken"><KeyRound :size="16" aria-hidden="true" />{{ t('srv.resetToken') }}</button>
          <button type="button" class="btn-danger" @click="deleteServer"><Trash2 :size="16" aria-hidden="true" />{{ t('srv.delete') }}</button>
        </div>
      </div>
    </HierarchyShell>
  </div>
</template>
