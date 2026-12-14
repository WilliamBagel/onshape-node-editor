/**
 * Spring / coil (example-graph corpus #4): sketch disc + helix on the
 * cylindrical side face + circular profile sketch swept along the
 * helix edge. Live-proven 2026-12-14 (Parts 2: disc + coil solid).
 *
 * Helix semantics (UI oracle + live probes): axisType SURFACE takes
 * the face in `entities` (BTMIndividualQuery in UI features) and
 * leaves `axis` empty — wiring the face into `axis` instead fails
 * evaluation. Sweep path = qCreatedBy(helixId, EntityType.EDGE).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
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

const FIXTURE_PATH = "qa/fixtures/spring-graph.json";

describe("spring coil (corpus #4)", () => {
    it("disc + helix + profile sweep codegens", async () => {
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
        // profile sketch: small circle at helix start rim point
        const plane2 = utility("plane"); plane2.id = "1919191919191919";
        const origin2 = entryNode("vector"); origin2.id = "1515151515151515";
        setLit(origin2, "x", "15 * millimeter"); setLit(origin2, "y", "0 * millimeter"); setLit(origin2, "z", "0 * millimeter");
        const normal2 = entryNode("vector"); normal2.id = "1616161616161616";
        setLit(normal2, "x", "0 * millimeter"); setLit(normal2, "y", "1 * millimeter"); setLit(normal2, "z", "0 * millimeter");
        const newSketch2 = utility("bnNewSketch"); newSketch2.id = "b666666666666666";
        const circle2 = utility("bnSkCircle"); circle2.id = "c777777777777777";
        setLit(circle2, "circleId", '"profile"'); setLit(circle2, "centerX", "0 * millimeter"); setLit(circle2, "centerY", "0 * millimeter"); setLit(circle2, "radius", "1.5 * millimeter");
        const solve2 = utility("bnSkSolve"); solve2.id = "d999999999999999";
        const region2 = utility("bnSketchRegion"); region2.id = "e000000000000000";
        const qPath = utility("qCreatedBy"); qPath.id = "1818181818181818";
        setLit(qPath, "entityType", "EntityType.EDGE");
        const sweep = entryNode("sweep") as CustomFeatureNode; sweep.id = "1313131313131313";
        helix.updateParameter("height", { value: 20, units: "millimeter" });
        helix.updateParameter("helicalPitch", { value: 5, units: "millimeter" });
        helix.updateParameter("startRadius", { value: 15, units: "millimeter" });
        helix.updateParameter("endRadius", { value: 15, units: "millimeter" });

        const end = new OutputFeatureNode(); end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, circle, solve, region, extrude, qFace, helix, plane2, origin2, normal2, newSketch2, circle2, solve2, region2, qPath, sweep, end]) {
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
        // UI oracle (2026-12-14): selected face lives in `entities`
        // (BTMIndividualQuery), `axis` stays empty in SURFACE mode.
        await connect(editor, qFace, "return", helix, "entities");
        await connect(editor, origin2, "return", plane2, "origin");
        await connect(editor, normal2, "return", plane2, "normal");
        await connect(editor, helix, "context", newSketch2, "context");
        await connect(editor, plane2, "return", newSketch2, "sketchPlane");
        await connect(editor, newSketch2, "sketch", circle2, "sketch");
        await connect(editor, circle2, "return", solve2, "sketch");
        await connect(editor, solve2, "return", region2, "sketch");
        await connect(editor, newSketch2, "id", region2, "featureId");
        await connect(editor, helix, "id", qPath, "featureId");
        await connect(editor, newSketch2, "context", sweep, "context");
        await connect(editor, region2, "return", sweep, "profiles");
        await connect(editor, qPath, "return", sweep, "path");
        await connect(editor, sweep, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("helix(context");
        expect(source).toMatch(/sweep\(context/);
        expect(source).toContain("EntityType.EDGE");
        // Unitless quantities emit bare numbers (never `4 * ,`).
        expect(source).not.toMatch(/\d \* ,/);
        expect(source).toContain('"revolutions": 4,');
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
        expect(source).toMatch(/sweep\(context/);

        const roundTrip = serializeGraph(editor);
        const tuples = (g: ReturnType<typeof serializeGraph>) =>
            (g.connections ?? []).map((c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`).sort();
        expect(tuples(roundTrip)).toEqual(tuples(JSON.parse(text) as ReturnType<typeof serializeGraph>));
    });
});
