/**
 * FeatureScript-compliance review (2026-12-12) Wave 2 — precondition forms:
 * std `"Name"` labels (legacy `"Property Function Name"` migrated at
 * emission), concrete enum types (never `is enum`), `"Default"`
 * annotations, identifier sanitization, and string escaping.
 */
import { describe, expect, it } from "vitest";

import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OnshapeSocket } from "../onshapesockets";

function node(preconditions: ConstructorParameters<typeof DefineFeatureNode>[0]["preconditions"]): DefineFeatureNode {
  return new DefineFeatureNode({
    annotation: { type: "Feature Type Name", value: "My New Feature" },
    preconditions,
  });
}

describe("DefineFeatureNode parameter output sockets are typed", () => {
  // Owner graph 2026-12-12: a String parameter (`t`) wired straight into
  // opTransform's Transform input, because define outputs were created
  // from the parameter NAME (parses as `unknown`, wildcard-compatible).
  function typedNode() {
    return node([
      { annotation: { type: "Name", value: "length" }, btType: "BTParameterSpecQuantity-173" },
      { annotation: { type: "Name", value: "t" }, btType: "BTParameterSpecString-175" },
    ]);
  }

  it("quantity parameter socket carries ValueWithUnits and connects to quantity inputs", () => {
    const n = typedNode();
    const socket = n.outputs["definition.length"].socket as OnshapeSocket;
    expect(socket.valueType.name).toBe("ValueWithUnits");
    expect(socket.isCompatibleWith(new OnshapeSocket("ValueWithUnits"))).toBe(true);
  });

  it("string parameter socket refuses Transform inputs with a readable reason", () => {
    const n = typedNode();
    const socket = n.outputs["definition.t"].socket as OnshapeSocket;
    expect(socket.valueType.name).toBe("string");
    const transform = new OnshapeSocket("Transform");
    expect(socket.isCompatibleWith(transform)).toBe(false);
    expect(socket.incompatibilityReason(transform)).toMatch(/string/);
    expect(socket.incompatibilityReason(transform)).toMatch(/Transform/);
  });
});

describe("DefineFeatureNode precondition compliance forms", () => {
  it("emits the std Name label and migrates legacy Property Function Name", () => {
    const fs = node([
      { annotation: { type: "Property Function Name", value: "entities" }, btType: "BTParameterSpecQuery-174" },
    ]).getFeaturescript({});
    expect(fs).toContain('annotation{"Name": "entities"}');
    expect(fs).not.toContain("Property Function Name");
  });

  it("emits a concrete enum type for Enum parameters with enumName", () => {
    const fs = node([
      { annotation: { type: "Name", value: "method" }, btType: "BTParameterSpecEnum-171", enumName: "ChamferMethod" },
    ]).getFeaturescript({});
    expect(fs).toContain("definition.method is ChamferMethod;");
  });

  it("refuses an Enum parameter without an enum type name instead of emitting `is enum`", () => {
    const n = node([
      { annotation: { type: "Name", value: "method" }, btType: "BTParameterSpecEnum-171" },
    ]);
    expect(() => n.getFeaturescript({})).toThrow(/Enum parameter without an enum type name/);
  });

  it("refuses an unsupported parameter type instead of misdeclaring it string", () => {
    const n = node([
      { annotation: { type: "Name", value: "maybeLength" }, btType: "BTParameterSpecNullableQuantity-715" },
    ]);
    expect(() => n.getFeaturescript({})).toThrow(/unsupported parameter type/);
  });

  it("emits Default annotations for boolean/string/enum defaults", () => {
    const fs = node([
      { annotation: { type: "Name", value: "flag" }, btType: "BTParameterSpecBoolean-170", defaultValue: true },
      { annotation: { type: "Name", value: "label" }, btType: "BTParameterSpecString-175", defaultValue: "hi \"there\"" },
      {
        annotation: { type: "Name", value: "method" },
        btType: "BTParameterSpecEnum-171",
        enumName: "ChamferMethod",
        defaultValue: "FACE_OFFSET",
      },
    ]).getFeaturescript({});
    expect(fs).toContain('annotation{"Default" : true}');
    expect(fs).toContain('annotation{"Default" : "hi \\"there\\""}');
    expect(fs).toContain('annotation{"Default" : ChamferMethod.FACE_OFFSET}');
  });

  it("sanitizes parameter identifiers (my-param, leading digit) and escapes the label", () => {
    const fs = node([
      { annotation: { type: "Name", value: "my-param" }, btType: "BTParameterSpecString-175" },
      { annotation: { type: "Name", value: "3D width" }, btType: "BTParameterSpecQuantity-173" },
    ]).getFeaturescript({});
    expect(fs).toContain("definition.myparam is string;");
    expect(fs).toContain("isLength(definition.f3Dwidth, NONNEGATIVE_LENGTH_BOUNDS);");
  });

  it("escapes quotes in the feature name annotation and sanitizes the export name", () => {
    const n = new DefineFeatureNode({
      annotation: { type: "Feature Type Name", value: 'My "Widget" 3D' },
      preconditions: [],
    });
    n.setTitle('My "Widget" 3D');
    const fs = n.getFeaturescript({});
    expect(fs).toContain('annotation { "Feature Type Name" : "My \\"Widget\\" 3D" }');
    expect(fs).not.toContain("export const 3");
  });
});


describe("DefineFeatureNode.updateParameter enum/default editing", () => {
    it("updateParameter sets enumName + default; emission declares the enum and Default annotation", () => {
        const n = node([
            { annotation: { type: "Name", value: "mode" }, btType: "BTParameterSpecEnum-171" },
        ]);
        const key = undefined;
        const socketKey = n.parameterKeys()[0];
        expect(socketKey.startsWith("definition.")).toBe(true);
        expect(n.getPreconditions()[0].enumName).toBeUndefined();
        expect(n.updateParameter(socketKey, { enumName: "EntityType", defaultValue: "EDGE" })).toBe(true);
        const state = n.getDefineFeatureState();
        expect(state.parameters[0].enumName).toBe("EntityType");
        expect(state.parameters[0].defaultValue).toBe("EDGE");
        const fs = n.getFeaturescript({});
        expect(fs).toContain(`${socketKey} is EntityType;`);
        expect(fs).toContain('annotation{"Default" : EntityType.EDGE}');
        // Clearing with empty strings removes both.
        expect(n.updateParameter(socketKey, { enumName: "", defaultValue: "" })).toBe(true);
        expect(n.getDefineFeatureState().parameters[0].enumName).toBeUndefined();
        expect(n.getDefineFeatureState().parameters[0].defaultValue).toBeUndefined();
        void key;
    });

    it("boolean defaultValue patch stores a real boolean", () => {
        const n = node([
            { annotation: { type: "Name", value: "flag" }, btType: "BTParameterSpecBoolean-170" },
        ]);
        const socketKey = n.parameterKeys()[0];
        expect(n.updateParameter(socketKey, { defaultValue: "true" })).toBe(true);
        expect(n.getPreconditions()[0].defaultValue).toBe(true);
        expect(n.getFeaturescript({})).toContain('annotation{"Default" : true}');
    });
});
