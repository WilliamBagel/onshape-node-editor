/**
 * #14: the toolbar's quiet "Create Group from Selection" affordance emits
 * `createGroup`, which App.vue wires to controls.createGroupFromSelection()
 * (the same path as the F3/Shift+A palette entry and Ctrl+Shift+G).
 * Group config: the "Group inputs and outputs" button appears only while
 * editing a group and emits `toggleGroupConfig`.
 */
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import TopBar from "../../components/TopBar.vue";

function mountTopBar(extraProps: Record<string, unknown> = {}) {
  return mount(TopBar, {
    props: { projectName: "My Graph", groupBreadcrumb: [], log: undefined, ...extraProps },
    global: {
      directives: { tooltip: {} },
      stubs: { SvgIcon: { template: "<svg />" }, DesignCheckTab: { template: "<div />" } },
    },
  });
}

describe("TopBar create group", () => {
  it("emits createGroup from the icon button", async () => {
    const wrapper = mountTopBar();
    const button = wrapper.find('button[aria-label="Create group from selection"]');
    expect(button.exists()).toBe(true);
    await button.trigger("click");
    expect(wrapper.emitted("createGroup")).toHaveLength(1);
    wrapper.unmount();
  });

  it("shows the group breadcrumb while editing a group", () => {
    const wrapper = mountTopBar({ groupBreadcrumb: ["Top level", "Group 1"] });
    expect(wrapper.text()).toContain("Top level / Group 1");
    wrapper.unmount();
  });

  it("hides the group inputs/outputs button when not editing a group", () => {
    const wrapper = mountTopBar();
    expect(wrapper.find('button[aria-label="Group inputs and outputs"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("shows the group inputs/outputs button only while editing and emits toggleGroupConfig", async () => {
    const wrapper = mountTopBar({ groupBreadcrumb: ["Top level", "Group 1"], groupEditing: true });
    const button = wrapper.find('button[aria-label="Group inputs and outputs"]');
    expect(button.exists()).toBe(true);
    await button.trigger("click");
    expect(wrapper.emitted("toggleGroupConfig")).toHaveLength(1);
    wrapper.unmount();
  });
});

describe("TopBar save/open affordances (usability P1 #4)", () => {
  it("Save and Open buttons carry visible text labels and still emit", async () => {
    const wrapper = mountTopBar();
    const save = wrapper.find('[data-testid="save-button"]');
    const open = wrapper.find('[data-testid="open-button"]');
    expect(save.exists()).toBe(true);
    expect(save.text()).toContain("Save");
    expect(open.exists()).toBe(true);
    expect(open.text()).toContain("Open");
    await save.trigger("click");
    await open.trigger("click");
    expect(wrapper.emitted("save")).toHaveLength(1);
    expect(wrapper.emitted("open")).toHaveLength(1);
    wrapper.unmount();
  });

  it("shows no last-saved indicator until a save is reported", () => {
    const wrapper = mountTopBar();
    expect(wrapper.find('[data-testid="last-saved"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("renders the last-saved time when App passes it", () => {
    const wrapper = mountTopBar({ lastSavedAt: "09:41" });
    const indicator = wrapper.find('[data-testid="last-saved"]');
    expect(indicator.exists()).toBe(true);
    expect(indicator.text()).toContain("Saved 09:41");
    wrapper.unmount();
  });
});
