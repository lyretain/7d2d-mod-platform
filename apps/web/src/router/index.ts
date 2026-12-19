import { createRouter, createWebHistory } from 'vue-router';
import { can, refreshSession, session } from '../stores/session';
import { sections } from './sections';
import { ref } from 'vue';

export const navigationFailed = ref(false);

const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from, saved) {
    if (saved) return saved;
    if (to.path !== from.path) return { top: 0 };
  },
  routes: [
    { path: '/setup', component: () => import('../views/SetupView.vue'), meta: { public: true } },
    { path: '/signin', component: () => import('../views/SignInView.vue'), meta: { public: true } },
    { path: '/about', component: () => import('../views/AboutView.vue'), meta: { public: true, titleKey: 'page.about.title', hintKey: 'page.about.hint' } },
    {
      path: '/',
      component: () => import('../layouts/AdminShell.vue'),
      children: [
        { path: '', redirect: '/workshop' },
        ...sections.map(section => ({
          path: `${section.id}/:${section.param}?`,
          name: section.id,
          component: section.view,
          meta: {
            titleKey: `page.${section.id}.title`,
            hintKey: `page.${section.id}.hint`,
            perm: 'perm' in section ? section.perm : undefined
          }
        })),
        { path: 'packs/:id/contents', redirect: (to) => `/packs/${to.params.id}` },
      ]
    },
    { path: '/:pathMatch(.*)*', redirect: '/workshop' }
  ]
});

router.beforeEach(async (to) => {
  navigationFailed.value = false;
  if (!session.ready) await refreshSession();
  if (!session.initialized && to.path !== '/setup') return '/setup';
  if (session.initialized && to.path === '/setup') return session.user ? '/workshop' : '/signin';
  if (to.meta.public) {
    if (session.user && to.path === '/signin') return '/workshop';
    return true;
  }
  if (!session.user) return { path: '/signin', query: { next: to.fullPath } };
  if (typeof to.meta.perm === 'string' && !can(to.meta.perm)) return '/workshop';
  return true;
});

router.onError(() => { navigationFailed.value = true; });

export default router;
