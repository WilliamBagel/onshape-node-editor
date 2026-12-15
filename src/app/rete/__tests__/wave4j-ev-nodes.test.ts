import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4j: collision/deviation/mesh ev* reads (evaluate.fs shapes).
describe("Wave 4j collision/deviation ev* nodes", () => {
  it("evCollision/evMaxPathDeviation/evMeshPoints/evPointsDeviation are nodeable and constructible", () => {
    for (const name of ["evCollision", "evMaxPathDeviation", "evMeshPoints", "evPointsDeviation"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
