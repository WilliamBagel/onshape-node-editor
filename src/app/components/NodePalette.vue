<!-- NodePalette.vue — searchable, category-grouped insertable catalog (#8, #73).
  Opened from the action palette / the live "Add node" shortcut (Shift+A by
  default, rebindable in Settings); keyboard placement lands at viewport
  centre. Covers every insertable node: node-able catalog entries
  (statement, value, function, utility), array nodes, the math expression
  node and group instances — ranked search over name, category and
  description.
  Styled per STYLE_GUIDE.md: white card, hairline, 14/13/12/11 scale, keycaps. -->
<template>
  <div v-if="open" class="palette-backdrop" @click.self="close">
    <div ref="panel" class="palette" role="dialog" aria-modal="true" aria-label="Add node" @keydown="onPanelKeydown">
      <div class="palette-header">
        <h2 class="palette-title">Add node</h2>
        <span class="palette-keycap" data-testid="node-palette-keycap" :title="`Shortcut: ${addNodeBinding}`">{{ addNodeKeycap }}</span>
      </div>
      <input
        ref="search"
        v-model="term"
        class="palette-search"
        type="text"
        placeholder="Search every node…"
        aria-label="Search nodes"
        role="combobox"
        aria-expanded="true"
        aria-controls="node-palette-list"
        :aria-activedescendant="activeId"
      />
      <div ref="list" id="node-palette-list" class="palette-list" role="listbox" aria-label="Insertable nodes">
        <template v-for="row in rows" :key="row.key">
          <div v-if="row.kind === 'category'" class="palette-category">{{ row.category }}</div>
          <button
            v-else
            :id="`node-palette-item-${row.item.key}`"
            :ref="(el) => registerItem(row.item.key, el)"
            type="button"
            tabindex="-1"
            class="palette-item"
            :class="{ 'palette-item--active': row.item.key === activeKey, 'palette-item--blocked': row.item.blockedReason != null }"
            :title="row.item.blockedReason ?? undefined"
            :aria-disabled="row.item.blockedReason != null" 
            role="option"
            :aria-selected="row.item.key === activeKey"
            data-testid="node-palette-item"
            @click="choose(row.item)"
            @mousemove="onItemPointerMove(row.item.key, $event)"
          >
            <span class="palette-item-name">{{ row.item.name }}</span>
            <!--
              The descriptor stays adjacent to its name: the palette harness
              enforces gap(name -> descriptor) <= 24px, and a descriptor pinned
              far right of the row reads as unrelated to it. So the type chip —
              which carries a dot in the category's colour from
              `ui/nodeTypeColors.ts`, the same colour the node paints on the
              canvas — comes LAST rather than between the two. A dot, not a
              tinted background, keeps the 11px label's contrast untouched.
            -->
            <span class="palette-item-meta">{{ row.item.meta }}</span>
            <span
              class="palette-item-type"
              data-testid="node-palette-item-type"
              :data-category="row.item.category"
            >
              <span
                class="palette-item-type-dot"
                data-testid="node-palette-item-dot"
                :style="{ backgroundColor: paletteItemColor(row.item) }"
                aria-hidden="true"
              ></span>{{ row.item.category }}</span>
          </button>
        </template>
        <p v-if="flat.length === 0" class="palette-empty">No node matches.</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  groupInsertablesByCategory,
  searchPaletteInsertables,
  type PaletteInsertable,
} from '../rete/catalog-node-factory'
import { editorSettings } from '../ui/editorSettings'
import { paletteItemColor } from '../ui/nodeTypeColors'

const props = defineProps<{ open: boolean; insertables: readonly PaletteInsertable[] }>()
const emit = defineEmits<{ (e: 'select', item: PaletteInsertable): void; (e: 'close'): void }>()

/**
 * Live "Add node" binding. The settings store is framework-free, so the
 * component subscribes to its change notifications and re-reads the binding
 * after every rebind instead of caching a hardcoded label.
 */
const bindingsVersion = ref(0)
let unsubscribe: (() => void) | null = null
onMounted(() => {
  unsubscribe = editorSettings.subscribe(() => { bindingsVersion.value += 1 })
})
onUnmounted(() => {
  unsubscribe?.()
  unsubscribe = null
})

const addNodeBinding = computed(() => {
  void bindingsVersion.value
  return editorSettings.getBindings().addNode
})

/** Render a canonical combo (`Shift+A`) the way the keycap has always read (`Shift A`). */
function keycapLabel(combo: string): string {
  return combo.split('+').map((part) => part.trim()).filter((part) => part !== '').join(' ')
}

const addNodeKeycap = computed(() => keycapLabel(addNodeBinding.value))

const term = ref('')
const activeKey = ref<string | null>(null)
const search = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const itemRefs = new Map<string, unknown>()

function registerItem(key: string, el: unknown) {
  if (el == null) itemRefs.delete(key)
  else itemRefs.set(key, el)
}

const flat = computed(() => searchPaletteInsertables(props.insertables, term.value))
const groups = computed(() => groupInsertablesByCategory(flat.value))

/** A rendered row: either a category heading (browsing only) or a node row. */
type PaletteRow =
  | { kind: 'category'; key: string; category: string }
  | { kind: 'item'; key: string; item: PaletteInsertable }

/** Searching? Then the headings are gone and the rows ARE the ranking. */
const hasTerm = computed(() => term.value.trim() !== '')

/**
 * The rows in the order the user actually sees them. With a search term this
 * is `searchPaletteInsertables()` order, untouched — the scorer already ranks
 * name matches above category and description matches, and re-sorting by
 * category then name (the old browser view) silently threw that ranking away
 * ("fillet" put OpFullRoundFillet first). The category-grouped view is kept
 * only for the empty term, where there is no ranking to preserve. Each row
 * carries its category as a visible type label, so dropping the headings
 * while searching loses no information. Arrow keys, the active-descendant id
 * and scroll-into-view all index `displayed`, which is this same sequence by
 * construction — that is what keeps one ArrowDown on the row below.
 */
const rows = computed<PaletteRow[]>(() => {
  if (hasTerm.value) return flat.value.map(item => ({ kind: 'item', key: item.key, item }))
  const out: PaletteRow[] = []
  for (const group of groups.value) {
    out.push({ kind: 'category', key: `category:${group.category}`, category: group.category })
    for (const item of group.entries) out.push({ kind: 'item', key: item.key, item })
  }
  return out
})

/** The node rows (no headings) in rendered order — the keyboard sequence. */
const displayed = computed<PaletteInsertable[]>(() =>
  rows.value.flatMap(row => (row.kind === 'item' ? [row.item] : [])),
)

const activeId = computed(() => (activeKey.value != null ? `node-palette-item-${activeKey.value}` : undefined))

/**
 * Pointer intent, movement-gated. A hover must not steal the keyboard row:
 * scrolling the list (wheel, or arrow-key scroll-into-view) moves new rows
 * under a stationary pointer, and an unconditional `mouseenter` handler then
 * re-points activeKey at whatever slid under the cursor — the next ArrowDown
 * would advance from the wrong row. `mousemove` only fires on real pointer
 * movement, so it is the signal we gate on; repeated events at the same
 * coordinates (synthesised on scroll by some engines) are ignored.
 */
let lastPointer: { x: number; y: number } | null = null
function onItemPointerMove(key: string, event: MouseEvent) {
  const x = event.clientX
  const y = event.clientY
  if (lastPointer != null && lastPointer.x === x && lastPointer.y === y) return
  lastPointer = { x, y }
  activeKey.value = key
}

watch(() => props.open, async (v) => {
  if (v) {
    term.value = ''
    // First row of the rendered order (the grouped browse view on open).
    activeKey.value = displayed.value[0]?.key ?? null
    lastPointer = null
    await nextTick()
    search.value?.focus()
  }
})
watch(displayed, () => {
  if (activeKey.value == null || !displayed.value.some(e => e.key === activeKey.value)) activeKey.value = displayed.value[0]?.key ?? null
  scrollActiveIntoView()
}, { immediate: true })

/**
 * Keep the active row inside the list by scrolling the list only.
 * scrollIntoView() can also scroll the document/backdrop, which made
 * arrow navigation shake the dialog; adjusting list.scrollTop from the
 * row rects never touches any other scroll container.
 */
function scrollActiveIntoView() {
  const el = activeKey.value != null ? itemRefs.get(activeKey.value) : null
  const container = list.value
  if (!(el instanceof HTMLElement) || container == null) return
  const pad = 4
  const listRect = container.getBoundingClientRect()
  const itemRect = el.getBoundingClientRect()
  if (itemRect.top < listRect.top + pad) container.scrollTop -= listRect.top + pad - itemRect.top
  else if (itemRect.bottom > listRect.bottom - pad) container.scrollTop += itemRect.bottom - (listRect.bottom - pad)
}

function close() {
  emit('close')
  // Escape (or backdrop) dismissal returns focus to the canvas so keyboard
  // shortcuts keep working without a mouse trip back.
  void nextTick(() => {
    const canvas = document.querySelector('main.rete') as HTMLElement | null
    if (canvas != null) {
      canvas.tabIndex = -1
      canvas.focus()
    }
  })
}
function choose(item: PaletteInsertable) {
  // Greyed-out deferred features (Wave 4) are display-only: the reason
  // is in the row title, and choosing one creates nothing.
  if (item.blockedReason != null) return;
  emit('select', item);
}

/**
 * Panel-level key handling: Escape closes from ANY focus inside the palette
 * (search input or a row button), and arrows move the active row from
 * anywhere. Enter on a row button is left to the native click so the
 * choice is not made twice. Tab is unhandled (no trap).
 */
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); close(); return }
  if (event.key === 'Tab') {
    // Wave 3b focus trap: rows are tabindex=-1 (arrow-key/
    // aria-activedescendant model), so the search input is the only Tab
    // stop — keep Tab inside the dialog instead of walking the canvas.
    event.preventDefault()
    search.value?.focus()
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    // Navigate the rendered order, one row per press. An unknown active row
    // (null) starts at the top; ends clamp instead of wrapping.
    const keys = displayed.value
    const idx = keys.findIndex(e => e.key === activeKey.value)
    const next = event.key === 'ArrowDown'
      ? (idx < 0 ? 0 : Math.min(idx + 1, keys.length - 1))
      : (idx < 0 ? keys.length - 1 : Math.max(idx - 1, 0))
    activeKey.value = keys[next]?.key ?? null
    scrollActiveIntoView()
  } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
    const item = displayed.value.find(e => e.key === activeKey.value)
    if (item) choose(item)
  }
}
</script>

<style scoped>
.palette-backdrop { position: fixed; inset: 0; background: var(--backdrop-scrim); display: flex; justify-content: center; align-items: flex-start; padding-top: 10vh; z-index: 40; }
.palette { width: 460px; max-width: 92vw; max-height: min(80vh, 640px); display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--hairline); border-radius: var(--radius-card); box-shadow: var(--shadow-1); font-family: var(--font-sans); color: var(--ink); }
.palette-header { display: flex; align-items: center; justify-content: space-between; padding: 12px 12px 8px; flex: none; }
.palette-title { font-size: var(--font-size-heading); font-weight: var(--font-weight-title); line-height: var(--line-height-title); margin: 0; }
.palette-keycap { font-family: var(--font-mono); font-size: var(--font-size-keycap); border: 1px solid var(--hairline); border-radius: var(--radius-keycap); padding: 1px 4px; color: var(--ink-soft); }
.palette-search { flex: none; width: calc(100% - 24px); margin: 0 12px 8px; padding: 6px 8px; font-size: var(--font-size-value); font-family: var(--font-sans); border: 1px solid var(--hairline); border-radius: var(--radius-control); background: var(--surface-sunken); color: var(--ink); box-sizing: border-box; }
.palette-search:focus { outline: 2px solid var(--accent-steel); outline-offset: 1px; border-color: var(--accent-steel); }
/* #73: the list owns the remaining height and scrolls inside the dialog
   (flex + min-height: 0), so long catalogs stay reachable. The scrollbar
   is a thin, always-visible classic scrollbar (overlay scrollbars render
   at width 0 and read as "no scrollbar"). */
.palette-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 8px 12px; scrollbar-width: thin; scrollbar-color: var(--hairline-strong) transparent; mask-image: linear-gradient(to bottom, black calc(100% - 24px), transparent 100%); -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 24px), transparent 100%); }
.palette-list::-webkit-scrollbar { width: 8px; }
.palette-list::-webkit-scrollbar-thumb { background: var(--hairline-strong); border-radius: 4px; }
.palette-list::-webkit-scrollbar-track { background: transparent; }
.palette-category { font-size: var(--font-size-section); font-weight: var(--font-weight-section); padding: 8px 4px 4px; color: var(--ink); opacity: var(--opacity-secondary); text-transform: capitalize; }
.palette-item { display: flex; align-items: baseline; gap: 8px; min-width: 0; width: 100%; padding: 6px 4px; border: none; background: transparent; cursor: pointer; font-family: var(--font-sans); text-align: left; }
/* The keyboard-active row reads at a glance: a clearly darker tint than
   the white panel (the old --surface-sunken was one step off white and
   read as "no selection"), an accent-steel keyline, and every text span
   at full opacity — no reduced-opacity text on the active row. */
.palette-item--active { background: var(--active-tint); box-shadow: inset 3px 0 0 var(--accent-steel); }
/* Keyboard-only ring (never on mouse click): 2px steel, inset so the
 * full-width row keeps its layout. #2f5f8f on white ≈ 6.7:1 contrast. */
.palette-item:focus-visible { outline: 2px solid var(--accent-steel); outline-offset: -2px; }
.palette-item--active .palette-item-name { color: var(--ink); opacity: 1; }
/* Wave 4 grey-outs: disabled affordance without dimming text below
   contrast (name struck through, not-allowed cursor; reason in title). */
.palette-item--blocked { cursor: not-allowed; }
.palette-item--blocked .palette-item-name { text-decoration: line-through; }
.palette-item--active .palette-item-meta { color: var(--ink-soft); opacity: 1; }
.palette-item--active .palette-item-type { color: var(--ink); opacity: 1; }
.palette-item-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-value); color: var(--ink); }
/* Node type (the item's category). Searching drops the category headings,
   so every row must say what kind of node it is; the kind meta stays at the
   far right where it has always been. 11px is the meta tier, --ink-soft on
   white ≈ 6.5:1. */
.palette-item-type { flex: 0 0 auto; margin-left: auto; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; text-transform: capitalize; font-size: var(--font-size-meta); line-height: 1.5; padding: 0 4px; border: 1px solid var(--hairline); border-radius: var(--radius-keycap); color: var(--ink-soft); }
/* Category dot: the node-type colour as a small filled circle beside the
   label. Purely additive — the label keeps --ink-soft on white (~6.5:1). */
.palette-item-type-dot { flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%; }
.palette-item-meta { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-meta); color: var(--ink-soft); }
.palette-empty { font-size: var(--font-size-label); padding: 8px 4px; color: var(--ink); opacity: var(--opacity-secondary); }
</style>
