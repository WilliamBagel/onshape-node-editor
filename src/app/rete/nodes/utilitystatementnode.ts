import { ClassicPreset } from "rete";
import { OnshapeNode } from "./onshapenode";
import { OnshapeSocket } from "../onshapesockets";
import { OnshapeInput } from "../inputoutput/onshapeinput";
import { OnshapeOutput } from "../inputoutput/onshapeoutput";
import { NodeFeaturescriptInfo } from "../../onshape-utils/featurestudiogenerator";
import type { CatalogPort } from "../../onshape/catalog/types";
import type {
    SerializedNodeBase,
    SerializedUtilityStatementNode,
} from "../serialization/graph-schema-types";

/**
 * #11: a curated statement utility (opTransform, instance on points).
 *
 * Unlike CustomFeatureNode (driven by a 1,000-line BT spec), these nodes
 * have fixed, curated codegen: one statement line with a definition map
 * literal. `context`/`id` are passed through from the graph like any other
 * statement; the remaining inputs come from the curated port list.
 */
export interface UtilityStatementDef {
    utilityId: string;
    displayName: string;
    tooltip: string;
    /** Definition-map keys per input, in emission order. */
    definition: { key: string; mapKey: string }[];
    /** FeatureScript function this statement calls (std op* or bn* helper). */
    fsFunction: string;
    /** Optional Phase-0 inline helper definition emitted once per graph. */
    helper?: { name: string; source: string };
    /**
     * Wave 3b: when set, the statement ASSIGNS its return value to a
     * deterministic per-node variable (`sketch_<nodeId>`) instead of
     * discarding it, and the node exposes an extra output port under
     * `capture.key` carrying that variable (e.g. bnNewSketch ->
     * newSketchOnPlane returns Sketch).
     */
    capture?: { key: string; type: string };
}

/** Deterministic captured-variable name for a statement node id. */
export function captureVariableFor(nodeId: string): string {
    return `sketch_${nodeId.replace(/[^A-Za-z0-9_]/g, "_")}`;
}

export class UtilityStatementNode extends OnshapeNode {
    public readonly utilityId: string;
    public readonly tooltip: string;
    private readonly def: UtilityStatementDef;
    private readonly ports: readonly CatalogPort[];
    private literals: Record<string, string> = {};

    constructor(def: UtilityStatementDef, ports: readonly CatalogPort[]) {
        super("utility-statement", def.displayName);
        this.def = def;
        this.utilityId = def.utilityId;
        this.tooltip = def.tooltip;
        this.ports = ports;

        const contextInput = new OnshapeInput(
            new OnshapeSocket("Context"),
            "Context",
            "Context",
            { type: "Context", value: "Context" } as never,
        );
        this.addInput("context", contextInput);
        const idInput = new OnshapeInput(
            new OnshapeSocket("Id"),
            "Id",
            "Id",
            { type: "Context", value: "_0" } as never,
        );
        this.addInput("id", idInput);

        for (const portDef of ports) {
            const key = portDef.name;
            this.addInput(key, new ClassicPreset.Input(new OnshapeSocket(portDef.valueType), portDef.name || portDef.valueType));
            if (portDef.defaultLiteral != null) {
                this.literals[portDef.name] = portDef.defaultLiteral;
            }
        }
        if (def.capture != null) {
            this.addOutput(def.capture.key, new OnshapeOutput(new OnshapeSocket(def.capture.type), def.capture.key));
        }
        this.addOutput("context", new OnshapeOutput(new OnshapeSocket("Context"), "Context"));
        // #101: Id output echoing the exact id passed to this statement
        // (see CustomFeatureNode / graph-codegen).
        this.addOutput("id", new OnshapeOutput(new OnshapeSocket("Id"), "Id"));
    }

    /** #101: the Id output points at this node (see CustomFeatureNode). */
    public data(inputs: Record<string, any>): Record<string, any> {
        const result = super.data(inputs) as Record<string, any>;
        result["id"] = { id: this.id, name: "id" };
        if (this.def.capture != null) {
            result[this.def.capture.key] = { id: this.id, name: this.def.capture.key };
        }
        return result;
    }

    /** Wave 3b: capture output key, when this statement captures its return. */
    public captureOutputKey(): string | undefined {
        return this.def.capture?.key;
    }

    public getTitle(): string {
        return this.def.displayName;
    }

    public getVariableSymbols(): string[] {
        return ["context"];
    }

    /** Set the literal emitted for an unconnected input (or cleared with `undefined`). */
    public setLiteral(key: string, literal: string | undefined): void {
        if (literal == null) {
            delete this.literals[key];
        } else {
            this.literals[key] = literal;
        }
    }

    public getLiteral(key: string): string | undefined {
        return this.literals[key];
    }

    public getLiterals(): Record<string, string> {
        return { ...this.literals };
    }

    private argumentFor(key: string, variableMapping: Record<string, string>): string {
        const value = variableMapping[key] ?? this.literals[key];
        if (value == null) {
            // Wired inputs are supplied by the real build mapping (load-time
            // probes pass an empty one); only unconnected+unliteralled refuses.
            const wired = (this.inputs[key]?.connections?.length ?? 0) > 0;
            if (!wired) {
                throw new Error(
                    `${this.getTitle()}: input "${key}" of ${this.def.fsFunction} is not connected and has no literal value. ` +
                    `Wire it or set its literal on the node.`,
                );
            }
            return key;
        }
        return value;
    }

    public getFeaturescript(variableMapping: Record<string, string>): string {
        const context = variableMapping["context"] ?? "context";
        const id = variableMapping["id"] ?? "id";
        const args = this.def.definition.map(({ key, mapKey }) => ({
            key,
            mapKey,
            text: this.argumentFor(key, variableMapping),
        }));
        // An unwired booleanScope reaches here as the empty-selection
        // literal qUnion([]) with defaultScope=false. Emitting that
        // SUPPRESSES std's scope heuristics (specified-but-empty scope)
        // and evaluation then fails with BOOLEAN_NEED_ONE_SOLID
        // (live-proven: knob bore extrude -> featureState ERROR,
        // 2026-12-14). Omit both keys so std defines the scope, which
        // is what the Onshape UI does for a fresh extrude/boolean.
        const omitEmptyScope = args.some((a) => a.key === "booleanScope" && a.text === "qUnion([])");
        const parts = args
            .filter((a) => !(omitEmptyScope && (a.key === "booleanScope" || (a.key === "defaultScope" && a.text === "false"))))
            .map(({ mapKey, text }) => `"${mapKey}" : ${text}`);
        const call = `${this.def.fsFunction}(${context}, ${id}, { ${parts.join(", ")} });`;
        return this.def.capture != null ? `var ${captureVariableFor(this.id)} = ${call}` : call;
    }

    public getFeatureScriptInfo(variableMapping: Record<string, string>): NodeFeaturescriptInfo {
        return {
            line: this.getFeaturescript(variableMapping),
            ...(this.def.helper != null ? { inlineHelpers: [this.def.helper] } : {}),
        };
    }

    public toJSON(): SerializedUtilityStatementNode {
        return {
            ...(super.toJSON() as SerializedNodeBase),
            kind: "utility-statement",
            utilityId: this.utilityId,
            ...(Object.keys(this.literals).length > 0 ? { literals: { ...this.literals } } : {}),
        } as SerializedUtilityStatementNode;
    }

    public static fromJSON(
        data: SerializedUtilityStatementNode,
        resolveDef: (utilityId: string) => { def: UtilityStatementDef; ports: readonly CatalogPort[] } | undefined,
    ): UtilityStatementNode {
        const resolved = resolveDef(data.utilityId);
        if (resolved == null) {
            throw new Error(`Unknown utility statement "${data.utilityId}".`);
        }
        const node = new UtilityStatementNode(resolved.def, resolved.ports);
        if (data.literals != null) {
            for (const [key, literal] of Object.entries(data.literals)) {
                node.setLiteral(key, literal);
            }
        }
        node.applySerializedBase(data);
        return node;
    }
}
