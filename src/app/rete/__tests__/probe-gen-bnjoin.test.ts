/** TEMP generator: bnjoin fixture (bnJoinGeometry live proof). */
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { CustomFeatureNode } from "../nodes/customfeaturenode";
import type { OnshapeNode } from "../nodes/onshapenode";
import type { OnshapeSocket } from "../onshapesockets";
import { createNodeFromCatalogEntry, createUtilityNode } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";
import { connectGraphNodes, serializeGraph } from "../serialization/graph-serializer";

const socketType = (input: { socket: OnshapeSocket }) => input.socket.valueType.name;
async function connect(editor: NodeEditor<Schemes>, source: OnshapeNode, sourceOutput: string, target: OnshapeNode, targetInput: string): Promise<void> {
    const connection = new Connection(source, sourceOutput, socketType(source.outputs[sourceOutput]), target, targetInput, socketType(target.inputs[targetInput]), new StyleSettings());
    await editor.addConnection(connection);
    connectGraphNodes(editor, connection);
}
function utility(id: string): OnshapeNode {
    const n = createUtilityNode(id);
    if (!n) throw new Error(`createUtilityNode(${id}) returned null`);
    return n as unknown as OnshapeNode;
}
function entryNode(name: string): OnshapeNode {
    const e = defaultCatalog.entries.find((x) => x.name === name && x.nodeable);
    if (!e) throw new Error(`no nodeable catalog entry ${name}`);
    return createNodeFromCatalogEntry(e, cachedSpecResolver) as OnshapeNode;
}
function setLit(node: OnshapeNode, key: string, value: string): void {
    (node as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral(key, value);
}

describe("bnjoin generator", () => {
    it("cube -> bnDeleteGeometry(qCreatedBy(BODY)) -> end, writes fixture", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "BnDeleteTest" }, preconditions: [] } as never);
        define.id = "a111111111111111";
        const cube = entryNode("cube") as CustomFeatureNode;
        cube.id = "b222222222222222";
        const qcb = entryNode("qCreatedBy");
        qcb.id = "c333333333333333";
        setLit(qcb, "entityType", "EntityType.BODY");
        const del = utility("bnDeleteGeometry");
        del.id = "d444444444444444";
        const join = utility("bnJoinGeometry");
        join.id = "d555555555555555";
        const end = new OutputFeatureNode();
        end.id = "e666666666666666";

        for (const n of [define, cube, qcb, del, join, end]) {
            (n as unknown as { position: [number, number] }).position = [0, 0];
            await editor.addNode(n);
        }
        await connect(editor, define, "context", cube, "context");
        await connect(editor, define, "id", cube, "id");
        await connect(editor, cube, "id", qcb, "featureId");
        await connect(editor, cube, "context", del, "context");
        await connect(editor, cube, "id", del, "id");
        await connect(editor, qcb, "return", del, "entities");
        await connect(editor, del, "context", end, "context");

        const studio = await generateFeatureStudioSource(editor, engine, { autoIds: true });
        const src = Array.isArray(studio) ? studio.join("\n") : String(studio);
        console.log("BNJOINSEG", src.slice(src.indexOf("opDeleteBodies(context"), src.indexOf("opDeleteBodies(context") + 420));
        expect(src).toContain("opDeleteBodies(context,");
        const graph = serializeGraph(editor);
        writeFileSync("qa/fixtures/bndel-graph.json", JSON.stringify(graph, null, 2));
        console.log("BNJOIN nodes", (graph as { nodes?: unknown[] }).nodes?.length, "conns", (graph as { connections?: unknown[] }).connections?.length, "srclen", src.length);
    });

    it("cube x2 -> bnJoinGeometry(tools=qCreatedBy(cube1)) -> end, writes fixture", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "BnJoinTest" }, preconditions: [] } as never);
        define.id = "a111111111111111";
        const cube1 = entryNode("cube") as CustomFeatureNode;
        cube1.id = "b222222222222222";
        const cube2 = entryNode("cube") as CustomFeatureNode;
        cube2.id = "b333333333333333";
        const qcb = entryNode("qCreatedBy");
        qcb.id = "c444444444444444";
        setLit(qcb, "entityType", "EntityType.BODY");
        const join = utility("bnJoinGeometry");
        join.id = "d555555555555555";
        const end = new OutputFeatureNode();
        end.id = "e666666666666666";

        for (const n of [define, cube1, cube2, qcb, join, end]) {
            (n as unknown as { position: [number, number] }).position = [0, 0];
            await editor.addNode(n);
        }
        await connect(editor, define, "context", cube1, "context");
        await connect(editor, define, "id", cube1, "id");
        await connect(editor, cube1, "context", cube2, "context");
        await connect(editor, cube1, "id", cube2, "id");
        await connect(editor, cube1, "id", qcb, "featureId");
        await connect(editor, cube2, "context", join, "context");
        await connect(editor, cube2, "id", join, "id");
        await connect(editor, qcb, "return", join, "tools");
        await connect(editor, join, "context", end, "context");

        const studio = await generateFeatureStudioSource(editor, engine, { autoIds: true });
        const src = Array.isArray(studio) ? studio.join("\n") : String(studio);
        console.log("BNJOINONLY", src.slice(src.indexOf("opBoolean(context"), src.indexOf("opBoolean(context") + 300));
        const graph = serializeGraph(editor);
        writeFileSync("qa/fixtures/bndel-graph.json", JSON.stringify(graph, null, 2));
        console.log("BNJOINONLY nodes", (graph as { nodes?: unknown[] }).nodes?.length, "conns", (graph as { connections?: unknown[] }).connections?.length);
    });

});
