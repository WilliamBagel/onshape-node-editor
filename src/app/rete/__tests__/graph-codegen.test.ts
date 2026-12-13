import { beforeAll, describe, expect, it, vi } from "vitest";
import { ClassicPreset, NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import type { BTFeatureSpec129 } from "onshape-typescript-fetch";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { CustomFeatureNode } from "../nodes/customfeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { generateFeatureStudioSource, groupOutputIdentifier } from "../graph-codegen";
import { GroupNode } from "../nodes/groupinstancenode";
import { createGroupDefinition } from "../groups/groupmodel";
import { findFeatureScriptStructureError } from "../../onshape-utils/featurescriptstructure";
import { connectGraphNodes } from "../serialization/graph-serializer";
import { OnshapeNode } from "../nodes/onshapenode";

/**
 * Reconciliation test for the #3/#5 merge.
 *
 * #3 moved the top-level `var` emission into `assembleFeatureScriptInfo`
 * (`pipelineinfo.ts`) and unit-tested that function directly. #5 moved the
 * generator driver out of `editorBase` into `graph-codegen.ts`. The merge kept
 * #5's structure and ported #3's change into it, so neither card's suite covers
 * the *real* path: `assembleFeatureScriptInfo` called from
 * `generateFeatureStudioSource`.
 *
 * A top-level variable only arises from a `QueryList` parameter that holds
 * selections (see `OnshapeFeatureSpecInput.getTopLevelVariables`), which is why
 * the round-trip fixture in `graph-schema.test.ts` never produces one. This test
 * sets a selection on the control so the real path has something to emit.
 */
const FIXTURE_SPEC = {
    btType: "BTFeatureSpec-129",
    featureType: "chamfer",
    featureTypeName: "Chamfer",
    namespace: "e131be772abef8bcbb2fc6c9e::m1c9152a287e931645aadb489",
    languageVersion: 2770,
    parameters: [
        {
            btType: "BTParameterSpecQuery-174",
            parameterId: "entities",
            parameterName: "Entities to chamfer",
            defaultValue: {
                btType: "BTMParameterQueryList-148",
                nodeId: "Mxz0id6kBZO+9jRYi",
                parameterId: "entities",
                queries: [],
            },
        },
    ],
} as unknown as BTFeatureSpec129;

async function addConnection(
    editor: NodeEditor<Schemes>,
    source: OnshapeNode,
    sourceOutput: string,
    target: OnshapeNode,
    targetInput: string
): Promise<void> {
    const connection = new Connection(
        source,
        sourceOutput,
        source.outputs[sourceOutput].socket.name,
        target,
        targetInput,
        target.inputs[targetInput].socket.name,
        new StyleSettings()
    );
    await editor.addConnection(connection);
    connectGraphNodes(editor, connection);
}

describe("generateFeatureStudioSource", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });

    it("emits a top-level variable declared by a node, through the real path", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const definition = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "My New Feature" },
            preconditions: [
                {
                    annotation: { type: "Property Function Name", value: "entities" },
                    btType: "BTParameterSpecQuery-174",
                },
            ],
        } as never);
        const chamfer = new CustomFeatureNode(FIXTURE_SPEC);
        // A QueryList with a selection is what makes the node declare a top-level
        // variable; with no selections `getTopLevelVariables()` returns nothing.
        chamfer.updateParameter("entities", [{ selectionId: "sel1" }]);
        const end = new OutputFeatureNode();

        await editor.addNode(definition);
        await editor.addNode(chamfer);
        await editor.addNode(end);
        await addConnection(editor, definition, "context", chamfer, "context");
        await addConnection(editor, chamfer, "context", end, "context");

        const source = await generateFeatureStudioSource(editor, engine);

        expect(source).toBeDefined();
        const variableLines = (source as string)
            .split("\n")
            .filter((line) => line.trim().startsWith("var entities ="));

        expect(variableLines).toHaveLength(1);
        expect(variableLines[0]).toContain('qTransient("sel1")');
    });

    /**
     * The dev default graph (src/app/rete/devEditor.ts) adds two Chamfer nodes,
     * one Define Feature and one End Feature with no connections at all. Every
     * node except the End Feature is a leaf, so `ReteOnshapeNodeProcessor`
     * prunes them and the generator used to return a header plus one orphan
     * `});` (181 bytes) that Build reported as success.
     */
    it("refuses the unwired default graph: no Define Feature chain", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        await editor.addNode(new CustomFeatureNode(FIXTURE_SPEC));
        await editor.addNode(new CustomFeatureNode(FIXTURE_SPEC));
        await editor.addNode(new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "My New Feature" },
            preconditions: [
                {
                    annotation: { type: "Property Function Name", value: "entities" },
                    btType: "BTParameterSpecQuery-174",
                },
            ],
        } as never));
        await editor.addNode(new OutputFeatureNode());

        const build = generateFeatureStudioSource(editor, engine);

        await expect(build).rejects.toThrowError(/structurally invalid/);
        await expect(generateFeatureStudioSource(editor, engine)).rejects.toThrowError(/Define Feature/);
        await expect(generateFeatureStudioSource(editor, engine)).rejects.toThrowError(/End Feature/);
    });

    it("still builds a wired Define Feature -> End Feature graph", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const definition = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "My New Feature" },
            preconditions: [
                {
                    annotation: { type: "Property Function Name", value: "entities" },
                    btType: "BTParameterSpecQuery-174",
                },
            ],
        } as never);
        const chamfer = new CustomFeatureNode(FIXTURE_SPEC);
        const end = new OutputFeatureNode();

        await editor.addNode(definition);
        await editor.addNode(chamfer);
        await editor.addNode(end);
        await addConnection(editor, definition, "context", chamfer, "context");
        await addConnection(editor, chamfer, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine)) as string;

        expect(source).toContain("defineFeature(");
        expect(source.match(/^\}\);$/gm)).toHaveLength(1);
        expect(findFeatureScriptStructureError(source)).toBeUndefined();
    });
});

describe("groupOutputIdentifier (#94 F5)", () => {
    function instanceWithOutputs() {
        const definition = createGroupDefinition("group-f5", "F5 group");
        definition.outputs = [
            { id: "member-a.return", label: "alpha", direction: "output", socketKey: "return" },
            { id: "member-b.return", label: "beta", direction: "output", socketKey: "return" },
        ];
        return { definition, instance: new GroupNode(definition) };
    }

    it("throws naming the unknown output key and definition id", () => {
        const { instance } = instanceWithOutputs();
        expect(() => groupOutputIdentifier(instance, "nope")).toThrowError(/"nope"/);
        expect(() => groupOutputIdentifier(instance, "nope")).toThrowError(/group-f5/);
    });

    it("keeps the keys.length<=1 shortcut and context/id pass-through", () => {
        const { definition, instance } = instanceWithOutputs();
        expect(groupOutputIdentifier(instance, "context")).toBe("context");
        expect(groupOutputIdentifier(instance, "member-a.return")).toContain('["alpha"]');
        // A known context boundary socket is not valued: it passes through by name.
        definition.outputs = [{ id: "member-a.context.out", label: "context", direction: "output", socketKey: "context" }, ...definition.outputs];
        expect(groupOutputIdentifier(instance, "member-a.context.out")).toBe("context");
        definition.outputs = [definition.outputs[1]];
        expect(groupOutputIdentifier(instance, "member-a.return")).toMatch(/^groupResult_/);
        expect(groupOutputIdentifier(instance, "member-a.return")).not.toContain("[");
    });
});

describe("generateFeatureStudioSource readable fetchInputs errors (Fix B)", () => {
    function stubNode(type: string, title: string, inputs: string[], outputs: string[]) {
        class Stub extends OnshapeNode {
            constructor() {
                super(type, title);
                for (const key of inputs) {
                    this.addInput(key, new ClassicPreset.Input(new ClassicPreset.Socket("any"), "any"));
                }
                for (const key of outputs) {
                    this.addOutput(key, new ClassicPreset.Output(new ClassicPreset.Socket("any"), "any"));
                }
            }
            public override getVariableSymbols(): string[] {
                return outputs.filter((key) => key === "context" || key === "id");
            }
            public override getFeatureScriptInfo() {
                return { line: `// ${title};` };
            }
        }
        return new Stub();
    }

    it("translates a stale-output wire into owner-readable text, and marks downstream errors as cascading", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const definition = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "My New Feature" },
            preconditions: [
                { annotation: { type: "Property Function Name", value: "length" }, btType: "BTParameterSpecQuantity-173" },
            ],
        } as never);
        // Reproduce the pre-Fix-A stale state: the producer's data() reports
        // the OLD parameter keys, so the `definition.length` wire into Cube
        // has nothing behind it. (Fix A removes this failure mode from the
        // real node; here it is the fixture that exercises the error path.)
        (definition as unknown as { getVariableSymbols: () => string[] }).getVariableSymbols = () => [
            "context",
            "id",
            "definition.myparameter",
            "definition.dothething",
        ];

        const cube = stubNode("cube", "Cube", ["context", "sideLength"], ["context", "id"]);
        const chamfer = stubNode("chamfer", "Chamfer", ["context", "entities"], ["context", "id"]);
        const end = new OutputFeatureNode();

        await editor.addNode(definition);
        await editor.addNode(cube);
        await editor.addNode(chamfer);
        await editor.addNode(end);
        await addConnection(editor, definition, "context", cube, "context");
        await addConnection(editor, definition, "definition.length", cube, "sideLength");
        await addConnection(editor, cube, "context", chamfer, "context");
        await addConnection(editor, cube, "id", chamfer, "entities");
        await addConnection(editor, chamfer, "context", end, "context");

        const error = await generateFeatureStudioSource(editor, engine).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        const message = (error as Error).message;
        expect(message).toMatch(/^Graph validation failed:/);

        const lines = message.split("\n");
        const cubeLine = lines.find((line) => line.includes('title "Cube"')) ?? "";
        const chamferLine = lines.find((line) => line.includes('title "Chamfer"')) ?? "";
        const endLine = lines.find((line) => line.includes('title "End Feature"')) ?? "";

        // Primary failure (Cube): readable text first, raw rete text after.
        expect(cubeLine).toContain("Cube");
        expect(cubeLine).toContain("My New Feature");
        expect(cubeLine).toContain('input "sideLength"');
        expect(cubeLine).toContain('"definition.length"');
        // Expected-vs-got property names from the rete detail.
        expect(cubeLine).toContain('expected "context", "id", "definition.length"');
        expect(cubeLine).toContain('got "context", "id"');
        expect(cubeLine).toContain("expected");
        expect(cubeLine).toContain("got");
        expect(cubeLine.indexOf('input "sideLength"')).toBeLessThan(cubeLine.indexOf("(detail:"));
        expect(cubeLine).not.toMatch(/\): fetchInputs failed/);
        expect(cubeLine).toContain("(detail:");
        expect(cubeLine).toMatch(/doesn't return all of required properties|dataflow node/);
        // Cube is the primary failure, not a cascade.
        expect(cubeLine).not.toContain("cascade");

        // Cascade: Chamfer (and End) reference the upstream Cube failure.
        expect(chamferLine).toContain("cascade");
        expect(chamferLine).toContain("Cube");
        expect(chamferLine).toContain(cube.id);
        expect(endLine).toContain("cascade");
        expect(endLine).toContain("Chamfer");
        expect(endLine).toContain(chamfer.id);
    });
});

describe("generateFeatureStudioSource validation (#94 F1)", () => {
    function defineNode() {
        return new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "My New Feature" },
            preconditions: [
                { annotation: { type: "Property Function Name", value: "entities" }, btType: "BTParameterSpecQuery-174" },
            ],
        } as never);
    }

    it("aggregates pass-A invalid-data failures into ONE Graph validation failed naming every node id", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        const definition = defineNode();
        const chamfer = new CustomFeatureNode(FIXTURE_SPEC);
        const end = new OutputFeatureNode();
        await editor.addNode(definition);
        await editor.addNode(chamfer);
        await editor.addNode(end);
        await addConnection(editor, definition, "context", chamfer, "context");
        await addConnection(editor, chamfer, "context", end, "context");

        // Pass A gets invalid data for every node: one aggregated throw,
        // not warn-and-continue per node.
        (engine as unknown as { fetchInputs: (id: string) => Promise<unknown> }).fetchInputs =
            async () => null;

        const error = await generateFeatureStudioSource(editor, engine).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        const message = (error as Error).message;
        expect(message).toMatch(/^Graph validation failed:/);
        expect(message).toContain(definition.id);
        expect(message).toContain(chamfer.id);
        expect(message).toContain(end.id);
        expect(message).toContain("did not return valid data");
    });

    it("aggregates pass-A fetchInputs failures naming the node id and cause", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        const definition = defineNode();
        const chamfer = new CustomFeatureNode(FIXTURE_SPEC);
        const end = new OutputFeatureNode();
        await editor.addNode(definition);
        await editor.addNode(chamfer);
        await editor.addNode(end);
        await addConnection(editor, definition, "context", chamfer, "context");
        await addConnection(editor, chamfer, "context", end, "context");

        (engine as unknown as { fetchInputs: (id: string) => Promise<unknown> }).fetchInputs =
            async () => { throw new Error("engine exploded"); };

        const error = await generateFeatureStudioSource(editor, engine).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        const message = (error as Error).message;
        expect(message).toMatch(/^Graph validation failed:/);
        expect(message).toContain(chamfer.id);
        expect(message).toContain("engine exploded");
    });

    it("still generates identical output for a valid graph with an unwired id (template fallback, not a wired pointer)", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        const definition = defineNode();
        const chamfer = new CustomFeatureNode(FIXTURE_SPEC);
        const end = new OutputFeatureNode();
        await editor.addNode(definition);
        await editor.addNode(chamfer);
        await editor.addNode(end);
        // `context` is wired and resolves through its allocated identifier;
        // `id` is unwired, so the CustomFeature template's `|| 'id'`
        // fallback applies. No VariablePointer exists for id, so F1 must
        // not throw and the emitted line is unchanged. (An unwired
        // `context` on a CustomFeature is a different, pre-existing case:
        // the dataflow engine itself refuses it because the node's data()
        // then omits the context output its consumer requires.)
        await addConnection(editor, definition, "context", chamfer, "context");
        await addConnection(editor, chamfer, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine)) as string;
        expect(source).toContain("chamfer(context, id,");
        expect(findFeatureScriptStructureError(source)).toBeUndefined();
    });

    it("throws naming variable + producer/consumer ids when a wired producer allocated no identifier", async () => {
        class UnallocatedProducer extends OnshapeNode {
            constructor() {
                super("unallocated-producer", "Producer");
                this.addInput("context", new ClassicPreset.Input(new ClassicPreset.Socket("Context"), "Context"));
                this.addOutput("context", new ClassicPreset.Output(new ClassicPreset.Socket("Context"), "Context"));
                this.addOutput("x", new ClassicPreset.Output(new ClassicPreset.Socket("any")));
            }
            // Allocates NOTHING (getVariableSymbols stays []) yet data()
            // emits its own `x` pointer — the exact unallocated-producer
            // shape F1 refuses instead of leaving the consumer key absent.
            public override async data(inputs: Record<string, unknown>) {
                const base = (await super.data(inputs as never)) as Record<string, unknown>;
                return { ...base, x: { id: this.id, name: "x" } };
            }
            public override getFeatureScriptInfo() {
                return { line: "// producer;" };
            }
        }
        class Consumer extends OnshapeNode {
            constructor() {
                super("consumer", "Consumer");
                this.addInput("context", new ClassicPreset.Input(new ClassicPreset.Socket("Context"), "Context"));
                this.addInput("in", new ClassicPreset.Input(new ClassicPreset.Socket("any")));
                this.addOutput("context", new ClassicPreset.Output(new ClassicPreset.Socket("Context"), "Context"));
            }
            public override getVariableSymbols(): string[] {
                return ["context"];
            }
            public override getFeatureScriptInfo(variableMapping: Record<string, string>) {
                return { line: `// in <= ${variableMapping["in"] ?? "none"};` };
            }
        }

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        const definition = defineNode();
        const producer = new UnallocatedProducer();
        const consumer = new Consumer();
        const end = new OutputFeatureNode();
        await editor.addNode(definition);
        await editor.addNode(producer);
        await editor.addNode(consumer);
        await editor.addNode(end);
        await addConnection(editor, definition, "context", producer, "context");
        await addConnection(editor, producer, "context", consumer, "context");
        await addConnection(editor, producer, "x", consumer, "in");
        await addConnection(editor, consumer, "context", end, "context");

        const error = await generateFeatureStudioSource(editor, engine).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        const message = (error as Error).message;
        expect(message).toMatch(/Graph validation failed/);
        expect(message).toContain(consumer.id);
        expect(message).toContain(producer.id);
        expect(message).toContain('"in"');
        expect(message).toContain('"x"');
    });
});
