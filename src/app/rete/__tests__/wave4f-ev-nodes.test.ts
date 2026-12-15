import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4f (nodelib P1-1 continued): parameter-bearing ev* reads pinned
// from evaluate.fs (evDistance curated to its Query-side form).
describe("Wave 4f parameter-bearing ev* nodes", () => {
  it("evEdgeTangentLine/evDistance/evFaceTangentPlanes are nodeable and constructible", () => {
    for (const name of ["evEdgeTangentLine", "evDistance", "evFaceTangentPlanes"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
