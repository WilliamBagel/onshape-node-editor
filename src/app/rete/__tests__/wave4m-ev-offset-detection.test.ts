/**
 * Wave 4m: evOffsetDetection curated from evaluate.fs precondition
 * (bodies is Query; offsetTolerance undefined-or-length; returns array).
 * evMateConnector/evMateConnectorCoordSystem/evTessellatedLoftMatches are
 * bare @-delegates with @internal markers and no precondition — arg shapes
 * unverifiable, correctly palette-hidden. evSheetMetal* return opaque maps.
 */
import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

describe("Wave 4m evOffsetDetection curated node", () => {
    it("evOffsetDetection is nodeable and constructible with the FS map template", () => {
        const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === "evOffsetDetection");
        expect(nodeable.length, "evOffsetDetection").toBeGreaterThan(0);
        const node = createNodeFromCatalogEntry(nodeable[0]);
        expect(node, "evOffsetDetection").not.toBeNull();
        const fs = (node as unknown as { getFeaturescript: (m: Record<string, string>) => string }).getFeaturescript({
            context: "context",
            bodies: "vBodies",
        });
        expect(fs).toContain('evOffsetDetection(context, {"bodies" :');
        expect(fs).toContain('"offsetTolerance" :');
    });
});
