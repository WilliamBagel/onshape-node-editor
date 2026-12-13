import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../../onshape/feature-spec-cache";
import { createNodeFromCatalogEntry, nodeableEntries } from "../../catalog-node-factory";
import { CustomFeatureNode } from "../../nodes/customfeaturenode";

describe("pattern features are palette-placeable (usability plan #13)", () => {
    it.each(["linearPattern", "circularPattern", "curvePattern", "mirror"])(
        "%s is nodeable, in nodeableEntries, and factory-creates a CustomFeatureNode",
        (name) => {
            const entry = defaultCatalog.entries.find((e) => e.name === name);
            expect(entry, name).toBeDefined();
            expect(entry!.nodeable).toBe(true);
            expect(nodeableEntries(defaultCatalog.entries).some((e) => e.name === name)).toBe(true);
            const node = createNodeFromCatalogEntry(entry!, cachedSpecResolver);
            expect(node).toBeInstanceOf(CustomFeatureNode);
            expect((node as CustomFeatureNode).outputs["context"]).toBeDefined();
        },
    );
});
