/**
 * Engine-cache collision on graph load (live 2026-12-15): the
 * DataflowEngine caches node outputs by id. Fixtures reuse sequential
 * ids across graphs — dice's CustomFeature and spring's plane() node
 * are BOTH id "1919191919191919" with different output shapes
 * ({context,id} vs {return}). Loading dice (build populates the cache),
 * swapping to spring WITHOUT a cache reset served the stale dice
 * output for spring's plane and failed validation; a fresh panel
 * worked. Production loadGraph now calls engine.reset() after the
 * swap; this test pins that contract with the real fixtures.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import type { Schemes } from "../types";
import { applyGraph, deserializeGraphText } from "../serialization/graph-serializer";
import { generateFeatureStudioSource } from "../graph-codegen";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";

async function swapIn(editor: NodeEditor<Schemes>, fixturePath: string): Promise<void> {
    const text = readFileSync(fixturePath, "utf8");
    const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
    if (!result.ok) throw new Error("deserialize failed");
    for (const connection of [...editor.getConnections()]) {
        await editor.removeConnection(connection.id);
    }
    for (const node of [...editor.getNodes()]) {
        await editor.removeNode(node.id);
    }
    await applyGraph(editor, result.graph);
}

describe("engine cache reset across graph loads", () => {
    it("dice (id collision) -> spring builds after reset", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        await swapIn(editor, "qa/fixtures/dice-graph.json");
        engine.reset();
        const diceSource = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(diceSource.length).toBeGreaterThan(0);

        await swapIn(editor, "qa/fixtures/spring-graph.json");
        engine.reset();
        const springSource = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(springSource).toContain("helix(context");
        expect(springSource).toContain("newSketchOnPlane(context");
    });
});
