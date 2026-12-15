import { describe, expect, it } from "vitest";
import { mergeFeatureStudioSources } from "../featurestudioupload";

// Regression tests: generated sources put `{` and `});` at column 0.
const KNOB = `import(path : "std/geometry.fs@1") as geometry;

export const knob = defineFeature(function(context is Context, id is Id, definition is map)
{
    extrude(context, id + "e1", {});
});
`;
const GOLF = `import(path : "std/geometry.fs@1") as geometry;
inlinestd::import(path : "mock.fs") as mock;

export function bnHelper(context is Context, x is number)
{
    return x + 1;
}

export const golfball = defineFeature(function(context is Context, id is Id, definition is map)
{
    extrude(context, id + "e2", {});
});
`;

describe("fsmerge column-0 brace segmentation (regression)", () => {
  it("disjoint merge: imports deduped (incoming first), features alphabetical, helper kept", () => {
    const m = mergeFeatureStudioSources(KNOB, GOLF);
    expect(m).not.toBeNull();
    const s = m as string;
    expect(s.indexOf("golfball")).toBeLessThan(s.indexOf("knob"));
    expect(s.match(/std\/geometry\.fs@1/g)).toHaveLength(1);
    expect(s).toContain("bnHelper");
    expect(s.indexOf("import")).toBeLessThan(s.indexOf("bnHelper"));
  });

  it("leading comment segment from existing is preserved exactly once", () => {
    const existing = "// hand-written note\n\n" + KNOB;
    const m = mergeFeatureStudioSources(existing, GOLF) as string;
    expect(m.match(/hand-written note/g)).toHaveLength(1);
  });

  it("unbalanced braces -> null; no defineFeature in incoming -> null; empty existing -> incoming", () => {
    expect(mergeFeatureStudioSources(KNOB.replace("});", "});},"), GOLF)).toBeNull();
    expect(mergeFeatureStudioSources(KNOB, "import(path : \"x.fs\") as x;\n")).toBeNull();
    expect(mergeFeatureStudioSources("", GOLF)).toBe(GOLF);
  });

  it("idempotent on merged output", () => {
    const m1 = mergeFeatureStudioSources(KNOB, GOLF) as string;
    expect(mergeFeatureStudioSources(m1, GOLF)).toBe(m1);
  });

  it("existing studio without any defineFeature -> null (legacy overwrite)", () => {
    expect(mergeFeatureStudioSources("FeatureScript 2770;\n\noldBody();\n", GOLF)).toBeNull();
  });

  it("same-name replacement keeps other feature and new body", () => {
    const knob2 = KNOB.replace('"e1"', '"e99"');
    const m = mergeFeatureStudioSources(KNOB + "\n" + GOLF, knob2) as string;
    expect(m).toContain('"e99"');
    expect(m).not.toContain('"e1"');
    expect(m).toContain("golfball");
    expect(m.match(/export const knob/g)).toHaveLength(1);
  });
});
