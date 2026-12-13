#!/usr/bin/env python3
"""Serve a LOCAL build (pnpm run build:app -> dist/app) for the deployed
extension URLs, via CDP Fetch interception on Brave.

Why: the Onshape extension iframe loads
https://williambagel.github.io/onshape-node-editor/, so normally only a
GitHub Actions deploy can put new code in front of the owner. With this
injector running, requests for that origin path are fulfilled from the
local dist/ tree instead — rebuild locally, reload the panel, done. No
Actions minutes spent (owner direction 2026-12-12 while Actions quota
was a concern).

Mechanics: browser-level Target auto-attach (flattened sessions) so both
the top-level Onshape page target and the editor iframe target get Fetch
interception; asset requests are mapped by basename into dist/app/assets
(a stale hashed name from a previous deploy falls back to the current
build's same-extension entry). Everything outside the extension path is
continued untouched.

Usage:
  pnpm --filter <worktree> run build:app        # refresh dist/app
  <venv-python> qa/cdp/inject_local_bundle.py [--dist ../../dist/app] [--port 9224]
Then reload the Onshape tab (top-level Page.reload) and reopen the panel.

The injector must stay running while the panel is open; Ctrl-C stops it
(requests then flow to GitHub again — a reload serves the deployed build).
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import mimetypes
import sys
import urllib.request
from pathlib import Path

import websockets

URL_PATTERN = "https://williambagel.github.io/onshape-node-editor/*"
BASE_MARKER = "/onshape-node-editor/"


def log(message: str) -> None:
    print(f"[inject] {message}", flush=True)


def local_file_for(url: str, dist: Path) -> tuple[Path, str] | tuple[None, None]:
    path = url.split("?")[0].split("#")[0]
    idx = path.find(BASE_MARKER)
    if idx < 0:
        return None, None
    rel = path[idx + len(BASE_MARKER):]
    if rel in ("", "index.html"):
        candidate = dist / "index.html"
        return (candidate, "text/html") if candidate.exists() else (None, None)
    if rel == "redirect.html":
        candidate = dist / "redirect.html"
        return (candidate, "text/html") if candidate.exists() else (None, None)
    if rel.startswith("assets/"):
        name = rel[len("assets/"):]
        candidate = dist / "assets" / name
        if candidate.exists():
            return candidate, mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
        # Stale hashed name (iframe from a previous deploy): serve the
        # current build's entry of the same kind so old panels still load.
        if "." in name:
            ext = name.rsplit(".", 1)[-1]
            if ext in ("js", "css"):
                matches = sorted((dist / "assets").glob(f"index-*.{ext}"))
                if matches:
                    return matches[0], mimetypes.guess_type(str(matches[0]))[0] or "application/octet-stream"
        return None, None
    candidate = dist / rel
    if candidate.exists() and candidate.is_file():
        return candidate, mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
    return None, None


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", default=None, help="dist/app directory (default: ../../dist/app relative to this file's repo root)")
    parser.add_argument("--port", type=int, default=9224)
    args = parser.parse_args()

    if args.dist:
        dist = Path(args.dist)
    else:
        # build:app writes to <repo>/dist/app; this script may live in a
        # worktree (.worktrees/<name>/qa/cdp) or the main checkout
        # (qa/cdp), so walk upward until dist/app/index.html is found.
        dist = next(
            (ancestor / "dist" / "app" for ancestor in Path(__file__).resolve().parents
             if (ancestor / "dist" / "app" / "index.html").exists()),
            Path(__file__).resolve().parents[2] / "dist" / "app",
        )
    if not (dist / "index.html").exists():
        log(f"no build at {dist} — run `pnpm run build:app` first")
        sys.exit(2)
    log(f"serving {dist} for {URL_PATTERN}")

    with urllib.request.urlopen(f"http://127.0.0.1:{args.port}/json/version", timeout=5) as r:
        browser_ws_url = json.load(r)["webSocketDebuggerUrl"]

    sessions: set[str] = set()
    next_id = 0
    pending_calls: dict[int, str] = {}

    async with websockets.connect(browser_ws_url, max_size=64 * 1024 * 1024) as ws:

        async def call(method: str, params: dict, session_id: str | None = None) -> None:
            nonlocal next_id
            next_id += 1
            message: dict = {"id": next_id, "method": method, "params": params}
            if session_id:
                message["sessionId"] = session_id
            pending_calls[next_id] = f"{method}@{session_id[:8] if session_id else 'browser'}"
            await ws.send(json.dumps(message))

        async def enable_fetch(session_id: str) -> None:
            if session_id in sessions:
                return
            sessions.add(session_id)
            # Purge cached responses (incl. any poisoned 404s for local
            # hashed asset names from a raced load) so the next reload
            # re-requests through interception.
            await call("Network.clearBrowserCache", {}, session_id)
            await call(
                "Fetch.enable",
                {"patterns": [{"urlPattern": URL_PATTERN, "requestStage": "Request"}]},
                session_id,
            )
            log(f"Fetch interception on session {session_id[:8]}")

        # waitForDebuggerOnStart: new targets pause before loading, so we
        # can enable Fetch before any subresource races past unintercepted
        # (the failure mode where the local index.html loads but its hashed
        # assets 404 on GitHub and the panel wedges).
        await call("Target.setAutoAttach", {"autoAttach": True, "flatten": True, "waitForDebuggerOnStart": True})
        await call("Target.getTargets", {})

        try:
            async for raw in ws:
                message = json.loads(raw)
                method = message.get("method", "")
                params = message.get("params", {}) or {}
                session_id = message.get("sessionId")
                if method == "Target.attachedToTarget":
                    info = params.get("targetInfo") or {}
                    new_session = params.get("sessionId")
                    url = info.get("url", "")
                    relevant = (
                        "williambagel.github.io/onshape-node-editor" in url
                        or "cad.onshape.com/documents/" in url
                    )
                    if new_session and relevant:
                        log(f"attached {info.get('type')} {url[:80]}")
                        await enable_fetch(new_session)
                    elif new_session:
                        # Irrelevant target: release it immediately and detach
                        # so we neither pause nor observe the owner's other tabs.
                        await call("Runtime.runIfWaitingForDebugger", {}, new_session)
                        await call("Target.detachFromTarget", {"sessionId": new_session})
                        # Let any paused-at-start target proceed.
                        await call("Runtime.runIfWaitingForDebugger", {}, new_session)
                elif method == "Target.detachedFromTarget":
                    sessions.discard(params.get("sessionId", ""))
                elif method == "Target.targetCreated":
                    info = params.get("targetInfo") or {}
                    if info.get("type") in ("page", "iframe"):
                        await call("Target.attachToTarget", {"targetId": info.get("targetId"), "flatten": True})
                elif method == "Target.targetInfoChanged":
                    pass
                elif method == "Fetch.requestPaused" and session_id:
                    request = params.get("request") or {}
                    url = request.get("url", "")
                    request_id = params.get("requestId")
                    local, content_type = local_file_for(url, dist)
                    if local is None:
                        await call("Fetch.continueRequest", {"requestId": request_id}, session_id)
                        log(f"PASS-THROUGH [{session_id[:8]}] {url}")
                    else:
                        body = base64.b64encode(local.read_bytes()).decode("ascii")
                        await call(
                            "Fetch.fulfillRequest",
                            {
                                "requestId": request_id,
                                "responseCode": 200,
                                "responseHeaders": [
                                    {"name": "Content-Type", "value": content_type},
                                    {"name": "Access-Control-Allow-Origin", "value": "*"},
                                    # Rebuilds must take effect on the next
                                    # reload: cache hits bypass Fetch pause
                                    # (observed live), so never store.
                                    {"name": "Cache-Control", "value": "no-store"},
                                ],
                                "body": body,
                            },
                            session_id,
                        )
                        log(f"LOCAL [{session_id[:8]}] {url.split('/')[-1]} <- {local}")
                elif method == "":
                    label = pending_calls.pop(message.get("id"), "?")
                    if "error" in message:
                        log(f"CALL-ERROR {label}: {message['error']}")
                    elif label.startswith("Fetch.enable"):
                        log(f"Fetch.enable OK {label}")
                    # Command result: initial getTargets reply carries the
                    # targets existing before auto-attach was set.
                    results = params.get("targetInfos") or (message.get("result") or {}).get("targetInfos") or []
                    for info in results:
                        if info.get("type") in ("page", "iframe"):
                            await call("Target.attachToTarget", {"targetId": info.get("targetId"), "flatten": True})
        except asyncio.CancelledError:
            log("stopped")
            raise


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
