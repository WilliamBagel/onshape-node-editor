<template>
  <div
    class="frame-node node"
    :class="{ selected: data.selected }"
    :style="{
      width: Number.isFinite(width) ? `${width}px` : '',
      height: Number.isFinite(height) ? `${height}px` : '',
    }"
    data-testid="frame-node"
    data-node-category="Frame"
  >
    <div class="frame-header">
      <button
        type="button"
        class="frame-collapse-toggle"
        :title="data.collapsed ? 'Expand frame' : 'Collapse frame'"
        :aria-label="data.collapsed ? 'Expand frame' : 'Collapse frame'"
        :aria-expanded="!data.collapsed"
        @pointerdown.stop
        @click.stop="toggleCollapse"
        @dblclick.stop
      >{{ data.collapsed ? '▸' : '▾' }}</button>
      <span class="frame-accent" :style="{ backgroundColor: data.color }"></span>
      <span
        class="frame-title"
        v-show="!titleEditFocus"
        style="user-select: none;"
        @dblclick="beginTitleEdit"
        >{{ data.label }}</span
      >
      <input
        maxlength="256"
        class="frame-title-edit"
        ref="titleEditElem"
        v-model="data.label"
        v-show="titleEditFocus"
        @blur="endTitleEdit"
        @keydown.enter.prevent="endTitleEdit"
        @keydown.esc.prevent.stop="cancelTitleEdit"
        @pointerdown.stop
      />
      <span class="frame-actions">
        <input
          type="color"
          class="frame-color"
          v-model="data.color"
          title="Frame colour"
          aria-label="Frame colour"
          @change="data.update()"
          @pointerdown.stop
        />
      </span>
    </div>
    <div v-if="data.collapsed" class="frame-stack" data-testid="frame-stack">
      <div
        v-for="(member, index) in data.collapsedMembers"
        :key="`${index}-${member}`"
        class="frame-stack-row"
        :title="member"
      >{{ member }}</div>
      <div v-if="data.collapsedMembers.length === 0" class="frame-stack-row frame-stack-empty">(empty)</div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, nextTick, onMounted, ref, type PropType } from "vue";
import type { FrameNode } from "../rete/nodes/framenode";
import { installNodeCategoryStyles } from "../ui/nodeTypeColors";

export default defineComponent({
  name: "FrameNodeView",
  props: {
    data: { type: Object as PropType<FrameNode>, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
  },
  setup(props) {
    const titleEditFocus = ref(false);
    const titleEditElem = ref<HTMLInputElement | null>(null);
    let titleBeforeEdit = props.data.label;

    // Colour-coded node types: a frame is its own category, so the shared
    // `[data-node-category]` rule tints its title bar (#99; see
    // `ui/nodeTypeColors.ts`).
    onMounted(() => installNodeCategoryStyles());

    async function beginTitleEdit() {
      titleBeforeEdit = props.data.label;
      titleEditFocus.value = true;
      await nextTick();
      titleEditElem.value?.focus();
      titleEditElem.value?.select();
    }

    function endTitleEdit() {
      titleEditFocus.value = false;
      props.data.setTitle(props.data.label);
      props.data.update();
    }

    function cancelTitleEdit() {
      props.data.setTitle(titleBeforeEdit);
      titleEditFocus.value = false;
      props.data.update();
    }

    function toggleCollapse() {
      props.data.setCollapsed(!props.data.collapsed);
      props.data.update();
    }

    return { titleEditFocus, titleEditElem, beginTitleEdit, endTitleEdit, cancelTitleEdit, toggleCollapse };
  },
});
</script>

<style scoped>
.frame-node {
  background: var(--surface);
  border: 1px solid var(--border-hairline);
  border-radius: 5px;
  box-sizing: border-box;
  overflow: hidden;
  /* Paint layer (frame-layout.ts): below the connection SVGs (-5) and
     above the canvas background (-10), so edges crossing the frame stay
     visible. The editor also sets this on the node wrapper element,
     which is the positioned element in the area holder. */
  position: relative;
  z-index: -6;
}

.frame-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-subtle);
  /* #99: title-bar tint (light wash of the category colour); the frame's
     own user colour still shows in the `.frame-accent` swatch. */
  background: var(--node-category-tint, transparent);
}

.frame-accent {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  flex: 0 0 auto;
}

.frame-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.frame-title-edit {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  flex: 1 1 auto;
  min-width: 0;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  padding: 1px 4px;
}

.frame-title-edit:focus {
  outline: 1px solid var(--accent);
}

.frame-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.frame-color {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

.frame-node.selected {
  border-color: var(--accent);
}

.frame-collapse-toggle {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.frame-stack {
  padding: 4px 8px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.frame-stack-row {
  height: 22px;
  display: flex;
  align-items: center;
  padding: 0 8px;
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  background: var(--surface-raised, transparent);
  color: var(--text-secondary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.frame-stack-empty {
  border-style: dashed;
}
</style>
