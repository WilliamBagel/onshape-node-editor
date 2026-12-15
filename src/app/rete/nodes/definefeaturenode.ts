import { valueTypeFromBTParameterSpec } from "../../onshape-utils/valuetypes";
import { Annotation } from "../../onshape-utils/featurescripttypes";
import { OnshapeNode, VariablePointer } from "./onshapenode";
import { OnshapeOutput } from "../inputoutput/onshapeoutput";
import { OnshapeSocket } from "../onshapesockets";
import { NodeFeaturescriptInfo } from "../../onshape-utils/featurestudiogenerator";
import { btTypeToFeaturescriptType, getSpecFromFeatureSpec } from "../../onshape-utils/bttypetools";
import { STD } from "../../onshape-utils/stdlib";
import { cachedFeatureTypes } from "../../onshape/feature-spec-cache";
import { camelize, escapeFsString, toFsIdentifier } from "../../utils/stringutils";
import type {
    SerializedDefineFeatureNode,
    SerializedNodeBase,
} from "../serialization/graph-schema-types";

const PARAMETER_BT_TYPE: Record<string, string> = {
    numberValueWithUnits: "BTParameterSpecQuantity-173",
    ValueWithUnits: "BTParameterSpecQuantity-173",
    number: "BTParameterSpecQuantity-173",
    boolean: "BTParameterSpecBoolean-170",
    Boolean: "BTParameterSpecBoolean-170",
    string: "BTParameterSpecString-175",
    String: "BTParameterSpecString-175",
    Query: "BTParameterSpecQuery-174",
    QueryList: "BTParameterSpecQuery-174",
    Enum: "BTParameterSpecEnum-171",
};

const BT_TYPE_VALUE_TYPE: Record<string, string> = {
    "BTParameterSpecQuantity-173": "numberValueWithUnits",
    "BTParameterSpecBoolean-170": "boolean",
    "BTParameterSpecString-175": "string",
    "BTParameterSpecString-169": "string",
    "BTParameterSpecQuery-174": "Query",
    "BTParameterSpecEnum-171": "Enum",
};

/** Parameter kinds declared with the `definition.x is <type>;` form. */
const PRECONDITION_IS_TYPES = new Set<string>([
    "BTParameterSpecBoolean-170",
    "BTParameterSpecString-175",
    "BTParameterSpecString-169",
    "BTParameterSpecQuery-174",
]);

/**
 * The exported const (and Onshape feature-spec) name for a Define
 * Feature title: camelized, with a `Feature` suffix when the base name
 * would shadow a std feature/utility function the body may call —
 * `table` (table.fs utility) and the feature-type names (cachedFeatureTypes,
 * e.g. `loft`) are reserved. Insert must send THIS name as featureType:
 * Onshape keys specs by const name, so sending the unsuffixed `table`
 * for a `tableFeature` definition leaves the spec unresolved and the
 * kernel rejects the feature (live-proven 2026-12-15).
 */
export function featureConstNameForTitle(title: string): string {
    const baseName = toFsIdentifier(camelize(title), 'myFeature');
    const reservedStdNames = new Set(cachedFeatureTypes().map((ft) => toFsIdentifier(camelize(ft), ft)));
    reservedStdNames.add('table');
    return reservedStdNames.has(baseName) ? `${baseName}Feature` : baseName;
}

export function valueTypeToBtType(valueType: string): string {
    return PARAMETER_BT_TYPE[valueType] ?? "BTParameterSpecString-175";
}

export function btTypeToValueType(btType: string): string {
    return BT_TYPE_VALUE_TYPE[btType] ?? "unknown";
}

/**
 * `UIHint` annotation members, audited from std-library usage
 * (hole.fs, chamfer.fs, primitives.fs predecessors): the complete set of
 * `UIHint.<member>` values shipped features use. Emission validates
 * against this list and refuses loudly on anything else (#100).
 */
export const UI_HINT_MEMBERS = [
    "ALLOW_ARRAY_FOCUS",
    "ALLOW_QUERY_ORDER",
    "ALWAYS_HIDDEN",
    "ALWAYS_USE_DEPENDENCIES",
    "CAN_BE_TOLERANT",
    "CAN_BE_TOLERANT_DIAMETER",
    "COLLAPSE_ARRAY_ITEMS",
    "CONTROL_VISIBILITY",
    "DISPLAY_SHORT",
    "FIRST_IN_ROW",
    "FOCUS_INNER_QUERY",
    "FOCUS_ON_VISIBLE",
    "HORIZONTAL_ENUM",
    "INITIAL_FOCUS",
    "MATCH_LAST_ARRAY_ITEM",
    "MATE_CONNECTOR_AXIS_TYPE",
    "NO_PREVIEW_PROVIDED",
    "OPPOSITE_DIRECTION",
    "PREVENT_ARRAY_REORDER",
    "PREVENT_CREATING_NEW_MATE_CONNECTORS",
    "PRIMARY_AXIS",
    "READ_ONLY",
    "REMEMBER_PREVIOUS_VALUE",
    "SHOW_CREATE_SELECTION",
    "SHOW_LABEL",
    "UNCONFIGURABLE",
] as const;

const UI_HINT_MEMBER_SET: ReadonlySet<string> = new Set(UI_HINT_MEMBERS);

/** Balanced `()`/`[]` in a query Filter expression (charset checked at emission). */
function balancedFilterExpression(expression: string): boolean {
    let depth = 0;
    for (const ch of expression) {
        if (ch === "(" || ch === "[") depth++;
        else if (ch === ")" || ch === "]") {
            depth--;
            if (depth < 0) return false;
        }
    }
    return depth === 0;
}

export interface DefineFeatureParameterState {
    socketKey: string;
    name: string;
    valueType: string;
    btType: string;
    /** Concrete enum type name (Enum parameters only); undefined when unset. */
    enumName?: string;
    /** "Default" annotation value as panel text (boolean renders true/false). */
    defaultValue?: string;
    /** `UIHint` annotation member (e.g. ALWAYS_HIDDEN), unset = no hint. */
    uiHint?: string;
    /** Query `Filter` annotation expression (Query parameters only). */
    filter?: string;
}

export interface DefineFeatureState {
    nodeId: string;
    featureName: string;
    parameters: DefineFeatureParameterState[];
}


export interface Precondition {
    annotation: Annotation
    btType: string
    /**
     * Concrete enum type name for `BTParameterSpecEnum-171` parameters
     * (emitted as `definition.x is <enumName>;` — std declares concrete
     * enums, there is no usable `enum` type). Optional for legacy graphs;
     * an Enum parameter without one refuses loudly at Build.
     */
    enumName?: string
    /**
     * User-visible default for boolean/string/enum parameters, emitted as
     * a `"Default"` annotation (the std mechanism; quantity defaults come
     * from the isLength bounds, so they are not stored here). Boolean for
     * `BTParameterSpecBoolean-170`, string otherwise (enum member name for
     * Enum parameters).
     */
    defaultValue?: string | boolean
    /**
     * `UIHint` annotation member emitted as
     * `annotation{"UIHint" : UIHint.<member>}` (issue #100). Validated
     * against `UI_HINT_MEMBERS` at emission; unknown members refuse
     * loudly instead of emitting a hint Onshape would reject.
     */
    uiHint?: string
    /**
     * Query `Filter` annotation expression (issue #100), emitted verbatim
     * as `annotation{"Filter" : <expression>}` for Query parameters only
     * (e.g. `EntityType.FACE && ModifiableEntityOnly.YES`, the hole.fs
     * form). Ignored for non-Query parameters.
     */
    filter?: string
}

export interface DefineFeatureData {
    annotation: Annotation;
    preconditions: Precondition[];
}

export class DefineFeatureNode extends OnshapeNode {
    private annotation: Annotation;
    private preconditions: Precondition[];
    private validPreconditionIdentifierMap: Record<string, string> = {};

    constructor(data: DefineFeatureData) {
        super("define-feature", data.annotation.value);

        this.annotation = data.annotation;
        this.preconditions = data.preconditions;

        this.addDefaultOutputs();
        this.rebuildOutputs();
    }

    private addDefaultOutputs(): void {
        const outputContext = new OnshapeOutput(new OnshapeSocket("Context"), "Context");
        this.addOutput("context", outputContext);
        const outputId = new OnshapeOutput(new OnshapeSocket("Id"), "Id");
        this.addOutput("id", outputId);
    }

    /**
     * Re-sync `validPreconditionIdentifierMap` from the deduped keys
     * `parameterKeys()` assigns, index-aligned with `this.preconditions`.
     * Called from `rebuildOutputs()` so the map can never go stale after
     * add/remove/rename: `getVariableSymbols()` (via `data()`) and
     * `getFeaturescript()` read the same keys the output sockets carry.
     * Duplicate parameter names overwrite in the name-keyed map (last
     * wins); the index-aligned consumers use `parameterKeys()` directly,
     * so a `_2`-suffixed duplicate still resolves to its own socket.
     */
    private syncValidPreconditionIdentifierMap(keys: readonly string[]): void {
        this.validPreconditionIdentifierMap = {};
        this.preconditions.forEach((precondition, index) => {
            this.validPreconditionIdentifierMap[precondition.annotation.value] = keys[index];
        });
    }

    /** The output-socket key for a parameter name: `definition.<sanitized>`. */
    static socketKeyFor(name: string): string {
        // Strip whitespace, then every character that cannot appear in a
        // FeatureScript identifier ("my-param" would otherwise parse as
        // subtraction, "3D width" would start with a digit).
        return 'definition.' + toFsIdentifier(name.replaceAll(/\s+/g, ""), 'param');
    }

    /** Current feature name (annotation value, mirrored on the node title). */
    getFeatureName(): string {
        return this.annotation.value;
    }

    /** Rename the feature: annotation + visible node title follow. */
    setFeatureName(name: string): void {
        const trimmed = name.trim();
        if (trimmed === "") return;
        this.annotation.value = trimmed;
        this.setTitle(trimmed);
    }

    /** Deduped output keys for the current preconditions (mirrors rebuildOutputs). */
    private parameterKeys(): string[] {
        const taken = new Set<string>(["context", "id"]);
        return this.preconditions.map((precondition) => {
            const base = DefineFeatureNode.socketKeyFor(precondition.annotation.value);
            let key = base;
            let n = 2;
            while (taken.has(key)) key = `${base}_${n++}`;
            taken.add(key);
            return key;
        });
    }

    /** Panel state: feature name + one entry per precondition parameter. */
    getDefineFeatureState(): DefineFeatureState {
        const keys = this.parameterKeys();
        return {
            nodeId: this.id,
            featureName: this.getFeatureName(),
            parameters: this.preconditions.map((precondition, index) => ({
                socketKey: keys[index],
                name: precondition.annotation.value,
                valueType: btTypeToValueType(precondition.btType),
                btType: precondition.btType,
                enumName: precondition.enumName,
                defaultValue: precondition.defaultValue === undefined ? undefined : String(precondition.defaultValue),
                uiHint: precondition.uiHint,
                filter: precondition.filter,
            })),
        };
    }

    /**
     * Rebuild the precondition output sockets from the current preconditions,
     * preserving the `context`/`id` outputs. Keys stay
     * `definition.<sanitizedName>`; duplicate names get numeric suffixes so
     * two parameters never share one socket. The editor host prunes wires
     * whose socket disappeared (rename/remove) after this runs.
     */
    rebuildOutputs(): void {
        // Preserve context/id output objects so their connections survive a
        // retype (same keys); everything else is rebuilt from preconditions.
        const preserved: Record<string, OnshapeOutput> = {};
        for (const key of ["context", "id"]) {
            const output = this.outputs[key];
            if (output != null) preserved[key] = output;
        }
        for (const key of Object.keys(this.outputs)) {
            if (key === "context" || key === "id") continue;
            this.removeOutput(key);
        }
        if (preserved["context"] == null) preserved["context"] = new OnshapeOutput(new OnshapeSocket("Context"), "Context");
        if (preserved["id"] == null) preserved["id"] = new OnshapeOutput(new OnshapeSocket("Id"), "Id");
        // Re-add defaults if somehow missing (fresh node built by constructor
        // already has them; this keeps rebuild total).
        for (const [key, output] of Object.entries(preserved)) {
            if (this.outputs[key] == null) this.addOutput(key, output);
        }
        const keys = this.parameterKeys();
        this.syncValidPreconditionIdentifierMap(keys);
        this.preconditions.forEach((precondition, index) => {
            // Typed socket: the value type comes from the parameter spec,
            // not the parameter name (which parses as `unknown` and would
            // wildcard-compatibly connect to anything, e.g. a String
            // parameter wired into a Transform input).
            this.addOutput(keys[index], new OnshapeOutput(new OnshapeSocket(precondition.annotation.value, valueTypeFromBTParameterSpec({ btType: precondition.btType })), precondition.btType));
        });
    }

    /** Add a new precondition parameter; returns its socket key. */
    addParameter(name: string, valueType: string): string | null {
        const trimmed = name.trim();
        if (trimmed === "") return null;
        this.preconditions.push({
            annotation: { type: "Name", value: trimmed },
            btType: valueTypeToBtType(valueType),
        });
        this.rebuildOutputs();
        return this.parameterKeys()[this.preconditions.length - 1] ?? null;
    }

    /** Rename/retype the parameter currently exposed as `socketKey`. */
    updateParameter(socketKey: string, patch: { name?: string; valueType?: string; enumName?: string; defaultValue?: string; uiHint?: string; filter?: string }): boolean {
        const index = this.parameterKeys().indexOf(socketKey);
        if (index < 0) return false;
        const precondition = this.preconditions[index];
        if (patch.name != null && patch.name.trim() !== "") {
            precondition.annotation.value = patch.name.trim();
        }
        if (patch.valueType != null) {
            precondition.btType = valueTypeToBtType(patch.valueType);
        }
        if (patch.enumName != null) {
            const enumName = patch.enumName.trim();
            if (enumName === "") {
                delete precondition.enumName;
            } else {
                precondition.enumName = enumName;
            }
        }
        if (patch.defaultValue != null) {
            const defaultValue = patch.defaultValue.trim();
            if (defaultValue === "") {
                delete precondition.defaultValue;
            } else if (precondition.btType === 'BTParameterSpecBoolean-170') {
                precondition.defaultValue = defaultValue === 'true';
            } else {
                precondition.defaultValue = defaultValue;
            }
        }
        if (patch.uiHint != null) {
            const uiHint = patch.uiHint.trim();
            if (uiHint === "") {
                delete precondition.uiHint;
            } else {
                precondition.uiHint = uiHint;
            }
        }
        if (patch.filter != null) {
            const filter = patch.filter.trim();
            if (filter === "") {
                delete precondition.filter;
            } else {
                precondition.filter = filter;
            }
        }
        this.rebuildOutputs();
        return true;
    }

    /** Set the concrete enum type name for an Enum parameter (drag-parameterize carries it from the source output's value type). */
    setParameterEnumName(socketKey: string, enumName: string): boolean {
        const index = this.parameterKeys().indexOf(socketKey);
        if (index < 0 || enumName.trim() === "") return false;
        this.preconditions[index].enumName = enumName.trim();
        this.rebuildOutputs();
        return true;
    }

    /** Remove the parameter currently exposed as `socketKey`. */
    removeParameter(socketKey: string): boolean {
        const index = this.parameterKeys().indexOf(socketKey);
        if (index < 0) return false;
        this.preconditions.splice(index, 1);
        this.rebuildOutputs();
        return true;
    }

    // public data(inputs: Record<string, any>): Record<string, any> {
    //     return {
    //         name: this.annotation.value,
    //         id: this.id
    //     };
    // }

    // public data(inputs: Record<string, any>): Record<string, any> {
    //     const data: Record<string, VariablePointer> = {};

    //     // define variables for each precondition output
    //     for (const [key, output] of Object.entries(this.outputs)) {
    //         const variableName = key.replace(/\s+/g, "");
    //         data[key] = {
    //             name: variableName,
    //             id: this.id
    //         };
    //     }

    //     return data;
    // }

    public toJSON(): SerializedDefineFeatureNode {
        return {
            ...(super.toJSON() as SerializedNodeBase),
            kind: "define-feature",
            title: this.getTitle(),
            annotation: this.annotation,
            preconditions: this.preconditions,
        };
    }

    public static fromJSON(data: SerializedDefineFeatureNode): DefineFeatureNode {
        const node = new DefineFeatureNode({
            annotation: data.annotation,
            preconditions: data.preconditions,
        });
        node.applySerializedBase(data);
        node.setTitle(data.title);
        return node;
    }

    public getVariableSymbols(): string[] {
        // Index-aligned with the output sockets (deduped keys from
        // rebuildOutputs), never the name-keyed map alone: a renamed or
        // removed parameter must not leak its old `definition.*` key, and
        // a duplicate name must keep its `_2` suffix.
        return ['context', 'id', ...this.parameterKeys()];
    }

    /**
     * The parameters the generated feature declares, in author order.
     *
     * Each `precondition` entry becomes `definition.<id> is <type>` in the
     * generated Feature Studio, which is what makes it a parameter of the feature
     * that #2 inserts into a Part Studio. `Run` reads them through
     * `describeGeneratedFeature`.
     */
    public getPreconditions(): readonly Precondition[] {
        return this.preconditions;
    }

    public getFeaturescript(variableMapping: Record<string, string>): string {
        let preconditionString: string = "precondition\n{\n";

        const keys = this.parameterKeys();
        this.preconditions.forEach((precondition, index) => {
            // Parameter labels use the std `"Name"` annotation
            // (primitives.fs/chamfer.fs). `"Property Function Name"` is a
            // computed-part-property annotation the feature dialog ignores
            // (the label is dropped, raw field name shown) — legacy graphs
            // saved with it are migrated at emission.
            const annotationType = precondition.annotation.type === 'Property Function Name'
                ? 'Name'
                : precondition.annotation.type;
            // Owner correction 2026-12-15: all annotations for one
            // parameter live in a SINGLE annotation map (std form:
            // `annotation { "Name" : ..., "Default" : ..., "UIHint" : ... }`);
            // separate annotation{} blocks per key do not all attach.
            const annotationEntries: string[] = [
                `"${escapeFsString(annotationType)}": "${escapeFsString(precondition.annotation.value)}"`,
            ];
            if (precondition.defaultValue !== undefined) {
                // Enum defaults are stored as the bare token ('BODY'); tolerate
                // a stored qualified form ('EntityType.BODY') by stripping our
                // own prefix instead of doubling it (enum fixture caught
                // `EntityType.EntityTypeBODY`).
                const rawDefault = String(precondition.defaultValue);
                const bareDefault = precondition.enumName != null && rawDefault.startsWith(`${precondition.enumName}.`)
                    ? rawDefault.slice(precondition.enumName.length + 1)
                    : rawDefault;
                const defaultLiteral = precondition.btType === 'BTParameterSpecBoolean-170'
                    ? `${precondition.defaultValue === true}`
                    : precondition.btType === 'BTParameterSpecEnum-171'
                        ? `${toFsIdentifier(String(precondition.enumName ?? ''), 'Enum')}.${toFsIdentifier(bareDefault, 'DEFAULT')}`
                        : `"${escapeFsString(rawDefault)}"`;
                annotationEntries.push(`"Default" : ${defaultLiteral}`);
            }
            if (precondition.uiHint != null && precondition.uiHint !== "") {
                if (!UI_HINT_MEMBER_SET.has(precondition.uiHint)) {
                    throw new Error(
                        `Cannot generate FeatureScript: parameter "${precondition.annotation.value}" has unknown UIHint "${precondition.uiHint}" (known members: ${UI_HINT_MEMBERS.join(", ")}).`,
                    );
                }
                annotationEntries.push(`"UIHint" : UIHint.${precondition.uiHint}`);
            }
            if (precondition.filter != null && precondition.filter !== "" && precondition.btType === 'BTParameterSpecQuery-174') {
                const filter = precondition.filter.trim();
                // Filter expressions are boolean combinations of enum terms
                // (`EntityType.FACE && ModifiableEntityOnly.YES`); anything
                // outside that alphabet would break out of the annotation.
                if (!/^[A-Za-z0-9_().&|! \t]+$/.test(filter) || !balancedFilterExpression(filter)) {
                    throw new Error(
                        `Cannot generate FeatureScript: parameter "${precondition.annotation.value}" has an invalid query Filter "${precondition.filter}" (expected e.g. "EntityType.FACE && ModifiableEntityOnly.YES").`,
                    );
                }
                annotationEntries.push(`"Filter" : ${filter}`);
            }
            preconditionString += `\tannotation{${annotationEntries.join(", ")}}\n`;
            // Precondition declarations create feature PARAMETERS via
            // predicate/type forms the std library uses (primitives.fs
            // cube: `isLength(definition.sideLength,
            // NONNEGATIVE_LENGTH_BOUNDS);`, chamfer: `definition.entities
            // is Query;`, `definition.chamferMethod is ChamferMethod;`).
            // Neither `is ValueWithUnits` nor `is Quantity` nor `is enum`
            // creates a parameter. Unmapped parameter kinds refuse loudly
            // instead of emitting a wrong-type declaration.
            if (precondition.btType === 'BTParameterSpecQuantity-173') {
                preconditionString += `\tisLength(${keys[index]}, NONNEGATIVE_LENGTH_BOUNDS);\n`
            } else if (precondition.btType === 'BTParameterSpecEnum-171') {
                const enumName = toFsIdentifier(precondition.enumName ?? '', '');
                if (enumName === '') {
                    throw new Error(
                        `DefineFeature parameter "${precondition.annotation.value}" is an Enum parameter without an enum type name. ` +
                        `FeatureScript enum parameters must name their concrete enum type (e.g. ChamferMethod); ` +
                        `set the enum type on the parameter or change its type.`
                    );
                }
                preconditionString += `\t${keys[index]} is ${enumName};\n`
            } else if (PRECONDITION_IS_TYPES.has(precondition.btType)) {
                preconditionString += `\t${keys[index]} is ${btTypeToFeaturescriptType(precondition.btType)};\n`
            } else {
                throw new Error(
                    `DefineFeature parameter "${precondition.annotation.value}" has unsupported parameter type "${precondition.btType}". ` +
                    `Supported: Quantity, Boolean, String, Query, Enum (with an enum type name).`
                );
            }
        });

        preconditionString += '}';

        // The exported const name must not shadow a std feature
        // function the body calls: a feature titled "Loft" calling
        // std loft() emitted `export const loft` + `loft(context, ...)`
        // — a self-reference that fails FS compilation (live-proven
        // 2026-12-14). Suffix reserved std names; the const name is
        // internal (identity is the Feature Type Name annotation).
        const constName = featureConstNameForTitle(this.getTitle());

        return [
            `annotation { "${escapeFsString(this.annotation.type)}" : "${escapeFsString(this.annotation.value || this.title)}" }`,
            `export const ${constName} = defineFeature(function(context is Context, id is Id, definition is map)`,
            preconditionString,
            `{`
        ].join('\n');
    }

    public getDependencies(): Array<{ path: string, version: string }> {
        // Single umbrella std import (see stdlib.ts): covers feature/units/
        // valueBounds/query/math/vector/transform/containers/primitives/
        // chamfer at the header version. The previous piecemeal
        // feature.fs+units.fs deps left NONNEGATIVE_LENGTH_BOUNDS, the
        // 2-arg isLength predicate, and the vector/containers helpers
        // out of scope.
        return [
            { path: STD.GEOMETRY_PATH, version: STD.VERSION }
        ]
    }

    public getFeatureScriptInfo(variableMapping: Record<string, string>): NodeFeaturescriptInfo {
        return {
            line: this.getFeaturescript(variableMapping),
            postindent: 1,
            dependencies: this.getDependencies()
        };
    }
}
