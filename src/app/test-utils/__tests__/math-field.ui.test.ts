/**
 * Math expression field (Desmos-style live typeset).
 *
 * The field always shows the formula: idle, and re-typeset on every keystroke
 * while editing. The raw source is never painted — the editable element is a
 * transparent-text textarea (caret/selection/typing only) over the live
 * typeset — and there is no second `.math-preview` block below the field.
 */
import { describe, expect, it } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";

import MathExpressionNodeView from "../../customization/MathExpressionNodeView.vue";
import { makeMathNode } from "../fixtures";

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

/**
 * The characters a KaTeX block actually paints.
 *
 * `textContent` is not that measure: KaTeX embeds a clipped MathML copy of the
 * formula that is never painted, and splits one token across several spans, so
 * neither a whole-string `toContain` nor a single leaf is trustworthy. Drop the
 * MathML subtree and the textarea, then concatenate what is left.
 */
function paintedText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll(".katex-mathml, textarea").forEach((node) => node.remove());
  return (clone.textContent ?? "").replace(/\s+/g, "");
}

async function openEditor(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="math-field-rendered"]').trigger("click");
  await wrapper.vm.$nextTick();
  await wrapper.vm.$nextTick();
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

    // The idle field is a focusable control labelled with the source.
    const idle = wrapper.get('[data-testid="math-field-rendered"]');
    expect(idle.element.tagName).toBe("BUTTON");
    expect(idle.attributes("aria-label")).toContain("sqrt(x^2 + y^2) / PI");
    expect(wrapper.find('[data-testid="math-edit-cue"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("editing keeps the typeset formula in the field and paints no source", async () => {
    const { wrapper, node } = mountView("length * width + 2");
    await openEditor(wrapper);

    const textarea = wrapper.get('[data-testid="math-field-source"]');
    expect((textarea.element as HTMLTextAreaElement).value).toBe("length * width + 2");
    expect(textarea.attributes("aria-label")).toContain("Math expression source");

    // The typeset output is still in the field while editing.
    const live = wrapper.get('[data-testid="math-field-live"]');
    expect(live.find(".katex").exists()).toBe(true);
    expect(live.find(".mbin").exists()).toBe(true);

    // No painted text layer at all: the highlight <pre> is gone.
    expect(wrapper.find('[data-testid="math-field-highlight"]').exists()).toBe(false);
    expect(wrapper.find(".math-highlight").exists()).toBe(false);
    expect(wrapper.find(".tok-ident").exists()).toBe(false);

    // The source characters only live in the (transparent) textarea value.
    const field = wrapper.get('[data-testid="math-field"]');
    expect(field.text()).not.toContain("length * width + 2");
    expect(node.source).toBe("length * width + 2");
    wrapper.unmount();
  });

  it("re-typesets the draft on every keystroke, before Enter", async () => {
    const { wrapper, node } = mountView("a + b");
    await openEditor(wrapper);

    await wrapper.get('[data-testid="math-field-source"]').setValue("sqrt(x^2 + y^2) / PI");

    // No Enter: the draft is already compiled and typeset.
    expect(node.source).toBe("sqrt(x^2 + y^2) / PI");
    expect(node.isValid).toBe(true);
    expect(wrapper.get('[data-testid="math-field"]').classes()).toContain("editing");
    const live = wrapper.get('[data-testid="math-field-live"]');
    expect(live.find(".katex").exists()).toBe(true);
    expect(live.find(".sqrt").exists()).toBe(true);
    expect(live.find(".mfrac").exists()).toBe(true);
    expect(live.text()).not.toContain("sqrt(x^2 + y^2) / PI");
    wrapper.unmount();
  });

  it("an intermediate invalid draft keeps the last typeset, never the text", async () => {
    const { wrapper, node } = mountView("a + b");
    await openEditor(wrapper);

    await wrapper.get('[data-testid="math-field-source"]').setValue("sqrt(x^");

    expect(node.isValid).toBe(false);
    const field = wrapper.get('[data-testid="math-field"]');
    expect(field.classes()).toContain("invalid");
    // The last good formula stays on screen; the source string never appears.
    const live = wrapper.get('[data-testid="math-field-live"]');
    expect(live.find(".katex").exists()).toBe(true);
    expect(live.text()).not.toContain("sqrt(x^");
    expect(field.text()).not.toContain("sqrt(x^");
    // Measured as PAINTED text, not textContent: the last typeset (`a + b`),
    // never the letters of the draft.
    expect(paintedText(live.element)).toBe("a+b");
    expect(wrapper.get('[data-testid="math-error"]').text().length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it("never typesets the characters being typed (half-typed name, dangling operator)", async () => {
    const { wrapper } = mountView("a + b");
    await openEditor(wrapper);
    const live = wrapper.get('[data-testid="math-field-live"]');
    const settled = paintedText(live.element);
    // The committed formula really is painted, so "unchanged" means something.
    expect(settled).toBe("a+b");

    const textarea = wrapper.get('[data-testid="math-field-source"]');
    // Key by key, the way `sqrt(x^` is entered: `sqr` parses as a free
    // variable, so it used to be typeset as the letters being typed.
    for (const prefix of ["s", "sq", "sqr", "sqrt", "sqrt(", "sqrt(x", "sqrt(x^"]) {
      await textarea.setValue(prefix);
      expect(paintedText(live.element)).toBe(settled);
      expect(paintedText(live.element)).not.toMatch(/sqr|sqrt/);
    }

    // A dangling operator keeps the last typeset, not the typeset of the single
    // letter `x` that preceded it.
    for (const prefix of ["x", "x ", "x +", "x + "]) {
      await textarea.setValue(prefix);
    }
    expect(paintedText(live.element)).toBe(settled);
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
    await openEditor(wrapper);

    await wrapper.get('[data-testid="math-field-source"]').setValue("2 * PI * r");
    await wrapper.get('[data-testid="math-field-source"]').trigger("keydown", { key: "Enter" });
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
    await openEditor(wrapper);
    await wrapper.get('[data-testid="math-field-source"]').setValue("a * b");
    await wrapper.get('[data-testid="math-field-source"]').trigger("blur");
    await wrapper.vm.$nextTick();

    expect(node.source).toBe("a * b");
    expect(wrapper.get('[data-testid="math-field"]').find(".katex").exists()).toBe(true);
    expect(wrapper.find(".math-preview").exists()).toBe(false);
    wrapper.unmount();
  });

  it("invalid expression keeps its source, marks the field and shows the error", async () => {
    const { wrapper, node } = mountView("a + b");
    await openEditor(wrapper);
    await wrapper.get('[data-testid="math-field-source"]').setValue("a + * b");
    await wrapper.get('[data-testid="math-field-source"]').trigger("keydown", { key: "Enter" });
    await wrapper.vm.$nextTick();

    expect(node.isValid).toBe(false);
    expect(node.source).toBe("a + * b");
    const field = wrapper.get('[data-testid="math-field"]');
    expect(field.classes()).toContain("invalid");
    // Committed-invalid shows no typeset and — deliberately — no raw-text
    // fallback: the red field plus the error region are the state.
    expect(field.find(".katex").exists()).toBe(false);
    expect(field.text()).not.toContain("a + * b");
    const error = wrapper.get('[data-testid="math-error"]');
    expect(error.attributes("role")).toBe("alert");
    expect(error.text().length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it("Escape discards the draft, restores the previous source and re-typesets", async () => {
    const { wrapper, node } = mountView("2 * PI * r");
    await openEditor(wrapper);
    await wrapper.get('[data-testid="math-field-source"]').setValue("2 * * broken");
    await wrapper.get('[data-testid="math-field-source"]').trigger("keydown", { key: "Escape" });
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
