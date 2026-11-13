import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import NodePalette from "../../components/NodePalette.vue";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import {
  buildPaletteInsertables,
  searchPaletteInsertables,
} from "../../rete/catalog-node-factory";

// jsdom does not apply SFC scoped styles, so computed-color/contrast and
// layout-gap assertions live in the headless-Chrome probe (browser assertion).
describe("NodePalette chamfer rendering", () => {
  it("renders the ranked order and labels every row with its node type", async () => {
    if (typeof (Element.prototype as any).scrollIntoView !== "function") {
      (Element.prototype as any).scrollIntoView = function () {};
    }
    const insertables = buildPaletteInsertables(defaultCatalog.entries);
    const wrapper = mount(NodePalette, { props: { open: true, insertables } });
    await wrapper.find(".palette-search").setValue("chamfer");
    await wrapper.vm.$nextTick();

    // This assertion used to tolerate the old category-grouped DOM order
    // ("OpChamfer" may render before "Chamfer"). Searching now renders the
    // ranker's order verbatim, so the whole sequence must match it.
    const ranked = searchPaletteInsertables(insertables, "chamfer");
    const names = wrapper.findAll(".palette-item-name").map((n) => n.text());
    expect(names).toEqual(ranked.map((i) => i.name));
    expect(names[0]).toBe("Chamfer");
    expect(names).not.toContain("chamfer");

    // No category headings while searching: the row's type label carries
    // that information instead.
    expect(wrapper.findAll(".palette-category")).toHaveLength(0);

    const nameEl = wrapper.findAll(".palette-item-name")[0].element as HTMLElement;
    const typeEl = wrapper.findAll(".palette-item-type")[0].element as HTMLElement;
    const metaEl = wrapper.findAll(".palette-item-meta")[0].element as HTMLElement;
    expect(nameEl.textContent).toBe("Chamfer");
    expect(typeEl.textContent).toBe(ranked[0].category);
    expect(typeEl.getAttribute("data-testid")).toBe("node-palette-item-type");
    expect(metaEl.textContent?.trim().length).toBeGreaterThan(0);

    // Row order is deliberate: the descriptor sits immediately after the name it
    // describes (the palette harness asserts gap(name -> descriptor) <= 24px),
    // and the colour-coded type chip trails the row.
    expect(nameEl.nextElementSibling).toBe(metaEl);
    expect(metaEl.nextElementSibling).toBe(typeEl);
    expect((nameEl.parentElement as HTMLElement).children.length).toBe(3);
    expect(wrapper.findAll(".palette-item-meta").length).toBe(
      wrapper.findAll(".palette-item-name").length,
    );
    expect(wrapper.findAll('[data-testid="node-palette-item-type"]').length).toBe(
      wrapper.findAll(".palette-item-name").length,
    );
    wrapper.unmount();
  });
});
