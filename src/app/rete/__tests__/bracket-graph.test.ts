/**
 * Pinned mounting-bracket example graph (qa/fixtures/bracket-graph.json):
 * base plate (bnSkRectangle + 4 bnSkCircle holes on a captured sketch,
 * extruded), triangular gusset rib (3 bnSkLineSegments on a second sketch,
 * extruded), and a fillet over the base plate's edges (qCreatedBy EDGE ->
 * fillet). Simplification vs a patterned-hole design: the 4 holes are
 * sketch circles inside the plate profile rather than a linearPattern —
 * no existing node expresses patterning sketch geometry, and inventing a
 * node kind for the fixture was out of scope. Loads through the real
 * deserialize path, codegens, and round-trips (testcubechamfer pattern).
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes } from "../types";
import { generateFeatureStudioSource } from "../graph-codegen";
import { applyGraph, deserializeGraphText, serializeGraph } from "../serialization/graph-serializer";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";

const FIXTURE = "qa/fixtures/bracket-graph.json";

function connectionTuples(graph: ReturnType<typeof serializeGraph>): string[] {
    return (graph.connections ?? []).map(
        (c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`,
    ).sort();
}

describe("bracket fixture graph (MountingBracket)", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });
    afterAll(() => { vi.restoreAllMocks(); });

    it("deserializes, codegens the bracket features, and round-trips", async () => {
        const text = readFileSync(FIXTURE, "utf8");
        const expected = JSON.parse(text) as ReturnType<typeof serializeGraph>;

        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        // 26 fixture nodes + 2 shared maths (plateLength/Width - 8mm hole insets, 2026-12-15 parametric pass).
        expect(editor.getNodes()).toHaveLength(28);
        expect(editor.getConnections()).toHaveLength(44);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('"Feature Type Name" : "MountingBracket"');
        // Two captured sketches (base plate + gusset), each solved + regioned.
        expect(source.match(/newSketchOnPlane\(context/g)).toHaveLength(2);
        expect(source.match(/bnSkSolve\(/g)?.length).toBeGreaterThanOrEqual(2);
        expect(source).toContain("function bnSkSolve");
        expect(source).toContain("qSketchRegion(featureId)");
        // Base plate profile: rectangle + 4 hole circles.
        expect(source).toContain("skRectangle(sketch, rectangleId,");
        expect(source.match(/bnSkCircle\(/g)?.length).toBeGreaterThanOrEqual(4);
        expect(source).toContain("skCircle(sketch, circleId,");
        // Gusset triangle.
        expect(source.match(/bnSkLineSegment\(/g)?.length).toBeGreaterThanOrEqual(3);
        expect(source).toContain("skLineSegment(sketch, lineId,");
        // Two extrudes (plate depth = definition.thickness 6mm, gusset 4mm literal).
        expect(source.match(/extrude\(context/g)).toHaveLength(2);
        expect(source).toContain('"depth": definition.thickness');
        expect(source).toContain('"depth": 4 * millimeter');
        // Fillet over the base-extrude edges.
        expect(source).toMatch(/qCreatedBy\(id \+ "n_[0-9a-f]+", EntityType\.EDGE\)/);
        expect(source).toMatch(/fillet\(context/);
        expect(source).toContain('"radius": definition.filletRadius');

        const roundTripped = serializeGraph(editor);
        expect(roundTripped.nodes).toHaveLength(expected.nodes.length);
        expect(connectionTuples(roundTripped)).toEqual(connectionTuples(expected));
    });
});
