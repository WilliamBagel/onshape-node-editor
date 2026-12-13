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
import type { CatalogEntry, CatalogPort } from "../../onshape/catalog/types";
import { UTILITY_BY_ID } from "../../onshape/catalog/utility-overrides";
import { formatDisplayName } from "../display-name";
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
    const control = this.enumControlForKey(key);
    if (control != null) {
      const port = this.portForKey(key);
      control.setValue(literal == null ? undefined : (port != null ? normalizeEnumLiteral(port, literal) : literal));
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

  private enumControlForKey(key: string): OnshapeInputControl<any> | undefined {
    const control = this.inputs?.[key]?.control;
    return control != null && control.type === "Enum" ? control : undefined;
  }

  /** The enum control's current literal for an input, normalized to its qualified form (`EDGE` -> `EntityType.EDGE`); `undefined` when the input has no enum control or no value. */
  private controlLiteral(key: string): string | undefined {
    const control = this.enumControlForKey(key);
    if (control == null) {
      return undefined;
    }
    const raw = control.getCurrentValue();
    if (typeof raw !== "string" || raw === "") {
      return undefined;
    }
    const port = this.portForKey(key);
    return port != null ? normalizeEnumLiteral(port, raw) : raw;
  }

  public addConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    super.addConnection(thisIO, connectedIO);
    this.syncEnumControlVisibility(thisIO);
  }

  public removeConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    super.removeConnection(thisIO, connectedIO);
    this.syncEnumControlVisibility(thisIO);
  }

  /** A wired enum input hides its control (the producer wins in codegen); unwiring brings the literal pick back — the same rule definition-map parameters follow. */
  private syncEnumControlVisibility(io: OnshapeOutput | OnshapeInput<any>): void {
    if (!(io instanceof OnshapeInput)) {
      return;
    }
    if (!Object.values(this.inputs ?? {}).includes(io) || io.control?.type !== "Enum") {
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
    return { line: this.getFeaturescript(variableMapping), postindent: 0, dependencies: [] };
  }
}
