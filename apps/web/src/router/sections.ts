// The route, sidebar and permissions share a single definition. Keep icons in
// the lazy admin shell so public pages don't download the navigation UI.
export const sections = [
  { id: 'workshop', group: 'library', param: 'id', view: () => import('../views/WorkshopView.vue') },
  { id: 'mods', group: 'library', param: 'id', perm: 'catalog.write', view: () => import('../views/ModsView.vue') },
  { id: 'packs', group: 'library', param: 'id', view: () => import('../views/PacksView.vue') },
  { id: 'servers', group: 'manage', param: 'id', view: () => import('../views/ServersView.vue') },
  { id: 'ops', group: 'manage', param: 'section', perm: 'ops.read', view: () => import('../views/OpsView.vue') },
  { id: 'account', group: 'manage', param: 'section', view: () => import('../views/AccountView.vue') }
] as const;
