import { describe, expect, it } from "vitest";
import { deserializeGraph } from "../graph-serializer";

/**
 * #94 F6: deserializeGraph never throws. Malformed group definitions
 * (non-array inputs/outputs/connections/nodes) and a FrameNode.fromJSON
 * failure must come back as { ok:false, error }.
 */
const options = { resolveSpec: () => undefined };

function docWith(groupDefinition: Record<string, unknown>): unknown {
    return {
        schemaVersion: 2,
        nodes: [],
        connections: [],
        groupDefinitions: [{ id: "g-malformed", name: "Bad", nodes: [], connections: [], inputs: [], outputs: [], ...groupDefinition }],
    };
}

describe("deserializeGraph malformed group definitions (#94 F6)", () => {
    it("non-array group inputs returns ok:false naming inputs", () => {
        const result = deserializeGraph(docWith({ inputs: "nope" }), options);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('"inputs" must be an array');
    });

    it("non-array group outputs returns ok:false naming outputs", () => {
        const result = deserializeGraph(docWith({ outputs: { id: "x" } }), options);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('"outputs" must be an array');
    });

    it("non-array group connections returns ok:false naming connections", () => {
        const result = deserializeGraph(docWith({ connections: 42 }), options);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('"connections" must be an array');
    });

    it("non-array group member nodes returns ok:false naming nodes", () => {
        const result = deserializeGraph(docWith({ nodes: "nope" }), options);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('"nodes" must be an array');
    });

    it("a frame whose rebuild throws returns ok:false instead of throwing", () => {
        const doc = {
            schemaVersion: 2,
            nodes: [],
            connections: [],
            // FrameNode.fromJSON reads data.size.width — a missing size throws.
            frames: [{ id: "frame-1", label: "F" }],
        };
        let result: ReturnType<typeof deserializeGraph> | undefined;
        expect(() => { result = deserializeGraph(doc, options); }).not.toThrow();
        expect(result?.ok).toBe(false);
        if (result && !result.ok) expect(result.error).toContain("frame 0");
    });
});
