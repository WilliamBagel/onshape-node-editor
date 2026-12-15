import { ClassicPreset } from "rete";
import { OnshapeNode } from "./onshapenode";
import { OnshapeSocket } from "../onshapesockets";
import { OnshapeOutput } from "../inputoutput/onshapeoutput";
import { OnshapeInput } from "../inputoutput/onshapeinput";
import type { OnshapeInputControl } from "../controls/onshapeinputcontrol";
import type { EnumType } from "../../onshape-utils/featurescripttypes";
import { enumLiteralOptions, enumTypeNameForPort, normalizeEnumLiteral } from "../enum-literals";
import { NodeFeaturescriptInfo } from "../../onshape-utils/featurestudiogenerator";
import { ValueExpression } from "../../onshape-utils/expressioncodegen";
import { parseValueType, ValueType } from "../../onshape-utils/valuetypes";
import type { BnHelper } from "../../onshape/catalog/utility-overrides";
import type { CatalogEntry, CatalogPort } from "../../onshape/catalog/types";
import { UTILITY_BY_ID } from "../../onshape/catalog/utility-overrides";
import { formatDisplayName } from "../display-name";
import { QuantityUtil } from "../../onshape-types-utils/quantityutil";
import { UnitUtil } from "../../onshape-types-utils/unitutil";
import { escapeFsString } from "../../utils/stringutils";

/** Parse a quantity literal (`2 * mm`, `1.5 inch`) into a typed value. */
function parseQuantityLiteral(text: string): { value: number; units: string } | undefined {
  const quantity = QuantityUtil.getValue(text);
  if (quantity == null) return undefined;
  return { value: quantity.value, units: UnitUtil.normalize(quantity.units ?? "millimeter") };
}

/** Format a typed quantity value as a FeatureScript literal. */
function formatQuantityLiteral(value: unknown): string | undefined {
  const record = value as { value?: unknown; units?: unknown } | null;
  if (record == null || typeof record.value !== "number" || !Number.isFinite(record.value)) {
    return undefined;
  }
  const units = typeof record.units === "string" && record.units !== "" ? record.units : "millimeter";
  return `${record.value} * ${UnitUtil.normalize(units)}`;
}

/** Parse a `vector(a, b, c)` literal into typed components (unitless = millimeter). */
function parseVectorLiteral(text: string): Record<"x" | "y" | "z", { value: number; units: string }> | undefined {
  const match = /^vector\((.*)\)$/s.exec(text.trim());
  if (match == null) return undefined;
  const parts = match[1].split(",").map((part) => part.trim()).filter((part) => part !== "");
  if (parts.length !== 3) return undefined;
  const axes = ["x", "y", "z"] as const;
  const result = {} as Record<"x" | "y" | "z", { value: number; units: string }>;
  for (const [index, axis] of axes.entries()) {
    const quantity = parseQuantityLiteral(parts[index]);
    if (quantity != null) {
      result[axis] = quantity;
      continue;
    }
    const numeric = Number(parts[index]);
    if (!Number.isFinite(numeric)) return undefined;
    result[axis] = { value: numeric, units: "millimeter" };
  }
  return result;
}

/** Wave 4n: drawn sketch points (millimeters) held by the SketchPoints pad. */
export interface SketchPadPoint { x: number; y: number; }
export interface SketchPadValue { points: SketchPadPoint[]; closed: boolean; }

/**
 * Pad drawing bounds in sketch mm — must match SketchPointsControl's
 * viewBox (-35 -26 70 52). Pointer positions are clamped to these so a
 * click or drag in the SVG's letterboxed margin (preserveAspectRatio
 * "meet") can never place an off-pad point that renders invisibly yet
 * still emits into FeatureScript (Front 3 pad polish, 2026-12-15).
 */
export const SKETCH_PAD_HALF_WIDTH = 35;
export const SKETCH_PAD_HALF_HEIGHT = 26;

export function clampSketchPadPoint(p: SketchPadPoint): SketchPadPoint {
  return {
    x: Math.max(-SKETCH_PAD_HALF_WIDTH, Math.min(SKETCH_PAD_HALF_WIDTH, p.x)),
    y: Math.max(-SKETCH_PAD_HALF_HEIGHT, Math.min(SKETCH_PAD_HALF_HEIGHT, p.y)),
  };
}

const MM_PER_UNIT: Record<string, number> = { millimeter: 1, mm: 1, centimeter: 10, cm: 10, meter: 1000, m: 1000, inch: 25.4, in: 25.4 };

export function sketchPadModeForUtility(utilityId: string | undefined): string | undefined {
  switch (utilityId) {
    case "bnSkFitSpline": return "fit";
    case "bnSkBezier": return "bezier";
    case "bnSkPolyline": return "polyline";
    default: return undefined;
  }
}

/** Format pad points as a FeatureScript vector-array literal; closed repeats the first point last. */
export function formatSketchPointsLiteral(value: unknown): string | undefined {
  const record = value as SketchPadValue | null;
  if (record == null || !Array.isArray(record.points) || record.points.length === 0) return undefined;
  const pts = record.points.filter((p) => p != null && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length === 0) return undefined;
  const parts = pts.map((p) => `vector(${p.x} * millimeter, ${p.y} * millimeter)`);
  if (record.closed && pts.length > 1) parts.push(parts[0]);
  return `[${parts.join(", ")}]`;
}

/** Parse a vector-array literal (`[vector(x * mm, y * mm), ...]`) back into pad points (mm). */
export function parseSketchPointsLiteral(text: string): SketchPadValue | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (inner === "") return { points: [], closed: false };
  const points: SketchPadPoint[] = [];
  for (const match of inner.matchAll(/vector\(([^()]*)\)/g)) {
    const comps = match[1].split(",").map((c) => c.trim());
    if (comps.length !== 2) return undefined;
    const coords: number[] = [];
    for (const comp of comps) {
      const q = parseQuantityLiteral(comp);
      if (q != null) {
        coords.push(q.value * (MM_PER_UNIT[UnitUtil.normalize(q.units)] ?? 1));
        continue;
      }
      const n = Number(comp);
      if (!Number.isFinite(n)) return undefined;
      coords.push(n);
    }
    points.push({ x: coords[0], y: coords[1] });
  }
  if (points.length === 0) return undefined;
  // Trailing repeat of the first point = the closed emission form.
  let closed = false;
  if (points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) {
      closed = true;
      points.pop();
    }
  }
  return { points, closed };
}

/** Format typed vector components as a `vector(...)` literal. */
function formatVectorLiteral(value: unknown): string | undefined {
  const record = value as Record<"x" | "y" | "z", unknown> | null;
  if (record == null) return undefined;
  const parts = ["x", "y", "z"].map((axis) => formatQuantityLiteral(record[axis]));
  if (parts.some((part) => part == null)) return undefined;
  return `vector(${parts.join(", ")})`;
}

/** Unquote a FeatureScript string literal (`"a\n"` -> a<newline>); unquoted text passes through. */
function unquoteFsString(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      // fall through to the raw inner text
    }
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * The literal-editor control for a port, when its type has a "magic number"
 * editor (quantity / number / boolean / string / vector3) and the port
 * carries a parseable default literal to seed it. Ports without one stay
 * plain inputs (Matrix/Transform have no sensible typed editor).
 */
/** Parse a FeatureScript literal string back into a literal control's typed value (for setLiteral sync). */
function parseLiteralForControl(controlType: string, literal: string): unknown {
  switch (controlType) {
    case "ValueWithUnits":
      return parseQuantityLiteral(literal);
    case "Vector":
      return parseVectorLiteral(literal);
    case "number": {
      const numeric = Number(literal.trim());
      return Number.isFinite(numeric) ? numeric : undefined;
    }
    case "Boolean":
      return literal.trim() === "true";
    case "String":
      return unquoteFsString(literal);
    case "SketchPoints":
      return parseSketchPointsLiteral(literal);
    default:
      return undefined;
  }
}

function literalControlSpecForPort(port: CatalogPort): { controlType: string; spec: any } | undefined {
  const literal = port.defaultLiteral;
  if (literal == null) return undefined;
  switch (port.valueType) {
    case "ValueWithUnits": {
      const quantity = parseQuantityLiteral(literal);
      return quantity == null ? undefined : { controlType: "ValueWithUnits", spec: { type: "ValueWithUnits", value: quantity } };
    }
    case "number": {
      const numeric = Number(literal.trim());
      return Number.isFinite(numeric) ? { controlType: "number", spec: { type: "number", value: numeric } } : undefined;
    }
    case "Boolean":
      return { controlType: "Boolean", spec: { type: "Boolean", value: literal.trim() === "true" } };
    case "String":
      return { controlType: "String", spec: { type: "String", value: unquoteFsString(literal) } };
    case "Vector": {
      const vector = parseVectorLiteral(literal);
      return vector == null ? undefined : { controlType: "Vector", spec: { type: "Vector", value: vector } };
    }
    default:
      return undefined;
  }
}
import type { SerializedFunctionNode, SerializedNodeBase } from "../serialization/graph-schema-types";

export interface FunctionNodeMeta {
    /** Curated utility identity (issue #11). */
    utilityId?: string;
    /** Display title (overloads make the bare FS name ambiguous). */
    displayName?: string;
    /** Tooltip text; names the FeatureScript function mapped to. */
    tooltip?: string;
    /** Expression template with `{inputKey}` placeholders; default `fsName(args)`. */
    template?: string;
    /** Inline `bn*` helper this node calls (Phase-0 library); emitted once
     *  per graph by the studio generator via `inlineHelpers`. */
    helper?: BnHelper;
}

/** #8: a pure (value) FeatureScript function from the catalog, e.g. `cross`. */
export class FunctionNode extends OnshapeNode {
  public readonly functionName: string;
  public readonly ports: readonly CatalogPort[];
  /** Output port definition (value type of the `return` socket); persisted for round-trip. */
  public readonly outputPorts: readonly CatalogPort[];
  /** Curated utility identity, when created by the utility registry. */
  public readonly utilityId?: string;
  /** Tooltip text naming the FeatureScript function mapped to. */
  public readonly tooltip?: string;
  /** Expression template override (e.g. an array literal). */
  private readonly template?: string;
  /** Inline bn* helper this node calls, when any (Phase-0 library). */
  private readonly helper?: BnHelper;
  /** Per-input FeatureScript literals for unconnected inputs. */
  private literals: Record<string, string> = {};

  constructor(entry: CatalogEntry, meta: FunctionNodeMeta = {}) {
    // Display-only capitalization when the title comes from the catalog
    // entry name; functionName/codegen identifiers stay lowercase.
    super("function", meta.displayName ?? formatDisplayName(entry.name));
    this.functionName = entry.name;
    this.ports = entry.inputs;
    this.outputPorts = [...entry.outputs];
    this.utilityId = meta.utilityId ?? entry.utilityId;
    this.tooltip = meta.tooltip ?? entry.description;
    this.template = meta.template;
    this.helper = meta.helper;
    for (const port of entry.inputs) {
      const key = port.name || `${port.valueType}${this.inputs ? Object.keys(this.inputs).length : 0}`;
      // #102: Enum-typed inputs get an editable literal control (the same
      // OnshapeInput/EnumControl machinery definition-map enums use), so an
      // unconnected `entityType` can be picked instead of being stuck at the
      // port default. The control value is the full literal
      // (`EntityType.BODY`), seeded from `defaultLiteral`.
      const enumOptions = port.valueType === "Enum" ? enumLiteralOptions(port) : [];
      if (enumOptions.length > 0) {
        const initial = normalizeEnumLiteral(port, port.defaultLiteral) ?? enumOptions[0];
        const spec: EnumType = {
          type: "Enum",
          enumName: enumTypeNameForPort(port),
          value: initial,
          options: enumOptions,
          optionNames: [...enumOptions],
          optionIconUris: [],
        };
        this.addInput(key, new OnshapeInput<EnumType>(new OnshapeSocket(port.valueType), port.name || port.valueType, "Enum", spec));
        this.literals[key] = initial;
        continue;
      }
      // Wave 4n: the bnSk* `points` ports (polyline / fit spline / bezier)
      // get a drawing pad: click to add points, drag to move, right-click
      // to delete. Seeded from the port's default literal; the pad value
      // formats back to the vector-array literal (see controlLiteral).
      const padMode = port.name === "points" && port.valueType === "array" ? sketchPadModeForUtility(this.utilityId) : undefined;
      if (padMode != null) {
        const seeded = port.defaultLiteral != null ? parseSketchPointsLiteral(port.defaultLiteral) : undefined;
        const spec: any = { type: "SketchPoints", value: seeded ?? { points: [], closed: false }, mode: padMode };
        this.addInput(key, new OnshapeInput<any>(new OnshapeSocket(port.valueType), port.name || port.valueType, "SketchPoints", spec));
        if (port.defaultLiteral != null) this.literals[key] = port.defaultLiteral;
        continue;
      }
      // "Magic number" literal editors: quantity/number/boolean/string/
      // vector3 ports with a default literal get a typed control so the
      // value can be written directly on the node instead of requiring a
      // producer node. The control value formats back to the same literal
      // shape the port default used (see controlLiteral).
      const literalControl = literalControlSpecForPort(port);
      if (literalControl != null) {
        this.addInput(key, new OnshapeInput<any>(new OnshapeSocket(port.valueType), port.name || port.valueType, literalControl.controlType, literalControl.spec));
        this.literals[key] = port.defaultLiteral ?? "";
        continue;
      }
      this.addInput(key, new ClassicPreset.Input(new OnshapeSocket(port.valueType), port.name || port.valueType));
      if (port.defaultLiteral != null) {
        this.literals[port.name] = port.defaultLiteral;
      }
    }
    const outType = entry.outputs[0]?.valueType ?? "Unknown";
    this.addOutput("return", new OnshapeOutput(new OnshapeSocket(outType), outType));
  }

  public getTitle(): string { return this.title; }

  /** Set the literal emitted for an unconnected input (or cleared with `undefined`). Also syncs the input's enum control, when it has one, so programmatic loads and UI picks agree. */
  public setLiteral(key: string, literal: string | undefined): void {
    if (literal == null) {
      delete this.literals[key];
    } else {
      this.literals[key] = literal;
    }
    const control = this.literalControlForKey(key);
    if (control != null) {
      if (control.type === "Enum") {
        const port = this.portForKey(key);
        control.setValue(literal == null ? undefined : (port != null ? normalizeEnumLiteral(port, literal) : literal));
      } else if (literal != null) {
        const parsed = parseLiteralForControl(control.type, literal);
        if (parsed !== undefined) control.setValue(parsed);
      }
    }
  }

  public getLiteral(key: string): string | undefined {
    return this.controlLiteral(key) ?? this.literals[key];
  }

  /** Current literals, for serialization. Enum-control picks are folded in, because the UI writes them straight to the control (`OnshapeNode.controlValueChange`). */
  public getLiterals(): Record<string, string> {
    const literals = { ...this.literals };
    for (const key of Object.keys(this.inputs ?? {})) {
      const literal = this.controlLiteral(key);
      if (literal != null) {
        literals[key] = literal;
      }
    }
    return literals;
  }

  private portForKey(key: string): CatalogPort | undefined {
    return this.ports.find((p) => p.name === key);
  }

  /** Any literal-editor control on an input (enum or magic-number editors). */
  private literalControlForKey(key: string): OnshapeInputControl<any> | undefined {
    const control = this.inputs?.[key]?.control;
    return control ?? undefined;
  }

  private enumControlForKey(key: string): OnshapeInputControl<any> | undefined {
    const control = this.inputs?.[key]?.control;
    return control != null && control.type === "Enum" ? control : undefined;
  }

  /** The literal control's current FeatureScript literal for an input; `undefined` when the input has no literal control or no valid value (emission then falls back to the stored default literal). Enum values are normalized to qualified form (`EDGE` -> `EntityType.EDGE`). */
  private controlLiteral(key: string): string | undefined {
    const control = this.literalControlForKey(key);
    if (control == null) {
      return undefined;
    }
    const raw = control.getCurrentValue();
    switch (control.type) {
      case "Enum": {
        if (typeof raw !== "string" || raw === "") return undefined;
        const port = this.portForKey(key);
        return port != null ? normalizeEnumLiteral(port, raw) : raw;
      }
      case "ValueWithUnits":
        return formatQuantityLiteral(raw);
      case "Vector":
        return formatVectorLiteral(raw);
      case "number":
        return typeof raw === "number" && Number.isFinite(raw) ? String(raw) : undefined;
      case "Boolean":
        return raw === true ? "true" : raw === false ? "false" : undefined;
      case "String":
        return typeof raw === "string" ? `"${escapeFsString(raw)}"` : undefined;
      case "SketchPoints":
        return formatSketchPointsLiteral(raw);
      default:
        return undefined;
    }
  }

  public addConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    super.addConnection(thisIO, connectedIO);
    this.syncLiteralControlVisibility(thisIO);
  }

  public removeConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    super.removeConnection(thisIO, connectedIO);
    this.syncLiteralControlVisibility(thisIO);
  }

  /** A wired input hides its literal control (the producer wins in codegen); unwiring brings the typed editor back — the same rule definition-map parameters follow. */
  private syncLiteralControlVisibility(io: OnshapeOutput | OnshapeInput<any>): void {
    if (!(io instanceof OnshapeInput)) {
      return;
    }
    if (!Object.values(this.inputs ?? {}).includes(io) || io.control == null) {
      return;
    }
    const showControl = !io.isConnected();
    if (io.showControl !== showControl) {
      io.showControl = showControl;
      this.update();
    }
  }

  public toJSON(): SerializedFunctionNode {
    const literals = this.getLiterals();
    return {
      ...(super.toJSON() as SerializedNodeBase),
      kind: "function",
      functionName: this.functionName,
      outputs: this.outputPorts.length > 0 ? this.outputPorts.map(p => ({ ...p })) : [{ name: "return", valueType: ((this.outputs["return"]?.socket as OnshapeSocket | undefined)?.valueType?.name ?? "Unknown") as CatalogPort["valueType"], scrapedType: ((this.outputs["return"]?.socket as OnshapeSocket | undefined)?.valueType?.name ?? "Unknown"), description: "" } as CatalogPort],
      inputs: this.ports.map(p => ({ ...p })),
      ...(this.utilityId != null ? { utilityId: this.utilityId } : {}),
      ...(Object.keys(literals).length > 0 ? { literals } : {}),
    };
  }

  public static fromJSON(data: SerializedFunctionNode, resolveEntry?: (name: string) => CatalogEntry | undefined, resolveMeta?: (utilityId: string) => FunctionNodeMeta | undefined): FunctionNode {
    const entry = resolveEntry?.(data.functionName);
    const meta: FunctionNodeMeta | undefined = data.utilityId != null ? resolveMeta?.(data.utilityId) : undefined;
    const base = entry ?? {
      key: `function::${data.functionName}`, name: data.functionName, category: "Math", file: "", descriptor: "", signature: "",
      description: "", kind: "value" as const, nodeable: true, inputs: data.inputs ?? [], outputs: [],
    };
    const persistedOutputs = data.outputs != null && data.outputs.length > 0 ? data.outputs : undefined;
    const utilityOutputs = (data.utilityId != null ? (UTILITY_BY_ID[data.utilityId]?.outputs ?? undefined) : undefined);
    const resolvedOutputs = persistedOutputs ?? (base.outputs.length > 0 ? base.outputs : (utilityOutputs ?? []));
    const resolvedInputs = (data.inputs != null && data.inputs.length > 0) ? data.inputs : base.inputs;
    const node = new FunctionNode({ ...base, inputs: resolvedInputs, outputs: resolvedOutputs, ...(data.utilityId != null ? { utilityId: data.utilityId } : {}) }, meta ?? {});
    if (data.literals != null) {
      for (const [key, literal] of Object.entries(data.literals)) {
        node.setLiteral(key, literal);
      }
    }
    node.applySerializedBase(data);
    return node;
  }

  public getVariableSymbols(): string[] {
    return ["return"];
  }

  private argumentFor(key: string, variableMapping: Record<string, string>): string {
    // A wired producer (in `variableMapping`) wins over the literal control.
    // With neither, refuse loudly instead of emitting the bare port name as
    // an (undeclared) FeatureScript identifier.
    const value = variableMapping[key] ?? this.getLiteral(key);
    if (value == null) {
      // Load-time producibility probes call getFeaturescript with an empty
      // mapping; a WIRED input is supplied by the real build mapping, so
      // only a genuinely unconnected, unliteralled input refuses.
      const wired = (this.inputs[key]?.connections?.length ?? 0) > 0;
      if (!wired) {
        throw new Error(
          `${this.getTitle()}: input "${key}" of ${this.functionName} is not connected and has no literal value. ` +
          `Wire it or set its literal on the node.`,
        );
      }
      return key;
    }
    return value;
  }

  public getFeaturescript(variableMapping: Record<string, string>): string {
    if (this.template != null) {
      return this.template.replace(/\{([^{}]+)\}/g, (_match, key: string) => this.argumentFor(key, variableMapping));
    }
    const args = Object.keys(this.inputs).map(k => this.argumentFor(k, variableMapping)).join(", ");
    return `${this.functionName}(${args})`;
  }

  /** Issue #10: value-node IR with literal defaults for unconnected inputs. */
  public getExpressionInfo(context: {
    variableMapping: Record<string, string>;
    inputProducers: Record<string, string>;
  }): ValueExpression | undefined {
    const outputSocket = this.outputs["return"]?.socket as OnshapeSocket | undefined;
    const valueType: ValueType = outputSocket?.valueType ?? parseValueType(outputSocket?.name);
    const template = this.template ?? `${this.functionName}(${Object.keys(this.inputs).map(k => `{${k}}`).join(", ")})`;
    const inputs: Record<string, string> = {};
    for (const key of Object.keys(this.inputs)) {
      const producer = context.inputProducers[key];
      if (producer != null) {
        inputs[key] = producer;
      } else if (context.variableMapping[key] != null) {
        // External identifier (parameter, context) — verbatim.
        inputs[key] = context.variableMapping[key];
      } else {
        const literal = this.getLiteral(key);
        if (literal == null) {
          const wired = (this.inputs[key]?.connections?.length ?? 0) > 0;
          if (!wired) {
            throw new Error(
              `${this.getTitle()}: input "${key}" of ${this.functionName} is not connected and has no literal value. ` +
              `Wire it or set its literal on the node.`,
            );
          }
          inputs[key] = key;
        } else {
          inputs[key] = literal;
        }
      }
    }
    return {
      nodeId: this.id,
      producer: this.getTitle(),
      expression: template,
      inputs,
      valueType,
    };
  }

  public getFeatureScriptInfo(variableMapping: Record<string, string>): NodeFeaturescriptInfo {
    return { line: this.getFeaturescript(variableMapping), postindent: 0, dependencies: [], inlineHelpers: this.getInlineHelpers() };
  }

  /** This node's bn helper plus transitive `dependsOn` helpers (deduped;
   *  the generator dedupes/conflict-checks across nodes). */
  public getInlineHelpers(): Array<{ name: string; source: string }> {
    if (this.helper == null) return [];
    const out: Array<{ name: string; source: string }> = [];
    const seen = new Set<string>();
    const visit = (helper: BnHelper): void => {
      if (seen.has(helper.name)) return;
      seen.add(helper.name);
      out.push({ name: helper.name, source: helper.source });
      for (const dep of helper.dependsOn ?? []) {
        const depHelper = UTILITY_BY_ID[dep]?.helper;
        if (depHelper == null) {
          throw new Error(`Function node "${this.getTitle()}" depends on inline helper "${dep}", which is not in the catalog.`);
        }
        visit(depHelper);
      }
    };
    visit(this.helper);
    return out;
  }
}
