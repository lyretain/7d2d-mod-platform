<script setup lang="ts">
import { onMounted, onScopeDispose, useTemplateRef, watch } from 'vue';
import { useRoute } from 'vue-router';

// A single non-interactive hint for icon controls. Accessible names stay on
// the controls; the popover escapes scrolling lists and modal clipping.
const tooltip = useTemplateRef('tooltip');
const supported = 'showPopover' in HTMLElement.prototype;
const route = useRoute();
let target: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function hide() {
  clearTimeout(timer);
  target = null;
  if (tooltip.value?.matches(':popover-open')) tooltip.value.hidePopover();
}

watch(() => route.fullPath, hide);

function show(event: PointerEvent | FocusEvent) {
  if ('pointerType' in event && event.pointerType !== 'mouse') return;
  const source = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tip], .icon-button[aria-label], .workspace.compact .menu-item') : null;
  if (!source || source === target || source.matches(':disabled')) return;
  if (event.type === 'focusin' && !source.matches(':focus-visible')) return;
  hide();
  target = source;
  timer = setTimeout(() => {
    const element = tooltip.value;
    const text = source.dataset.tip || source.getAttribute('aria-label');
    if (!element || !source.isConnected || !text) return;
    element.textContent = text;
    element.showPopover();
    const rect = source.getBoundingClientRect();
    const left = rect.left + (rect.width - element.offsetWidth) / 2;
    element.style.left = `${Math.max(8, Math.min(left, innerWidth - element.offsetWidth - 12))}px`;
    element.style.top = `${rect.top > element.offsetHeight + 16 ? rect.top - element.offsetHeight - 6 : rect.bottom + 6}px`;
  }, event.type === 'focusin' ? 0 : 400);
}

function leave(event: PointerEvent | FocusEvent) {
  if (event.relatedTarget instanceof Node && target?.contains(event.relatedTarget)) return;
  if (event.target instanceof Node && target?.contains(event.target)) hide();
}

const controller = new AbortController();
onMounted(() => {
  if (!supported) return;
  const { signal } = controller;
  document.addEventListener('pointerover', show, { signal });
  document.addEventListener('focusin', show, { signal });
  document.addEventListener('pointerout', leave, { signal });
  document.addEventListener('focusout', leave, { signal });
  document.addEventListener('pointerdown', hide, { signal });
  document.addEventListener('click', hide, { signal });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, { signal, capture: true });
  document.addEventListener('scroll', hide, { signal, capture: true });
  window.addEventListener('resize', hide, { signal });
});
onScopeDispose(() => {
  controller.abort();
  hide();
});
</script>

<template>
  <div v-if="supported" ref="tooltip" popover="manual" role="tooltip" class="pointer-events-none fixed inset-auto m-0 max-w-[min(18rem,90vw)] rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-xs wrap-anywhere text-gray-100 shadow-theme-lg"></div>
</template>
