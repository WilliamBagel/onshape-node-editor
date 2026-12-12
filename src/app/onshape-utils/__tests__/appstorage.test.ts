import { describe, expect, it, vi } from "vitest";
import { AppStorage } from "../appstorage";
import type { OnshapeAPI } from "../../common/onshapeapi";
import type { BTDocumentElementInfo } from "onshape-typescript-fetch";

/** #94 F2: AppStorage failure paths must reject, never resolve success. */
class TestStore extends AppStorage<{ reteJSON: string }> {
    public configure(did: string, eid: string, wid: string): void {
        this.documentId = did;
        this.elementId = eid;
        this.workspaceId = wid;
    }
    public primeElements(elements: BTDocumentElementInfo[]): void {
        this.lastElements = elements;
    }
    public fetchElements(): Promise<BTDocumentElementInfo[]> {
        return this._fetchDocumentElements();
    }
    public async save(data: { reteJSON: string }): Promise<void> {
        return this._setData(data);
    }
}

function storeWith(updateAppElement: ReturnType<typeof vi.fn>, getElementsInDocument?: ReturnType<typeof vi.fn>): TestStore {
    const api = {
        documentApi: {
            getElementsInDocument: getElementsInDocument ?? vi.fn(async () => []),
        },
        appElementApi: { updateAppElement },
    } as unknown as OnshapeAPI;
    const store = new TestStore(api);
    store.configure("did-1", "eid-1", "wid-1");
    return store;
}

describe("AppStorage failure rejection (#94 F2)", () => {
    it("_fetchDocumentElements rejects with context when the API returns null", async () => {
        const store = storeWith(vi.fn(), vi.fn(async () => null));
        await expect(store.fetchElements()).rejects.toThrowError(/Fetching document elements failed/);
        await expect(store.fetchElements()).rejects.toThrowError(/did-1/);
    });

    it("_fetchDocumentElements resolves and caches elements on success", async () => {
        const elements = [{ id: "eid-1", name: "graph" }] as unknown as BTDocumentElementInfo[];
        const store = storeWith(vi.fn(), vi.fn(async () => elements));
        await expect(store.fetchElements()).resolves.toBe(elements);
    });

    it("_setData rejects when updateAppElement returns null (no resolve-success illusion)", async () => {
        const store = storeWith(vi.fn(async () => null));
        store.primeElements([{ id: "eid-1", name: "graph" }] as unknown as BTDocumentElementInfo[]);
        await expect(store.save({ reteJSON: "{}" })).rejects.toThrowError(/Updating the app element returned no result/);
    });

    it("_setData resolves on a successful update", async () => {
        const store = storeWith(vi.fn(async () => ({ transactionId: "t1" })));
        store.primeElements([{ id: "eid-1", name: "graph" }] as unknown as BTDocumentElementInfo[]);
        await expect(store.save({ reteJSON: "{}" })).resolves.toBeUndefined();
    });

    it("_setData surfaces a fetch failure to the save caller instead of hanging/resolving (NodeStore save path)", async () => {
        // lastElements unset: _setAppElement first fetches elements; a null
        // fetch must reject through to the awaiting NodeStore.setNodeData
        // caller (app.ts saveGraphVerified), not settle as success.
        const store = storeWith(vi.fn(async () => ({ transactionId: "t1" })), vi.fn(async () => null));
        await expect(store.save({ reteJSON: "{}" })).rejects.toThrowError(/Fetching document elements failed/);
    });

    it("_setData writes per-key JSON Patch ops at /<key> pointers, never the rejected whole-document \"\" pointer", async () => {
        const updateAppElement = vi.fn(async () => ({ transactionId: "t1" }));
        const store = storeWith(updateAppElement);
        store.primeElements([{ id: "eid-1", name: "graph" }] as unknown as BTDocumentElementInfo[]);
        await store.save({ reteJSON: "{\"schemaVersion\":2}" });
        expect(updateAppElement).toHaveBeenCalledTimes(1);
        const params = updateAppElement.mock.calls[0][0] as {
            did: string; eid: string; wvm: string; wvmid: string;
            bTAppElementUpdateParams: { jsonPatch: string };
        };
        expect(params.did).toBe("did-1");
        expect(params.eid).toBe("eid-1");
        expect(JSON.parse(params.bTAppElementUpdateParams.jsonPatch)).toEqual([
            { op: "replace", path: "/reteJSON", value: "{\"schemaVersion\":2}" },
        ]);
    });
});
