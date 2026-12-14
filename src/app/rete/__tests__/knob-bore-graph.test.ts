/**
 * Knob with centre bore (example-graph corpus #2 interim): disc from
 * knob-disc-graph.test.ts plus a second sketch circle extruded REMOVE
 * through the disc. Two capture sketches in one context chain — the
 * interleaving the Wave 3b spike flagged for live verification.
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
import { connectGraphNodes } from "../serialization/graph-serializer";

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

describe("knob with centre bore (corpus #2 interim)", () => {
    it("disc minus centre bore codegens", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "Knob" }, preconditions: [] } as never);
        define.id = "a111111111111111";

        const plane = utility("plane");
        plane.id = "a222222222222222";
        const origin = entryNode("vector");
        origin.id = "a333333333333333";
        setLit(origin, "x", "0 * millimeter"); setLit(origin, "y", "0 * millimeter"); setLit(origin, "z", "0 * millimeter");
        const normal = entryNode("vector");
        normal.id = "a444444444444444";
        setLit(normal, "x", "0 * millimeter"); setLit(normal, "y", "0 * millimeter"); setLit(normal, "z", "1 * millimeter");

        const newSketch = utility("bnNewSketch");
        newSketch.id = "b555555555555555";

        const circle = utility("bnSkCircle");
        circle.id = "c666666666666666";
        setLit(circle, "circleId", '"disc"');
        setLit(circle, "centerX", "0 * millimeter"); setLit(circle, "centerY", "0 * millimeter");
        setLit(circle, "radius", "15 * millimeter");

        const solve = utility("bnSkSolve");
        solve.id = "d777777777777777";
        const region = utility("bnSketchRegion");
        region.id = "d888888888888888";

        const extrude = entryNode("extrude") as CustomFeatureNode;
        extrude.id = "e999999999999999";
        extrude.updateParameter("depth", { value: 8, units: "millimeter" });

        const newSketch2 = utility("bnNewSketch");
        newSketch2.id = "b666666666666666";
        const boreCircle = utility("bnSkCircle");
        boreCircle.id = "c777777777777777";
        setLit(boreCircle, "circleId", '"bore"');
        setLit(boreCircle, "centerX", "0 * millimeter"); setLit(boreCircle, "centerY", "0 * millimeter");
        setLit(boreCircle, "radius", "4 * millimeter");
        const solve2 = utility("bnSkSolve");
        solve2.id = "d999999999999999";
        const region2 = utility("bnSketchRegion");
        region2.id = "d000000000000001";
        const bore = entryNode("extrude") as CustomFeatureNode;
        bore.id = "e111111111111111";
        bore.updateParameter("depth", { value: 8, units: "millimeter" });
        bore.updateParameter("operationType", "REMOVE");

        const end = new OutputFeatureNode();
        end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, circle, solve, region, extrude, newSketch2, boreCircle, solve2, region2, bore, end]) {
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
        await connect(editor, extrude, "context", newSketch2, "context");
        await connect(editor, plane, "return", newSketch2, "sketchPlane");
        await connect(editor, newSketch2, "sketch", boreCircle, "sketch");
        await connect(editor, boreCircle, "return", solve2, "sketch");
        await connect(editor, solve2, "return", region2, "sketch");
        await connect(editor, newSketch2, "id", region2, "featureId");
        await connect(editor, newSketch2, "context", bore, "context");
        await connect(editor, region2, "return", bore, "entities");
        await connect(editor, bore, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;

        expect(source).toMatch(/var sketch_b555555555555555 = newSketchOnPlane\(context,/);
        expect(source).toContain('bnSkCircle(sketch_b555555555555555, "disc", 0 * millimeter, 0 * millimeter, 15 * millimeter)');
        expect(source).toContain("bnSkSolve(");
        expect(source).toMatch(/bnSketchRegion\(v\d+, id \+ "n_b555555555555555"\)/);
        expect(source).toContain('"depth": 8 * millimeter');
        expect(source).toContain('bnSkCircle(sketch_b666666666666666, "bore", 0 * millimeter, 0 * millimeter, 4 * millimeter)');
        expect(source).toContain('"operationType": NewBodyOperationType.REMOVE');
        // Live regression (2026-12-14): an unwired booleanScope emitted
        // qUnion([]) + defaultScope=false, suppressing std scope
        // heuristics and failing evaluation (BOOLEAN_NEED_ONE_SOLID).
        // Both keys must be omitted when the scope is unwired.
        expect(source).not.toContain('"booleanScope"');
        expect(source).not.toContain('"defaultScope"');
        expect(source.match(/newSketchOnPlane\(context/g)).toHaveLength(2);
        expect(source.match(/function bnSkCircle/g)).toHaveLength(1);
        expect(source).toContain('"center" : vector(centerX, centerY), "radius" : radius');
    });
});
