import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes } from "../types";
import { generateFeatureStudioSource } from "../graph-codegen";
import { applyGraph, deserializeGraphText, serializeGraph } from "../serialization/graph-serializer";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";

/**
 * The owner's cube->qCreatedBy->chamfer graph ("testcubechamfer"), captured
 * live from the editor via DevTools serialization and pinned as a fixture
 * (qa/fixtures/testcubechamfer-graph.json) so this exact graph is verified
 * working on every test run: load through the REAL deserialize path, build
 * through codegen with auto-IDs on, and round-trip serialize. This graph is
 * the one that exposed, in sequence: the bare-`entityType` codegen bug
 * (#102), the stale define-precondition map (definition.length), and the
 * blank plain-input row labels.
 *
 * Chain: define(length: Quantity) -definition.length-> cube.sideLength;
 * cube.id -> qCreatedBy.featureId; qCreatedBy(entityType=EDGE).return ->
 * chamfer.entities; contexts chained define->cube->chamfer->end.
 */

const FIXTURE = "qa/fixtures/testcubechamfer-graph.json";

function connectionTuples(graph: ReturnType<typeof serializeGraph>): string[] {
    return (graph.connections ?? []).map(
        (c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`,
    ).sort();
}

describe("testcubechamfer fixture graph (owner's live graph)", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });
    afterAll(() => { vi.restoreAllMocks(); });

    it("deserializes, builds valid FeatureScript, and round-trips", async () => {
        const text = readFileSync(FIXTURE, "utf8");
        const expected = JSON.parse(text) as ReturnType<typeof serializeGraph>;

        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        expect(editor.getNodes()).toHaveLength(5);
        expect(editor.getConnections()).toHaveLength(6);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        // Quantity parameters declare as `Quantity` in preconditions
        // (ValueWithUnits is a value alias; parameter creation rejects it).
        expect(source).toContain("definition.length is Quantity");
        expect(source).toContain('"sideLength": definition.length');
        expect(source).toContain('qCreatedBy(id + "n_fadd08d22ae8e4dd", EntityType.EDGE)');
        // FeatureScript has no `let` keyword (skill: declarations are `var`);
        // a `let` here fails the whole studio build (live-proven 2026-12-12).
        expect(source).toContain('var v0 = qCreatedBy(id + "n_fadd08d22ae8e4dd", EntityType.EDGE);');
        expect(source).not.toMatch(/\blet\s+v\d+\s*=/);
        expect(source).toContain("chamfer(context,");
        expect(source).not.toContain(", entityType)");
        // Cross-document imports must be full did/wvmid/eid triples: a bare
        // eid does not resolve in the defining document ("Missing tab").
        expect(source).toContain('import(path : "5ab0ba1a353e19a0a1bddc88/f5abca71c823e23dde08eb3e/131be772abef8bcbb2fc6c9e", version : "1c9152a287e931645aadb489");');
        expect(source).toContain('import(path : "5ab0ba1a353e19a0a1bddc88/f5abca71c823e23dde08eb3e/a5d3db4d00b3d181337da883", version : "fecbf32da6e09f3cb8af975f");');
        // The fixture's legacy `milimeter` unit spelling generates the
        // canonical FeatureScript identifier.
        expect(source).toContain("1 * millimeter");
        expect(source).not.toContain("* milimeter");

        const roundTripped = serializeGraph(editor);
        expect(roundTripped.nodes).toHaveLength(expected.nodes.length);
        expect(connectionTuples(roundTripped)).toEqual(connectionTuples(expected));

        const qcb = roundTripped.nodes.find((n) => (n as { functionName?: string }).functionName === "qCreatedBy") as
            | { literals?: Record<string, string> }
            | undefined;
        expect(qcb?.literals?.["entityType"]).toBe("EntityType.EDGE");
    });
});
