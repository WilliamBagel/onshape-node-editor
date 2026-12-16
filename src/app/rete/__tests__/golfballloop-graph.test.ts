/**
 * GolfballLoop fixture (iteration plan L3): 12 dimple cutters produced by
 * ONE count-loop group (carried `targets` (boolean targets updated each iteration)) instead of an
 * unrolled chain. Pins the loop emission shape end-to-end (definition
 * round-trip, helper-function for-loop, carried assignment, instance call
 * with the count bound) so L2 regressions cannot silently return. Live
 * kernel proof (repeated member ids per iteration) is driven via the CDP
 * corpus, not here.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes } from "../types";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";
import { applyGraph, deserializeGraphText, serializeGraph } from "../serialization/graph-serializer";

describe("golfballloop fixture graph (loop group, L3)", () => {
    it("deserializes with loop settings, emits the loop, and round-trips", async () => {
        const text = readFileSync("qa/fixtures/golfballloop-graph.json", "utf8");
        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);
        const expected = JSON.parse(text) as {
            nodes: unknown[];
            connections: unknown[];
            groupDefinitions: Array<{ loop?: unknown }>;
        };
        expect(result.graph.groupDefinitions).toHaveLength(1);
        expect(result.graph.groupDefinitions[0].loop).toEqual({ boundType: "count", carried: ["targets"] });
        expect(expected.groupDefinitions[0].loop).toEqual({ bound: { type: "count" }, carried: ["targets"] });

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('"Feature Type Name" : "GolfballLoop"');
        expect(source).toContain("15 * millimeter");
        expect(source).toContain("for (var loopIndex = 0; loopIndex < loopBound; loopIndex += 1) {");
        expect(source).toContain("var carried_targets = targets;");
        expect(source).toMatch(/carried_targets = v\d+;/);
        expect(source).toContain("return carried_targets;");
        expect(source).toContain('"operationType": BooleanOperationType.SUBTRACTION');

        const roundTrip = serializeGraph(editor);
        expect(roundTrip.nodes).toHaveLength(expected.nodes.length);
        expect(roundTrip.connections).toHaveLength(expected.connections.length);
        expect(roundTrip.groupDefinitions?.[0].loop).toEqual({ bound: { type: "count" }, carried: ["targets"] });
    });
});
