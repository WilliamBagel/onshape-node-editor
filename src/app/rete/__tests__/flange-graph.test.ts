/**
 * Pipe flange (example-graph corpus #5): disc blank from a circular
 * sketch profile, then ONE holes sketch (centre bore + six bolt-hole
 * circles on a bolt circle) extruded REMOVE through the disc. Both
 * profiles are Wave 3b sketches — no cylinder primitive needed.
 * Live region semantics pending the Brave probe.
 */
import { readFileSync } from "node:fs";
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
import { applyGraph, connectGraphNodes, deserializeGraphText, serializeGraph } from "../serialization/graph-serializer";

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

/** Bore r6 at centre + six bolt holes r2 on the r12 bolt circle. */
const HOLES: Array<{ id: string; x: number; y: number; r: number }> = [
    { id: "bore", x: 0, y: 0, r: 6 },
    ...Array.from({ length: 6 }, (_, i) => {
        const a = (i * Math.PI) / 3;
        return {
            id: `bolt${i + 1}`,
            x: Number((12 * Math.cos(a)).toFixed(3)),
            y: Number((12 * Math.sin(a)).toFixed(3)),
            r: 2,
        };
    }),
];

const FIXTURE_PATH = "qa/fixtures/flange-graph.json";

describe("pipe flange (corpus #5)", () => {
    it("disc minus bore+bolt circle codegens", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "Flange" }, preconditions: [] } as never);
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
        const discCircle = utility("bnSkCircle");
        discCircle.id = "c666666666666666";
        setLit(discCircle, "circleId", '"disc"');
        setLit(discCircle, "centerX", "0 * millimeter"); setLit(discCircle, "centerY", "0 * millimeter");
        setLit(discCircle, "radius", "20 * millimeter");
        const solve = utility("bnSkSolve");
        solve.id = "d777777777777777";
        const region = utility("bnSketchRegion");
        region.id = "d888888888888888";
        const disc = entryNode("extrude") as CustomFeatureNode;
        disc.id = "e999999999999999";
        disc.updateParameter("depth", { value: 6, units: "millimeter" });

        const newSketch2 = utility("bnNewSketch");
        newSketch2.id = "b666666666666666";
        const holeCircles = HOLES.map((h, i) => {
            const c = utility("bnSkCircle");
            c.id = `c${i}77777777777777`;
            setLit(c, "circleId", `"${h.id}"`);
            setLit(c, "centerX", `${h.x} * millimeter`); setLit(c, "centerY", `${h.y} * millimeter`);
            setLit(c, "radius", `${h.r} * millimeter`);
            return c;
        });
        const solve2 = utility("bnSkSolve");
        solve2.id = "d999999999999999";
        const region2 = utility("bnSketchRegion");
        region2.id = "d000000000000001";
        const holes = entryNode("extrude") as CustomFeatureNode;
        holes.id = "e111111111111111";
        holes.updateParameter("depth", { value: 6, units: "millimeter" });
        holes.updateParameter("operationType", "REMOVE");

        const end = new OutputFeatureNode();
        end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, discCircle, solve, region, disc, newSketch2, ...holeCircles, solve2, region2, holes, end]) {
            await editor.addNode(n);
        }

        await connect(editor, origin, "return", plane, "origin");
        await connect(editor, normal, "return", plane, "normal");
        await connect(editor, define, "context", newSketch, "context");
        await connect(editor, plane, "return", newSketch, "sketchPlane");
        await connect(editor, newSketch, "sketch", discCircle, "sketch");
        await connect(editor, discCircle, "return", solve, "sketch");
        await connect(editor, solve, "return", region, "sketch");
        await connect(editor, newSketch, "id", region, "featureId");
        await connect(editor, newSketch, "context", disc, "context");
        await connect(editor, region, "return", disc, "entities");

        await connect(editor, disc, "context", newSketch2, "context");
        await connect(editor, plane, "return", newSketch2, "sketchPlane");
        let prev: OnshapeNode = newSketch2;
        let prevKey = "sketch";
        for (const c of holeCircles) {
            await connect(editor, prev, prevKey, c, "sketch");
            prev = c;
            prevKey = "return";
        }
        await connect(editor, prev, "return", solve2, "sketch");
        await connect(editor, solve2, "return", region2, "sketch");
        await connect(editor, newSketch2, "id", region2, "featureId");
        await connect(editor, newSketch2, "context", holes, "context");
        await connect(editor, region2, "return", holes, "entities");
        await connect(editor, holes, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;

        expect(source).toContain('bnSkCircle(sketch_b555555555555555, "disc", 0 * millimeter, 0 * millimeter, 20 * millimeter)');
        expect(source).toContain('bnSkCircle(sketch_b666666666666666, "bore", 0 * millimeter, 0 * millimeter, 6 * millimeter)');
        expect(source).toContain('"bolt1", 12 * millimeter, 0 * millimeter, 2 * millimeter');
        expect(source.match(/bnSkCircle\(v\d+,|bnSkCircle\(sketch_/g)).toHaveLength(HOLES.length + 1);
        expect(source).toContain('"operationType": NewBodyOperationType.REMOVE');
        expect(source.match(/newSketchOnPlane\(context/g)).toHaveLength(2);
        expect(source.match(/extrude\(context/g)).toHaveLength(2);
    });

    it("pinned fixture deserializes, builds, and round-trips", async () => {
        const text = readFileSync(FIXTURE_PATH, "utf8");
        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("NewBodyOperationType.REMOVE");

        const roundTrip = serializeGraph(editor);
        const tuples = (g: ReturnType<typeof serializeGraph>) =>
            (g.connections ?? []).map((c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`).sort();
        expect(tuples(roundTrip)).toEqual(tuples(JSON.parse(text) as ReturnType<typeof serializeGraph>));
    });
});
