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
import { createNodeFromCatalogEntry, createUtilityNode } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { applyGraph, connectGraphNodes, deserializeGraph, serializeGraph } from "../serialization/graph-serializer";
import { EditorSettingsStore } from "../../ui/editorSettings";
import { MemoryStorage } from "../../onshape-utils/featurestudiotarget";
import type { CatalogEntry } from "../../onshape/catalog/types";
import type { OnshapeNode } from "../nodes/onshapenode";

/**
 * Issue #101: auto-assign operation IDs.
 *
 * Auto expression for an operation node is
 * `<parentIdExpr> + "n_<sanitizedNodeId>"`, where the parent is the wired
 * id producer's expression (explicit wire wins as parent) or, unwired, the
 * root Define Feature `id`. The node's Id OUTPUT carries exactly the
 * expression passed as its id argument, so `qCreatedBy` can consume it.
 */

async function connect(
    editor: NodeEditor<Schemes>,
    source: OnshapeNode,
    sourceOutput: string,
    target: OnshapeNode,
    targetInput: string,
): Promise<void> {
    const connection = new Connection(
        source,
        sourceOutput,
        source.outputs[sourceOutput].socket.name,
        target,
        targetInput,
        target.inputs[targetInput].socket.name,
        new StyleSettings(),
    );
    await editor.addConnection(connection);
    connectGraphNodes(editor, connection);
}

function defineNode(): DefineFeatureNode {
    return new DefineFeatureNode({
        annotation: { type: "Feature Type Name", value: "Auto Id Feature" },
        preconditions: [],
    } as never);
}

function catalogCustom(name: string, id: string): CustomFeatureNode {
    const entry = defaultCatalog.entries.find((e) => e.name === name);
    if (!entry) throw new Error(`catalog entry ${name} missing`);
    const node = createNodeFromCatalogEntry(entry, cachedSpecResolver) as CustomFeatureNode;
    node.id = id;
    return node;
}

function functionEntry(name: string, inputs: CatalogEntry["inputs"]): CatalogEntry {
    return {
        key: `${name}::`, name, category: "Query", file: "", descriptor: "", signature: "",
        description: "", kind: "value", nodeable: true,
        inputs,
        outputs: [{ name: "return", valueType: "Query", scrapedType: "Query", description: "" }],
    };
}

function qCreatedBy(id: string): FunctionNode {
    const node = new FunctionNode(functionEntry("qCreatedBy", [
        { name: "featureId", valueType: "Id", scrapedType: "Id", description: "" },
        { name: "entityType", valueType: "Unknown", scrapedType: "EntityType", description: "", defaultLiteral: "EntityType.BODY" },
    ]));
    node.id = id;
    return node;
}

function qOwnedByBody(id: string): FunctionNode {
    const node = new FunctionNode(functionEntry("qOwnedByBody", [
        { name: "bodyQuery", valueType: "Query", scrapedType: "Query", description: "" },
        { name: "entityType", valueType: "Unknown", scrapedType: "EntityType", description: "", defaultLiteral: "EntityType.EDGE" },
    ]));
    node.id = id;
    return node;
}

async function buildCubeChamfer(opts: {
    wireCubeIdToQCreatedBy?: boolean;
    wireDefineIdToCube?: boolean;
    wireCubeIdToChamferId?: boolean;
} = {}) {
    const editor = new NodeEditor<Schemes>();
    const engine = new DataflowEngine<Schemes>();
    editor.use(engine);
    const definition = defineNode();
    definition.id = "defineNode1";
    const cube = catalogCustom("cube", "cubeNode1");
    const chamfer = catalogCustom("chamfer", "chamferNode1");
    const end = new OutputFeatureNode();
    end.id = "endNode1";
    const createdBy = qCreatedBy("qCreatedByNode1");
    const ownedBy = qOwnedByBody("qOwnedByNode1");

    await editor.addNode(definition);
    await editor.addNode(cube);
    await editor.addNode(chamfer);
    await editor.addNode(end);
    if (opts.wireCubeIdToQCreatedBy) {
        await editor.addNode(createdBy);
        await editor.addNode(ownedBy);
    }

    await connect(editor, definition, "context", cube, "context");
    await connect(editor, cube, "context", chamfer, "context");
    await connect(editor, chamfer, "context", end, "context");
    if (opts.wireDefineIdToCube) {
        await connect(editor, definition, "id", cube, "id");
    }
    if (opts.wireCubeIdToChamferId) {
        await connect(editor, cube, "id", chamfer, "id");
    }
    if (opts.wireCubeIdToQCreatedBy) {
        await connect(editor, cube, "id", createdBy, "featureId");
        await connect(editor, createdBy, "return", ownedBy, "bodyQuery");
        await connect(editor, ownedBy, "return", chamfer, "entities");
    }
    return { editor, engine, definition, cube, chamfer, end };
}

describe("auto-id mode (#101)", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });
    afterAll(() => { vi.restoreAllMocks(); });

    it("operation nodes expose an Id output socket alongside the context output", () => {
        const cube = catalogCustom("cube", "cubeNode1");
        expect(cube.outputs["id"]?.socket.name).toBe("Id");
        expect(cube.outputs["context"]).toBeDefined();
        const op = createUtilityNode("opTransform");
        expect(op.outputs["id"]?.socket.name).toBe("Id");
    });

    it("auto mode: cube and chamfer get distinct synthesized id components from the root id", async () => {
        const { editor, engine } = await buildCubeChamfer();
        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('cube(context, id + "n_cubeNode1",');
        expect(source).toContain('chamfer(context, id + "n_chamferNode1",');
        expect(source).not.toContain('cube(context, id,');
        expect(source).not.toContain('chamfer(context, id,');
    });

    it("auto mode: cube Id output feeds qCreatedBy/qOwnedByBody into chamfer entities", async () => {
        const { editor, engine } = await buildCubeChamfer({ wireCubeIdToQCreatedBy: true });
        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('cube(context, id + "n_cubeNode1",');
        expect(source).toContain('qCreatedBy(id + "n_cubeNode1", EntityType.BODY)');
        expect(source).toContain("qOwnedByBody(");
        expect(source).toMatch(/"entities"\s*:/);
    });

    it("lookups: manual mode echoes the wired define id with no n_ synthesis", async () => {
        const { editor, engine } = await buildCubeChamfer({ wireDefineIdToCube: true, wireCubeIdToQCreatedBy: true });
        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: false })) as string;
        expect(source).toContain("cube(context, id,");
        expect(source).toContain("qCreatedBy(id, EntityType.BODY)");
        expect(source).not.toContain('"n_cubeNode1"');
        expect(source).not.toContain('"n_chamferNode1"');
        // unwired chamfer keeps the template fallback in manual mode
        expect(source).toContain("chamfer(context, id,");
    });

    it("auto+explicit-wire: wired producer is the parent, component still appended", async () => {
        const { editor, engine } = await buildCubeChamfer({ wireCubeIdToChamferId: true });
        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('cube(context, id + "n_cubeNode1",');
        expect(source).toContain('chamfer(context, id + "n_cubeNode1" + "n_chamferNode1",');
    });

    it("auto+explicit-wire from define: parent is the wired root id expression", async () => {
        const { editor, engine } = await buildCubeChamfer({ wireDefineIdToCube: true });
        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('cube(context, id + "n_cubeNode1",');
    });

    it("save -> load -> regenerate yields identical auto expressions (stable node ids)", async () => {
        const { editor, engine } = await buildCubeChamfer({ wireCubeIdToQCreatedBy: true });
        const original = await generateFeatureStudioSource(editor, engine, { autoIds: true });
        const serialized = serializeGraph(editor);
        const loaded = deserializeGraph(JSON.parse(JSON.stringify(serialized)), { resolveSpec: cachedSpecResolver });
        if (!loaded.ok) throw new Error(`expected graph to load, got: ${loaded.error}`);
        const restored = new NodeEditor<Schemes>();
        const restoredEngine = new DataflowEngine<Schemes>();
        restored.use(restoredEngine);
        await applyGraph(restored, loaded.graph);
        const restoredCube = restored.getNode("cubeNode1") as CustomFeatureNode;
        expect(restoredCube.outputs["id"]?.socket.name).toBe("Id");
        const regenerated = await generateFeatureStudioSource(restored, restoredEngine, { autoIds: true });
        expect(regenerated).toBe(original);
    });

    it("autoIds preference defaults true, validates booleans, and persists", () => {
        const storage = new MemoryStorage();
        const store = new EditorSettingsStore(storage);
        expect(store.getPreferences().autoIds).toBe(true);
        expect(store.setPreference("autoIds", false)).toBe(true);
        expect(new EditorSettingsStore(storage).getPreferences().autoIds).toBe(false);
        expect(store.setPreference("autoIds", "yes" as never)).toBe(false);
        expect(store.getPreferences().autoIds).toBe(false);
    });

    it("autoIds sanitises a non-boolean stored value back to the default", () => {
        const storage = new MemoryStorage();
        storage.setItem("onshape-node-editor:editor-settings", JSON.stringify({
            preferences: { autoIds: "yes" }, bindings: {},
        }));
        expect(new EditorSettingsStore(storage).getPreferences().autoIds).toBe(true);
    });
});
