/**
 * Fix A (bold-defparams): the define-feature precondition identifier map
 * must stay in sync after add/remove/rename. Before the fix the map was
 * built once at construction, so after editing parameters `data()` returned
 * the OLD `definition.*` keys (e.g. `definition.myparameter`) and omitted
 * the new one (`definition.length`), failing the build with a rete
 * "doesn't return all of required properties" error.
 *
 * Mirrors the editor.ts defaults: `my parameter` (string) and
 * `do the thing` (boolean), then removes both and adds `length` (Quantity)
 * through the public mutation APIs.
 */
import { describe, expect, it } from "vitest";

import { DefineFeatureNode } from "../nodes/definefeaturenode";

function editorDefaultNode(): DefineFeatureNode {
  return new DefineFeatureNode({
    annotation: { type: "Feature Type Name", value: "My New Feature" },
    preconditions: [
      {
        annotation: { type: "Property Function Name", value: "my parameter" },
        btType: "BTParameterSpecString-175",
      },
      {
        annotation: { type: "Property Function Name", value: "do the thing" },
        btType: "BTParameterSpecBoolean-170",
      },
    ],
  });
}

describe("DefineFeatureNode precondition map stays in sync after edits (Fix A)", () => {
  it("after remove both defaults + add length(Quantity): outputs, symbols, data() and FeatureScript all use definition.length only", async () => {
    const node = editorDefaultNode();
    expect(Object.keys(node.outputs).sort()).toEqual([
      "context",
      "definition.dothething",
      "definition.myparameter",
      "id",
    ]);

    expect(node.removeParameter("definition.myparameter")).toBe(true);
    expect(node.removeParameter("definition.dothething")).toBe(true);
    const addedKey = node.addParameter("length", "numberValueWithUnits");
    expect(addedKey).toBe("definition.length");

    // Output sockets.
    expect(Object.keys(node.outputs).sort()).toEqual(["context", "definition.length", "id"]);
    expect(Object.keys(node.outputs)).not.toContain("definition.myparameter");
    expect(Object.keys(node.outputs)).not.toContain("definition.dothething");

    // Panel state agrees.
    const state = node.getDefineFeatureState();
    expect(state.parameters.map((p) => p.socketKey)).toEqual(["definition.length"]);
    expect(state.parameters[0].name).toBe("length");
    expect(state.parameters[0].valueType).toBe("numberValueWithUnits");

    // Variable symbols (what OnshapeNode.data() filters outputs by).
    expect(node.getVariableSymbols()).toEqual(["context", "id", "definition.length"]);

    // data() returns the new key and NOT the stale ones.
    const data = await node.data({});
    expect(Object.keys(data).sort()).toEqual(["context", "definition.length", "id"]);
    expect(data["definition.length"]).toEqual({ id: node.id, name: "definition.length" });
    expect(data).not.toHaveProperty("definition.myparameter");
    expect(data).not.toHaveProperty("definition.dothething");

    // Generated FeatureScript declares definition.length, not the stale keys.
    const fs = node.getFeaturescript({});
    expect(fs).toContain("isLength(definition.length,");
    expect(fs).not.toContain("definition.myparameter");
    expect(fs).not.toContain("definition.dothething");

    // getFeatureScriptInfo goes through the same path.
    const info = node.getFeatureScriptInfo({});
    expect(info.line).toContain("isLength(definition.length,");
  });

  it("rename length -> width updates the generated precondition identifier everywhere", async () => {
    const node = editorDefaultNode();
    node.removeParameter("definition.myparameter");
    node.removeParameter("definition.dothething");
    node.addParameter("length", "numberValueWithUnits");

    expect(node.updateParameter("definition.length", { name: "width" })).toBe(true);

    expect(Object.keys(node.outputs).sort()).toEqual(["context", "definition.width", "id"]);
    expect(node.getVariableSymbols()).toEqual(["context", "id", "definition.width"]);
    expect(node.getDefineFeatureState().parameters.map((p) => p.socketKey)).toEqual(["definition.width"]);

    const data = await node.data({});
    expect(data["definition.width"]).toEqual({ id: node.id, name: "definition.width" });
    expect(data).not.toHaveProperty("definition.length");

    const fs = node.getFeaturescript({});
    expect(fs).toContain("isLength(definition.width,");
    expect(fs).not.toContain("isLength(definition.length,");
  });

  it("duplicate parameter names get deduped _2 keys that agree across outputs/symbols/state/FeatureScript", () => {
    const node = new DefineFeatureNode({
      annotation: { type: "Feature Type Name", value: "Dup Feature" },
      preconditions: [],
    });
    expect(node.addParameter("length", "numberValueWithUnits")).toBe("definition.length");
    expect(node.addParameter("length", "numberValueWithUnits")).toBe("definition.length_2");

    expect(Object.keys(node.outputs).sort()).toEqual(["context", "definition.length", "definition.length_2", "id"]);
    expect(node.getVariableSymbols()).toEqual(["context", "id", "definition.length", "definition.length_2"]);
    expect(node.getDefineFeatureState().parameters.map((p) => p.socketKey)).toEqual([
      "definition.length",
      "definition.length_2",
    ]);
    const fs = node.getFeaturescript({});
    expect(fs).toContain("isLength(definition.length,");
    expect(fs).toContain("isLength(definition.length_2,");
  });
});
