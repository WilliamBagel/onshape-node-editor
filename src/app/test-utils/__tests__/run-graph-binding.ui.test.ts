/**
 * #88/#31 parity: Run with no bound node graph must prompt to create one
 * (via `ensureGraphOrReport('Run')` -> `host.ensureGraphForDeploy(name)`),
 * exactly like Upload, instead of dead-ending on "Run needs the Feature
 * Studio...". Cancelling the prompt aborts without inserting; the old
 * warning survives only as the fallback if the target is still null after
 * a successful ensure.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { shallowMount } from "@vue/test-utils";
import { BuildLogStore } from "../../logging/buildlog";
import { dialogService } from "../../ui/dialog";

const describeMock = vi.fn(() => ({
  ok: true,
  featureType: "myFeature",
  featureName: "My Feature",
  parameters: {},
}));

vi.mock("../../rete", () => ({
  createEditor: vi.fn(async () => ({
    listGroupDefinitions: () => [],
    getGroupBoundaryState: () => null,
    isGroupBoundaryNode: () => false,
    toggleGroupEdit: async () => [],
    canToggleGroupEdit: () => false,
    fitView: async () => {},
    serializeGraph: () => "",
    setGroupBoundaryChangedCallback: () => {},
    studioEvents: {
      describe: describeMock,
      build: async () => "",
    },
    reportBuildError: vi.fn(async () => []),
    clearNodeErrors: vi.fn(async () => {}),
  })),
  createEditorDev: vi.fn(async () => ({ listGroupDefinitions: () => [] })),
}));
vi.mock("../../rete/editorbase.js", () => ({ editorBase: {} }));
vi.mock("../../rete/catalog-node-factory", () => ({ buildPaletteInsertables: () => [] }));
vi.mock("../../onshape/catalog/spec-catalog", () => ({ defaultCatalog: { entries: [] } }));

import App from "../../App.vue";

const partStudioTarget = { did: "d1", wvm: "w" as const, wvmid: "w1", eid: "part1" };
const featureStudioTarget = { did: "d1", wvm: "w" as const, wvmid: "w1", eid: "fs1" };

async function flush() {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

function makeHost(overrides: Record<string, unknown> = {}) {
  let boundTarget: typeof featureStudioTarget | undefined;
  const host: Record<string, unknown> = {
    log: new BuildLogStore(),
    activeGraphIdentity: undefined,
    getFeatureStudioTarget: () => boundTarget,
    ensureGraphForDeploy: vi.fn(async (name: string) => {
      boundTarget = { ...featureStudioTarget };
      host.activeGraphIdentity = { graphName: name };
    }),
    createAdditionalGraph: vi.fn(async () => {}),
    getPartStudioTarget: () => partStudioTarget,
    setPartStudioTarget: vi.fn(),
    suggestPartStudioTarget: () => "",
    resolveSinglePartStudioTarget: vi.fn(async () => partStudioTarget),
    reportMessage: vi.fn(),
    reportBuildResult: vi.fn(),
    insertPartStudioFeature: vi.fn(async () => {}),
    uploadFeatureStudio: vi.fn(async () => {}),
    saveGraph: vi.fn(async () => {}),
    openGraph: vi.fn(async () => null),
    ...overrides,
  };
  return host;
}

function mountApp(host: Record<string, unknown>) {
  return shallowMount(App, {
    props: { onshapeParams: { workbench: { messaging: {} } } as never },
    global: {
      provide: { app: host },
      stubs: { "studio-upload": { template: "<div/>" } },
    },
  });
}

type AppVm = {
  runRun: () => Promise<void>;
  graphName: string;
  ensureGraphOrReport: (source: string) => Promise<boolean>;
};

describe("Run graph binding (#88/#31 parity with Upload)", () => {
  afterEach(() => {
    dialogService.cancel();
    vi.clearAllMocks();
  });

  it("prompts and creates a graph when no Feature Studio target is bound, then runs", async () => {
    const host = makeHost();
    const wrapper = mountApp(host);
    await flush();
    const vm = wrapper.vm as unknown as AppVm;

    const pending = vm.runRun();
    await flush();

    // Same prompt Upload shows via ensureGraphOrReport.
    expect(dialogService.current?.kind).toBe("prompt");
    expect(dialogService.current?.title).toContain("No node graph in this document yet");

    expect(dialogService.submitPrompt("Created Graph")).toBe(true);
    await pending;
    await flush();

    expect(host.ensureGraphForDeploy).toHaveBeenCalledTimes(1);
    expect(host.ensureGraphForDeploy).toHaveBeenCalledWith("Created Graph");
    expect(vm.graphName).toBe("Created Graph");
    // Run proceeds past the binding to the Part Studio insert.
    expect(host.insertPartStudioFeature).toHaveBeenCalledTimes(1);
    expect(host.insertPartStudioFeature).toHaveBeenCalledWith(
      expect.objectContaining({ featureType: "myFeature", featureName: "My Feature" }),
    );
    // And it never dead-ended with the old warning.
    const reported = (host.reportMessage as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(reported.some((m) => m.startsWith("Run needs the Feature Studio"))).toBe(false);
    wrapper.unmount();
  });

  it("cancelling the graph prompt aborts Run without creating or inserting", async () => {
    const host = makeHost();
    const wrapper = mountApp(host);
    await flush();
    const vm = wrapper.vm as unknown as AppVm;

    const pending = vm.runRun();
    await flush();
    expect(dialogService.current?.kind).toBe("prompt");

    dialogService.cancel();
    await pending;
    await flush();

    expect(host.ensureGraphForDeploy).not.toHaveBeenCalled();
    expect(host.insertPartStudioFeature).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("keeps the old warning only as fallback when target is still null after a successful ensure", async () => {
    const host = makeHost();
    const wrapper = mountApp(host);
    await flush();
    const vm = wrapper.vm as unknown as AppVm;
    // Simulate an ensure that reports success yet leaves no target bound.
    (wrapper.vm as unknown as Record<string, unknown>).ensureGraphOrReport = vi.fn(async () => true);

    await vm.runRun();
    await flush();

    expect(host.reportMessage).toHaveBeenCalledWith(
      "Run needs the Feature Studio that defines the feature: make a node graph first.",
      "warning",
      "run",
    );
    expect(host.insertPartStudioFeature).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
