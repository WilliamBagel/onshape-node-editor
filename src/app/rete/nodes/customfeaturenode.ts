import { BTFeatureSpec129, BTMParameter1 } from 'onshape-typescript-fetch';
import { OnshapeNode, VariablePointer } from './onshapenode';
import { OnshapeInput } from '../inputoutput/onshapeinput';
import { OnshapeFeatureSpecInput } from '../inputoutput/onshapefeaturespecinput';
import { OnshapeOutput } from '../inputoutput/onshapeoutput';
import { OnshapeSocket } from '../onshapesockets';
import { ContextType } from '../../onshape-utils/featurescripttypes';
import { NodeFeaturescriptInfo } from '../../onshape-utils/featurestudiogenerator';
import { OnshapeInputControl } from '../controls/onshapeinputcontrol';
import { ParameterArrayType } from '../../onshape-utils/featurescripttypes';
import { stripTransientSelections } from '../../onshape-utils/parameterarray';
import { parseFeatureNamespace } from '../../onshape-utils/partstudiofeature';
import { cachedProvenanceForEid } from '../../onshape/feature-spec-cache';
import type {
  SerializedCustomFeatureNode,
  SerializedNodeBase,
  SerializedParameterValue,
  SpecResolver,
} from '../serialization/graph-schema-types';
import { toFeatureSpecReference } from '../serialization/graph-schema-types';
import { formatDisplayName } from '../display-name';


export class CustomFeatureNode extends OnshapeNode {
  private featureSpec: BTFeatureSpec129;
  private definitionInput!: OnshapeFeatureSpecInput;
  /**
   * True when this node was synthesized from a standard-library statement
   * with a generic (`is map`) definition whose child schema is unknown.
   * The node chrome shows a generic-definition warning for these nodes
   * instead of presenting the empty definition as complete.
   */
  public readonly genericDefinition: boolean;

  constructor(featureSpec: BTFeatureSpec129) {
    super("CustomFeature");
    this.featureSpec = featureSpec;
    this.genericDefinition = (featureSpec as unknown as { genericDefinition?: boolean }).genericDefinition === true;

    this.addDefaultArguments();
    this.addDefinition();
    this.addDefaultOutputs();
  }

  public getTitle(): string {
    const raw = this.featureSpec?.featureTypeName;
    if (raw == null || raw === "") return "Untitled";
    // Display-only capitalization; featureType/codegen identifiers unchanged.
    return formatDisplayName(raw);
  }

  private addDefaultArguments(): void {
    // Context argument
    const contextInput = new OnshapeInput<ContextType>(
      new OnshapeSocket('Context'),
      "Context",
      "Context",
      { type: "Context", value: "Context" }
    );
    this.addInput("context", contextInput);

    // Id argument
    const idInput = new OnshapeInput(
      new OnshapeSocket('Id'),
      "Id",
      "Id",
      { type: "Context", value: "_0" }
    );
    this.addInput("id", idInput);
  }

  private addDefinition(): void {
    // Definition map input with feature spec parameters
    this.definitionInput = new OnshapeFeatureSpecInput(
      new OnshapeSocket('map'),
      this.featureSpec
    );

    // Set update callback to trigger component updates
    this.definitionInput.setUpdateCallback(() => {
      this.update();
    });

    this.addInput("definition", this.definitionInput);

    // Also register the parameters as proper inputs on the node
    // This allows ReteJS to find them when making connections
    for (const paramId in this.definitionInput.paramInputs) {
      this.addInput(paramId, this.definitionInput.paramInputs[paramId]);
      // Hide parameters from the main input list since they're displayed in the map
      this.hiddenParameters[paramId] = true;
    }
  }

  private addDefaultOutputs(): void {
    const outputContext = new OnshapeOutput(new OnshapeSocket("Context"), "Context");
    this.addOutput("context", outputContext);
    // #101: Id output carrying exactly the id expression passed to this
    // operation (echoed wired value, or synthesized in auto-ID mode by
    // graph-codegen), so qCreatedBy(entities...) chains can consume it.
    const outputId = new OnshapeOutput(new OnshapeSocket("Id"), "Id");
    this.addOutput("id", outputId);
  }

  /**
   * #101: the Id output always points at this node (it carries the exact
   * id expression passed to this operation, resolved by graph-codegen
   * from this node's wired id input). Self-pointing — rather than the
   * base class's pass-through to the upstream producer — keeps the
   * pointer naming this operation so chained auto/manual expressions
   * compose through it.
   */
  public data(inputs: Record<string, any>): Record<string, any> {
    const result = super.data(inputs) as Record<string, any>;
    result["id"] = { id: this.id, name: "id" };
    return result;
  }

  public getDefinitionInput(): OnshapeFeatureSpecInput {
    return this.definitionInput;
  }

  /** The live/synthesized spec, used when cloning into a group definition. */
  public getFeatureSpec(): BTFeatureSpec129 {
    return this.featureSpec;
  }

  /**
   * Serialize this node: base fields + a reference to the feature spec + the
   * current value of every parameter control.
   *
   * Parameter values are read from `OnshapeInputControl.getCurrentValue()`, not
   * from the node, because the control is where the value actually lives; the
   * node's `configuredParameters` copy is a mirror kept in sync by
   * `updateParameter`.
   */
  public toJSON(): SerializedCustomFeatureNode {
    return {
      ...(super.toJSON() as SerializedNodeBase),
      kind: "CustomFeature",
      spec: toFeatureSpecReference(this.featureSpec),
      parameters: this.serializeParameters(),
    };
  }

  private serializeParameters(): Record<string, SerializedParameterValue> {
    const parameters: Record<string, SerializedParameterValue> = {};
    for (const paramId in this.definitionInput.paramInputs) {
      const paramInput = this.definitionInput.paramInputs[paramId];
      const control = paramInput?.control;
      if (!(control instanceof OnshapeInputControl)) {
        continue;
      }
      // DR-001: a captured selection is invalidated by the next document edit,
      // so it is never written to a saved graph. QueryList values round-trip as
      // an empty list (which regenerates as qUnion([])).
      const rawValue = control.getCurrentValue();
      // #26 + DR-001: selections inside array query members are live
      // references too, so they serialize as empty lists like QueryList.
      const value =
        control.type === "QueryList"
          ? []
          : control.type === "ParameterArray"
            ? stripTransientSelections(control.getSpec() as ParameterArrayType, rawValue ?? [])
            : rawValue;
      parameters[paramId] = { type: control.type, value };
    }
    return parameters;
  }

  /**
   * Rebuild a node from its serialized form. The spec reference is resolved
   * through `resolveSpec` so the spec body never has to live in the graph file.
   */
  public static fromJSON(data: SerializedCustomFeatureNode, resolveSpec: SpecResolver): CustomFeatureNode {
    const featureSpec = resolveSpec(data.spec);
    if (featureSpec == null) {
      throw new Error(
        `Could not resolve feature spec "${data.spec.featureType}" ` +
        `(eid=${data.spec.eid ?? "unknown"}, microversion=${data.spec.microversion ?? "unknown"}) for node ${data.id}.`
      );
    }

    const node = new CustomFeatureNode(featureSpec);
    node.applySerializedBase(data);

    for (const [paramId, parameter] of Object.entries(data.parameters ?? {})) {
      node.updateParameter(paramId, parameter.value);
    }

    return node;
  }

  public updateParameter(parameterId: string, value: any): void {
    this.definitionInput.updateParameter(parameterId, value as any);
  }

  public addConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    super.addConnection(thisIO, connectedIO);
    // Update visibilities when a connection is added to a nested parameter
    this.definitionInput.updateVisibilities();
  }

  public removeConnection(thisIO: OnshapeOutput | OnshapeInput<any>, connectedIO: OnshapeOutput | OnshapeInput<any>): void {
    super.removeConnection(thisIO, connectedIO);
    // Update visibilities when a connection is removed from a nested parameter
    this.definitionInput.updateVisibilities();
  }

  public getTopLevelVariables(): { [symbol: string]: string } {
    return this.definitionInput.getTopLevelVariables();
  }

  public getDependencies(): Array<{ path: string, version: string }> {
    const namespace = this.featureSpec.namespace;
    // #94 F3: parse `e<eid>::m<microversion>` with the tested parser instead
    // of hand-splitting and assuming the defining document is std.
    // (No import cycle: partstudiofeature -> featurestudiotarget /
    // featurescripttypes / featurestudioupload, none of which import rete nodes.)
    if (namespace == null || namespace.trim() === '') {
      // std library feature: no defining-document dependency from this node
      // (std imports are emitted by DefineFeatureNode / the generator
      // default) — the pre-existing behaviour for ''.
      return [];
    }
    const parsed = parseFeatureNamespace(namespace);
    if (parsed === undefined) {
      // Unparseable namespace: emit no dependency rather than inventing a
      // document path (the old code fabricated std's did/version).
      return [];
    }
    // The namespace carries only eid + microversion. When the element is in
    // the committed spec cache, its defining document/workspace are known
    // from the cache's fetch provenance, and the import path must be the
    // full `did/wvmid/eid` triple: a bare eid does not resolve in another
    // document (Onshape reports "Missing tab" and the FS defines nothing).
    // FeatureStudioGenerator emits `import(path : "<path>", version :
    // "<version>");` verbatim.
    const provenance = cachedProvenanceForEid(parsed.eid);
    const path = provenance !== undefined
      ? `${provenance.did}/${provenance.wvmid}/${parsed.eid}`
      : parsed.eid;
    return [{ path, version: parsed.microversion }];
  }

  public getFeaturescript(variableMapping: Record<string, string>): string {
    const context = variableMapping['context'] || 'context';
    const id = variableMapping['id'] || 'id';
    return `${this.featureSpec.featureType}(${context}, ${id}, ${this.definitionInput.getFeaturescript(variableMapping)});`;
  }

  public getFeatureScriptInfo(variableMapping: Record<string, string>): NodeFeaturescriptInfo {
    return {
      line: this.getFeaturescript(variableMapping),
      postindent: 0,
      dependencies: this.getDependencies()
    };
  }
}