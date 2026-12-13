<template>
  <div class="vector-control">
    <input
      v-for="axis in axes"
      :key="axis"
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
  gap: 4px;
}

.vector-component {
  width: 64px;
  min-width: 0;
}

.os-invalid-textbox {
  outline: 2px solid var(--error);
}
</style>
