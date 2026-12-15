import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

describe("Wave 4c curated query nodes (nodelib P1-3)", () => {
  it("curated query functions are nodeable and constructible", () => {
    for (const name of ["qIntersection", "qHasAttributeWithValue", "qPatternInstances", "qSplitBy", "sketchEntityQuery", "evaluateQuery"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      const node = createNodeFromCatalogEntry(nodeable[0]);
      expect(node, name).not.toBeNull();
    }
  });
});
