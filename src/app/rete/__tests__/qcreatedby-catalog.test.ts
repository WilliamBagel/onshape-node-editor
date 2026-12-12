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

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('qCreatedBy(id + "n_cube1", EntityType.BODY)');
        expect(source).toContain("EntityType.BODY");
        expect(source).not.toContain(", entityType)");
        expect(source).not.toContain(", entityType\n");
    });
});
