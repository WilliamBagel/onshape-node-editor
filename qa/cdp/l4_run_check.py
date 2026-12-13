"""L4 live check: Build -> Upload -> Run against the owner's Onshape.

Drives the already-open, signed-in Brave session over CDP (see
brave_cdp.py for the rules and docs/proofs/cdp-e2e-process.md for the
process). Asserts on the editor's own log lines — never on screenshots
alone — and exits non-zero unless Run reports the feature inserted or
updated in the open Part Studio.

Usage (Hermes venv python, which has websockets):

    ONSHAPE_DOC_ID=<doc> GRAPH_JSON=qa/fixtures/testcubechamfer-graph.json \
      python qa/cdp/l4_run_check.py

Env:
  BRAVE_CDP_PORT   CDP port (default 9224)
  ONSHAPE_DOC_ID   document id substring to locate the Onshape page
                   (default: first cad.onshape.com/documents page)
  GRAPH_JSON       graph JSON to load before the run (default: none)
  EXPECT_NODES     node count after load (default: from GRAPH_JSON)
  EXT_ICON_INDEX   extension strip index to open the panel (default -1)

Artifacts (DOM dumps + screenshots) land in
~/.hermes/cache/scratch/cdp-e2e/<timestamp>/ (override CDP_ARTIFACTS).
"""

from __future__ import annotations

import base64
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from brave_cdp import (  # noqa: E402
    CDPClient,
    CDPError,
    find_page,
    open_extension_panel,
    wait_for_editor,
)

PORT = int(os.environ.get("BRAVE_CDP_PORT", "9224"))
DOC_ID = os.environ.get("ONSHAPE_DOC_ID", "")
GRAPH_JSON = os.environ.get("GRAPH_JSON", "")
ARTIFACTS = Path(os.environ.get(
    "CDP_ARTIFACTS",
    str(Path.home() / ".hermes/cache/scratch/cdp-e2e" / time.strftime("%Y%m%dT%H%M%S")),
))
ARTIFACTS.mkdir(parents=True, exist_ok=True)
FAILURES: list[str] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    print(f"{'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail else ""))
    if not ok:
        FAILURES.append(label)


def log_tail(client: CDPClient, marker: str, timeout_s: float = 60.0) -> bool:
    """Poll the editor DOM until ``marker`` appears in its text."""
    expr = f"document.body.innerText.includes({json.dumps(marker)})"
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            if client.evaluate(expr) is True:
                return True
        except CDPError:
            pass
        time.sleep(2.0)
    return False


def click_button(client: CDPClient, label: str) -> bool:
    """Click an in-editor button by visible text (in-iframe JS click)."""
    return client.evaluate(f"""(() => {{
      const els = [...document.querySelectorAll('button, div[role=button], [data-testid]')];
      const el = els.find(e => (e.innerText || e.textContent || '').trim() === {json.dumps(label)});
      if (!el) return false;
      el.click();
      return true;
    }})()""") is True


def dump(client: CDPClient, name: str) -> None:
    try:
        text = client.evaluate("document.body.innerText.slice(-6000)")
        (ARTIFACTS / f"{name}.txt").write_text(str(text))
    except Exception as exc:  # artifacts are best-effort evidence
        print(f"WARN dump {name}: {exc}")


def screenshot(client: CDPClient, name: str) -> None:
    try:
        result = client.call("Page.captureScreenshot", {"format": "png"})
        data = result.get("data")
        if data:
            (ARTIFACTS / f"{name}.png").write_bytes(base64.b64decode(data))
    except Exception as exc:
        print(f"WARN screenshot {name}: {exc}")


def main() -> int:
    fragment = f"cad.onshape.com/documents/{DOC_ID}" if DOC_ID else "cad.onshape.com/documents/"
    page_target = find_page(PORT, fragment)
    check("Onshape page target found", page_target is not None, page_target.get("url", "") if page_target else "")
    if page_target is None:
        return finish()

    with CDPClient(page_target["webSocketDebuggerUrl"]) as page:
        page.call("Runtime.enable", {})
        try:
            editor_target = open_extension_panel(
                page, PORT, icon_index=int(os.environ.get("EXT_ICON_INDEX", "-1")),
            )
            check("editor iframe ready", editor_target is not None, editor_target.get("url", ""))
        except CDPError as exc:
            check("editor iframe ready", False, str(exc))
            dump(page, "00-page")
            screenshot(page, "00-page")
            return finish()

    with CDPClient(editor_target["webSocketDebuggerUrl"]) as ed:
        nodes_before = ed.evaluate("window.editor ? window.editor.getNodes().length : -1")
        print(f"editor nodes before: {nodes_before}")
        dump(ed, "01-before")

        if GRAPH_JSON:
            graph_text = Path(GRAPH_JSON).read_text()
            expected = len(json.loads(graph_text)["nodes"])
            backup = ed.evaluate("JSON.stringify(window.controls.serializeGraph())")
            if backup:
                (ARTIFACTS / "graph-backup-before-load.json").write_text(str(backup))
            # Fire-and-poll: loadGraph takes a JSON *string* (not an object)
            # and can outlive one evaluate round-trip.
            fire = f"window.controls.loadGraph({json.dumps(graph_text)})"
            try:
                ed.evaluate(fire, timeout_s=35.0)
            except Exception:
                pass
            deadline = time.time() + 90
            loaded = False
            while time.time() < deadline:
                try:
                    if ed.evaluate("window.editor.getNodes().length") == expected:
                        loaded = True
                        break
                except CDPError:
                    pass
                time.sleep(3.0)
            check(f"graph loaded ({expected} nodes)", loaded, f"before={nodes_before}")
            dump(ed, "02-loaded")

        check("Build button present", click_button(ed, "Build"))
        check("Built FeatureScript logged", log_tail(ed, "Built FeatureScript"))
        dump(ed, "03-built")

        check("Upload button present", click_button(ed, "Upload"))
        # Overwrite confirmation, when the target already has content.
        time.sleep(3)
        clicked_confirm = click_button(ed, "Confirm") or click_button(ed, "Overwrite")
        if clicked_confirm:
            print("confirmed Upload overwrite dialog")
        check("Wrote ... to Feature Studio logged", log_tail(ed, "to Feature Studio"))
        dump(ed, "04-uploaded")

        # Drive25 lesson: the Feature Studio needs ~90s to build server-side
        # before its specs resolve; an immediate Run fails the namespace
        # stage even though Upload succeeded. Wait, then Run.
        print("waiting 90s for Feature Studio build...")
        time.sleep(90)

        # Fetch hook (drive25/26 lesson): Run insert failures do NOT reliably
        # surface in the log panel scrape — the server's 400 body is the
        # evidence. Capture non-GET /partstudios/ traffic before clicking Run
        # and assert on the actual insert POST + status.
        try:
            ed.evaluate("""(() => {
              window.__l4net = [];
              const orig = window.fetch;
              window.fetch = async (...args) => {
                const res = await orig(...args);
                try {
                  const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
                  const method = ((args[1] && args[1].method) || (args[0] && args[0].method) || 'GET').toUpperCase();
                  if (url.includes('/partstudios/') && method !== 'GET') {
                    const bodyText = res.clone ? await res.clone().text().catch(() => '') : '';
                    window.__l4net.push({ method, url: url.split('/partstudios/')[1] || url,
                      status: res.status, body: bodyText.slice(0, 600) });
                  }
                } catch {}
                return res;
              };
              return 'hook installed';
            })()""", timeout_s=15.0)
        except Exception as exc:
            print(f"fetch hook install failed (continuing on log markers): {exc}")

        check("Run button present", click_button(ed, "Run"))
        inserted = log_tail(ed, "Inserted", timeout_s=90) or log_tail(ed, "Updated feature", timeout_s=10)
        net_entries = []
        try:
            raw_net = ed.evaluate("JSON.stringify(window.__l4net || [])")
            net_entries = json.loads(str(raw_net)) if raw_net else []
        except Exception:
            pass
        insert_ok = any(
            e.get("method") == "POST" and e.get("status") == 200 and "/features" in e.get("url", "")
            for e in net_entries if isinstance(e, dict)
        )
        check("Run insert POST returned 200 (fetch hook)", insert_ok,
              "; ".join(f"{e.get('method')} ...{e.get('url','')[-60:]} -> {e.get('status')}" for e in net_entries if isinstance(e, dict)) or "no captured Part Studio writes")
        dump(ed, "05-after-run")
        screenshot(ed, "05-after-run")
        check("Run inserted/updated feature in Part Studio", inserted or insert_ok)
        if not inserted:
            tail = ed.evaluate("document.body.innerText.slice(-3000)")
            print("--- editor log tail ---\n" + str(tail)[-3000:])

    return finish()


def finish() -> int:
    print(f"\nartifacts: {ARTIFACTS}")
    if FAILURES:
        print(f"L4 RUN CHECK FAIL ({len(FAILURES)}): {', '.join(FAILURES)}")
        return 1
    print("L4 RUN CHECK PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
