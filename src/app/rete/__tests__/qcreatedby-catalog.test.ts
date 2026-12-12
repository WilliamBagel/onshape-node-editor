import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { CustomFeatureNode } from "../nodes/customfeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { FunctionNode } from "../nodes/functionnode";
import { generateFeatureStudioSource } from "../graph-codegen";
import { createNodeFromCatalogEntry } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { connectGraphNodes } from "../serialization/graph-serializer";
import type { OnshapeNode } from "../nodes/onshapenode";

/**
 * Issue #102 (owner report 2026-12-12): palette-created qCreatedBy /
 * qOwnedByBody nodes generated a bare `entityType` identifier for their
 * unconnected Enum input (invalid FeatureScript), because the scraped
 * catalog ports carry no defaultLiteral. Curated overrides give the ports
 * explicit names and an `EntityType.BODY` default. This test builds the
 * chain from the REAL catalog entries (not synthetic ports) — cube Id
 * output -> qCreatedBy.featureId -> return -> qOwnedByBody.body -> return
 * -> chamfer entities — and pins the generated FeatureScript.
 */

async function connect(
    editor: NodeEditor<Schemes>,
    source: OnshapeNode,
    sourceOutput: string,
    target: OnshapeNode,
    targetInput: string,
): Promise<void> {
    const connection = new Connection(
        source, sourceOutput, source.outputs[sourceOutput].socket.name,
        target, targetInput, target.inputs[targetInput].socket.name,
        new StyleSettings(),
    );
    await editor.addConnection(connection);
    connectGraphNodes(editor, connection);
}

function catalogNode(name: string, id: string) {
    const entry = defaultCatalog.entries.find((e) => e.name === name);
    if (!entry) throw new Error(`catalog entry ${name} missing`);
    const node = createNodeFromCatalogEntry(entry, cachedSpecResolver);
    if (node == null) throw new Error(`factory returned null for ${name} kind=${entry.kind} nodeable=${entry.nodeable}`);
    node.id = id;
    return { entry, node };
}

/** The real-catalog chain from the #102 generation test, for reuse. */
async function buildChain() {
    const editor = new NodeEditor<Schemes>();
    const engine = new DataflowEngine<Schemes>();
    editor.use(engine);
    const definition = new DefineFeatureNode({
        annotation: { type: "Feature Type Name", value: "Probe Feature" },
        preconditions: [],
    } as never);
    definition.id = "define1";
    const cube = catalogNode("cube", "cube1").node as CustomFeatureNode;
    const chamfer = catalogNode("chamfer", "chamfer1").node as CustomFeatureNode;
    const end = new OutputFeatureNode();
    end.id = "end1";
    const qcb = catalogNode("qCreatedBy", "qc1").node as FunctionNode;
    const qob = catalogNode("qOwnedByBody", "qb1").node as FunctionNode;
    for (const n of [definition, cube, chamfer, end, qcb, qob]) await editor.addNode(n);
    await connect(editor, definition, "context", cube, "context");
    await connect(editor, cube, "context", chamfer, "context");
    await connect(editor, chamfer, "context", end, "context");
    await connect(editor, cube, "id", qcb, "featureId");
    await connect(editor, qcb, "return", qob, "body");
    await connect(editor, qob, "return", chamfer, "entities");
    return { editor, engine, qcb, qob };
}

describe("qCreatedBy/qOwnedByBody catalog ports (#102)", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });
    afterAll(() => { vi.restoreAllMocks(); });

    it("catalog entries name featureId/body/entityType and default entityType to EntityType.BODY", () => {
        const created = catalogNode("qCreatedBy", "qc1");
        expect(created.entry.inputs.map((p) => p.name)).toEqual(["featureId", "entityType"]);
        expect(created.entry.inputs.find((p) => p.name === "entityType")?.defaultLiteral).toBe("EntityType.BODY");
        expect(Object.keys(created.node.inputs)).toEqual(["featureId", "entityType"]);
        expect((created.node.inputs["featureId"] as any).socket.name).toBe("Id");
        expect((created.node.inputs["entityType"] as any).socket.name).toBe("Enum");

        const owned = catalogNode("qOwnedByBody", "qb1");
        expect(owned.entry.inputs.map((p) => p.name)).toEqual(["body", "entityType"]);
        expect(owned.entry.inputs.find((p) => p.name === "entityType")?.defaultLiteral).toBe("EntityType.BODY");
        expect(Object.keys(owned.node.inputs)).toEqual(["body", "entityType"]);
    });

    it("generates qCreatedBy/qOwnedByBody calls with EntityType.BODY, never a bare entityType identifier", async () => {
        const { editor, engine } = await buildChain();

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('qCreatedBy(id + "n_cube1", EntityType.BODY)');
        expect(source).toContain("EntityType.BODY");
        expect(source).not.toContain(", entityType)");
        expect(source).not.toContain(", entityType\n");
    });

    it("exposes an EntityType enum literal control defaulting to the port defaultLiteral", () => {
        const qob = catalogNode("qOwnedByBody", "qb1").node as FunctionNode;
        const input = qob.inputs["entityType"] as any;
        expect(input.showControl).toBe(true);
        const control = input.control;
        expect(control).toBeDefined();
        expect(control.type).toBe("Enum");
        expect(control.getCurrentValue()).toBe("EntityType.BODY");
        const spec = control.getSpec();
        expect(spec.enumName).toBe("EntityType");
        expect(spec.options).toEqual(["EntityType.BODY", "EntityType.FACE", "EntityType.EDGE", "EntityType.VERTEX"]);
        // Non-enum inputs gain no control.
        expect((qob.inputs["body"] as any).control).toBeNull();
    });

    it("setting the enum control to EDGE generates EntityType.EDGE (and setLiteral syncs the control)", async () => {
        const { editor, engine, qcb, qob } = await buildChain();
        // The UI path: OnshapeNode.controlValueChange writes straight to the control.
        (qob.inputs["entityType"] as any).control.setValue("EntityType.EDGE");
        // The programmatic path stays in sync the other way.
        qcb.setLiteral("entityType", "EntityType.FACE");
        expect((qcb.inputs["entityType"] as any).control.getCurrentValue()).toBe("EntityType.FACE");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toMatch(/qOwnedByBody\([^,]+, EntityType\.EDGE\)/);
        expect(source).toMatch(/qCreatedBy\([^,]+, EntityType\.FACE\)/);
    });

    it("a bare enum member picked on the control is qualified in codegen", () => {
        const qob = catalogNode("qOwnedByBody", "qb1").node as FunctionNode;
        (qob.inputs["entityType"] as any).control.setValue("VERTEX");
        expect(qob.getLiteral("entityType")).toBe("EntityType.VERTEX");
        expect(qob.getFeaturescript({ body: "v0" })).toBe("qOwnedByBody(v0, EntityType.VERTEX)");
    });

    it("an enum pick survives save/load through the literals serialization", () => {
        const qob = catalogNode("qOwnedByBody", "qb1").node as FunctionNode;
        (qob.inputs["entityType"] as any).control.setValue("EntityType.EDGE");

        const data = JSON.parse(JSON.stringify(qob.toJSON()));
        expect(data.literals).toEqual({ entityType: "EntityType.EDGE" });
        const restored = FunctionNode.fromJSON(data);
        expect(restored.getLiteral("entityType")).toBe("EntityType.EDGE");
        expect((restored.inputs["entityType"] as any).control.getCurrentValue()).toBe("EntityType.EDGE");
        expect(restored.getFeaturescript({ body: "v0" })).toBe("qOwnedByBody(v0, EntityType.EDGE)");
    });

    it("an unknown enum type falls back to its defaultLiteral as the only option", () => {
        const node = new FunctionNode({
            key: "weirdFn::", name: "weirdFn", category: "Query", file: "", descriptor: "", signature: "",
            description: "", kind: "value", nodeable: true,
            inputs: [{ name: "mode", valueType: "Enum", scrapedType: "MysteryEnum", description: "", defaultLiteral: "MysteryEnum.ONLY" }],
            outputs: [{ name: "return", valueType: "Query", scrapedType: "Query", description: "" }],
        });
        const control = (node.inputs["mode"] as any).control;
        expect(control.type).toBe("Enum");
        expect(control.getSpec().options).toEqual(["MysteryEnum.ONLY"]);
        expect(control.getCurrentValue()).toBe("MysteryEnum.ONLY");
        expect(node.getFeaturescript({})).toBe("weirdFn(MysteryEnum.ONLY)");
    });

    it("a wired enum producer wins over the control (and hides it)", async () => {
        const { editor, engine, qob } = await buildChain();
        const producer = new FunctionNode({
            key: "makeEntityType::", name: "makeEntityType", category: "Query", file: "", descriptor: "", signature: "",
            description: "", kind: "value", nodeable: true, inputs: [],
            outputs: [{ name: "return", valueType: "Enum", scrapedType: "EntityType", description: "" }],
        });
        producer.id = "etype1";
        await editor.addNode(producer);
        await connect(editor, producer, "return", qob, "entityType");
        (qob.inputs["entityType"] as any).control.setValue("EntityType.EDGE");
        expect((qob.inputs["entityType"] as any).showControl).toBe(false);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("makeEntityType()");
        const ownedCall = source.match(/qOwnedByBody\(([^,]+), ([^)]+)\)/);
        expect(ownedCall).not.toBeNull();
        expect(ownedCall![2]).not.toBe("EntityType.EDGE");

        qob.removeConnection(qob.inputs["entityType"], producer.outputs["return"]);
        expect((qob.inputs["entityType"] as any).showControl).toBe(true);
    });
});
