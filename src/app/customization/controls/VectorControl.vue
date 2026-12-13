<template>
  <!-- Vertical stack (owner 2026-12-13: the horizontal x/y/z row overflowed
       the node card and overlapped neighboring rows). One labeled row per
       axis; the card frame auto-sizes to content height. -->
  <div class="vector-control">
    <div v-for="axis in axes" :key="axis" class="vector-row">
      <span class="vector-axis" aria-hidden="true">{{ axis }}</span>
      <input
        :ref="(el) => registerInput(axis, el)"
        class="os-param-number os-param-form-item vector-component"
        type="text"
        autocomplete="off"
        :value="texts[axis]"
        :aria-label="`${control.label} ${axis}`"
        :data-testid="`vector-component-${axis}`"
        :class="{ 'os-invalid-textbox': errored }"
        @focus="onFocus(axis)"
        @blur="commit"
        @input="texts[axis] = ($event.target as HTMLInputElement).value; errored = false"
        @keydown.enter.prevent="commitAndBlur(axis)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import type { OnshapeInputControl } from '../../rete/controls/onshapeinputcontrol';
import { QuantityUtil } from '../../onshape-types-utils/quantityutil';
import type { ValueWithUnits } from '../../onshape-utils/featurescripttypes';

type Axis = 'x' | 'y' | 'z';
export interface VectorComponentValues {
  x: ValueWithUnits;
  y: ValueWithUnits;
  z: ValueWithUnits;
}

const props = defineProps<{
  control: OnshapeInputControl<any>;
}>();

const emit = defineEmits<{ (e: 'value-change', value: VectorComponentValues): void }>();

const axes: Axis[] = ['x', 'y', 'z'];
const current = (props.control.getCurrentValue() ?? {}) as Partial<VectorComponentValues>;
const zero: ValueWithUnits = { value: 0, units: 'millimeter' };
const texts = reactive<Record<Axis, string>>({
  x: QuantityUtil.getText(current.x ?? zero),
  y: QuantityUtil.getText(current.y ?? zero),
  z: QuantityUtil.getText(current.z ?? zero),
});
const errored = ref(false);
const inputs = new Map<Axis, HTMLInputElement | null>();

function registerInput(axis: Axis, el: unknown): void {
  inputs.set(axis, el instanceof HTMLInputElement ? el : null);
}

function commit(): void {
  const parsed = {} as VectorComponentValues;
  for (const axis of axes) {
    const quantity = QuantityUtil.getValue(texts[axis]);
    if (quantity == null) {
      errored.value = true;
      return;
    }
    parsed[axis] = quantity;
  }
  errored.value = false;
  emit('value-change', parsed);
}

function commitAndBlur(axis: Axis): void {
  commit();
  inputs.get(axis)?.blur();
}

function onFocus(axis: Axis): void {
  inputs.get(axis)?.select();
}
</script>

<style lang="scss" scoped>
.vector-control {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.vector-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.vector-axis {
  width: 12px;
  flex: none;
  text-align: center;
  font-size: 11px;
  line-height: 1;
  /* #95: axis letters at full ink (opacity fading small text read <4.5:1). */
}

.vector-component {
  flex: 1;
  min-width: 0;
  width: auto;
}

.os-invalid-textbox {
  outline: 2px solid var(--error);
}
</style>
