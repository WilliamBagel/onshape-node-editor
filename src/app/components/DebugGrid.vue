<!--
  DebugGrid.vue — debug grid overlay / node-wrangler view (#16).

  A panel listing every node output's live value (node, socket, type, units,
  value) by reusing the #15 harness (`evaluateDebugScript`) with an injected
  API and a bounded refresh: one request in flight, stale responses dropped
  by monotonic request id, graph-change refreshes debounced (#16).

  Anything the panel renders is built by `../ui/debuggrid` (row model,
  filter/sort, error attribution, empty-state decision, preferences), so the
  logic is unit tested without a DOM. Column visibility, error filter and
  sort persist through `editorSettings`.
-->
<template>
  <div v-if="open" class="debug-grid-backdrop" @click.self="onClose">
    <div ref="panel" class="debug-grid" role="dialog" aria-modal="false" aria-label="Debug grid" tabindex="-1" @keydown="onPanelKeydown">
      <div class="debug-grid-header">
        <h2 class="debug-grid-title">Debug grid</h2>
        <span v-if="statusText" class="debug-grid-status" role="status">{{ statusText }}</span>
        <div class="debug-grid-actions">
          <button type="button" class="debug-grid-btn" :disabled="refreshing" @click="refresh">
            {{ refreshing ? 'Refreshing…' : 'Refresh' }}
          </button>
          <button type="button" class="debug-grid-btn debug-grid-btn--ghost" @click="onClose">Close</button>
        </div>
      </div>

      <div class="debug-grid-toolbar">
        <label class="debug-grid-field">
          <span class="debug-grid-label">Filter</span>
          <input v-model="filter" type="search" class="debug-grid-input" placeholder="node, socket, type, value, error…" />
        </label>
        <label class="debug-grid-check">
          <input v-model="showOnlyErrors" type="checkbox" @change="savePref('showOnlyErrors')" />
          <span>Show only errors</span>
        </label>
        <fieldset class="debug-grid-columns">
          <legend class="debug-grid-label">Columns</legend>
          <label v-for="col in allColumns" :key="col" class="debug-grid-check debug-grid-check--small">
            <input type="checkbox" :checked="prefs.columns.includes(col)" @change="toggleColumn(col, $event)" />
            <span>{{ col }}</span>
          </label>
        </fieldset>
        <span class="debug-grid-meta">{{ visibleRows.length }} / {{ rows.length }} rows</span>
      </div>

      <div v-if="emptyState !== 'ready'" class="debug-grid-empty" role="status">
        {{ emptyStateMessage }}
        <span v-if="failureMessage" class="debug-grid-failure">{{ failureMessage }}</span>
      </div>

      <div v-else class="debug-grid-table-wrap">
        <table class="debug-grid-table">
          <thead>
            <tr>
              <th class="debug-grid-th debug-grid-th--pin" :title="'Pin a row to keep it at the top'">pin</th>
              <th
                v-for="col in displayColumns"
                :key="col"
                class="debug-grid-th"
                :aria-sort="sortBy === col ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined"
              >
                <button type="button" class="debug-grid-th-btn" @click="onSort(col)">{{ col }}{{ sortBy === col ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '' }}</button>
              </th>
              <th class="debug-grid-th">errors</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, rowIndex) in visibleRows"
              :key="row.key"
              class="debug-grid-row"
              :class="{ 'debug-grid-row--pinned': row.pinned, 'debug-grid-row--active': rowIndex === activeRow }"
              :tabindex="rowIndex === activeRow ? 0 : -1"
              :data-row-index="rowIndex"
              @click="activeRow = rowIndex; onSelectNode(row)"
            >
              <td class="debug-grid-td debug-grid-td--pin" @click.stop="togglePin(row)">
                <button
                  type="button"
                  class="debug-grid-pin"
                  :aria-pressed="row.pinned"
                  :title="row.pinned ? 'Unpin row' : 'Pin row'"
                >{{ row.pinned ? '●' : '○' }}</button>
              </td>
              <td
                v-for="col in displayColumns"
                :key="col"
                class="debug-grid-td"
                :class="{ 'debug-grid-td--value': col === 'value', 'debug-grid-td--node': col === 'node' }"
                :title="'Copy ' + col"
                @dblclick.stop="copyCell(row, col)"
              >{{ cellText(row, col) }}</td>
              <td class="debug-grid-td debug-grid-td--errors">
                <span v-if="row.errors.length === 0" class="debug-grid-meta">—</span>
                <span v-else class="debug-grid-error">{{ row.errors.join(' ') }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="debug-grid-footer">
        <button type="button" class="debug-grid-btn debug-grid-btn--ghost" :disabled="visibleRows.length === 0" @click="copyVisibleRows">
          Copy visible rows
        </button>
        <details v-if="scriptText" class="debug-grid-script">
          <summary>Evaluated script</summary>
          <pre>{{ scriptText }}</pre>
        </details>
        <span v-if="copiedText" class="debug-grid-meta" role="status">{{ copiedText }}</span>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue';
import {
    evaluateDebugScript,
    evaluateScriptLines,
    type DebugEvalResult,
    type DebugLinesResult,
    type DebugNodeSource,
    type DebugSelection,
    type EvalFeatureScriptApiLike,
} from '../onshape-utils/evalfeaturescript';
import type { FeatureStudioTarget } from '../onshape-utils/featurestudiotarget';
import {
    applyDebugGridView,
    buildDebugRows,
    createDebouncedRefresh,
    decideDebugGridEmptyState,
    debugCellCopyText,
    debugRowCopyText,
    DEBUG_GRID_COLUMNS,
    DEBUG_GRID_DEBOUNCE_MS,
    DEBUG_GRID_EMPTY_STATE_MESSAGES,
    type DebugGridColumnId,
    type DebugGridPreferences,
    type DebugGridRow,
} from '../ui/debuggrid';
import { editorSettings } from '../ui/editorSettings';

type SettingsStoreLike = {
    getPreferences: () => { debugGrid: DebugGridPreferences };
    setDebugGridPreference: (key: keyof DebugGridPreferences, value: DebugGridPreferences[keyof DebugGridPreferences]) => boolean;
};

let requestSeq = 0;

export default defineComponent({
    name: 'DebugGrid',
    props: {
        open: { type: Boolean, required: true },
        nodes: { type: Array as PropType<DebugNodeSource[]>, required: true },
        selections: { type: Array as PropType<DebugSelection[]>, required: true },
        target: { type: Object as PropType<FeatureStudioTarget | null>, default: null },
        api: { type: Object as PropType<EvalFeatureScriptApiLike | null>, default: null },
        microversion: { type: String as PropType<string | null>, default: null },
        /**
         * Assembled-source evaluation loader (owner ask 2026-12-14):
         * when provided, Refresh evaluates the full codegen body and
         * reports every bound variable, instead of the legacy
         * per-node statement fragments.
         */
        loadEvaluation: { type: Function as PropType<(() => Promise<DebugLinesResult | null>) | null>, default: null },
        /** Increments whenever the graph changes; refresh is debounced on it. */
        graphVersion: { type: Number, default: 0 },
        settings: { type: Object as PropType<SettingsStoreLike | null>, default: null },
    },
    emits: {
        close: () => true,
        'select-node': (_nodeId: string) => true,
    },
    data() {
        return {
            /** Last harness result; `null` until the first successful refresh. */
            result: null as DebugEvalResult | null,
            /** Failure of the last refresh attempt (drives the failed state). */
            failure: null as string | null,
            /** Roving-tabindex active row (Wave 3b keyboard nav). */
            activeRow: 0,
            refreshing: false,
            /** In-flight request id; older responses are stale and dropped. */
            activeRequest: 0,
            /** Selections from the last assembled-source evaluation (overrides the legacy prop). */
            evalSelections: null as DebugSelection[] | null,
            filter: '',
            pinnedKeys: new Set<string>(),
            copiedText: '',
            scriptText: '',
            debouncedRefresh: null as ReturnType<typeof createDebouncedRefresh> | null,
        };
    },
    computed: {
        store(): SettingsStoreLike {
            return this.settings ?? editorSettings;
        },
        prefs(): DebugGridPreferences {
            return this.store.getPreferences().debugGrid;
        },
        allColumns(): DebugGridColumnId[] {
            return DEBUG_GRID_COLUMNS;
        },
        displayColumns(): DebugGridColumnId[] {
            return this.prefs.columns.filter((c) => DEBUG_GRID_COLUMNS.includes(c));
        },
        sortBy(): DebugGridColumnId | 'pinned' {
            return this.prefs.sortBy;
        },
        sortDir(): 'asc' | 'desc' {
            return this.prefs.sortDir;
        },
        showOnlyErrors: {
            get(): boolean {
                return this.prefs.showOnlyErrors;
            },
            set(v: boolean) {
                this.store.setDebugGridPreference('showOnlyErrors', v);
            },
        },
        rows(): DebugGridRow[] {
            return buildDebugRows({
                selections: this.evalSelections ?? this.selections,
                values: this.result?.values ?? {},
                errors: this.result?.errors ?? [],
                pinnedKeys: this.pinnedKeys,
            });
        },
        visibleRows(): DebugGridRow[] {
            return applyDebugGridView(this.rows, {
                filter: this.filter,
                showOnlyErrors: this.showOnlyErrors,
                sortBy: this.sortBy,
                sortDir: this.sortDir,
            });
        },
        emptyState(): ReturnType<typeof decideDebugGridEmptyState> {
            return decideDebugGridEmptyState({
                hasTarget: this.target != null && this.api != null && this.nodes.length > 0,
                // Any target wvm (w/v/m) is evaluable: the harness omits
                // microversion pinning for workspace targets.
                hasMicroversion: this.target != null,
                selectionCount: (this.evalSelections ?? this.selections).length,
                rowCount: this.visibleRows.length,
                evaluated: this.result != null,
                failed: this.failure != null,
            });
        },
        failureMessage(): string {
            return this.failure ?? '';
        },
        emptyStateMessage(): string {
            return DEBUG_GRID_EMPTY_STATE_MESSAGES[this.emptyState as Exclude<ReturnType<typeof decideDebugGridEmptyState>, 'ready'>] ?? '';
        },
        statusText(): string {
            if (this.refreshing) return 'Evaluating…';
            if (this.failure != null) return 'Last evaluation failed.';
            if (this.result != null) return `Evaluated ${Object.keys(this.result.values).length} value(s). Click a row to focus its node.`;
            return 'Press Refresh to evaluate the graph.';
        },
    },
    watch: {
        open(isOpen: boolean) {
            if (isOpen) {
                this.$nextTick(() => {
                    (this.$refs.panel as HTMLElement | undefined)?.focus?.();
                });
            }
        },
        graphVersion() {
            if (!this.open || this.result == null) return;
            this.debouncedRefresh?.call();
        },
    },
    created() {
        this.debouncedRefresh = createDebouncedRefresh(() => {
            void this.refresh();
        }, DEBUG_GRID_DEBOUNCE_MS);
    },
    beforeUnmount() {
        this.debouncedRefresh?.cancel();
    },
    methods: {
        async refresh(): Promise<void> {
            if (!this.open || this.refreshing) return;
            const target = this.target;
            const api = this.api;
            if (target == null || api == null || (this.nodes.length === 0 && this.loadEvaluation == null)) {
                this.failure = 'No Part Studio target or node sources to evaluate.';
                return;
            }
            const requestId = ++requestSeq;
            this.activeRequest = requestId;
            this.refreshing = true;
            try {
                const evaluation = this.loadEvaluation != null
                    ? await this.loadEvaluation().catch(() => null)
                    : null;
                const result = evaluation != null && evaluation.assignments.length > 0
                    ? await evaluateScriptLines(api, target, this.microversion, evaluation.lines, evaluation.assignments)
                    : await evaluateDebugScript(api, target, this.microversion, this.nodes, this.selections);
                if (evaluation != null && evaluation.assignments.length > 0) {
                    this.evalSelections = evaluation.assignments.map((a) => ({ nodeId: a.nodeId, socket: a.socket }));
                } else {
                    this.evalSelections = null;
                }
                if (requestId !== this.activeRequest) return; // superseded while in flight
                this.result = result;
                this.failure = null;
                this.scriptText = result.script;
            } catch (err) {
                if (requestId !== this.activeRequest) return;
                this.failure = err instanceof Error ? err.message : 'Evaluation failed.';
            } finally {
                if (requestId === this.activeRequest) this.refreshing = false;
            }
        },
        onClose() {
            this.$emit('close');
        },
        onSelectNode(row: DebugGridRow) {
            this.$emit('select-node', row.nodeId);
        },
        // Wave 3b: keyboard operation — Escape closes, arrows move the
        // roving-tabindex active row, Enter selects its node (same as click).
        onPanelKeydown(event: KeyboardEvent) {
            if (event.key === 'Escape') {
                this.onClose();
                return;
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const count = this.visibleRows.length;
                if (count === 0) return;
                const next = Math.min(Math.max(this.activeRow + (event.key === 'ArrowDown' ? 1 : -1), 0), count - 1);
                this.activeRow = next;
                this.$nextTick(() => {
                    const el = (this.$refs.panel as HTMLElement | undefined)?.querySelector<HTMLElement>(`tr[data-row-index="${next}"]`);
                    el?.focus();
                });
                return;
            }
            if (event.key === 'Enter') {
                const target = event.target as HTMLElement | null;
                if (target != null && !(target instanceof HTMLButtonElement) && !(target instanceof HTMLInputElement)) {
                    const tr = target.closest?.('tr[data-row-index]') as HTMLElement | null;
                    const idx = tr != null ? Number(tr.dataset.rowIndex) : NaN;
                    const row = this.visibleRows[idx];
                    if (row != null) this.onSelectNode(row);
                }
            }
        },
        onSort(col: DebugGridColumnId) {
            if (this.sortBy === col) {
                this.store.setDebugGridPreference('sortDir', this.sortDir === 'asc' ? 'desc' : 'asc');
            } else {
                this.store.setDebugGridPreference('sortBy', col);
                this.store.setDebugGridPreference('sortDir', 'asc');
            }
        },
        toggleColumn(col: DebugGridColumnId, event: Event) {
            const checked = (event.target as HTMLInputElement).checked;
            const next = checked
                ? [...this.prefs.columns, col]
                : this.prefs.columns.filter((c) => c !== col);
            // Keep canonical column order regardless of toggle order.
            const ordered = DEBUG_GRID_COLUMNS.filter((c) => next.includes(c));
            this.store.setDebugGridPreference('columns', ordered);
        },
        savePref(key: 'showOnlyErrors') {
            this.store.setDebugGridPreference(key, this.showOnlyErrors);
        },
        togglePin(row: DebugGridRow) {
            const next = new Set(this.pinnedKeys);
            if (next.has(row.key)) next.delete(row.key);
            else next.add(row.key);
            this.pinnedKeys = next;
        },
        cellText(row: DebugGridRow, col: DebugGridColumnId): string {
            return debugCellCopyText(row, col);
        },
        async copyText(text: string, label: string) {
            try {
                await navigator.clipboard.writeText(text);
                this.copiedText = `Copied ${label}.`;
            } catch {
                this.copiedText = 'Copy unavailable (clipboard denied).';
            }
        },
        copyCell(row: DebugGridRow, col: DebugGridColumnId) {
            void this.copyText(debugCellCopyText(row, col), col);
        },
        copyVisibleRows() {
            const text = this.visibleRows.map((row) => debugRowCopyText(row, this.displayColumns)).join('\n');
            void this.copyText(text, 'visible rows');
        },
    },
});
</script>

<style scoped>
.debug-grid-backdrop {
  position: fixed;
  inset: 0;
  background: var(--backdrop-scrim);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 40;
}
.debug-grid {
  width: min(880px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--hairline);
  border-radius: 6px;
  box-shadow: var(--shadow-1);
  font-family: var(--font-sans);
  color: var(--ink);
}
.debug-grid-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px 8px;
}
.debug-grid-title {
  margin: 0;
  font-size: var(--font-size-heading);
  font-weight: var(--font-weight-title);
  line-height: var(--line-height-title);
}
.debug-grid-status {
  font-size: var(--font-size-meta);
  font-weight: 400;
  line-height: var(--line-height-body);
  color: var(--ink);
  opacity: var(--opacity-secondary);
}
.debug-grid-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
}
.debug-grid-btn {
  height: 28px;
  padding: 0 12px;
  font-family: var(--font-sans);
  font-size: var(--font-size-label);
  font-weight: var(--font-weight-section);
  line-height: var(--line-height-body);
  border-radius: var(--radius-control);
  border: 1px solid var(--accent-steel);
  background: var(--accent-steel);
  color: var(--on-steel);
  cursor: pointer;
}
.debug-grid-btn:hover {
  filter: brightness(1.08);
}
.debug-grid-btn:focus-visible {
  outline: 2px solid var(--accent-steel);
  outline-offset: 1px;
}
.debug-grid-btn--ghost {
  background: var(--surface-panel);
  border-color: var(--hairline);
  color: var(--ink);
  opacity: var(--opacity-secondary);
  font-weight: 400;
}
.debug-grid-btn--ghost:hover {
  opacity: 1;
  filter: none;
}
.debug-grid-btn:disabled {
  cursor: default;
  opacity: var(--opacity-faint);
}
.debug-grid-toolbar {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 12px;
  padding: 4px 16px 10px;
  border-bottom: 1px solid var(--hairline);
}
.debug-grid-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.debug-grid-label {
  font-size: var(--font-size-label);
  font-weight: 400;
  line-height: var(--line-height-body);
  color: var(--ink);
  opacity: var(--opacity-secondary);
}
.debug-grid-input {
  box-sizing: border-box;
  width: 200px;
  height: 28px;
  padding: 0 8px;
  font-family: var(--font-sans);
  font-size: var(--font-size-value);
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--hairline);
  border-radius: var(--radius-control);
  outline: none;
}
.debug-grid-input:focus {
  border-color: var(--accent-steel);
  box-shadow: 0 0 0 1px var(--accent-steel);
}
.debug-grid-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--font-size-label);
  line-height: var(--line-height-body);
  color: var(--ink);
}
.debug-grid-check--small {
  font-size: var(--font-size-meta);
}
.debug-grid-columns {
  display: flex;
  gap: 8px;
  border: none;
  margin: 0;
  padding: 0;
}
.debug-grid-columns legend {
  padding: 0;
}
.debug-grid-meta {
  font-size: var(--font-size-meta);
  font-weight: 400;
  line-height: var(--line-height-body);
  color: var(--ink);
  opacity: var(--opacity-secondary);
}
.debug-grid-empty {
  padding: 20px 16px;
  font-size: var(--font-size-value);
  line-height: var(--line-height-body);
  color: var(--ink);
  opacity: var(--opacity-secondary);
}
.debug-grid-failure {
  display: block;
  margin-top: 6px;
  font-size: var(--font-size-meta);
  color: var(--error);
  opacity: 1;
}
.debug-grid-table-wrap {
  overflow: auto;
  max-height: 52vh;
}
.debug-grid-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-size-value);
  line-height: var(--line-height-body);
}
.debug-grid-th {
  text-align: left;
  font-size: var(--font-size-meta);
  font-weight: var(--font-weight-section);
  color: var(--ink);
  opacity: var(--opacity-secondary);
  padding: 6px 8px;
  border-bottom: 1px solid var(--hairline);
  user-select: none;
  white-space: nowrap;
}

.debug-grid-th-btn {
  font: inherit;
  color: inherit;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  white-space: nowrap;
}

.debug-grid-th-btn:focus-visible {
  outline: 2px solid var(--accent-steel);
  outline-offset: 1px;
}

.debug-grid-row--active {
  background: var(--hover-tint);
}

.debug-grid-row:focus-visible {
  outline: 2px solid var(--accent-steel);
  outline-offset: -2px;
}
.debug-grid-th--pin {
  cursor: default;
  width: 28px;
}
.debug-grid-row {
  cursor: pointer;
  border-bottom: 1px solid var(--border-subtle);
}
.debug-grid-row:hover {
  background: var(--hover-tint);
}
.debug-grid-row--pinned {
  background: var(--surface-sunken);
}
.debug-grid-td {
  padding: 5px 8px;
  vertical-align: top;
  white-space: nowrap;
}
.debug-grid-td--pin {
  width: 28px;
}
.debug-grid-td--node {
  font-family: var(--font-mono);
  font-size: var(--font-size-literal);
}
.debug-grid-td--value {
  font-family: var(--font-mono);
  font-size: var(--font-size-literal);
  white-space: normal;
  overflow-wrap: break-word;
  max-width: 340px;
}
.debug-grid-td--errors {
  max-width: 240px;
  white-space: normal;
  overflow-wrap: break-word;
}
.debug-grid-pin {
  background: none;
  border: none;
  color: var(--accent-steel);
  cursor: pointer;
  font-size: var(--font-size-label);
  padding: 0 4px;
}
.debug-grid-pin:focus-visible {
  outline: 2px solid var(--accent-steel);
  outline-offset: 1px;
}
.debug-grid-error {
  color: var(--error);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-body);
}
.debug-grid-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px 12px;
  border-top: 1px solid var(--hairline);
}
.debug-grid-script {
  font-size: var(--font-size-meta);
  color: var(--ink);
  opacity: var(--opacity-secondary);
}
.debug-grid-script pre {
  max-height: 160px;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: var(--font-size-literal);
  background: var(--surface-panel);
  border: 1px solid var(--hairline);
  border-radius: var(--radius-control);
  padding: 8px;
}
</style>
