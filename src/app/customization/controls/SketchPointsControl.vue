<template>
  <!-- Wave 4n: draw sketch points directly on the node (owner 2026-12-15).
       Click the pad to add a point, drag points to move them, right-click
       a point to delete it. Units are millimeters in sketch space; the
       preview approximates the emitted curve (fit spline / Bezier /
       polyline per the node's utility). -->
  <div class="sketch-pad" data-testid="sketch-pad">
    <div class="sketch-pad-bar">
      <span class="sketch-pad-mode">{{ modeLabel }}</span>
      <label class="sketch-pad-closed">
        <input type="checkbox" :checked="closed" data-testid="sketch-pad-closed" @change="onClosedToggle" />
        closed
      </label>
      <span class="sketch-pad-count">{{ points.length }} pts</span>
      <button type="button" class="sketch-pad-clear" data-testid="sketch-pad-clear" @click="clearPoints">clear</button>
    </div>
    <svg
      ref="svgEl"
      class="sketch-pad-svg"
      viewBox="-35 -26 70 52"
      preserveAspectRatio="xMidYMid meet"
      data-testid="sketch-pad-svg"
      @pointerdown="onBackgroundDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @contextmenu.prevent
    >
      <rect x="-35" y="-26" width="70" height="52" class="sketch-pad-bg" />
      <g class="sketch-pad-grid">
        <line v-for="gx in gridX" :key="`gx${gx}`" :x1="gx" y1="-26" :x2="gx" y2="26" />
        <line v-for="gy in gridY" :key="`gy${gy}`" x1="-35" :y1="gy" x2="35" :y2="gy" />
      </g>
      <line x1="-35" y1="0" x2="35" y2="0" class="sketch-pad-axis" />
      <line x1="0" y1="-26" x2="0" y2="26" class="sketch-pad-axis" />
      <path v-if="previewPath" :d="previewPath" class="sketch-pad-path" />
      <g v-for="(p, i) in points" :key="i">
        <circle
          :cx="p.x"
          :cy="p.y"
          r="1.3"
          class="sketch-pad-point"
        />
        <!-- Fat invisible hit target: the visible r=1.3 dot is ~4px on
             screen, too small to grab reliably (Front 3 pad polish). -->
        <circle
          :cx="p.x"
          :cy="p.y"
          r="3.5"
          class="sketch-pad-hit"
          :data-index="i"
          @pointerdown.stop="onPointDown($event, i)"
          @contextmenu.stop.prevent="deletePoint(i)"
        />
      </g>
    </svg>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { OnshapeInputControl } from '../../rete/controls/onshapeinputcontrol';
import type { SketchPadPoint, SketchPadValue } from '../../rete/nodes/functionnode';
import { clampSketchPadPoint } from '../../rete/nodes/functionnode';

const props = defineProps<{
  control: OnshapeInputControl<any>;
}>();

const emit = defineEmits<{ (e: 'value-change', value: SketchPadValue): void }>();

const spec: any = props.control.getSpec() ?? {};
const mode: string = typeof spec.mode === 'string' ? spec.mode : 'polyline';
const modeLabel = computed(() => (mode === 'fit' ? 'fit spline' : mode === 'bezier' ? 'bezier' : 'polyline'));

const initial: SketchPadValue = (props.control.getCurrentValue() ?? { points: [], closed: false }) as SketchPadValue;
const points = ref<SketchPadPoint[]>((initial.points ?? []).map((p) => ({ x: p.x, y: p.y })));
const closed = ref<boolean>(initial.closed === true);
const svgEl = ref<SVGSVGElement | null>(null);
const dragIndex = ref<number>(-1);

const gridX = computed(() => { const out: number[] = []; for (let x = -30; x <= 30; x += 10) out.push(x); return out; });
const gridY = computed(() => { const out: number[] = []; for (let y = -20; y <= 20; y += 10) out.push(y); return out; });

function commit(): void {
  emit('value-change', { points: points.value.map((p) => ({ x: p.x, y: p.y })), closed: closed.value });
}

function snap(v: number): number {
  return Math.round(v * 2) / 2;
}

function eventToSketchPoint(event: PointerEvent): SketchPadPoint | undefined {
  const svg = svgEl.value;
  if (svg == null) return undefined;
  const ctm = svg.getScreenCTM();
  if (ctm == null) return undefined;
  const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
  // Clamp to the pad bounds: clicks/drags in the letterboxed margin map
  // outside the viewBox and would otherwise emit invisible points.
  return clampSketchPadPoint({ x: snap(pt.x), y: snap(-pt.y) });
}

function onBackgroundDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const p = eventToSketchPoint(event);
  if (p == null) return;
  points.value = [...points.value, p];
  commit();
}

function onPointDown(event: PointerEvent, index: number): void {
  if (event.button !== 0) return;
  dragIndex.value = index;
  (event.target as Element).setPointerCapture?.(event.pointerId);
}

function onPointerMove(event: PointerEvent): void {
  if (dragIndex.value < 0) return;
  const p = eventToSketchPoint(event);
  if (p == null) return;
  const next = [...points.value];
  next[dragIndex.value] = p;
  points.value = next;
}

function onPointerUp(): void {
  if (dragIndex.value >= 0) {
    dragIndex.value = -1;
    commit();
  }
}

function deletePoint(index: number): void {
  points.value = points.value.filter((_, i) => i !== index);
  commit();
}

function clearPoints(): void {
  points.value = [];
  commit();
}

function onClosedToggle(event: Event): void {
  closed.value = (event.target as HTMLInputElement).checked;
  commit();
}

/** Preview approximation: polyline through points, de Casteljau Bezier over
 *  the control polygon, or Catmull-Rom through the points (fit preview). */
const previewPath = computed<string | undefined>(() => {
  const pts = points.value;
  if (pts.length < 2) return undefined;
  const seq = closed.value ? [...pts, pts[0]] : pts;
  if (mode === 'bezier') {
    const samples = deCasteljau(seq, 48);
    return samples.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${(-p.y).toFixed(2)}`).join(' ');
  }
  if (mode === 'fit') {
    const samples = catmullRom(seq, closed.value, 12);
    return samples.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${(-p.y).toFixed(2)}`).join(' ');
  }
  return seq.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${(-p.y).toFixed(2)}`).join(' ');
});

function deCasteljau(ctrl: SketchPadPoint[], samples: number): SketchPadPoint[] {
  const out: SketchPadPoint[] = [];
  for (let s = 0; s <= samples; s++) {
    const t = s / samples;
    const work = ctrl.map((p) => ({ ...p }));
    for (let level = work.length - 1; level > 0; level--) {
      for (let i = 0; i < level; i++) {
        work[i] = { x: work[i].x + (work[i + 1].x - work[i].x) * t, y: work[i].y + (work[i + 1].y - work[i].y) * t };
      }
    }
    out.push(work[0]);
  }
  return out;
}

function catmullRom(pts: SketchPadPoint[], isClosed: boolean, perSeg: number): SketchPadPoint[] {
  const out: SketchPadPoint[] = [];
  const at = (i: number): SketchPadPoint => {
    if (isClosed) {
      const n = pts.length;
      return pts[((i % n) + n) % n];
    }
    return pts[Math.max(0, Math.min(pts.length - 1, i))];
  };
  const limit = isClosed ? pts.length : pts.length - 1;
  for (let seg = 0; seg < limit; seg++) {
    const p0 = at(seg - 1), p1 = at(seg), p2 = at(seg + 1), p3 = at(seg + 2);
    for (let s = 0; s < perSeg; s++) {
      const t = s / perSeg;
      const t2 = t * t, t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  out.push(at(isClosed ? pts.length : pts.length - 1));
  return out;
}
</script>

<style lang="scss" scoped>
.sketch-pad {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 220px;
}

.sketch-pad-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}

.sketch-pad-mode {
  font-weight: 600;
}

.sketch-pad-closed {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.sketch-pad-count {
  opacity: 0.75;
}

.sketch-pad-clear {
  margin-left: auto;
  font-size: 11px;
  padding: 1px 6px;
}

.sketch-pad-svg {
  width: 100%;
  height: 150px;
  touch-action: none;
  user-select: none;
}

.sketch-pad-bg {
  fill: currentColor;
  fill-opacity: 0.08;
  stroke: currentColor;
  stroke-opacity: 0.35;
  stroke-width: 0.3;
}

.sketch-pad-grid line {
  stroke: currentColor;
  stroke-opacity: 0.18;
  stroke-width: 0.15;
}

.sketch-pad-axis {
  stroke: currentColor;
  stroke-opacity: 0.45;
  stroke-width: 0.2;
}

.sketch-pad-path {
  fill: none;
  stroke: currentColor;
  stroke-width: 0.5;
}

.sketch-pad-point {
  fill: gold;
  stroke: black;
  stroke-width: 0.25;
  pointer-events: none;
}

.sketch-pad-hit {
  fill: transparent;
  stroke: none;
  cursor: grab;
}
</style>
