import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4i: raycast / at-edge / periodicity ev* reads (evaluate.fs shapes).
describe("Wave 4i raycast/at-edge ev* nodes", () => {
  it("evRaycast/evFaceTangentPlanesAtEdge/evFaceNormalAtEdge/evFacePeriodicity are nodeable and constructible", () => {
    for (const name of ["evRaycast", "evFaceTangentPlanesAtEdge", "evFaceNormalAtEdge", "evFacePeriodicity"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
