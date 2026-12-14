/**
 * Knob disc (example-graph corpus #2 interim): a circular sketch profile
 * solved and extruded into a disc blank. This is the round blank the
 * knob/gear corpus item needs, now buildable via Wave 3b sketch v1
 * (bnSkCircle) instead of a cylinder primitive. Teeth/bore remain
 * further slices; whether a lone circle forms an extrudable region is
 * a live-probe question (see plan Wave 3b spike).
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

describe("knob disc (corpus #2 interim)", () => {
    it("circle profile extrudes to a disc", async () => {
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

        const end = new OutputFeatureNode();
        end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, circle, solve, region, extrude, end]) {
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
        await connect(editor, extrude, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;

        expect(source).toMatch(/var sketch_b555555555555555 = newSketchOnPlane\(context,/);
        expect(source).toContain('bnSkCircle(sketch_b555555555555555, "disc", 0 * millimeter, 0 * millimeter, 15 * millimeter)');
        expect(source).toContain("bnSkSolve(");
        expect(source).toMatch(/bnSketchRegion\(v\d+, id \+ "n_b555555555555555"\)/);
        expect(source).toContain('"depth": 8 * millimeter');
        // std extrude boolean prep requires booleanScope+defaultScope
        // keys even for NEW operations (visibility hides them in the
        // UI; omitting them fails evaluation — live-proven 2026-12-14).
        expect(source).toContain('"booleanScope": qUnion([])');
        expect(source).toContain('"defaultScope": false');
        // Emit-all (UI parity): hidden-by-visibility parameters are
        // still emitted — std builders read the full parameter map.
        expect(source).toContain('"surfaceOperationType": NewSurfaceOperationType.NEW');
        expect(source).toContain('"thickness1": 0 * meter');
        // skSolve is void in std call sites: bnSkSolve must call it as
        // a statement and return the sketch, never its result.
        expect(source).toContain("skSolve(sketch);");
        expect(source).not.toContain("return skSolve(sketch);");
        expect(source.match(/function bnSkCircle/g)).toHaveLength(1);
        expect(source).toContain('"center" : vector(centerX, centerY), "radius" : radius');
    });
});
