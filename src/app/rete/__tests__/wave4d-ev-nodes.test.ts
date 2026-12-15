import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4d (nodelib P1-1 subset): curated ev* read nodes pin their std
// (context, arg-map) shapes from evaluate.fs preconditions.
describe("Wave 4d curated ev* nodes", () => {
  it("evArea/evLength/evVolume/evApproximateCentroid/evApproximateMassProperties/evBox3d are nodeable and constructible", () => {
    for (const name of ["evArea", "evLength", "evVolume", "evApproximateCentroid", "evApproximateMassProperties", "evBox3d"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
