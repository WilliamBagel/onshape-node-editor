<template>
  <!-- `data-node-category` names the node's palette category; the theme styles
       every element carrying it, so colouring and this node stay independent. -->
  <div
    class="math-node node"
    :class="{ selected: data.selected, invalid: !data.isValid }"
    data-testid="math-expression-node"
    data-node-category="Math"
    :data-node-id="data.id"
    :style="{
      width: Number.isFinite(width) ? `${width}px` : Number.isFinite(data.width) ? `${data.width}px` : '',
      height: Number.isFinite(height) ? `${height}px` : '',
    }"
  >
    <div class="math-header">
      <!-- Collapse control first, like every other node card (leftmost chrome).
           Same semantics as before: aria-expanded tracks the collapsed state,
           pointerdown does not start a node translate. -->
      <button
        type="button"
        class="math-toggle"
        data-testid="math-toggle"
        :aria-label="data.collapsed ? 'Expand math expression' : 'Collapse math expression'"
        :aria-expanded="data.collapsed ? 'false' : 'true'"
        :title="data.collapsed ? 'Expand math expression' : 'Collapse math expression'"
        @click="toggleCollapse"
        @pointerdown.stop
      >
        <svg
          class="math-toggle-icon"
          :class="{ expanded: !data.collapsed }"
          viewBox="0 0 12 12"
          width="14"
          height="14"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M2 4.5 6 9l4-4.5z" fill="currentColor" />
        </svg>
      </button>

      <!-- Editable title, like every other node: the text is what the node
           reports (an explicit rename, else the derived title). A DOUBLE-click
           swaps in the inline editor below; a single click leaves focus on the
           canvas so Ctrl+C/Ctrl+V keep working. `title` carries the SOURCE so
           lookups by expression keep working after a rename. -->
      <span
        class="math-title"
        data-testid="math-title"
        :title="data.source"
        v-show="!titleEditing"
        @pointerdown="onTitlePress"
        @pointerup="onTitleRelease"
        @dblclick="beginTitleEdit"
      >{{ data.getTitle() }}</span>
      <input
        ref="titleEditorRef"
        maxlength="256"
        class="math-title-editor node-title-editor"
        data-testid="math-title-editor"
        v-model="titleDraft"
        v-show="titleEditing"
        @blur="onTitleEditBlur"
        @keydown="onTitleEditKeydown"
        @pointerdown.stop
      />

      <!-- In-app documentation, same request the other node cards make. -->
      <button
        type="button"
        class="os-help-link os-center-content node-help-btn math-help-btn"
        data-testid="math-help"
        :aria-label="`Open documentation for ${data.getTitle()}`"
        :title="`Documentation: ${data.getTitle()}`"
        @pointerdown.stop
        @click.stop="openNodeHelp"
      >
        <svg class="os-svg-icon os-help-btn" xmlns="http://www.w3.org/2000/svg">
          <use xlink:href="#svg-icon-help-button"></use>
        </svg>
      </button>
    </div>

    <!-- The return socket sits at the node's top-right, outside the
         collapsible body, so it stays connectable expanded and collapsed —
         the same top-right position every Onshape node gives its outputs. -->
    <div class="math-output-row" data-testid="math-output-row">
      <span class="math-output-label">return</span>
      <Ref
        :key="'return-' + returnTypeKey()"
        class="math-output-socket"
        data-testid="math-return-socket"
        :emit="emit"
        @pointerdown="lockTranslate"
        :data="{ type: 'socket', side: 'output', key: 'return', btType: returnOutput()?.socket?.name ?? 'return', nodeId: data.id, payload: returnOutput() }"
      />
    </div>

    <div class="math-body" v-if="!data.collapsed">
      <!-- One field, one representation (Desmos-style): the box is always the
           typeset formula — idle, and live while editing. Rendered markup is a
           view only (DR-006). -->
      <div
        class="math-field"
        :class="{ editing, invalid: !data.isValid, empty: isEmpty }"
        data-testid="math-field"
      >
        <button
          v-if="!editing"
          ref="fieldRef"
          type="button"
          class="math-field-idle"
          data-testid="math-field-rendered"
          :aria-label="`Edit math expression: ${source}`"
          title="Click to edit"
          @click="beginEdit"
          @pointerdown.stop
        >
          <span
            v-if="rendered != null"
            class="math-rendered"
            aria-hidden="true"
            v-html="rendered.html"
          ></span>
          <span v-else-if="isEmpty" class="math-placeholder">Enter an expression</span>
          <!-- Invalid committed source: no typeset and — deliberately — no
               raw-text fallback. The red field border plus the error region
               below the field are the state; the source characters are never
               painted. -->
          <svg
            class="math-edit-cue"
            data-testid="math-edit-cue"
            viewBox="0 0 24 24"
            width="14"
            height="14"
            aria-hidden="true"
            focusable="false"
          >
            <path
              d="M12 20h9"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
            />
            <path
              d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linejoin="round"
            />
          </svg>
        </button>

        <!-- Structured editing (MathLive <math-field>): a real typeset
             editor with its own caret inside the formula — parentheses,
             fractions and roots appear as templates the moment they are
             typed. The widget is created imperatively on edit start and
             seeded from the parsed AST (MathJSON); every keystroke reads
             MathJSON back, converts to our AST, regenerates the source
             text and recompiles the node. The source characters are never
             painted as text; the node source lives only in data. -->
        <div
          v-else
          class="math-edit"
          data-testid="math-field-editing"
          @pointerdown.stop
        >
          <div
            ref="mathEditorHostRef"
            class="math-live-editor"
            data-testid="math-field-source"
          ></div>
        </div>
      </div>

      <div
        class="math-error"
        v-if="!data.isValid"
        data-testid="math-error"
        :title="data.errorMessage"
        role="alert"
      >
        {{ data.errorMessage }}
      </div>

      <div class="math-sockets">
        <div
          class="math-socket-row"
          v-for="[key, input] in inputs()"
          :key="key"
        >
          <Ref
            class="math-socket"
            :data-testid="`math-input-socket-${key}`"
            :emit="emit"
            @pointerdown="lockTranslate"
            :data="{ type: 'socket', side: 'input', key, btType: input.socket?.name ?? key, nodeId: data.id, payload: input }"
          />
          <span class="math-socket-label">{{ key }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import {
  computed,
  defineComponent,
  nextTick,
  onMounted,
  onUpdated,
  ref,
  watch,
  type PropType,
} from "vue";
import { Ref } from "rete-vue-plugin";
import { TranslateLock } from "../utils/translatelock";
import { valueTypeLabel } from "../onshape-utils/valuetypes";
import {
  astToSourceText,
  parseLatexSubset,
  parseMathExpression,
  toLatex,
} from "../onshape-utils/mathexpr";
// MathLive CSS (fonts + shadow-DOM static styles) is pure CSS: safe to
// import statically (jsdom tests ignore it; the browser build bundles the
// KaTeX woff2 fonts). The JS widget itself is lazy-loaded in beginEdit so
// node cards that are never edited never pay for it.
import "mathlive/fonts.css";
import "mathlive/static.css";
import type { MathExpressionNode } from "../rete/nodes/mathexpressionnode";
import { requestDocHelp } from "../docs/help-request";
import {
  commitTitleEdit,
  shouldStartTitleEdit,
  titleEditActionForKey,
} from "./nodechrome-helpers.js";
import {
  getMathRenderer,
  type RenderedMath,
} from "../rete/nodes/math-renderer";

export default defineComponent({
  name: "MathExpressionNodeView",
  components: { Ref },
  props: {
    data: { type: Object as PropType<MathExpressionNode>, required: true },
    emit: { type: Function, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    // rete-vue-plugin passes a fresh random seed on every node re-render;
    // keying the return port on it remounts the socket component so its
    // type label/colour follow a retyped output (same trick as OnshapeNode).
    seed: { type: Number, default: 0 },
  },
  setup(props) {
    /**
     * Local, reactive copy of the node's plain-text source. The node's
     * `source` is a plain class field, so a computed over it never updates
     * (the invisible-text bug); this ref is what the editor renders.
     */
    const source = ref(props.data.source);
    const editing = ref(false);
    /** Source before the edit began, restored by Escape. */
    let beforeEdit = props.data.source;
    const fieldRef = ref<HTMLButtonElement | null>(null);
    const mathEditorHostRef = ref<HTMLDivElement | null>(null);

    /**
     * Minimal structural view of the MathLive element: enough of the
     * `MathfieldElement` surface this component uses, without importing the
     * widget's types (or code) until an edit actually starts.
     */
    interface MathfieldLike extends HTMLElement {
        smartMode: boolean;
        mathVirtualKeyboardPolicy: string;
        placeholder: string;
        setValue(value: string, options?: { format?: string }): void;
        getValue(format?: string): string;
        executeCommand(command: string): boolean;
    }
    let mathfieldEl: MathfieldLike | null = null;

    /** Remove the live editor widget (commit/cancel/unmount paths). */
    function disposeMathfield(): void {
        if (mathfieldEl != null) {
            mathfieldEl.remove();
            mathfieldEl = null;
        }
        mathEditorHostRef.value?.replaceChildren();
    }

    /** Pull external changes (load, undo, group defaults) into the editor. */
    function syncFromData(): void {
      if (!editing.value && props.data.source !== source.value) {
        source.value = props.data.source;
      }
    }

    onMounted(syncFromData);
    // rete's vue plugin re-renders this component on `area.update("node")`;
    // onUpdated is where an external `setSource` becomes visible.
    onUpdated(syncFromData);

    /**
     * Bumped on every keystroke after the node recompiles. `getLatex()` reads
     * a plain class field, so the source ref alone is not enough of a
     * dependency: typing into an already-invalid draft leaves the source
     * string changed but the parse unchanged, and the live typeset must still
     * re-evaluate against the freshly compiled node.
     */
    const renderTick = ref(0);

    const rendered = computed<RenderedMath | null>(() => {
      // Depend on the reactive source: recompute on edit/commit/external sync.
      void source.value;
      void renderTick.value;
      const latex = props.data.getLatex();
      // The field is the formula, so typeset it in display style: a fraction
      // reads at full size instead of the cramped inline form.
      return latex != null ? getMathRenderer().render(latex, { displayMode: true }) : null;
    });

    const isEmpty = computed(() => source.value.trim() === "");

    function syncNode(): void {
      props.data.setSource(source.value);
      props.data.update();
      renderTick.value += 1;
    }

    async function beginEdit(): Promise<void> {
      beforeEdit = source.value;
      editing.value = true;
      await nextTick();
      const host = mathEditorHostRef.value;
      if (host == null) return;
      try {
        // Lazy: the structured editor is ~1MB of JS; node cards that are
        // never edited should not pay for it. Importing registers the
        // <math-field> custom element.
        await import("mathlive");
      } catch {
        return;
      }
      if (!editing.value || mathEditorHostRef.value !== host) return;
      const el = document.createElement("math-field") as unknown as MathfieldLike;
      el.setAttribute("data-testid", "math-field-element");
      // Literals only: smart mode would turn typed letters into symbols
      // (x -> ×, pi -> π glyphs) the source language does not want.
      el.smartMode = false;
      el.mathVirtualKeyboardPolicy = "manual";
      el.placeholder = "\\text{Enter an expression}";
      // Seed from the parsed AST via LaTeX (the widget's wire format; the
      // editable field has no MathJSON output format in MathLive 0.111).
      // An unparseable committed source (the error region below carries
      // that state) seeds an empty editor.
      try {
        const ast = parseMathExpression(source.value);
        el.setValue(toLatex(ast));
      } catch {
        el.setValue("");
      }
      el.addEventListener("input", onMathInput);
      el.addEventListener("keydown", onMathKeydown);
      el.addEventListener("blur", onMathBlur);
      host.replaceChildren(el);
      mathfieldEl = el;
      el.focus();
      el.executeCommand("moveToMathfieldEnd");
    }

    function onMathInput(): void {
      if (mathfieldEl == null) return;
      let astSource: string | null = null;
      try {
        // LaTeX is the widget's wire format (no MathJSON output exists for
        // editable fields); parseLatexSubset returns null for fragments.
        const ast = parseLatexSubset(mathfieldEl.getValue("latex"));
        if (ast != null) astSource = astToSourceText(ast);
      } catch {
        astSource = null;
      }
      // Unconvertible fragments (mid-typing shapes MathJSON allows but our
      // language does not) keep the last convertible source: the field
      // still shows the user's edit; the node compiles the last good AST.
      if (astSource == null) return;
      source.value = astSource;
      syncNode();
    }

    function onMathKeydown(event: KeyboardEvent): void {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        commitEdit(true);
      } else if (event.key === "Escape") {
        event.stopPropagation();
        event.preventDefault();
        cancelEdit();
      }
    }

    function onMathBlur(): void {
      commitEdit(false);
    }

    /** Blur or Enter: keep the draft, re-typeset in place. */
    function commitEdit(refocus = false): void {
      if (!editing.value) return;
      syncNode();
      editing.value = false;
      disposeMathfield();
      if (refocus) void nextTick(() => fieldRef.value?.focus());
    }

    /** Escape: discard the draft, restore the previous source, re-typeset. */
    function cancelEdit(): void {
      if (!editing.value) return;
      source.value = beforeEdit;
      syncNode();
      editing.value = false;
      disposeMathfield();
      void nextTick(() => fieldRef.value?.focus());
    }

    function toggleCollapse(): void {
      props.data.setCollapsed(!props.data.collapsed);
      props.data.update();
    }

    /*
     * Title chrome, shared with the Onshape node cards: `nodechrome-helpers`
     * provides Enter/Escape and what a blank commit means. Unlike the other
     * cards, the rename editor opens on DOUBLE-click only (`@dblclick` in the
     * template), matching the reference's intended route (`focusTitleEdit`):
     * a single tap must leave focus on the canvas so the node shortcuts
     * (Ctrl+C/Ctrl+V) keep working, and a press that turns into a node drag
     * moves the card instead of renaming it.
     *
     * Measured on the merged tree: the canvas drag plugin suppresses the
     * compatibility mouse events, so neither `click` nor `dblclick` ever
     * reaches the title (only pointerdown/pointerup/mouseup do). A literal
     * `@dblclick` therefore never fires from real input, so the double-click
     * is detected as two taps (pointerup with a barely-moving press) inside
     * the double-tap window. `@dblclick` stays in the template for synthetic
     * DOM dblclicks (tests).
     *
     * Unlike `source`, the title is NOT mirrored in a ref: `getTitle()` also
     * depends on the collapsed state and the last compile, so the template
     * calls it and every re-render (`props.data.update()`) re-reads it. Only
     * the draft is local, so Escape can restore the previous title untouched.
     */
    const DOUBLE_TAP_MS = 350;
    const titleEditing = ref(false);
    const titleDraft = ref(props.data.getTitle());
    const titleEditorRef = ref<HTMLInputElement | null>(null);
    let titleBeforeEdit = props.data.getTitle();
    let titleEditCancelled = false;
    let titlePressX: number | null = null;
    let titlePressY: number | null = null;
    let titlePressed = false;
    let lastTitleTapAt = 0;

    function beginTitleEdit(): void {
      titleBeforeEdit = props.data.getTitle();
      titleDraft.value = titleBeforeEdit;
      titleEditCancelled = false;
      titleEditing.value = true;
      void nextTick(() => {
        const el = titleEditorRef.value;
        el?.focus();
        el?.select();
      });
    }

    function onTitlePress(event: PointerEvent): void {
      // Remember where the press landed: a press that turns into a node drag
      // moves the card instead of counting as a tap (#72-style click radius).
      titlePressed = true;
      titlePressX = event.clientX;
      titlePressY = event.clientY;
    }

    /**
     * Compatibility mouse events never reach the title (measured: the canvas
     * drag plugin swallows them), so a double-click is two taps. One tap does
     * nothing — focus stays on the canvas and Ctrl+C/Ctrl+V keep working; two
     * taps inside the window open the editor.
     */
    function onTitleRelease(event: PointerEvent): void {
      if (!titlePressed) return;
      titlePressed = false;
      if (!shouldStartTitleEdit(titlePressX, titlePressY, event.clientX, event.clientY)) {
        lastTitleTapAt = 0;
        return;
      }
      const now = performance.now();
      if (now - lastTitleTapAt < DOUBLE_TAP_MS) {
        lastTitleTapAt = 0;
        beginTitleEdit();
        return;
      }
      lastTitleTapAt = now;
    }

    function onTitleEditKeydown(event: KeyboardEvent): void {
      const action = titleEditActionForKey(event.key);
      if (action === "cancel") {
        // Escape discards the draft; the blur that follows is guarded by
        // `titleEditCancelled`, so it cannot commit the restored value.
        titleDraft.value = titleBeforeEdit;
        titleEditCancelled = true;
        titleEditing.value = false;
      } else if (action === "commit") {
        (event.target as HTMLInputElement).blur();
      }
    }

    function onTitleEditBlur(): void {
      if (titleEditCancelled) {
        titleEditCancelled = false;
        titleEditing.value = false;
        return;
      }
      const committed = commitTitleEdit(titleBeforeEdit, titleDraft.value);
      titleEditing.value = false;
      if (committed !== props.data.getTitle()) {
        props.data.setTitle(committed);
        // Plain class field: re-render so the header reads the new title.
        props.data.update();
      }
    }

    /** Same in-app documentation request every node card makes. */
    function openNodeHelp(): void {
      requestDocHelp({ section: "nodes", topic: "Math expression" });
    }

    /**
     * Sockets must not start a node translate: without this the card follows
     * the pointer while a wire is being dragged, so the source port stays
     * under the cursor and the drop always hits itself (no connection).
     * Every Onshape node socket sits inside TranslateLock for this reason.
     */
    function lockTranslate(): void {
      TranslateLock.unlock();
    }

    /**
     * The socket component is mounted by rete-vue-plugin into the Ref element
     * and does not receive prop updates, so key the Ref by the value type:
     * a retype remounts it with the new label/colour, while an ordinary
     * render (which changes `seed`) leaves the live socket element in place
     * so the connection plugin's pointer listener survives the drag.
     */
    function returnTypeKey(): string {
      return valueTypeLabel(props.data.getReturnType());
    }

    return {
      source,
      editing,
      rendered,
      isEmpty,
      fieldRef,
      mathEditorHostRef,
      beginEdit,
      commitEdit,
      cancelEdit,
      toggleCollapse,
      titleEditing,
      titleDraft,
      titleEditorRef,
      beginTitleEdit,
      onTitlePress,
      onTitleRelease,
      onTitleEditKeydown,
      onTitleEditBlur,
      openNodeHelp,
      lockTranslate,
      returnTypeKey,
      inputs: () => Object.entries(props.data.inputs),
      returnOutput: () => props.data.outputs["return"],
    };
  },
});
</script>

<style scoped>
.math-node {
  background: var(--surface);
  border: 1px solid var(--border-hairline);
  border-radius: 5px;
  box-sizing: border-box;
  /* Clip to the card: an overflowing child would otherwise inflate the
     node width through the frame size observer. The port row's -1px offset
     keeps the visible socket right against the border without spilling. */
  overflow: hidden;
}

.math-node.selected {
  border-color: var(--accent);
}

.math-node.invalid {
  border-color: var(--danger);
}

.math-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-subtle);
  /* #99: title-bar tint (light wash of the category colour, emitted on
     `[data-node-category]` above); dark title text on top. */
  background: var(--node-category-tint, transparent);
}

.math-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  /* Title presses start a rename, so the text cursor says so; selection is
     the node's business, not the glyph's. */
  cursor: text;
  user-select: none;
  /* Same 14px/700 sans title scale as every Onshape node (STYLE_GUIDE
     Typography); the typeset expression is a title, not a literal. */
  font-family: var(--font-sans, 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif);
  font-size: var(--font-size-title, 14px);
  font-weight: var(--font-weight-title, 700);
  line-height: var(--line-height-title, 1.2);
  color: var(--text-primary);
}

/* The inline editor replaces the title text in place, so it must carry the
   same title scale — an unstyled input would drop to the browser default
   and shift the header. */
.math-title-editor {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  height: 20px;
  padding: 0 4px;
  font-family: var(--font-sans, 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif);
  font-size: var(--font-size-title, 14px);
  font-weight: var(--font-weight-title, 700);
  line-height: var(--line-height-title, 1.2);
  color: var(--text-primary);
  background: var(--surface-sunken);
  border: 1px solid var(--border-subtle);
  border-radius: 2px;
}

/* Same focus treatment as the expression field: the border turns accent
   instead of stacking a ring on top of it. */
.math-title-editor:focus {
  border-color: var(--accent);
}

.math-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  padding: 0;
  background: none;
  border: none;
  cursor: pointer;
  color: var(--text-secondary);
}

/* Chevron that points down while expanded and right while collapsed, the
   same affordance the Onshape cards use. */
.math-toggle-icon {
  width: 14px;
  height: 14px;
  flex: none;
  transition: transform 0.15s ease;
}

.math-toggle-icon.expanded {
  transform: rotate(0deg);
}

.math-toggle-icon:not(.expanded) {
  transform: rotate(-90deg);
}

/* Help glyph: the vendored .os-help-link/.os-help-btn classes supply the box;
   this only pins its size and alignment in the header. */
.math-help-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.math-help-btn .os-help-btn {
  width: 16px;
  height: 16px;
  display: block;
}

.math-help-btn:hover .os-help-btn {
  opacity: 0.72;
}

.math-help-btn:focus-visible {
  outline: 2px solid var(--accent-steel);
  outline-offset: 1px;
  border-radius: 2px;
}

/* Keyboard-only ring (never on mouse click), like every other control:
 * 2px steel on the white card. The glyph button had no outline of its own,
 * so a keyboard user could not see where focus was. */
.math-toggle:focus-visible {
  outline: 2px solid var(--accent-steel);
  outline-offset: 1px;
  border-radius: 2px;
}

/* Return socket row: top-right, outside the collapsible body, so the port is
   available expanded and collapsed and never overlaps the formula field. */
.math-output-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  height: 16px;
  box-sizing: border-box;
  padding: 2px 0 0 8px;
}

.math-output-label {
  font-family: var(--font-sans);
  font-size: var(--font-size-meta);
  line-height: 1;
  color: var(--text-primary);
  opacity: var(--opacity-secondary);
}

/* Keep the 12px port box inside the card's right edge (overflow is clipped),
   so the visible socket hugs the border without inflating the node width. */
.math-output-socket {
  margin-right: -1px;
}

.math-body {
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* The field: one box that is the formula when idle and the source when
   edited. Sunken surface + hairline reads as editable without heavy chrome. */
.math-field {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 50px;
  padding: 5px 7px;
  background: var(--surface-sunken);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-control);
}

.math-field:hover {
  border-color: var(--border-hairline);
}

.math-field:focus-within {
  border-color: var(--accent);
}

.math-field.invalid {
  border-color: var(--danger);
}

.math-field-idle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  margin: 0;
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  color: var(--text-primary);
  text-align: left;
  cursor: text;
}

.math-field-idle:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}

.math-rendered {
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  font-size: var(--font-size-value);
  line-height: 1.4;
}

/* Display-style KaTeX brings its own block margins; the field owns layout. */
.math-rendered :deep(.katex-display) {
  margin: 0;
}

/* KaTeX centers display math itself; a field's content starts at the left. */
.math-rendered :deep(.katex-display > .katex) {
  text-align: left;
}

.math-placeholder {
  flex: 1 1 auto;
  font-family: var(--font-mono);
  font-size: var(--font-size-field);
  color: var(--text-secondary);
  opacity: var(--opacity-secondary);
}

/* Subtle affordance: faint until the field is hovered/focused. */
.math-edit-cue {
  flex: 0 0 auto;
  color: var(--text-secondary);
  opacity: var(--opacity-faint);
}

.math-field-idle:hover .math-edit-cue,
.math-field-idle:focus-visible .math-edit-cue {
  opacity: var(--opacity-secondary);
}

/*
 * Editing hosts the MathLive <math-field> widget: a structured typeset
 * editor whose caret lives inside the formula. The widget paints its own
 * glyphs; this rule only sizes it to the field and inherits the card's
 * type scale.
 */
.math-edit {
  flex: 1 1 auto;
  width: 100%;
  min-height: 2.8em;
  display: flex;
  align-items: center;
}

.math-live-editor {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
}

.math-live-editor :deep(math-field) {
  width: 100%;
  font-size: var(--font-size-value);
  background: transparent;
  color: var(--text-primary);
}

/* Hide MathLive's in-field keyboard/menu toggle buttons: they crowd the
 * caret at the right edge of a narrow node field, and the node editor is
 * a physical-keyboard surface. (Parts are MathLive's documented styling
 * hook for shadow-DOM internals.) */
.math-live-editor :deep(math-field::part(keyboard-toggle)),
.math-live-editor :deep(math-field::part(virtual-keyboard-toggle)),
.math-live-editor :deep(math-field::part(menu-toggle)) {
  display: none;
}

.math-error {
  color: var(--danger);
  font-size: var(--font-size-meta);
}

.math-sockets {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.math-socket-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.math-socket-label {
  font-size: var(--font-size-meta);
  font-family: var(--font-mono);
}
</style>
