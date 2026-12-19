<script setup lang="ts">
import { computed } from 'vue';
import { Backpack, Boxes, CloudSun, Cog, Cpu, Hammer, Lamp, Map, Package, Sprout, Truck, UserRound } from 'lucide-vue-next';
import type { ModRow } from '../stores/catalog';

const props = defineProps<{ mod: ModRow }>();
// Decorative only: the install side, dependencies and version always come from the API.
const emblem = computed(() => {
  const mod = props.mod;
  const name = `${mod.name || ''} ${mod.id}`.toLowerCase();
  if (mod.redacted) return { icon: Package };
  if (/天气|气象|weather|climate/.test(name)) return { icon: CloudSun, tone: 'sky' };
  if (/照明|灯光|light|lamp/.test(name)) return { icon: Lamp };
  if (/背包|背囊|backpack|inventory/.test(name)) return { icon: Backpack, tone: 'pine' };
  if (/工具|建造|tool|build/.test(name)) return { icon: Hammer, tone: 'sky' };
  if (/机械|工作台|craft|machine|workbench/.test(name)) return { icon: Cog, tone: 'rust' };
  if (/载具|车辆|vehicle|truck/.test(name)) return { icon: Truck, tone: 'rust' };
  if (/植物|农场|farm|plant/.test(name)) return { icon: Sprout, tone: 'pine' };
  if (/地图|地形|terrain|map/.test(name)) return { icon: Map, tone: 'sky' };
  if (/角色|人物|avatar|character/.test(name)) return { icon: UserRound, tone: 'lilac' };
  if (mod.contentSlots?.length) return { icon: Boxes, tone: 'pine' };
  return mod.containsDll ? { icon: Cpu, tone: 'lilac' } : { icon: Package };
});
</script>

<template>
  <span class="emblem" :class="emblem.tone" aria-hidden="true">
    <component :is="emblem.icon" :size="24" :stroke-width="1.65" />
  </span>
</template>

<style scoped>
.emblem {
  --tint: var(--color-brand-400);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  width: 3rem;
  aspect-ratio: 1;
  border-radius: .8rem;
  color: var(--tint);
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.sky { --tint: #8fc4ed; }
.pine { --tint: #81d6ba; }
.rust { --tint: #ee9d77; }
.lilac { --tint: #c1aafc; }
</style>
