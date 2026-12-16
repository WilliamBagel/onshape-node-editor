/**
 * Loop groups L1 (docs/iteration-nodes-plan.md): `loop` settings on group
 * definitions round-trip serialization exactly; malformed loop shapes fail
 * the load without throwing; pre-L1 documents (no `loop` field) are
 * unaffected. L2 (codegen) is separate.
 */
import { describe, expect, it } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { applyGraph, deserializeGraphText, serializeGraph } from "../../serialization/graph-serializer";
import { GroupNode } from "../../nodes/groupinstancenode";
import { Schemes } from "../../types";
import { cachedSpecResolver } from "../../../onshape/feature-spec-cache";

function loadDoc(text: string) {
    return deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
}

function docWithLoop(loop: unknown): string {
    return JSON.stringify({
        schemaVersion: 2,
        nodes: [],
        connections: [],
        nodeOrder: [],
        groupDefinitions: [
            {
                id: "loopdef1",
                name: "LoopBody",
                nodes: [],
                connections: [],
                inputs: [],
                outputs: [],
                ...(loop !== undefined ? { loop } : {}),
            },
        ],
    });
}

describe("loop group schema (L1)", () => {
    it("count bound + carried names round-trip runtime -> serialized -> runtime", async () => {
        const loaded = loadDoc(docWithLoop({ bound: { type: "count" }, carried: ["tools", "count"] }));
        if (!loaded.ok) throw new Error(loaded.error);
        expect(loaded.graph.groupDefinitions).toHaveLength(1);
        expect(loaded.graph.groupDefinitions[0].loop).toEqual({ boundType: "count", carried: ["tools", "count"] });

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, loaded.graph);
        const definition = loaded.graph.groupDefinitions[0];
        await editor.addNode(new GroupNode(definition));

        const serialized = serializeGraph(editor) as unknown as {
            groupDefinitions?: Array<{ loop?: unknown }>;
        };
        expect(serialized.groupDefinitions).toHaveLength(1);
        expect(serialized.groupDefinitions?.[0].loop).toEqual({ bound: { type: "count" }, carried: ["tools", "count"] });

        const reloaded = loadDoc(JSON.stringify(serialized));
        if (!reloaded.ok) throw new Error(reloaded.error);
        expect(reloaded.graph.groupDefinitions[0].loop).toEqual({ boundType: "count", carried: ["tools", "count"] });
    });

    it("array bound round-trips", () => {
        const loaded = loadDoc(docWithLoop({ bound: { type: "array" }, carried: [] }));
        if (!loaded.ok) throw new Error(loaded.error);
        expect(loaded.graph.groupDefinitions[0].loop).toEqual({ boundType: "array", carried: [] });
    });

    it("absent loop field stays an ordinary group (pre-L1 documents)", () => {
        const loaded = loadDoc(docWithLoop(undefined));
        if (!loaded.ok) throw new Error(loaded.error);
        expect(loaded.graph.groupDefinitions[0].loop).toBeUndefined();
    });

    it("malformed loop shapes fail the load without throwing", () => {
        expect(loadDoc(docWithLoop({ bound: { type: "while" }, carried: [] })).ok).toBe(false);
        expect(loadDoc(docWithLoop({ bound: { type: "count" }, carried: [42] })).ok).toBe(false);
        expect(loadDoc(docWithLoop({ bound: { type: "count" }, carried: "tools" })).ok).toBe(false);
        expect(loadDoc(docWithLoop({ carried: [] })).ok).toBe(false);
    });
});
