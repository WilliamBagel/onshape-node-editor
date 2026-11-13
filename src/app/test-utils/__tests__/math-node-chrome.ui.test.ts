/**
 * Math node chrome: editable title, collapse control on the left, help icon.
 *
 * The reference is `OnshapeNode.vue` — the collapse toggle is the first
 * control in the header, the title swaps in the shared `.node-title-editor`
 * input driven by `nodechrome-helpers`, and the help button asks the host app
 * to open its documentation. Geometry (which control is leftmost on screen) is
 * measured by `qa:math-field` in a real browser; here we pin the DOM order,
 * the interaction, and the title precedence.
 */
import { describe, expect, it } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";

import MathExpressionNodeView from "../../customization/MathExpressionNodeView.vue";
import { onDocHelp } from "../../docs/help-request";
import { makeMathNode } from "../fixtures";

const stubs = {
  Ref: { template: '<div class="socket-stub" />', props: ["data", "emit"] },
};

function mountView(source = "2 * PI * r") {
  const node = makeMathNode(source);
  const wrapper = mount(MathExpressionNodeView, {
    props: { data: node, emit: () => {}, width: 260, height: 160 },
    global: { stubs },
    attachTo: document.body,
  });
  return { wrapper, node };
}

async function settle(wrapper: VueWrapper): Promise<void> {
  await wrapper.vm.$nextTick();
  await wrapper.vm.$nextTick();
}

/**
 * The node is a plain class, not a reactive proxy: in the app `update()`
 * reaches the component through rete, and here the re-render has to be asked
 * for. Same helper the layout tests use.
 */
async function refresh(wrapper: VueWrapper): Promise<void> {
  await wrapper.vm.$forceUpdate();
  await settle(wrapper);
}

/** Open the inline editor the way a user does: double-click the title text. */
async function openTitleEditor(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="math-title"]').trigger("dblclick", { clientX: 20, clientY: 20 });
  await settle(wrapper);
}

describe("MathExpressionNodeView header chrome", () => {
  it("puts the collapse control first, before the title", () => {
    const { wrapper } = mountView();
    const header = wrapper.get(".math-header").element;
    const first = header.firstElementChild as HTMLElement;
    expect(first.getAttribute("data-testid")).toBe("math-toggle");

    const controls = [...header.children].map((el) => (el as HTMLElement).getAttribute("data-testid"));
    expect(controls.indexOf("math-toggle")).toBeLessThan(controls.indexOf("math-title"));
  });

  it("collapses and expands from that control, keeping aria-expanded honest", async () => {
    const { wrapper, node } = mountView();
    const toggle = wrapper.get('[data-testid="math-toggle"]');
    expect(toggle.attributes("aria-expanded")).toBe("true");

    await toggle.trigger("click");
    await refresh(wrapper);
    expect(node.collapsed).toBe(true);
    expect(wrapper.get('[data-testid="math-toggle"]').attributes("aria-expanded")).toBe("false");

    await wrapper.get('[data-testid="math-toggle"]').trigger("click");
    await refresh(wrapper);
    expect(node.collapsed).toBe(false);
    expect(wrapper.get('[data-testid="math-toggle"]').attributes("aria-expanded")).toBe("true");
  });

  it("edits the title in place and commits on Enter", async () => {
    const { wrapper, node } = mountView();
    expect(wrapper.get('[data-testid="math-title"]').text()).toBe("Math expression");

    await openTitleEditor(wrapper);
    const editor = wrapper.get('[data-testid="math-title-editor"]');
    expect(editor.isVisible()).toBe(true);
    expect((editor.element as HTMLInputElement).value).toBe("Math expression");
    // The compacted editor is the shared class every node card uses.
    expect(editor.classes()).toContain("node-title-editor");

    await editor.setValue("Perimeter");
    await editor.trigger("keydown", { key: "Enter" });
    await settle(wrapper);

    expect(node.getTitle()).toBe("Perimeter");
    expect(wrapper.get('[data-testid="math-title"]').text()).toBe("Perimeter");
    expect(wrapper.get('[data-testid="math-title-editor"]').isVisible()).toBe(false);
  });

  it("keeps the renamed title through a collapse/expand re-render", async () => {
    const { wrapper, node } = mountView();
    node.setTitle("Perimeter");
    await refresh(wrapper);

    await wrapper.get('[data-testid="math-toggle"]').trigger("click");
    await refresh(wrapper);
    // A renamed node is titled by the user's words even while collapsed, where
    // an unrenamed node would be titled by its typeset expression.
    expect(wrapper.get('[data-testid="math-title"]').text()).toBe("Perimeter");

    await wrapper.get('[data-testid="math-toggle"]').trigger("click");
    await refresh(wrapper);
    expect(wrapper.get('[data-testid="math-title"]').text()).toBe("Perimeter");
  });

  it("cancels an edit on Escape and keeps the previous title", async () => {
    const { wrapper, node } = mountView();
    node.setTitle("Perimeter");
    await refresh(wrapper);

    await openTitleEditor(wrapper);
    const editor = wrapper.get('[data-testid="math-title-editor"]');
    await editor.setValue("Discarded");
    await editor.trigger("keydown", { key: "Escape" });
    await settle(wrapper);
    // Escape hides the editor; the blur that follows must not commit.
    await editor.trigger("blur");
    await settle(wrapper);

    expect(node.getTitle()).toBe("Perimeter");
    expect(wrapper.get('[data-testid="math-title"]').text()).toBe("Perimeter");
    expect(wrapper.get('[data-testid="math-title-editor"]').isVisible()).toBe(false);
  });

  it("commits on blur", async () => {
    const { wrapper, node } = mountView();
    await openTitleEditor(wrapper);
    const editor = wrapper.get('[data-testid="math-title-editor"]');
    await editor.setValue("Blurred commit");
    await editor.trigger("blur");
    await settle(wrapper);

    expect(node.getTitle()).toBe("Blurred commit");
    expect(wrapper.get('[data-testid="math-title"]').text()).toBe("Blurred commit");
  });

  it("shows a labelled help button that asks for the Math expression topic", async () => {
    const { wrapper } = mountView();
    const requests: { section?: string; topic?: string }[] = [];
    const unsubscribe = onDocHelp((request) => requests.push(request));

    const help = wrapper.get('[data-testid="math-help"]');
    expect(help.classes()).toContain("node-help-btn");
    expect(help.attributes("aria-label")).toContain("Math expression");
    expect(help.find('use[href="#svg-icon-help-button"]').exists()).toBe(true);

    await help.trigger("click");
    unsubscribe();

    expect(requests).toEqual([{ section: "nodes", topic: "Math expression" }]);
  });
});
