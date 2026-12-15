import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { serveStaticApp } from "../staticApp";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "static-app-"));
  await writeFile(path.join(root, "index.html"), "<html>panel</html>");
  await mkdir(path.join(root, "assets"));
  await writeFile(path.join(root, "assets", "index-abc.js"), "console.log(1);");
  await writeFile(path.join(root, ".env"), "SECRET=1");
  await writeFile(path.join(root, "notes.md"), "hi");
});

describe("serveStaticApp", () => {
  it("serves index.html at the prefix root", async () => {
    const r = await serveStaticApp("/onshape-node-editor/", "GET", root);
    expect(r?.status).toBe(200);
    expect(r?.body.toString()).toContain("panel");
  });

  it("serves nested assets with the right content type", async () => {
    const r = await serveStaticApp("/onshape-node-editor/assets/index-abc.js", "GET", root);
    expect(r?.status).toBe(200);
    expect(r?.contentType).toContain("javascript");
  });

  it("returns null outside the prefix", async () => {
    expect(await serveStaticApp("/oauth", "GET", root)).toBeNull();
    expect(await serveStaticApp("/api/foo", "GET", root)).toBeNull();
  });

  it("refuses traversal, dotfiles, and unlisted extensions", async () => {
    expect((await serveStaticApp("/onshape-node-editor/../secret", "GET", root))?.status).toBe(404);
    expect((await serveStaticApp("/onshape-node-editor/%2e%2e%2fsecret", "GET", root))?.status).toBe(404);
    expect((await serveStaticApp("/onshape-node-editor/.env", "GET", root))?.status).toBe(404);
    expect((await serveStaticApp("/onshape-node-editor/notes.md", "GET", root))?.status).toBe(404);
  });

  it("404s missing files with extensions, falls back for extensionless paths", async () => {
    expect((await serveStaticApp("/onshape-node-editor/assets/nope.js", "GET", root))?.status).toBe(404);
    const spa = await serveStaticApp("/onshape-node-editor/some/route", "GET", root);
    expect(spa?.status).toBe(200);
    expect(spa?.body.toString()).toContain("panel");
  });

  it("rejects non-GET/HEAD", async () => {
    expect((await serveStaticApp("/onshape-node-editor/", "POST", root))?.status).toBe(405);
  });
});
