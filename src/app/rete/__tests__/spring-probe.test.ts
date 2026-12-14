/**
 * Spring probe (corpus #4): disc + helix v1 guess —
 * axisType SURFACE (spec default), axis = qCreatedBy(disc, FACE).
 * Live-prodbed 2026-12-14; see checkpoint for verdicts. Kept as the
 * unitless-quantity emission regression (helix revolutions).
 */
import { describe, expect, it } from "vitest";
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
    const e = defaultCatalog.entries.find((x) => x.name === name);
    if (!e) throw new Error(`no catalog entry ${name}`);
    return createNodeFromCatalogEntry(e, cachedSpecResolver) as OnshapeNode;
}
function setLit(node: OnshapeNode, key: string, value: string): void {
    (node as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral(key, value);
}

describe("spring probe v1", () => {
    it("disc + helix(SURFACE, qCreatedBy FACE)", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "Spring" }, preconditions: [] } as never);
        define.id = "a111111111111111";
        const plane = utility("plane"); plane.id = "a222222222222222";
        const origin = entryNode("vector"); origin.id = "a333333333333333";
        setLit(origin, "x", "0 * millimeter"); setLit(origin, "y", "0 * millimeter"); setLit(origin, "z", "0 * millimeter");
        const normal = entryNode("vector"); normal.id = "a444444444444444";
        setLit(normal, "x", "0 * millimeter"); setLit(normal, "y", "0 * millimeter"); setLit(normal, "z", "1 * millimeter");
        const newSketch = utility("bnNewSketch"); newSketch.id = "b555555555555555";
        const circle = utility("bnSkCircle"); circle.id = "c666666666666666";
        setLit(circle, "circleId", '"disc"'); setLit(circle, "centerX", "0 * millimeter"); setLit(circle, "centerY", "0 * millimeter"); setLit(circle, "radius", "15 * millimeter");
        const solve = utility("bnSkSolve"); solve.id = "d777777777777777";
        const region = utility("bnSketchRegion"); region.id = "d888888888888888";
        const extrude = entryNode("extrude") as CustomFeatureNode; extrude.id = "e999999999999999";
        extrude.updateParameter("depth", { value: 8, units: "millimeter" });

        const qFace = utility("qCreatedBy"); qFace.id = "1717171717171717";
        setLit(qFace, "entityType", "EntityType.FACE");

        const helix = entryNode("helix") as CustomFeatureNode; helix.id = "1212121212121212";
        helix.updateParameter("height", { value: 20, units: "millimeter" });
        helix.updateParameter("helicalPitch", { value: 5, units: "millimeter" });
        helix.updateParameter("startRadius", { value: 15, units: "millimeter" });
        helix.updateParameter("endRadius", { value: 15, units: "millimeter" });

        const end = new OutputFeatureNode(); end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, circle, solve, region, extrude, qFace, helix, end]) {
            await editor.addNode(n);
        }
        await connect(editor, origin, "return", plane, "origin");
        await connect(editor, normal, "return", plane, "normal");
        await connect(editor, define, "context", newSketch, "context");
        await connect(editor, plane, "return", newSketch, "sketchPlane");
        await connect(editor, newSketch, "sketch", circle, "sketch");
        await connect(editor, circle, "return", solve, "sketch");
        await connect(editor, solve, "return", region, "sketch");
        await connect(editor, newSketch, "id", region, "featureId");
        await connect(editor, newSketch, "context", extrude, "context");
        await connect(editor, region, "return", extrude, "entities");
        await connect(editor, extrude, "id", qFace, "featureId");
        await connect(editor, extrude, "context", helix, "context");
        await connect(editor, qFace, "return", helix, "axis");
        await connect(editor, helix, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("helix(context");
        // Unitless quantities emit bare numbers (never `4 * ,`).
        expect(source).not.toMatch(/\d \* ,/);
        expect(source).toContain('"revolutions": 4,');
        expect(serializeGraph(editor).nodes?.length).toBeGreaterThan(0);
    });
});
