import { computed, inject, nextTick, onScopeDispose, provide, ref, watch, type InjectionKey } from 'vue';
import { useRoute } from 'vue-router';

type SidebarContext = ReturnType<typeof useSidebarProvider>;
const key: InjectionKey<SidebarContext> = Symbol('sidebar');

export function useSidebarProvider() {
  const route = useRoute();
  const isExpanded = ref(localStorage.getItem('hordepin.compact') !== '1');
  const isMobileOpen = ref(false);
  const desktop = window.matchMedia('(min-width: 1024px)');
  const isDesktop = ref(desktop.matches);
  function close() { isMobileOpen.value = false; }
  function onBreakpoint() {
    isDesktop.value = desktop.matches;
    close();
  }
  desktop.addEventListener('change', onBreakpoint);
  onScopeDispose(() => desktop.removeEventListener('change', onBreakpoint));
  watch(() => route.fullPath, close);
  watch(isMobileOpen, async (open) => {
    await nextTick();
    document.getElementById(open ? 'nav-close' : 'nav-trigger')?.focus({ preventScroll: true });
  });

  const context = {
    isDesktop,
    wide: computed(() => !isDesktop.value || isExpanded.value),
    expanded: computed(() => isDesktop.value ? isExpanded.value : isMobileOpen.value),
    isMobileOpen,
    close,
    toggleSidebar() {
      if (!isDesktop.value) isMobileOpen.value = !isMobileOpen.value;
      else {
        isExpanded.value = !isExpanded.value;
        localStorage.setItem('hordepin.compact', isExpanded.value ? '0' : '1');
      }
    }
  };
  provide(key, context);
  return context;
}

export function useSidebar() {
  const context = inject(key);
  if (!context) throw new Error('useSidebar must be used inside AdminLayout');
  return context;
}
