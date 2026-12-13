import { ClassicPreset } from "rete";
import { DataflowNode } from "rete-engine";
import { OnshapeOutput } from "../inputoutput/onshapeoutput";
import { BTMParameter1 } from "onshape-typescript-fetch";
import { OnshapeInput } from "../inputoutput/onshapeinput";
import { AreaPlugin } from "rete-area-plugin";
import { AreaExtra, Schemes } from "../types";
import { NodeFeaturescriptInfo } from "../../onshape-utils/featurestudiogenerator";
import type { ValueExpression } from "../../onshape-utils/expressioncodegen";
import type { SerializedNodeBase, SerializedNodeKind } from "../serialization/graph-schema-types";


export interface BTMParameter1_Valued extends BTMParameter1 {
  value: string | number | boolean;
}

export interface EngineNodeData {
  code: {
    before: string[];
    after: string[];
    whitespace: number;
  },
  source: string;
}

export interface VariablePointer {
  name: string;
  id: string;
}

/**
 * Issue #12: context supplied to {@link OnshapeNode.validateGraph}.
 * `producers` maps an input key to the producing node/output; `getNode(id)`
 * resolves a node by id (undefined when the producer is gone).
 */
export interface GraphValidationContext {
  producers: Record<string, GraphProducer>;
  getNode: (id: string) => OnshapeNode | undefined;
}

export interface GraphProducer {
  nodeId: string;
  outputKey: string;
}

export interface TopLevelVariableDefintion {
  identifier: string,
  featurescript: string
}

export class OnshapeNode extends ClassicPreset.Node implements DataflowNode {
  protected title: string = 'node';

  public type: string

  public width: number = 220;
  public height: number = 150;
  public minWidth: number = 180;
  public maxWidth: number = 600;

  /**
   * Frame/group this node belongs to, or null. Serialized as part of the graph
   * schema so grouping (#13) can restore it; codegen ignores it.
   */
  public group: string | null = null;

  /** Transient editor chrome (e.g. group Start/End boundary cards) that must
   * be omitted from serialized graphs and snapshots. */
  public transient = false;

  /** #14/#43: muted nodes emit nothing in codegen (toggled with M). Not serialized for ordinary nodes. A consumer of a muted node's value output fails validation naming both nodes; pass-through sockets (e.g. `context`) resolve through the muted node. See `graph-validation.ts`. */
  public muted = false;

  /**
   * #13: rete-scopes-plugin reads/writes `node.parent` to parent nodes into
   * frames (drag-to-frame, drag-frame-with-children, auto-resize). `group`
   * is the serialized name for the same id, so `parent` is an alias over it
   * — one source of truth, no sync to forget.
   */
  public get parent(): string | undefined {
    return this.group ?? undefined;
  }

  public set parent(value: string | undefined) {
    this.group = value ?? null;
  }

  public nodeUpdateCounter: number = 0;

  public updateCallback: () => void = () => { };
  public updateComponent: () => void = () => { };

  // protected configuredParameters: { [parameterId: string]: BTMParameter1_Valued } = {};
  // protected connectedParameters: { [parameterId: string]: boolean } = {};
  public hiddenParameters: { [parameterId: string]: boolean } = {};

  constructor(type: string, title?: string) {
    super("");
    this.type = type;
    if (title != null) {
      this.title = title;
    }
  }

  /**
   * Returns variable symbol and definition to insert on the top of the graph (after dependencies)
   */
  public getTopLevelVariables(): {[symbol: string]: string} {
    return {};
  }

  /**
   * Get the variable symbols that this node creates, intended to be overridden by parent classes if applicable
   * ie. A define feature node creates context, id, definition
   */
  public getVariableSymbols(): string[] {
    return [];
  }

  /**
   * Returns the variable pointers this node outputs
   * @param inputs the outputs from the parent nodes' data that go to this nodes' inputs
   * @returns 
   */
  public data(inputs: Record<string, any>): Promise<Record<string, any>> | Record<string, any> {
    const data: Record<string, VariablePointer> = {};
    const variableSymbols = this.getVariableSymbols();
    for (const key in this.outputs) {
      if (variableSymbols.indexOf(key) !== -1) {
        // the variable is created by this node
        data[key] = { id: this.id, name: key }
      } else if (inputs[key]) {
        // pass through
        // 0 index because rete bundles all inputs with same name into an array (even if there is only 1)
        data[key] = inputs[key][0];
      } else {
        console.warn(`Could not find source for variable ${key}`);
      }
    }
    return data;
  }

  public getFeatureScriptInfo(variableMapping: Record<string, string>): NodeFeaturescriptInfo {
    return {
      line: "generic node"
    }
  }

  /**
   * Issue #10: return this node's expression IR when it is a pure value node
   * (vector/matrix/transform math, ...), or `undefined` when it is a
   * statement node. Value nodes never emit statements directly; their
   * expression is hoisted into a `let` binding by the codegen.
   *
   * `variableMapping` maps input keys to the identifier of the connected
   * value (the same mapping `getFeatureScriptInfo` receives);
   * `inputProducers` maps the same keys to the producing node's id, which
   * is what the IR's dependency edges are built from. External inputs
   * (parameters, `context`) have no producer and are absent from
   * `inputProducers`.
   */
  public getExpressionInfo(_context: {
    variableMapping: Record<string, string>;
    inputProducers: Record<string, string>;
  }): ValueExpression | undefined {
    return undefined;
  }

  /**
   * Issue #12: build-time validation. Override to refuse a node whose
   * wiring would generate code that hangs or misbehaves in Onshape (e.g.
   * iterating over a `Query`, or a `for` loop with no bound). Return a
   * message naming the problem, or `null` when valid; `graph-validation.ts`
   * collects every node's result and the codegen refuses to run.
   *
   * `producers` maps an input key to the node/output producing it, so a
   * node can inspect the type of the value it is being fed (e.g. reject a
   * `Query` where an `array<T>` is expected — sockets alone do not cover
   * the case where a connection was built programmatically).
   */
  /** Build/codegen error currently attributed to this node (usability
   *  P0 #2): set by reportBuildError, rendered as a header badge, cleared
   *  on the next successful build or structural edit. */
  public buildErrorMessage: string | null = null;

  public validateGraph(_context: GraphValidationContext): string | null {
    return null;
  }

  public getTitle(): string {
    return this.title;
  }

  /**
   * Serialize the fields every node kind owns. Positions live on the rete area
   * plugin, so they are null here; `serializeGraph` fills them in. Subclasses
   * spread this and add their own fields.
   */
  public toJSON(): SerializedNodeBase {
    return {
      id: this.id,
      kind: this.type as SerializedNodeKind,
      position: null,
      size: { width: this.width, height: this.height },
      group: this.group,
    };
  }

  /**
   * Restore the fields every node kind owns (id, size, group). Called by each
   * subclass's static `fromJSON` right after construction.
   */
  public applySerializedBase(data: SerializedNodeBase): void {
    this.id = data.id;
    this.width = data.size.width;
    this.height = data.size.height;
    this.group = data.group;
  }

  setTitle(newTitle: any) {
    this.title = newTitle;
  }

  public resizeX(dx: number) {
    this.width = Math.max(this.width + dx, this.minWidth);
  }
  public update() {
    this.updateCallback();
    this.updateComponent();
  }

  public updateParameter(parameterId: string, value: any): void { }

  public updateVisibilities(): void { }

  public sendComponentUpdate() {
    this.updateComponent();
  }

  public addConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    let object: any = this.outputs;
    let input = false;
    if (thisIO instanceof OnshapeInput) {
      object = this.inputs;
      input = true;
    }
    if (this.validateOwnership(object, thisIO) === false) {
      return;
    }

    if (input) {
      (thisIO as OnshapeInput<any>).addConnection(connectedIO as OnshapeOutput);
    }
  }

  public removeConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    let object: any = this.outputs;
    let input = false;
    if (thisIO instanceof OnshapeInput) {
      object = this.inputs;
      input = true;
    }
    if (this.validateOwnership(object, thisIO) === false) {
      return;
    }

    if (input) {
      (thisIO as OnshapeInput<any>).removeConnection(connectedIO as OnshapeOutput);
    }
  }

  private validateOwnership(
    array: { [x: string]: ClassicPreset.Output<ClassicPreset.Socket> | undefined; },
    thisIO: OnshapeOutput | OnshapeInput<any>
  ): boolean {
    let input = false;
    if (thisIO instanceof OnshapeInput) {
      input = true;
    }
    const foundIO = Object.values(array).find((elem) => elem === thisIO);
    if (foundIO == null) {
      console.warn(`Connection ${input ? "target" : "source"} ${thisIO} is not a member of this node's ${input ? "inputs" : "outputs"}`);
      return false;
    }
    return true;
  }

  public area!: AreaPlugin<Schemes, AreaExtra>
  declare public inputs: { [key: string]: OnshapeInput<any> };
  declare public outputs: { [key: string]: OnshapeOutput };
}