import { afterEach, describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import DebugGrid from "../../components/DebugGrid.vue";

// Wave 3b (ui P1-8): the panel itself is focusable (the open-focus call
// used to no-op), Escape closes from anywhere in the panel, and sortable
// headers are real buttons with aria-sort (rendered once rows exist).

afterEach(() => {
  document.body.innerHTML = "";
});

describe("DebugGrid keyboard surface", () => {
  it("panel has tabindex=-1 and Escape emits close", async () => {
    const wrapper = mount(DebugGrid, {
      props: { open: false, nodes: [], selections: [] },
      attachTo: document.body,
    });
    await wrapper.setProps({ open: true });
    await wrapper.vm.$nextTick();
    const panel = wrapper.find(".debug-grid");
    expect(panel.exists()).toBe(true);
    expect(panel.attributes("tabindex")).toBe("-1");
    panel.element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(wrapper.emitted("close")).toHaveLength(1);
    wrapper.unmount();
  });
});
