<template>
  <input
    ref="input"
    class="os-param-number os-param-form-item"
    type="text"
    autocomplete="off"
    :value="text"
    :aria-label="control.label"
    :class="{ 'os-invalid-textbox': errored }"
    @focus="onFocus"
    @blur="commit"
    @input="text = ($event.target as HTMLInputElement).value; errored = false"
    @keydown.enter.prevent="commitAndBlur"
  />
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { OnshapeInputControl } from '../../rete/controls/onshapeinputcontrol';

const props = defineProps<{
  control: OnshapeInputControl<any>;
}>();

const emit = defineEmits<{ (e: 'value-change', value: number): void }>();

const initial = props.control.getCurrentValue();
const text = ref(typeof initial === 'number' && Number.isFinite(initial) ? String(initial) : '0');
const errored = ref(false);
const input = ref<HTMLInputElement | null>(null);

function commit(): void {
  const parsed = Number(text.value.trim());
  if (text.value.trim() === '' || !Number.isFinite(parsed)) {
    errored.value = true;
    return;
  }
  errored.value = false;
  emit('value-change', parsed);
}

function commitAndBlur(): void {
  commit();
  input.value?.blur();
}

function onFocus(): void {
  input.value?.select();
}
</script>

<style lang="scss" scoped>
.os-invalid-textbox {
  outline: 2px solid var(--error);
}
</style>
