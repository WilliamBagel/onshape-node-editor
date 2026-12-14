/**
 * Hole (example-graph corpus #5): sketch disc + point sketch on the
 * top face + hole(locations = qCreatedBy(pointSketch, VERTEX), scope =
 * qCreatedBy(discExtrude, BODY)), definition mirrored from a native
 * Onshape UI hole (M5x0.80 tapped, METRIC/ISO; oracle dump in
 * hole-oracle-params.json). Live-proven 2026-12-14 (HoleTest OK).
 *
 * Root causes found live (both required): (1) codegen emitted the
 * deduped normal-vector binding after its first use (fixed in
 * expressioncodegen alias resolution, regression test there + here);
 * (2) FACE scope makes std opHole throw INVALID_INPUT — scope must
 * be the solid BODY.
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
import { generateDebugEvaluation, generateFeatureStudioSource } from "../graph-codegen";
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


describe("hole (corpus #5)", () => {
    it("disc + point + hole codegens", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "HoleTest" }, preconditions: [] } as never);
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

        // point sketch on the disc top face (z = 8mm)
        const plane2 = utility("plane"); plane2.id = "1919191919191919";
        const origin2 = entryNode("vector"); origin2.id = "1515151515151515";
        setLit(origin2, "x", "0 * millimeter"); setLit(origin2, "y", "0 * millimeter"); setLit(origin2, "z", "8 * millimeter");
        const normal2 = entryNode("vector"); normal2.id = "1616161616161616";
        setLit(normal2, "x", "0 * millimeter"); setLit(normal2, "y", "0 * millimeter"); setLit(normal2, "z", "1 * millimeter");
        const newSketch2 = utility("bnNewSketch"); newSketch2.id = "b666666666666666";
        const point = utility("bnSkPoint"); point.id = "c777777777777777";
        setLit(point, "pointId", '"hole1"'); setLit(point, "x", "8 * millimeter"); setLit(point, "y", "0 * millimeter");
        const solve2 = utility("bnSkSolve"); solve2.id = "d999999999999999";
        const region2 = utility("bnSketchRegion"); region2.id = "c999999999999999";
        const del = utility("bnDeleteGeometry"); del.id = "e555555555555555";

        const qLoc = utility("qCreatedBy"); qLoc.id = "1818181818181818";
        setLit(qLoc, "entityType", "EntityType.VERTEX");
        const qScope = utility("qCreatedBy"); qScope.id = "1717171717171717";
        setLit(qScope, "entityType", "EntityType.BODY");

        const hole = entryNode("hole") as CustomFeatureNode; hole.id = "1212121212121212";
        hole.updateParameter("featureName", "");
        // V14: mirror EVERY UI-oracle hole parameter (dumped live from the
        // committed native hole's BTM) except queries — discriminator for
        // params-vs-queries as the eval-ERROR cause.
        {
            const raw = JSON.parse(readFileSync("src/app/rete/__tests__/hole-oracle-params.json", "utf8")) as Record<string, { type: string; value?: unknown; expression?: string; items?: Array<{ key: string; value: string }> }>;
            const unitMap: Record<string, string> = { m: "meter", mm: "millimeter", deg: "degree", degree: "degree" };
            for (const [pid, prm] of Object.entries(raw)) {
                if (prm.type === "BTMParameterQueryList") continue;
                try {
                    if (prm.type === "BTMParameterEnum" || prm.type === "BTMParameterBoolean" || prm.type === "BTMParameterString") {
                        hole.updateParameter(pid, prm.value as never);
                    } else if (prm.type === "BTMParameterLookupTablePath") {
                        const obj: Record<string, string> = {};
                        for (const kv of prm.value as Array<{ key: string; value: string }>) obj[kv.key] = kv.value;
                        hole.updateParameter(pid, obj);
                    } else if (prm.type === "BTMParameterQuantity") {
                        const e = (prm.expression ?? "").trim();
                        const m = /^(-?[0-9]*\.?[0-9]+)\s*([a-zA-Z*]+)?$/.exec(e);
                        if (m) {
                            const num = Number(m[1]);
                            const u = m[2] ? unitMap[m[2]] : undefined;
                            if (!m[2]) hole.updateParameter(pid, { value: num, units: "" });
                            else if (u) hole.updateParameter(pid, { value: num, units: u });
                        }
                    }
                } catch { /* keep spec default */ }
            }
        }

        const end = new OutputFeatureNode(); end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, circle, solve, region, extrude, plane2, origin2, normal2, newSketch2, point, solve2, region2, del, qLoc, qScope, hole, end]) {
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
        await connect(editor, extrude, "context", newSketch2, "context");
        await connect(editor, region, "return", extrude, "entities");
        await connect(editor, origin2, "return", plane2, "origin");
        await connect(editor, normal2, "return", plane2, "normal");
        await connect(editor, plane2, "return", newSketch2, "sketchPlane");
        await connect(editor, newSketch2, "sketch", point, "sketch");
        await connect(editor, point, "return", solve2, "sketch");
        await connect(editor, solve2, "return", region2, "sketch");
        await connect(editor, newSketch2, "id", region2, "featureId");
        await connect(editor, newSketch2, "id", qLoc, "featureId");
        await connect(editor, extrude, "id", qScope, "featureId");
        await connect(editor, newSketch2, "context", hole, "context");
        await connect(editor, region2, "return", hole, "initEntities");
        await connect(editor, qLoc, "return", hole, "locations");
        await connect(editor, qScope, "return", hole, "scope");
        await connect(editor, hole, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("hole(context");
        // LookupTablePath values are constructed via lookupTablePath(map)
        // (std hole precondition: definition.ansiHoleTableEx is LookupTablePath).
        expect(source).toContain('lookupTablePath({"size": "1/4 (0.25)", "holeType": "Drilled"})');
        expect(source).toContain('"isoHoleTableEx": lookupTablePath({"fit": "Close", "holeType": "Tapped", "pitch": "0.80 mm (Coarse)", "size": "M5", "type": "Straight tap"})');
        // Scope is the disc solid BODY (FACE scope -> @opHole INVALID_INPUT).
        expect(source).toContain("EntityType.BODY");
        // Regression: the shared normal-vector binding (identical disc /
        // plane2 normals, deduped) must be DEFINED before its first use
        // in the disc plane — emitting it before the later subtree's
        // consumer produced use-before-def and a broken disc sketch.
        const defIdx = source.indexOf("var v1 = vector(0 * millimeter, 0 * millimeter, 1 * millimeter);");
        const useIdx = source.indexOf("plane(v5, v1)");
        expect(defIdx).toBeGreaterThan(-1);
        expect(useIdx).toBeGreaterThan(-1);
        expect(defIdx).toBeLessThan(useIdx);
    });

    it("pinned fixture deserializes, builds, and round-trips", async () => {
        const text = readFileSync("qa/fixtures/hole-graph.json", "utf8");
        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("hole(context");
        const defIdx = source.indexOf("var v1 = vector(0 * millimeter, 0 * millimeter, 1 * millimeter);");
        const useIdx = source.indexOf("plane(v5, v1)");
        expect(defIdx).toBeGreaterThan(-1);
        expect(defIdx).toBeLessThan(useIdx);

        // Debug-grid assembled-source evaluation: same body, every var listed.
        const evaluation = await generateDebugEvaluation(editor, engine);
        expect(evaluation.lines.some((l) => l.includes("hole(context"))).toBe(true);
        expect(evaluation.lines[0]).toBe('var id = makeId("debug");');
        expect(evaluation.lines.some((l) => l.startsWith("const bnSkCircle = function("))).toBe(true);
        expect(evaluation.assignments.map((a) => a.variable)).toContain("v1");
        expect(evaluation.assignments.some((a) => a.variable.startsWith("sketch_"))).toBe(true);

        const roundTrip = serializeGraph(editor);
        const tuples = (g: ReturnType<typeof serializeGraph>) =>
            (g.connections ?? []).map((c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`).sort();
        expect(tuples(roundTrip)).toEqual(tuples(JSON.parse(text) as ReturnType<typeof serializeGraph>));
    });
});
