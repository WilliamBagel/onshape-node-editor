import { mount } from "@vue/test-utils";
import { ClassicPreset } from "rete";
import { describe, expect, it, vi } from "vitest";
import OnshapeInput from "../../customization/OnshapeInput.vue";
import { OnshapeInput as OnshapeInputModel } from "../../rete/inputoutput/onshapeinput";
import { OnshapeSocket } from "../../rete/onshapesockets";
import type { EnumType } from "../../onshape-utils/featurescripttypes";

/**
 * Owner report (live CDP probe, 2026-12-12): qCreatedBy's input rows
 * rendered BLANK in the editor — ports existed with labels
 * (`featureId`/`entityType`) but no text showed. Root cause: plain
 * ClassicPreset.Input instances (catalog FunctionNodes, array/math/
 * utility-statement nodes) have `showLabel=undefined` and
 * `showControl=true` with no control attached, and the row template only
 * rendered the label under `showLabel || !showControl` — so every such
 * port was an unnamed row. Inputs WITH a control and explicit
 * showLabel=false must still hide their label.
 */

function mountInput(input: unknown) {
    return mount(OnshapeInput, {
        props: {
            inputKey: "featureId",
            input,
            nodeId: "test-node",
            emit: vi.fn(),
        } as never,
        global: {
            stubs: {
                Ref: { template: "<div/>" },
                TranslateLock: { template: "<div><slot /></div>" },
                OnshapeControl: { template: "<div/>" },
            },
        },
    });
}

describe("OnshapeInput row labels", () => {
    it("plain ClassicPreset input (FunctionNode port) shows its label", () => {
        const input = new ClassicPreset.Input(new OnshapeSocket("Id"), "featureId");
        const wrapper = mountInput(input);
        const title = wrapper.find('[data-testid="input-title"]');
        expect(title.exists()).toBe(true);
        expect(title.text()).toBe("featureId");
    });

    it("OnshapeInput with a control shows its label by default", () => {
        const spec: EnumType = {
            type: "Enum",
            enumName: "EntityType",
            value: "EntityType.BODY",
            options: ["EntityType.BODY", "EntityType.EDGE"],
            optionNames: ["EntityType.BODY", "EntityType.EDGE"],
            optionIconUris: [],
        };
        const input = new OnshapeInputModel<EnumType>(
            new OnshapeSocket("Enum"),
            "entityType",
            "Enum",
            spec,
        );
        const wrapper = mountInput(input);
        const title = wrapper.find('[data-testid="input-title"]');
        expect(title.exists()).toBe(true);
        expect(title.text()).toBe("entityType");
    });

    it("control input with showLabel=false still hides its label", () => {
        const spec: EnumType = {
            type: "Enum",
            enumName: "EntityType",
            value: "EntityType.BODY",
            options: ["EntityType.BODY"],
            optionNames: ["EntityType.BODY"],
            optionIconUris: [],
        };
        const input = new OnshapeInputModel<EnumType>(
            new OnshapeSocket("Enum"),
            "entityType",
            "Enum",
            spec,
        );
        input.showLabel = false;
        const wrapper = mountInput(input);
        expect(wrapper.find('[data-testid="input-title"]').exists()).toBe(false);
    });
});
