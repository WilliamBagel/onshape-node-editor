/** TEMP generator: bnrotate fixture (bnRotateElements single-step live proof). */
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

describe("bnrotate generator", () => {
    it("cube -> bnRotateElements(qCreatedBy(BODY)) -> end, writes fixture", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "BnRotateTest" }, preconditions: [] } as never);
        define.id = "a111111111111111";
        const cube = entryNode("cube") as CustomFeatureNode;
        cube.id = "b222222222222222";
        const qcb = entryNode("qCreatedBy");
        qcb.id = "c333333333333333";
        setLit(qcb, "entityType", "EntityType.BODY");
        const rot = utility("bnRotateElements");
        rot.id = "d444444444444444";
        const end = new OutputFeatureNode();
        end.id = "e555555555555555";

        for (const n of [define, cube, qcb, rot, end]) {
            (n as unknown as { position: [number, number] }).position = [0, 0];
            await editor.addNode(n);
        }
        await connect(editor, define, "context", cube, "context");
        await connect(editor, define, "id", cube, "id");
        await connect(editor, cube, "id", qcb, "featureId");
        await connect(editor, cube, "context", rot, "context");
        await connect(editor, cube, "id", rot, "id");
        await connect(editor, qcb, "return", rot, "entities");
        await connect(editor, rot, "context", end, "context");

        const studio = await generateFeatureStudioSource(editor, engine, { autoIds: true });
        const src = Array.isArray(studio) ? studio.join("\n") : String(studio);
        expect(src).toContain("bnRotateElements(context,");
        expect(src).not.toContain("returns nothing");
        const graph = serializeGraph(editor);
        writeFileSync("qa/fixtures/bnrotate-graph.json", JSON.stringify(graph, null, 2));
        console.log("BNROTATE nodes", (graph as { nodes?: unknown[] }).nodes?.length, "conns", (graph as { connections?: unknown[] }).connections?.length, "srclen", src.length);
    });
});
