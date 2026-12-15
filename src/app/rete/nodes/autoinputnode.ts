/**
 * Auto Input node (owner-requested 2026-12-13, Blender Group-Input analogue):
 * a grey stand-in for a feature parameter. Dragging a connection onto it
 * creates a parameter on the graph's Define Feature node (typed from the
 * dragged socket), binds this node to it, and rewires the dragged wire's
 * single consumer through this node's output. Until bound it emits nothing
 * and codegen refuses loudly, naming the fix.
 *
 * The group equivalent already exists as the boundary placeholder sockets
 * on Start/End Feature cards (group-editor.ts converts placeholder drags
 * into real boundary sockets); this node is the top-level feature version.
 */
import { ClassicPreset } from "rete";
import { OnshapeNode } from "./onshapenode";
import { OnshapeOutput } from "../inputoutput/onshapeoutput";
import { OnshapeSocket } from "../onshapesockets";
import { parseValueType, type ValueType } from "../../onshape-utils/valuetypes";
import type { ValueExpression } from "../../onshape-utils/expressioncodegen";
import type { NodeFeaturescriptInfo } from "../../onshape-utils/featurestudiogenerator";
import type { SerializedAutoInputNode } from "../serialization/graph-schema-types";

export const AUTO_INPUT_OUTPUT_KEY = "out";
/** Wave 4a: typed-source input socket — wiring a typed output into it
 *  binds the node (Blender-style), even when the node was palette-placed
 *  rather than drag-created. */
export const AUTO_INPUT_VALUE_KEY = "value";

export class AutoInputNode extends OnshapeNode {
    public boundParamKey: string | null = null;
    private boundValueType: ValueType | null = null;

    constructor() {
        super("auto-input", "Auto Input");
        this.addInput(AUTO_INPUT_VALUE_KEY, new ClassicPreset.Input(new OnshapeSocket("unknown"), "value"));
        this.addOutput(AUTO_INPUT_OUTPUT_KEY, new OnshapeOutput(new OnshapeSocket("unknown"), "out"));
    }

    public isBound(): boolean {
        return this.boundParamKey != null;
    }

    public getBoundParamKey(): string | null {
        return this.boundParamKey;
    }

    public getBoundValueType(): ValueType | null {
        return this.boundValueType;
    }

    /**
     * Bind to a created feature parameter: retitle to name it and retype the
     * single output socket in place (same key, so existing wires survive).
     */
    public bind(paramKey: string, valueType: ValueType): void {
        this.boundParamKey = paramKey;
        this.boundValueType = valueType;
        const socket = this.outputs[AUTO_INPUT_OUTPUT_KEY]?.socket as OnshapeSocket | undefined;
        if (socket != null) {
            socket.name = valueType.name;
            (socket as unknown as { valueType: ValueType }).valueType = valueType;
        }
        this.setTitle(`Auto Input · ${paramKey}`);
    }

    private requireBoundExpression(): string {
        if (this.boundParamKey == null) {
            throw new Error(
                `Auto Input "${this.getTitle()}" is not bound to a feature parameter yet: ` +
                `drag a connection onto it (or wire a typed output into its "value" input) and it becomes an input feature parameter of that connection's type, ` +
                `or delete the node.`,
            );
        }
        return this.boundParamKey;
    }

    public getFeaturescript(variableMapping: Record<string, string>): string {
        const paramKey = this.requireBoundExpression();
        return variableMapping[paramKey] ?? paramKey;
    }

    public getExpressionInfo(_context: {
        variableMapping: Record<string, string>;
        inputProducers: Record<string, string>;
    }): ValueExpression {
        return {
            nodeId: this.id,
            producer: this.getTitle(),
            expression: this.requireBoundExpression(),
            inputs: {},
            valueType: this.boundValueType ?? parseValueType("unknown"),
        };
    }

    public getFeatureScriptInfo(variableMapping: Record<string, string>): NodeFeaturescriptInfo {
        return { line: this.getFeaturescript(variableMapping), postindent: 0, dependencies: [] };
    }

    public override toJSON(): SerializedAutoInputNode {
        return {
            id: this.id,
            kind: "auto-input",
            position: null,
            size: { width: this.width, height: this.height },
            group: this.group,
            boundParamKey: this.boundParamKey,
            valueTypeName: this.boundValueType?.name ?? null,
        };
    }

    public static fromJSON(data: SerializedAutoInputNode): AutoInputNode {
        const node = new AutoInputNode();
        // Preserve the serialized id: connections and nodeOrder reference
        // it, and the constructor mints a fresh one (live-verified bug:
        // every load regenerated the id, dropping its wires).
        node.id = data.id;
        if (data.boundParamKey != null) {
            node.bind(data.boundParamKey, parseValueType(data.valueTypeName ?? "unknown"));
        }
        return node;
    }
}
