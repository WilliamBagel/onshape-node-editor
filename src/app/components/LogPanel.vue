<!--
  LogPanel.vue
  #4: the build/upload/run log surface.

  Renders a `BuildLogStore` (see ../logging/buildlog.ts). All shaping —
  entry construction, severity ordering, the copied text — lives in that plain
  module; this component only displays entries and calls the store/clipboard.

  Props:
    store - the live log owned by `App` (App.log)
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  countBySeverity,
  formatTimestamp,
  isAtLeastSeverity,
  type LogEntry,
  type LogSeverity,
} from '../logging/buildlog'
import { BuildLogStore } from '../logging/buildlog'
import { copyTextToClipboard } from '../logging/clipboard'
import SvgIcon from './SvgIcon.vue'

const props = defineProps<{ store: BuildLogStore }>()

const entries = ref<readonly LogEntry[]>(props.store.entries)
/**
 * Collapsed by default (owner 2026-12-15: the floating 520px panel sat
 * over canvas nodes on every open). The header strip (counts included)
 * stays visible; a new error entry auto-expands; the user's toggle is
 * persisted. Collapse hides via max-height/overflow — NOT display:none —
 * so log text stays in innerText for the CDP/harness drivers.
 */
const LOG_COLLAPSED_KEY = 'os-log-collapsed'
const collapsed = ref(localStorage.getItem(LOG_COLLAPSED_KEY) !== 'false')
function toggleCollapsed(): void {
  collapsed.value = !collapsed.value
  try {
    localStorage.setItem(LOG_COLLAPSED_KEY, String(collapsed.value))
  } catch {
    // storage unavailable (private mode): toggle still works in-session
  }
}
const filter = ref<LogSeverity>('info')
/** Index (within the filtered list) of the entry whose detail is open. */
const openDetail = ref<number | null>(null)
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
/** Per-entry copy feedback for the detail block, keyed like the list item key. */
const detailCopy = ref<{ key: string | null; state: 'idle' | 'copied' | 'failed' }>({ key: null, state: 'idle' })
const listElement = ref<HTMLElement | null>(null)

const counts = computed(() => countBySeverity(entries.value))
const visible = computed(() => entries.value.filter((entry) => isAtLeastSeverity(entry.severity, filter.value)))

let unsubscribe: (() => void) | null = null
let copyResetTimer: ReturnType<typeof setTimeout> | null = null
let detailCopyResetTimer: ReturnType<typeof setTimeout> | null = null

function scrollToNewest(): void {
  const element = listElement.value
  if (element != null) element.scrollTop = element.scrollHeight
}

onMounted(() => {
  unsubscribe = props.store.subscribe((next) => {
    const fresh = next.slice(entries.value.length)
    entries.value = next
    if (fresh.some((entry) => entry.severity === 'error')) {
      collapsed.value = false
    }
    scrollToNewest()
  })
  scrollToNewest()
})

onBeforeUnmount(() => {
  unsubscribe?.()
  if (copyResetTimer !== null) clearTimeout(copyResetTimer)
  if (detailCopyResetTimer !== null) clearTimeout(detailCopyResetTimer)
})

async function copyAll(): Promise<void> {
  const ok = await copyTextToClipboard(props.store.copyText())
  copyState.value = ok ? 'copied' : 'failed'
  if (copyResetTimer !== null) clearTimeout(copyResetTimer)
  copyResetTimer = setTimeout(() => {
    copyState.value = 'idle'
  }, 1500)
}

/** Same key expression the list uses for its `:key`, so feedback sticks to the row. */
function entryKey(entry: LogEntry, index: number): string {
  return `${entry.timestamp}-${index}`
}

function copyDetailStateFor(index: number): string {
  const entry = visible.value[index]
  if (entry === undefined) return 'Copy'
  if (detailCopy.value.key !== entryKey(entry, index)) return 'Copy'
  if (detailCopy.value.state === 'copied') return 'Copied'
  if (detailCopy.value.state === 'failed') return 'Copy failed'
  return 'Copy'
}

async function copyDetail(index: number): Promise<void> {
  const entry = visible.value[index]
  if (entry?.detail === undefined) return
  const key = entryKey(entry, index)
  const ok = await copyTextToClipboard(entry.detail)
  detailCopy.value = { key, state: ok ? 'copied' : 'failed' }
  if (detailCopyResetTimer !== null) clearTimeout(detailCopyResetTimer)
  detailCopyResetTimer = setTimeout(() => {
    detailCopy.value = { key: null, state: 'idle' }
  }, 1500)
}

function clearLog(): void {
  openDetail.value = null
  props.store.clear()
}

function toggleDetail(index: number): void {
  openDetail.value = openDetail.value === index ? null : index
}

function severityClass(severity: LogSeverity): string {
  return `entry--${severity}`
}
</script>

<template>
  <section class="log-panel" :class="{ 'log-panel--collapsed': collapsed }" aria-label="Build log">
    <header class="log-header">
      <button class="icon-btn" :aria-expanded="!collapsed" aria-label="Toggle build log"
        v-tooltip="{ label: collapsed ? 'Show log' : 'Hide log', description: 'Show or hide the build, upload and run log.' }"
        @click="toggleCollapsed">
        <SvgIcon class="chevron" :class="{ 'chevron--collapsed': collapsed }" href="#svg-icon-arrow-down" :size="12"
          aria-hidden="true" />
      </button>
      <span class="log-title">Build Log</span>

      <div class="log-counts" aria-live="polite">
        <span class="count count--info" :title="`${counts.info} informational entries`">{{ counts.info }}</span>
        <span class="count count--warning" :title="`${counts.warning} warnings`">{{ counts.warning }}</span>
        <span class="count count--error" :title="`${counts.error} errors`">{{ counts.error }}</span>
      </div>

      <select v-model="filter" class="log-filter" aria-label="Minimum severity">
        <option value="info">All</option>
        <option value="warning">Warnings+</option>
        <option value="error">Errors</option>
      </select>

      <button class="text-btn" :disabled="entries.length === 0" aria-label="Copy log to clipboard"
        v-tooltip="{ label: 'Copy log', description: 'Copy every entry, including generated source, to the clipboard.' }"
        @click="copyAll">
        <SvgIcon href="#svg-icon-copy-button" :size="12" aria-hidden="true" />
        {{ copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy' }}
      </button>
      <button class="text-btn" :disabled="entries.length === 0" aria-label="Clear log" @click="clearLog">
        <SvgIcon href="#svg-icon-trash" :size="12" aria-hidden="true" />
        Clear
      </button>
    </header>

    <div ref="listElement" class="log-body" :inert="collapsed">
      <p v-if="visible.length === 0" class="log-empty">
        {{ entries.length === 0 ? 'No build, upload or run output yet.' : 'Nothing at this severity.' }}
      </p>

      <ol v-else class="log-entries">
        <li v-for="(entry, index) in visible" :key="`${entry.timestamp}-${index}`" class="entry"
          :class="severityClass(entry.severity)">
          <div class="entry-line">
            <span class="entry-time">{{ formatTimestamp(entry.timestamp) }}</span>
            <span class="entry-severity">{{ entry.severity }}</span>
            <span class="entry-source">{{ entry.source }}</span>
            <span v-if="entry.nodeId" class="entry-node">node {{ entry.nodeId }}</span>
            <span class="entry-message">{{ entry.message }}</span>
          </div>
          <div v-if="entry.detail !== undefined" class="detail-actions">
            <button class="detail-toggle" @click="toggleDetail(index)">
              {{ openDetail === index ? 'Hide' : 'Show' }} {{ entry.detailLabel ?? 'details' }}
            </button>
            <button class="detail-copy" :aria-label="`Copy ${entry.detailLabel ?? 'details'} to clipboard`"
              v-tooltip="{ label: 'Copy', description: 'Copy this entry only — the generated source — to the clipboard.' }"
              @click="copyDetail(index)">
              {{ copyDetailStateFor(index) }}
            </button>
          </div>
          <pre v-if="entry.detail !== undefined && openDetail === index" class="entry-detail">{{ entry.detail }}</pre>
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
/* The palette lives once, in src/app/common.css (STYLE_GUIDE.md): white
   surface, hairline border, one 1px-3px shadow, 12/11px type, monospace for
   literal values, severity carried by the accent rule rather than by fills. */
.log-panel {
  position: fixed;
  right: 12px;
  bottom: 40px;
  z-index: 40;
  display: flex;
  flex-direction: column;
  width: 520px;
  max-width: calc(100vw - 24px);
  background: var(--surface);
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-1);
  font-family: var(--font-sans);
  color: var(--text-primary);
  font-size: var(--font-size-field);
  overflow: hidden;
}

.log-header {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 6px;
  border-bottom: 1px solid var(--border-hairline);
  background: var(--surface-sunken);
  user-select: none;
}

.log-panel--collapsed .log-header {
  border-bottom: none;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--hover-tint);
  color: var(--text-primary);
}

.chevron {
  transition: transform 0.1s ease;
}

.chevron--collapsed {
  transform: rotate(-90deg);
}

.log-title {
  font-size: var(--font-size-title);
  font-weight: 600;
  color: var(--text-primary);
}

.log-counts {
  display: inline-flex;
  gap: 4px;
  margin-left: 4px;
}

/* Neutral chips; only the severity word carries the accent. */
.count {
  min-width: 16px;
  padding: 0 4px;
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-keycap);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: var(--font-size-keycap);
  line-height: 14px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.count--warning {
  color: var(--warning);
}

.count--error {
  color: var(--danger);
}

.log-filter {
  margin-left: auto;
  height: 20px;
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-control);
  background: var(--surface);
  font-size: var(--font-size-field);
  font-family: inherit;
  color: var(--text-primary);
}

/* Ghost buttons: no fill until hover, one icon each. */
.text-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background: transparent;
  font-size: var(--font-size-field);
  font-family: inherit;
  font-weight: 500;
  color: var(--text-secondary);
  cursor: pointer;
}

.text-btn:hover:not(:disabled) {
  background: var(--hover-tint);
  border-color: var(--border-hairline);
  color: var(--text-primary);
}

.text-btn:disabled {
  opacity: var(--opacity-faint);
  cursor: default;
}

.log-body {
  max-height: 45vh;
  overflow-y: auto;
  padding: 4px 0;
  background: var(--surface);
  transition: max-height 0.15s ease, padding 0.15s ease;
}

/* Collapsed: header strip only. max-height/overflow (not display:none)
   keeps entries in innerText for harness/CDP drivers that read the log. */
.log-panel--collapsed .log-body {
  max-height: 0;
  overflow: hidden;
  padding: 0;
}

.log-empty {
  margin: 8px 10px;
  font-size: var(--font-size-field);
  color: var(--text-secondary);
}

.log-entries {
  margin: 0;
  padding: 0;
  list-style: none;
}

.entry {
  padding: 3px 10px 3px 8px;
  border-left: 2px solid transparent;
  font-size: var(--font-size-field);
  line-height: 1.45;
}

.entry + .entry {
  border-top: 1px solid var(--border-subtle);
}

.entry--info {
  border-left-color: var(--border-hairline);
}

.entry--warning {
  border-left-color: var(--warning);
}

.entry--error {
  border-left-color: var(--danger);
}

.entry-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
}

.entry-time {
  font-family: var(--font-mono);
  font-size: var(--font-size-field);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.entry-severity {
  font-size: var(--font-size-field);
  font-weight: 600;
  text-transform: none;
  letter-spacing: normal;
}

.entry--info .entry-severity {
  color: var(--text-secondary);
}

.entry--warning .entry-severity {
  color: var(--warning);
}

.entry--error .entry-severity {
  color: var(--danger);
}

.entry-source {
  font-size: var(--font-size-field);
  font-weight: 600;
  color: var(--text-primary);
  opacity: var(--opacity-secondary);
}

.entry-node {
  font-family: var(--font-mono);
  font-size: var(--font-size-field);
  color: var(--text-secondary);
}

.entry-message {
  flex: 1 1 100%;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.detail-actions {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 2px;
}

.detail-toggle {
  margin-top: 2px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: var(--font-size-field);
  font-family: inherit;
  text-decoration: underline;
  cursor: pointer;
}

/* Sits beside the Show/Hide toggle; deliberately the same quiet weight, no underline. */
.detail-copy {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-size-field);
  font-family: inherit;
  text-decoration: none;
  cursor: pointer;
}

.detail-copy:hover {
  color: var(--accent);
}

.entry-detail {
  margin: 4px 0 2px;
  padding: 6px 8px;
  max-height: 160px;
  overflow: auto;
  background: var(--surface-sunken);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-control);
  font-family: var(--font-mono);
  font-size: var(--font-size-field);
  line-height: 1.4;
  white-space: pre;
}
</style>
