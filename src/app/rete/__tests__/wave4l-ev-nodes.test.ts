import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4l: tolerance ev* reads. Arg shape ({"entities": query}) verified
// live via the featurescript eval endpoint 2026-12-15 (EDGE query returns
// {entity, tolerance} / {query: tolerance} maps; BODY is rejected).
describe("Wave 4l tolerance ev* nodes", () => {
  it("evTolerances/evMaxTolerance are nodeable and constructible", () => {
    for (const name of ["evTolerances", "evMaxTolerance"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
