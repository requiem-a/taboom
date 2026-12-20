"""Measure TabOOM archive latency with a disposable backend, extension and browser.

Runs real Chromium (or Edge) against the real MV3 extension and a disposable
SQLite backend, opening local fixture pages of three DOM weights. The extension
is instrumented from its own page context so the report includes the browser API
share (text extraction, tab lookups, tab close) in addition to wall-clock time.

Usage:
    python tests/archive-benchmark.py
    TABLOOM_CHROMIUM="C:\\...\\msedge.exe" python tests/archive-benchmark.py

Requires Python Playwright and a Chromium build (the same prerequisites as
tests/browser-backend.py). No installed browser profile or model service is used;
the fixture pages are served from loopback and the temporary profile is deleted.
"""
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EXTENSION_ID = "idmhanbmflcepmihpaclmdiaekddehhm"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

LIGHT_PARA = "这是用于测量归档耗时的中文正文段落，包含一般新闻常见的叙述内容。" * 2
LIGHT_BODY = "".join(f"<p>{LIGHT_PARA}</p>" for _ in range(30))
HEAVY_BODY = LIGHT_BODY + "".join(f"<p>{LIGHT_PARA}</p>" for _ in range(90)) + "".join(
    f"<div class='block{i}'><span>补充节点</span><p>性能测试填充段落。</p></div>" for i in range(700))
XL_BODY = LIGHT_BODY + "".join(f"<p>{LIGHT_PARA}</p>" for _ in range(90)) + "".join(
    f"<div class='xblock{i}'><span>节点</span><em>填充</em><p>超大页面填充段落。</p></div>" for i in range(2600))

SCENARIOS = {
    "light-100": (100, "light", True, False),
    "light-200": (200, "light", True, False),
    "heavy-60": (60, "heavy", True, False),
    "xl-30": (30, "xl", True, False),
    "url-only-100": (100, "light", False, False),
    "close-100": (100, "light", True, True),
    "close-100-repeat": (100, "light", True, True),
}


def chromium_path():
    explicit = os.environ.get("TABLOOM_CHROMIUM")
    if explicit:
        return Path(explicit)
    cache = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".cache"))) / "ms-playwright"
    for directory in sorted(cache.glob("chromium-*"), reverse=True):
        for suffix in ("chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome"):
            path = directory / suffix
            if path.is_file():
                return path
    raise RuntimeError("Set TABLOOM_CHROMIUM to a Chromium executable")


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        kind = self.path.strip("/").split("/")[0] if "/" in self.path.strip("/") else "light"
        title = {"xl": "超大页面", "heavy": "重型页面"}.get(kind, "轻量页面")
        body = {"xl": XL_BODY, "heavy": HEAVY_BODY}.get(kind, LIGHT_BODY)
        content = f"""<!doctype html><meta charset="utf-8"><title>测试标题{title}</title>
<nav><a href='/'>导航</a></nav><main><article><h1>测试标题{title}</h1>{body}</article></main>
<footer>页脚</footer>""".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, *args):
        pass


def request(base, path, token=None, body=None, key=None):
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    if key:
        headers["Idempotency-Key"] = key
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, headers=headers)
    try:
        with OPENER.open(req, timeout=60) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


INSTRUMENT = """
() => {
  const bench = globalThis.__bench = { execMs: 0, execN: 0, getMs: 0, getN: 0, removeMs: 0, removeN: 0,
    windowRemoveMs: 0, windowRemoveN: 0, uploadMs: 0, uploadN: 0, fetchMs: 0, fetchN: 0 };
  const wrap = (obj, name, msKey, nKey) => {
    try {
      const original = obj[name].bind(obj);
      obj[name] = (...args) => {
        const start = performance.now();
        const value = original(...args);
        const finish = () => { globalThis.__bench[msKey] += performance.now() - start; globalThis.__bench[nKey] += 1; };
        if (value && typeof value.then === 'function') value.then(finish, finish);
        return value;
      };
    } catch {}
  };
  wrap(chrome.scripting, 'executeScript', 'execMs', 'execN');
  wrap(chrome.tabs, 'get', 'getMs', 'getN');
  wrap(chrome.tabs, 'remove', 'removeMs', 'removeN');
  wrap(chrome.windows, 'remove', 'windowRemoveMs', 'windowRemoveN');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (...args) => {
    const upload = String(args[0]).includes('/batches');
    const start = performance.now();
    const value = originalFetch(...args);
    const finish = () => {
      const elapsed = performance.now() - start;
      globalThis.__bench.fetchMs += elapsed; globalThis.__bench.fetchN += 1;
      if (upload) { globalThis.__bench.uploadMs += elapsed; globalThis.__bench.uploadN += 1; }
    };
    value.then(finish, finish);
    return value;
  };
  return globalThis.__bench;
}
"""

POLL = """async () => {
  const started = performance.now();
  const result = await (await import('./backend-agent.js')).pollOnce();
  return { result, totalMs: performance.now() - started, bench: { ...globalThis.__bench } };
}"""


def open_tabs(page, base, count, kind, window_size=20):
    window_ids = []
    for start in range(0, count, window_size):
        chunk = [f"{base}/{kind}/{i}" for i in range(start, min(start + window_size, count))]
        window_ids.append(page.evaluate("urls => chrome.windows.create({url: urls, focused: false}).then(w => w.id)", chunk))
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            loading = page.evaluate("""async () => (await chrome.tabs.query({})).filter(t => t.url && t.url.startsWith('http://127.0.0.1:') && t.status !== 'complete').length""")
            if loading == 0:
                break
            time.sleep(0.1)
    return window_ids


def close_windows(page, window_ids):
    page.evaluate("ids => Promise.all(ids.map(id => chrome.windows.remove(id).catch(() => {})))", window_ids)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        remaining = page.evaluate("""async () => (await chrome.tabs.query({})).filter(t => t.url && t.url.startsWith('http://127.0.0.1:')).length""")
        if remaining == 0:
            return
        time.sleep(0.1)


def run_scenario(page, backend, token, profile_id, fixture, name):
    count, kind, read_text, close = SCENARIOS[name]
    window_ids = open_tabs(page, fixture, count, kind)
    page.evaluate("""() => { const b = globalThis.__bench;
      for (const key of ['execMs','execN','getMs','getN','removeMs','removeN','windowRemoveMs','windowRemoveN','uploadMs','uploadN','fetchMs','fetchN']) b[key] = 0; }""")
    status, envelope = request(backend, "/api/v1/commands", token, {
        "profileId": profile_id, "type": "capture",
        "payload": {"close": close, "readText": read_text},
    }, f"bench-{name}-{uuid.uuid4()}")
    assert status == 202, envelope
    command_id = envelope["data"]["id"]
    dispatched = time.perf_counter()
    polled = page.evaluate(POLL)
    deadline = time.monotonic() + 90
    while True:
        _, envelope = request(backend, "/api/v1/commands/" + command_id, token)
        final = envelope["data"]
        if final["status"] in ("succeeded", "failed", "unknown", "cancelled"):
            break
        if final["status"] == "queued":
            page.evaluate(POLL)
        if time.monotonic() > deadline:
            raise AssertionError({**final, "note": "benchmark command did not finish"})
        time.sleep(0.1)
    elapsed_ms = (time.perf_counter() - dispatched) * 1000
    assert final["status"] == "succeeded", final
    result = final["result"]
    payload_chars = 0
    if result.get("batchId"):
        _, envelope = request(backend, f"/api/v1/batches/{result['batchId']}?includeText=true", token)
        payload_chars = sum(len(tab.get("text") or "") for win in envelope["data"]["windows"] for tab in win["tabs"])
    bench = polled["bench"]
    row = {
        "scenario": name, "tabs": count, "kind": kind, "readText": read_text, "close": close,
        "total_ms": round(elapsed_ms, 1), "per_tab_ms": round(elapsed_ms / count, 2),
        "extract_ms": round(bench["execMs"], 1), "extract_calls": bench["execN"],
        "tab_get_ms": round(bench["getMs"], 1), "tab_get_calls": bench["getN"],
        "tab_close_ms": round(bench["removeMs"], 1), "tab_close_calls": bench["removeN"],
        "window_close_ms": round(bench["windowRemoveMs"], 1), "window_close_calls": bench["windowRemoveN"],
        "upload_ms": round(bench["uploadMs"], 1), "upload_calls": bench["uploadN"],
        "payload_kchars": round(payload_chars / 1000, 1),
        "closed": result.get("closed"), "kept": result.get("kept"), "skipped": result.get("skipped"),
        "status": final["status"],
    }
    print(json.dumps(row, ensure_ascii=False), flush=True)
    close_windows(page, window_ids)
    return row


def main():
    executable = chromium_path()
    node = os.environ.get("TABLOOM_NODE") or shutil.which("node")
    if not node:
        raise RuntimeError("Node.js is required")
    fixture_server = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
    threading.Thread(target=fixture_server.serve_forever, daemon=True).start()
    fixture = f"http://127.0.0.1:{fixture_server.server_port}"
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    backend = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="taboom-archive-bench-") as temporary:
        workspace = Path(temporary)
        extension = workspace / "extension"
        shutil.copytree(ROOT / "extension", extension)
        manifest_file = extension / "manifest.json"
        manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
        manifest["host_permissions"] = ["http://127.0.0.1/*"]
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        data_dir = workspace / "server-data"
        server = subprocess.Popen(
            [node, str(ROOT / "server/main.mjs"), "--data-dir", str(data_dir), "--port", str(port)],
            cwd=str(ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                try:
                    if request(backend, "/health")[0] == 200:
                        break
                except (OSError, urllib.error.URLError):
                    pass
                time.sleep(0.1)
            token = (data_dir / "controller.token").read_text(encoding="utf-8").strip()
            with sync_playwright() as playwright:
                context = playwright.chromium.launch_persistent_context(
                    str(workspace / "profile"), executable_path=str(executable), headless=True,
                    args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}",
                          "--no-first-run", "--no-default-browser-check"])
                try:
                    page = context.new_page()
                    page.goto(f"chrome-extension://{EXTENSION_ID}/options.html")
                    page.wait_for_selector("button[type=submit]:enabled")
                    page.locator("#name").fill("Bench")
                    page.locator("#port").fill(str(port))
                    page.locator("#token").fill(token)
                    page.locator("button[type=submit]").click()
                    page.locator("#status").filter(has_text="已登记").wait_for(timeout=8000)
                    profile_id = page.evaluate("async () => (await import('./store.js')).initProfile().then(p => p.id)")
                    # Stop the 30-second fallback alarm so concurrent polls cannot steal a benchmark command mid-run.
                    page.wait_for_timeout(500)
                    page.evaluate("() => chrome.alarms.clear('tabloom-backend')")
                    page.evaluate(INSTRUMENT)
                    rows = [run_scenario(page, backend, token, profile_id, fixture, name) for name in SCENARIOS]
                    print("SUMMARY " + json.dumps({"browser": executable.name, "rows": rows}, ensure_ascii=False), flush=True)
                finally:
                    context.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
            fixture_server.shutdown()
            fixture_server.server_close()


if __name__ == "__main__":
    main()
