/**
 * Math expression field (structured MathLive editor).
 *
 * Idle, the field shows the typeset formula (KaTeX from our LaTeX). Editing
 * swaps in a MathLive <math-field>: a structured typeset editor with its own
 * caret. The widget is seeded with MathJSON from the parsed AST and every
 * keystroke reads MathJSON back through the converter. jsdom cannot run the
 * real widget, so this suite defines a fake <math-field> element with the
 * same surface (setValue/getValue('math-json')/events); the real widget is
 * covered by the CDP harness (qa:math-field) against the built panel.
 */
import { describe, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";

vi.mock("mathlive", () => ({}));

/** Fake <math-field>: stores MathJSON, emits 'input' like the real widget. */
class FakeMathfieldElement extends HTMLElement {
  smartMode = false;
  mathVirtualKeyboardPolicy = "";
  placeholder = "";
  private mathJson = "null";

  setValue(value: string): void {
    this.mathJson = value;
  }

  getValue(_format?: string): string {
    return this.mathJson;
  }

  executeCommand(): boolean {
    return true;
  }

  /** Test driver: replace content as if the user typed it, fire 'input'. */
  typeMathJson(json: unknown): void {
    this.mathJson = JSON.stringify(json);
    this.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

if (customElements.get("math-field") == null) {
  customElements.define("math-field", FakeMathfieldElement);
}

import MathExpressionNodeView from "../../customization/MathExpressionNodeView.vue";
import { makeMathNode } from "../fixtures";
import {
  astToMathJson,
  parseMathExpression,
  type MathJson,
} from "../../onshape-utils/mathexpr";

const stubs = {
  Ref: { template: '<div class="socket-stub" />', props: ["data", "emit"] },
};

function mountView(source = "sqrt(x^2 + y^2) / PI") {
  const node = makeMathNode(source);
  const wrapper = mount(MathExpressionNodeView, {
    props: { data: node, emit: () => {}, width: 260, height: 160 },
    global: { stubs },
    attachTo: document.body,
  });
  return { wrapper, node };
}

async function openEditor(wrapper: VueWrapper): Promise<FakeMathfieldElement> {
  await wrapper.get('[data-testid="math-field-rendered"]').trigger("click");
  // beginEdit lazy-imports MathLive; poll until the widget is mounted.
  for (let i = 0; i < 20; i += 1) {
    await wrapper.vm.$nextTick();
    const mf = wrapper.element.querySelector("math-field");
    if (mf != null) return mf as unknown as FakeMathfieldElement;
  }
  throw new Error("math-field editor never mounted");
}

/** Type a source-form expression through the fake widget's MathJSON surface. */
async function typeExpression(mf: FakeMathfieldElement, source: string): Promise<void> {
  const json: MathJson = astToMathJson(parseMathExpression(source));
  mf.typeMathJson(json);
}

describe("MathExpressionNodeView field", () => {
  it("shows the typeset formula in the field itself and no separate preview", () => {
    const { wrapper } = mountView();
    const field = wrapper.get('[data-testid="math-field"]');

    expect(field.find(".katex").exists()).toBe(true);
    expect(field.find(".mfrac").exists()).toBe(true);
    expect(field.find(".sqrt").exists()).toBe(true);
    expect(wrapper.find(".math-preview").exists()).toBe(false);
    expect(wrapper.find('[data-testid="math-field-source"]').exists()).toBe(false);

    const idle = wrapper.get('[data-testid="math-field-rendered"]');
    expect(idle.element.tagName).toBe("BUTTON");
    expect(idle.attributes("aria-label")).toContain("sqrt(x^2 + y^2) / PI");
    expect(wrapper.find('[data-testid="math-edit-cue"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("editing mounts the structured editor seeded from the AST", async () => {
    const { wrapper, node } = mountView("length * width + 2");
    const mf = await openEditor(wrapper);

    // The host carries the math-field-source testid the harness drives.
    expect(wrapper.get('[data-testid="math-field-source"]').element.contains(mf)).toBe(true);
    // Seeded with MathJSON for the committed formula.
    expect(JSON.parse(mf.getValue("math-json"))).toEqual(
      astToMathJson(parseMathExpression("length * width + 2")),
    );
    // No painted source-text layer: the field text never carries the source.
    const field = wrapper.get('[data-testid="math-field"]');
    expect(field.text()).not.toContain("length * width + 2");
    expect(node.source).toBe("length * width + 2");
    wrapper.unmount();
  });

  it("recompiles the node on every structured edit, before Enter", async () => {
    const { wrapper, node } = mountView("a + b");
    const mf = await openEditor(wrapper);

    await typeExpression(mf, "sqrt(x^2 + y^2) / PI");

    // No Enter: the draft is already compiled into the node.
    expect(node.source).toBe("sqrt(x ^ 2 + y ^ 2) / PI");
    expect(node.isValid).toBe(true);
    expect(wrapper.get('[data-testid="math-field"]').classes()).toContain("editing");
    wrapper.unmount();
  });

  it("mid-typing placeholders never commit a broken source", async () => {
    const { wrapper, node } = mountView("a + b");
    const mf = await openEditor(wrapper);

    // `sqrt(x^<empty>)` while the exponent is still an empty slot.
    mf.typeMathJson(["sqrt", ["Power", "x", "placeholder"]]);

    // The node keeps the last convertible source and stays valid; the
    // fragment lives only in the editor.
    expect(node.source).toBe("a + b");
    expect(node.isValid).toBe(true);
    expect(wrapper.find('[data-testid="math-error"]').exists()).toBe(false);

    // Completing the fragment commits it.
    await typeExpression(mf, "sqrt(x^2)");
    expect(node.source).toBe("sqrt(x ^ 2)");
    expect(node.isValid).toBe(true);
    wrapper.unmount();
  });

  it("root element carries the Math node category for theming", () => {
    const { wrapper } = mountView("a + b");
    const root = wrapper.get('[data-testid="math-expression-node"]');
    expect(root.attributes("data-node-category")).toBe("Math");
    wrapper.unmount();
  });

  it("Enter commits the draft and re-typesets the same field", async () => {
    const { wrapper, node } = mountView("a + b");
    const mf = await openEditor(wrapper);

    await typeExpression(mf, "2 * PI * r");
    mf.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await wrapper.vm.$nextTick();

    expect(node.source).toBe("2 * PI * r");
    expect(wrapper.find('[data-testid="math-field-source"]').exists()).toBe(false);
    const field = wrapper.get('[data-testid="math-field"]');
    expect(field.find(".katex").exists()).toBe(true);
    expect(field.find(".mbin").exists()).toBe(true);
    expect(wrapper.get('[data-testid="math-field-rendered"]').attributes("aria-label")).toContain(
      "2 * PI * r",
    );
    expect(wrapper.find('[data-testid="math-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("blur commits without a separate preview appearing", async () => {
    const { wrapper, node } = mountView("a + b");
    const mf = await openEditor(wrapper);
    await typeExpression(mf, "a * b");
    mf.dispatchEvent(new Event("blur"));
    await wrapper.vm.$nextTick();

    expect(node.source).toBe("a * b");
    expect(wrapper.get('[data-testid="math-field"]').find(".katex").exists()).toBe(true);
    expect(wrapper.find(".math-preview").exists()).toBe(false);
    wrapper.unmount();
  });

  it("Escape discards the draft, restores the previous source and re-typesets", async () => {
    const { wrapper, node } = mountView("2 * PI * r");
    const mf = await openEditor(wrapper);
    await typeExpression(mf, "a + b");
    expect(node.source).toBe("a + b");
    mf.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wrapper.vm.$nextTick();

    expect(node.source).toBe("2 * PI * r");
    expect(node.isValid).toBe(true);
    expect(wrapper.find('[data-testid="math-field-source"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="math-field"]').find(".katex").exists()).toBe(true);
    expect(wrapper.find('[data-testid="math-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("external source changes are pulled into the idle field", async () => {
    const { wrapper, node } = mountView("a + b");
    node.setSource("2 * PI * r");
    wrapper.vm.$forceUpdate();
    await wrapper.vm.$nextTick();

    expect(wrapper.get('[data-testid="math-field-rendered"]').attributes("aria-label")).toContain(
      "2 * PI * r",
    );
    expect(wrapper.get('[data-testid="math-field"]').find(".katex").exists()).toBe(true);
    wrapper.unmount();
  });

  it("empty source shows a placeholder in the same field", () => {
    const { wrapper } = mountView("");
    const field = wrapper.get('[data-testid="math-field"]');
    expect(field.get(".math-placeholder").text()).toBe("Enter an expression");
    expect(field.find(".katex").exists()).toBe(false);
    wrapper.unmount();
  });

  it("collapsed node keeps the typeset title and hides the field", async () => {
    const { wrapper, node } = mountView("2 * PI * r");
    node.setCollapsed(true);
    node.update();
    await wrapper.vm.$forceUpdate();
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="math-field"]').exists()).toBe(false);
    expect(wrapper.get(".math-title").text()).toContain("\\pi");
    expect(wrapper.get(".math-title").text()).not.toBe("Math expression");
    wrapper.unmount();
  });
});
