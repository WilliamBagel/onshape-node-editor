"""Brave/CDP driver for live Onshape e2e checks (L4).

Formalizes the ad-hoc /tmp/cdp_*.py sequences used against the owner's
Brave session. The process rules baked in here were learned live:

- The editor runs in an iframe target; the Onshape document is the
  top-level page target. Page reloads must target the top-level page
  (``Page.reload`` on an iframe target fails with -32000).
- The extension panel only completes its OAuth handshake after a trusted
  user gesture: a synthetic JS ``click()`` opens the panel but stalls in
  ``redirect.html``. Panel/icon clicks therefore use trusted CDP mouse
  events (``Input.dispatchMouseEvent``).
- ``loadGraph`` can exceed a single evaluate timeout while still landing;
  callers fire it, then poll node count separately (fire-and-poll).
- Single driver: only one agent/session may drive a given Brave profile
  at a time (see docs/proofs/cdp-e2e-process.md).

Requires: Brave running with ``--remote-debugging-port=<port>`` and a
``websockets``-capable python (the Hermes venv has one; system python3
may not). Nothing here logs in, creates accounts, or reads credentials:
it drives the already-signed-in session the owner left open.
"""

from __future__ import annotations

import json
import time
import urllib.request
from dataclasses import dataclass, field
from typing import Any

from websockets.sync.client import connect


class CDPError(RuntimeError):
    pass


def get_targets(port: int = 9224) -> list[dict]:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as r:
        return json.load(r)


def find_page(port: int = 9224, url_fragment: str = "cad.onshape.com/documents/") -> dict | None:
    for t in get_targets(port):
        if url_fragment in (t.get("url") or "") and t.get("type") == "page":
            return t
    return None


def find_editor_iframe(port: int = 9224) -> dict | None:
    """The live editor iframe target (excludes the OAuth redirect bounce)."""
    for t in get_targets(port):
        url = t.get("url") or ""
        if "onshape-node-editor" in url and "redirect" not in url:
            return t
    return None


@dataclass
class CDPClient:
    """Minimal synchronous CDP client over one target websocket."""

    ws_url: str
    timeout_s: float = 25.0
    _seq: int = field(default=0, init=False)
    _ws: Any = field(default=None, init=False, repr=False)

    def __enter__(self) -> "CDPClient":
        self._ws = connect(self.ws_url, timeout=10)
        return self

    def __exit__(self, *exc) -> None:
        if self._ws is not None:
            self._ws.close()

    def call(self, method: str, params: dict | None = None) -> dict:
        self._seq += 1
        seq = self._seq
        self._ws.send(json.dumps({"id": seq, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self._ws.recv(timeout=self.timeout_s))
            if msg.get("id") == seq:
                if "error" in msg:
                    raise CDPError(f"{method} failed: {msg['error']}")
                return msg.get("result", {})

    def evaluate(self, expression: str, timeout_s: float | None = None):
        """Runtime.evaluate with awaitPromise; raises CDPError on exception."""
        old = self.timeout_s
        if timeout_s is not None:
            self.timeout_s = timeout_s
        try:
            result = self.call(
                "Runtime.evaluate",
                {"expression": expression, "returnByValue": True, "awaitPromise": True},
            )
        finally:
            self.timeout_s = old
        if "exceptionDetails" in result:
            detail = json.dumps(result["exceptionDetails"])[:400]
            raise CDPError(f"evaluate exception: {detail}")
        return result.get("result", {}).get("value")

    def trusted_click(self, x: float, y: float) -> None:
        for kind in ("mousePressed", "mouseReleased"):
            self.call(
                "Input.dispatchMouseEvent",
                {"type": kind, "x": x, "y": y, "button": "left", "clickCount": 1},
            )


def graph_node_count(client: CDPClient) -> int:
    """Node count via the supported controls surface (serializeGraph).

    Deliberately NOT window.editor: #98 item 2 gates that global behind
    developerMode in the prod entry. serializeGraph() returns the graph
    JSON string; -1 when controls are absent/unready.
    """
    try:
        return int(client.evaluate(
            "(() => { if (!window.controls) return -1; "
            "const g = window.controls.serializeGraph(); "
            "const o = typeof g === 'string' ? JSON.parse(g) : g; "
            "return (o && o.nodes) ? o.nodes.length : -1; })()"
        ))
    except (CDPError, ValueError, TypeError):
        return -1


def editor_ready(client: CDPClient) -> str:
    """Readiness probe: ``object|<nodeCount>`` once the editor is live."""
    try:
        return str(client.evaluate("typeof window.controls")) + "|" + str(graph_node_count(client))
    except CDPError:
        return "unavailable"


def wait_for_editor(port: int = 9224, timeout_s: float = 120.0, poll_s: float = 4.0, document_url_contains: str | None = None) -> dict:
    """Poll until the editor iframe target exists and reports ready.

    Wedge recovery (drives 2026-12-12): the panel UI can render while app
    init stalls before `window.controls` is assigned (``undefined|-1``
    forever) when the tab/frame is backgrounded — consistent with an
    init step awaiting a frame/visibility signal. Bringing the top page
    AND the iframe target to the front and enabling focus emulation each
    poll cycle resumes that path in the drives that recovered; harmless
    no-ops when the editor is merely still loading.
    """
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        target = find_editor_iframe(port)
        if target is not None:
            try:
                with CDPClient(target["webSocketDebuggerUrl"]) as client:
                    for method, params in (
                        ("Page.bringToFront", {}),
                        ("Emulation.setFocusEmulationEnabled", {"enabled": True}),
                    ):
                        try:
                            client.call(method, params)
                        except Exception:
                            pass
                    ready = editor_ready(client)
                if ready.startswith("object|") and not ready.endswith("|-1"):
                    return target
            except Exception:
                pass
            # Also foreground the top-level page: an occluded Onshape tab
            # starves the iframe's animation frames the same way.
            try:
                top = find_page(port, document_url_contains or "cad.onshape.com/documents/")
                if top is not None:
                    with CDPClient(top["webSocketDebuggerUrl"]) as top_client:
                        top_client.call("Page.bringToFront", {})
            except Exception:
                pass
        time.sleep(poll_s)
    raise CDPError(f"editor iframe not ready within {timeout_s:.0f}s")


def extension_strip_icons(client: CDPClient) -> list[dict]:
    """Enumerate the right-edge extension strip icons (top page context).

    Icons are unlabeled <img> elements on a CDN; scenarios identify the
    node-editor extension by position (lowest strip entry today) or by an
    explicit index supplied from a fresh enumeration — never by a
    hard-coded coordinate.
    """
    raw = client.evaluate("""(() => {
      const vw = window.innerWidth;
      const els = [...document.querySelectorAll('div')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.x > vw - 90 && r.width > 20 && r.width < 90 && r.height > 20 && r.height < 90 && el.querySelector('img') && r.y > 200;
      }).sort((a, b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y);
      return JSON.stringify(els.map((el, i) => {
        const r = el.getBoundingClientRect();
        const img = el.querySelector('img');
        return { index: i, x: r.x + r.width / 2, y: r.y + r.height / 2,
                 src: img ? (img.getAttribute('src') || '') : '', title: el.title || '' };
      }));
    })()""")
    return json.loads(raw) if raw else []


def open_extension_panel(
    page_client: CDPClient,
    port: int = 9224,
    icon_index: int = -1,
    timeout_s: float = 120.0,
) -> dict:
    """Trusted-click the extension strip icon, then wait for the editor.

    ``icon_index=-1`` selects the lowest strip icon (the node editor in the
    owner's current Brave layout). Verify by enumeration first
    (``extension_strip_icons``) when the layout may have changed.
    """
    if find_editor_iframe(port) is not None:
        return wait_for_editor(port, timeout_s=timeout_s)
    icons = extension_strip_icons(page_client)
    if not icons:
        raise CDPError("no extension strip icons found on the page")
    icon = icons[icon_index]
    page_client.trusted_click(icon["x"], icon["y"])
    return wait_for_editor(port, timeout_s=timeout_s)


def reload_top_page(page_client: CDPClient) -> None:
    """Reload the top-level Onshape page (never an iframe target)."""
    page_client.call("Page.reload", {"ignoreCache": False})


def fire_and_poll(client: CDPClient, fire_expr: str, poll_expr: str, matches,
                  timeout_s: float = 90.0, poll_s: float = 3.0):
    """Fire an async expression, then poll a probe until ``matches``.

    For calls like loadGraph that can outlive one evaluate round-trip but
    still land: the fire call's result is best-effort, the poll is truth.
    """
    try:
        client.evaluate(fire_expr, timeout_s=35.0)
    except Exception:
        pass  # poll decides
    deadline = time.time() + timeout_s
    last = None
    while time.time() < deadline:
        last = client.evaluate(poll_expr)
        if matches(last):
            return last
        time.sleep(poll_s)
    raise CDPError(f"poll did not match within {timeout_s:.0f}s; last={last!r}")
