// Static hosting for the built editor app (#panel-serving).
//
// The Onshape extension panel loads from this origin at
// /onshape-node-editor/* (see the extension registration). The app is
// deployed into wwwroot/onshape-node-editor/ alongside the server files
// (combined deploy zip), but App Service routes every request to this
// Node process — without a static route here the panel 404s on any
// fresh load. (It previously appeared to work only from browser cache.)
//
// Assets are public (identical to the GitHub Pages build), so this runs
// before the origin/CORS gate that protects the token-bearing API
// routes. Hardened: GET/HEAD only, extension allowlist, path traversal
// and dotfiles refused, missing extensionless paths fall back to
// index.html (the app reads its routing from the query string).

import { readFile, stat } from "node:fs/promises";
import path from "node:path";

export const STATIC_APP_PREFIX = "/onshape-node-editor/";

const MIME_TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".wasm": "application/wasm",
    ".txt": "text/plain; charset=utf-8",
    ".map": "application/json; charset=utf-8",
};

export interface StaticAppResult {
    status: number;
    contentType: string;
    body: Buffer;
}

/**
 * Resolve `pathname` under the static prefix to a file in `rootDir`.
 * Returns null when the path is not under the prefix (caller continues
 * to its normal routing). `rootDir` defaults to the deployed app
 * directory next to the server entry point's working directory.
 */
export async function serveStaticApp(
    pathname: string,
    method: string,
    rootDir: string = path.join(process.cwd(), "onshape-node-editor"),
): Promise<StaticAppResult | null> {
    if (!pathname.startsWith(STATIC_APP_PREFIX)) return null;
    if (method !== "GET" && method !== "HEAD") {
        return { status: 405, contentType: "text/plain; charset=utf-8", body: Buffer.from("method not allowed") };
    }

    let rel: string;
    try {
        rel = decodeURIComponent(pathname.slice(STATIC_APP_PREFIX.length));
    } catch {
        return { status: 400, contentType: "text/plain; charset=utf-8", body: Buffer.from("bad request") };
    }
    if (rel === "" || rel.endsWith("/")) rel += "index.html";

    // Traversal + dotfile defence: resolve inside rootDir, refuse
    // anything escaping it or touching a dot-segment.
    const resolved = path.resolve(rootDir, rel);
    const rootResolved = path.resolve(rootDir);
    if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
        return { status: 404, contentType: "text/plain; charset=utf-8", body: Buffer.from("not found") };
    }
    if (rel.split("/").some((seg) => seg.startsWith("."))) {
        return { status: 404, contentType: "text/plain; charset=utf-8", body: Buffer.from("not found") };
    }

    const ext = path.extname(resolved).toLowerCase();
    // Extensionless paths are SPA navigations (serve index.html below);
    // paths with an extension must be allowlisted types.
    const contentType = ext === "" ? MIME_TYPES[".html"] : MIME_TYPES[ext];
    if (contentType === undefined) {
        return { status: 404, contentType: "text/plain; charset=utf-8", body: Buffer.from("not found") };
    }

    let filePath = resolved;
    try {
        const info = await stat(filePath);
        if (info.isDirectory()) filePath = path.join(filePath, "index.html");
    } catch {
        // Missing file: extensionless paths are SPA navigations.
        if (ext !== "") {
            return { status: 404, contentType: "text/plain; charset=utf-8", body: Buffer.from("not found") };
        }
        filePath = path.join(rootResolved, "index.html");
    }

    try {
        const body = await readFile(filePath);
        return { status: 200, contentType, body: method === "HEAD" ? Buffer.alloc(0) : body };
    } catch {
        return { status: 404, contentType: "text/plain; charset=utf-8", body: Buffer.from("not found") };
    }
}
