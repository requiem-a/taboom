"""Real Chromium-to-SQLite integration using disposable profiles and loopback fixtures.

Run with Python Playwright installed. TABLOOM_CHROMIUM and TABLOOM_NODE may
override executable discovery. No installed browser profile or model service is used.
"""
import json
import os
import re
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
EXTENSION_ID = "idmhanbmflcepmihpaclmdiaekddehhm"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def chromium_path():
    explicit = os.environ.get("TABLOOM_CHROMIUM")
    if explicit:
        path = Path(explicit)
        if not path.is_file():
            raise RuntimeError("TABLOOM_CHROMIUM is not a file")
        return path
    cache = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".cache"))) / "ms-playwright"
    for directory in sorted(cache.glob("chromium-*"), reverse=True):
        for suffix in ("chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome"):
            path = directory / suffix
            if path.is_file():
                return path
    for name in ("chromium", "chromium-browser", "google-chrome"):
        found = shutil.which(name)
        if found:
            return Path(found)
    raise RuntimeError("Set TABLOOM_CHROMIUM to a Chromium executable")


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        draft = '<textarea aria-label="Draft"></textarea>' if self.path == "/draft" else ""
        article = "原始网页正文，标签归档之后仍可检索。" * 50
        content = f'<!doctype html><meta charset="utf-8"><title>Fixture {self.path}</title><main><h1>测试文章</h1><p>{article}</p></main>{draft}'.encode()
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
        with OPENER.open(req, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def command(base, credential, profile_id, kind, payload, key):
    status, value = request(base, "/api/v1/commands", credential,
                            {"profileId": profile_id, "type": kind, "payload": payload}, key)
    assert status == 202, "Command was not accepted"
    return value["data"]


def await_command(base, credential, cmd, page):
    polled = None
    for _ in range(60):
        polled = page.evaluate("async () => (await import('./backend-agent.js')).pollOnce()")
        _, envelope = request(base, "/api/v1/commands/" + cmd["id"], credential)
        value = envelope["data"]
        if value["status"] in ("succeeded", "failed", "unknown", "cancelled"):
            assert value["status"] == "succeeded", "Browser command did not succeed"
            return value
        time.sleep(0.15)
    diagnostic = page.evaluate("async()=>{const m=await import('./backend-agent.js');const c=(await chrome.storage.local.get('backendAgent')).backendAgent;let h;try{h=await new (await import('./backend-client.js')).BackendClient(c).heartbeat()}catch(e){h={error:e.message}}return {agent:await m.agentStatus(),heartbeat:h,userAgent:navigator.userAgent}}")
    raise AssertionError("Browser command timed out: " + json.dumps({"status": value["status"], "poll": polled, "diagnostic": diagnostic}, ensure_ascii=True))


def webtabs(page):
    return page.evaluate("async () => (await chrome.tabs.query({})).filter(t=>t.url?.startsWith('http://127.0.0.1:')).map(t=>({id:t.id,url:t.url,pinned:t.pinned,windowId:t.windowId})).sort((a,b)=>a.id-b.id)")


def check_web_capture(context, backend, profile_id, data_dir, agent, fixture_url):
    """Exercise the real web client against the disposable backend, without forcing a poll."""
    page = context.new_page()
    page.set_default_timeout(8000)
    page.route("https://**/*", lambda route: route.abort())
    page.goto("http://localhost:5173/", wait_until="domcontentloaded")
    page.get_by_role("dialog", name="连接本机后端").wait_for()
    assert "Demo" not in page.locator("body").inner_text()
    page.locator("#taboom-base-url").fill(backend)
    with page.expect_file_chooser() as chooser:
        page.get_by_role("button", name="选择令牌文件").click()
    chooser.value.set_files(str(data_dir / "controller.token"))
    page.get_by_role("button", name="验证并连接本机后端").click()
    page.get_by_text("Live 已连接", exact=True).wait_for()
    page.get_by_role("button", name=re.compile("出现标签数 5 ")).wait_for()
    capture = page.get_by_role("button", name="立刻归档", exact=True)
    page.get_by_role("button", name="窗口整理").click()
    profile = page.get_by_role("region", name=re.compile(r"(Chrome|Edge) · ProfileB"))
    page.get_by_role("region", name=re.compile(r"(Chrome|Edge) · ProfileA")).get_by_text(re.compile("6 个可归档网页")).wait_for()
    target = agent.evaluate("url => chrome.windows.create({url,focused:false})", fixture_url + "/selected")
    row = profile.locator(".window-entry").filter(has_text="Fixture /selected")
    row.locator(".window-toggle").click()
    row.get_by_role("list").get_by_text("Fixture /selected").wait_for()
    row.get_by_role("button", name="归档此窗口").click()
    dialog = page.get_by_role("dialog", name="立刻归档")
    assert page.locator("#capture-profile-select").input_value() == profile_id
    selected = dialog.get_by_role("checkbox", name=f"选择窗口 #{target['id']}", exact=True)
    assert selected.is_checked()
    submit = dialog.get_by_role("button", name="开始归档")
    dialog.get_by_role("button", name="全选可归档窗口").click()
    assert dialog.locator(".window-row input:checked").count() == 2
    dialog.get_by_role("button", name="清空选择").click()
    assert submit.is_disabled()
    selected.check()
    other = agent.evaluate("url => chrome.windows.create({url,focused:false})", fixture_url + "/later")
    later = dialog.get_by_role("checkbox", name=f"选择窗口 #{other['id']}", exact=True)
    later.wait_for()
    assert not later.is_checked()
    later.check()
    agent.evaluate("id => chrome.windows.remove(id)", other["id"])
    dialog.get_by_text(re.compile("所选窗口已关闭")).wait_for()
    assert submit.is_disabled()
    dialog.get_by_role("button", name="移除失效的选择").click()
    assert selected.is_checked()
    before = webtabs(agent)
    # The agent can finish before Playwright reopens the modal. Hold the console's
    # status reads until we've checked the queued state, without changing responses.
    reads = []
    command_reads = backend + "/api/v1/commands**"
    def hold_reads(route):
        if route.request.method == "GET":
            reads.append(route)
        else:
            route.continue_()
    page.route(command_reads, hold_reads)
    with page.expect_response(lambda r: r.url == backend + "/api/v1/commands" and r.request.method == "POST") as submitted:
        submit.click()
    assert submitted.value.json()["data"]["payload"]["close"] is False
    assert submitted.value.json()["data"]["payload"]["windowIds"] == [target["id"]]
    started = time.monotonic()
    command_id = submitted.value.json()["data"]["id"]
    progress = page.get_by_role("region", name="归档动态")
    progress.get_by_text(re.compile("等待扩展领取|准备归档|正在保存标签")).wait_for()
    capture.click()
    page.locator("#capture-profile-select").select_option(value=profile_id)
    assert page.get_by_role("button", name="归档进行中").is_disabled()
    page.get_by_role("button", name="取消", exact=True).click()
    page.unroute(command_reads, hold_reads)
    for route in reads:
        route.continue_()
    page.reload(wait_until="domcontentloaded")
    # The console posts a hint that wakes the extension immediately; without that
    # bridge the command would wait for the next 30-second alarm tick.
    progress.get_by_text(re.compile("已归档 1 个标签.*关闭 0 个.*保留 1 个")).wait_for(timeout=12000)
    controller = (data_dir / "controller.token").read_text(encoding="utf-8").strip()
    _, envelope = request(backend, "/api/v1/commands/" + command_id, controller)
    assert envelope["data"]["status"] == "succeeded"
    batch_id = envelope["data"]["result"]["batchId"]
    _, archive = request(backend, "/api/v1/batches/" + batch_id, controller)
    assert [win["id"] for win in archive["data"]["windows"]] == [target["id"]]
    assert webtabs(agent) == before
    print("PASS live window discovery, profile isolation, selection changes and single-window archive.")
    elapsed = time.monotonic() - started
    assert elapsed < 12, f"Queued command waited {elapsed:.1f}s for the extension; the dashboard bridge did not wake it"
    page.get_by_role("button", name=re.compile("出现标签数 6 ")).wait_for()
    progress.get_by_role("button", name="查看本次归档").click()
    page.get_by_role("button", name="恢复此窗口", exact=True).wait_for()
    print(f"PASS web: no seeded data, queued progress, duplicate prevention, reload, immediate extension wake-up ({elapsed:.1f}s), automatic counts and batch link.")
    page.get_by_role("button", name="窗口整理").click()
    profile.get_by_role("button", name="选择多个窗口").click()
    dialog.get_by_role("checkbox", name=re.compile("归档确认落盘后")).check()
    picker = page.locator("#capture-profile-select")
    picker.select_option(index=0 if picker.locator("option").first.get_attribute("value") != profile_id else 1)
    assert not dialog.get_by_role("checkbox", name=re.compile("归档确认落盘后")).is_checked()
    assert selected.count() == 0
    picker.select_option(value=profile_id)
    dialog.get_by_text(re.compile("已选 2 / 2 个窗口")).wait_for()
    with page.expect_response(lambda r: r.url == backend + "/api/v1/commands" and r.request.method == "POST") as multi:
        submit.click()
    multi_cmd = multi.value.json()["data"]
    expected = sorted(set(tab["windowId"] for tab in before))
    assert multi_cmd["payload"]["windowIds"] == expected
    result = await_command(backend, controller, multi_cmd, agent)
    _, archive = request(backend, "/api/v1/batches/" + result["result"]["batchId"], controller)
    assert sorted(win["id"] for win in archive["data"]["windows"]) == expected
    assert webtabs(agent) == before
    print("PASS switching Profiles clears close preferences and multi-window capture preserves both windows.")


def stop_process(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=10)


def main():
    executable = chromium_path()
    node = os.environ.get("TABLOOM_NODE") or shutil.which("node")
    if not node:
        raise RuntimeError("Node.js is required")
    fixture = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
    threading.Thread(target=fixture.serve_forever, daemon=True).start()
    fixture_url = f"http://127.0.0.1:{fixture.server_port}"
    server = None
    contexts = []
    try:
        with ExitStack() as cleanup:
            temporary = cleanup.enter_context(tempfile.TemporaryDirectory(prefix="tabloom-backend-browser-"))
            workspace = Path(temporary)
            extension = workspace / "extension"
            shutil.copytree(ROOT / "extension", extension)
            manifest_file = extension / "manifest.json"
            manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
            manifest["host_permissions"] = ["http://127.0.0.1/*"]
            manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                port = listener.getsockname()[1]
            backend = f"http://127.0.0.1:{port}"
            data_dir = workspace / "server-data"
            args = [node, str(ROOT / "server/main.mjs"), "--data-dir", str(data_dir), "--port", str(port)]
            test_web = os.environ.get("TABOOM_TEST_WEB") == "1"
            if test_web:
                args.extend(["--ui-origin", "http://localhost:5173"])
            server = subprocess.Popen(args,
                                      cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            cleanup.callback(stop_process, server)
            deadline = time.monotonic() + 20
            while True:
                try:
                    if request(backend, "/health")[0] == 200:
                        break
                except (OSError, urllib.error.URLError):
                    pass
                if time.monotonic() > deadline or server.poll() is not None:
                    raise RuntimeError("Disposable backend did not become ready")
                time.sleep(0.1)
            credential = (data_dir / "controller.token").read_text(encoding="utf-8").strip()
            with sync_playwright() as playwright:
                try:
                    dashboards = []
                    for name in ("ProfileA", "ProfileB"):
                        context = playwright.chromium.launch_persistent_context(
                            str(workspace / name), executable_path=str(executable), headless=True,
                            args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}", "--no-first-run", "--no-default-browser-check"],
                        )
                        contexts.append(context)
                        page = context.new_page()
                        page.goto(f"chrome-extension://{EXTENSION_ID}/options.html")
                        page.wait_for_selector('button[type=submit]:enabled')
                        page.locator('#name').fill(name)
                        page.locator('#port').fill(str(port))
                        page.locator('#token').fill(credential)
                        page.locator('button[type=submit]').click()
                        page.locator('#status').filter(has_text='已登记').wait_for(timeout=8000)
                        assert page.locator('#token').input_value() == ''
                        dashboards.append(page)
                    a, b = dashboards
                    me_a = a.evaluate("async()=> (await import('./store.js')).initProfile()")
                    me_b = b.evaluate("async()=> (await import('./store.js')).initProfile()")
                    assert me_a["id"] != me_b["id"], "Disposable profiles share an identity"
                    # Duplicate article in two separate A windows, plus protected pin/draft pages.
                    article = contexts[0].new_page()
                    article.goto(fixture_url + "/article")
                    pinned = contexts[0].new_page()
                    pinned.goto(fixture_url + "/pinned")
                    draft = contexts[0].new_page()
                    draft.goto(fixture_url + "/draft")
                    draft.locator("textarea").fill("unsaved-private-draft-marker")
                    a.evaluate("async url => {const tab=(await chrome.tabs.query({})).find(t=>t.url===url);await chrome.tabs.update(tab.id,{pinned:true});}", fixture_url + "/pinned")
                    a.evaluate("url => chrome.windows.create({url,focused:false})", fixture_url + "/article")
                    b_article = contexts[1].new_page()
                    b_article.goto(fixture_url + "/article")
                    time.sleep(0.3)
                    first = command(backend, credential, me_a["id"], "capture", {"close": True, "readText": True}, "a-save")
                    captured_a = await_command(backend, credential, first, a)
                    assert captured_a["result"]["closed"] == 2, "Unprotected article tabs were not closed"
                    assert captured_a["result"]["kept"] == 2, "Pinned/draft tabs were not protected"
                    assert sorted(tab["url"] for tab in webtabs(a)) == sorted([fixture_url + "/pinned", fixture_url + "/draft"])
                    assert draft.locator("textarea").input_value() == "unsaved-private-draft-marker"
                    batch_a_id = captured_a["result"]["batchId"]
                    _, saved_a = request(backend, f"/api/v1/batches/{batch_a_id}?includeText=true", credential)
                    saved_a = saved_a["data"]
                    tabs_a = [tab for win in saved_a["windows"] for tab in win["tabs"]]
                    assert saved_a["profileId"] == me_a["id"]
                    assert len(saved_a["windows"]) == 2 and len(tabs_a) == 4
                    assert all("原始网页正文" in tab.get("text", "") for tab in tabs_a)
                    assert all("unsaved-private-draft-marker" not in tab.get("text", "") for tab in tabs_a)
                    with a.expect_download() as download:
                        a.locator("#export").click()
                    exported = json.loads(download.value.path().read_text(encoding="utf-8"))
                    assert exported["format"] == "tabloom-1"
                    assert [batch["id"] for batch in exported["batches"]] == [batch_a_id]
                    assert credential not in json.dumps(exported)
                    assert sum(tab["url"] == fixture_url + "/article" for tab in tabs_a) == 2
                    second = command(backend, credential, me_b["id"], "capture", {"close": False, "readText": True}, "b-save")
                    await_command(backend, credential, second, b)
                    b_before = webtabs(b)
                    _, stats = request(backend, "/api/v1/stats", credential)
                    counts = stats["data"]["counts"]
                    assert counts["profiles"] == 2 and counts["windows"] == 3 and counts["tabs"] == 5 and counts["pages"] == 3
                    _, pages = request(backend, "/api/v1/pages", credential)
                    duplicate = next(page for page in pages["data"]["items"] if page["url"] == fixture_url + "/article")
                    assert len(duplicate["occurrences"]) == 3 and duplicate["windows"] == 3
                    status, _ = request(backend, "/api/v1/commands", credential,
                        {"profileId": me_b["id"], "type": "restore", "payload": {"batchId": batch_a_id}}, "wrong-restore")
                    assert status == 409, "Cross-profile restore was accepted"
                    b_token = b.evaluate("async()=> (await chrome.storage.local.get('backendAgent')).backendAgent.token")
                    status, _ = request(backend, f"/api/v1/profiles/{me_a['id']}/commands/claim", b_token, {})
                    assert status in (401, 403), "B credential could claim A commands"
                    restore = command(backend, credential, me_a["id"], "restore", {"batchId": batch_a_id}, "a-restore")
                    restored = await_command(backend, credential, restore, a)
                    assert restored["result"]["opened"] == 4
                    a.wait_for_function("async () => (await chrome.tabs.query({})).filter(t=>t.url?.startsWith('http://127.0.0.1:')).length === 6", timeout=5000)
                    assert len(webtabs(a)) == 6
                    assert sum(tab["url"] == fixture_url + "/article" for tab in webtabs(a)) == 2
                    assert webtabs(b) == b_before, "Restore changed another Profile"
                    print("PASS real Chromium backend flow: 2 disposable Profiles, 2 captures, 3 archived windows, 5 occurrences, 3 deduplicated pages, 4 restored tabs; pinned/draft protection and cross-Profile rejection verified.")
                    browser_name="Microsoft Edge" if "msedge" in executable.name.lower() else "Chrome-compatible Chromium"
                    print(f"No actual user profiles, helper wake calls, or model calls were used. Browser tested: {browser_name}.")
                    if test_web:
                        check_web_capture(contexts[1], backend, me_b["id"], data_dir, b, fixture_url)
                finally:
                    for context in reversed(contexts):
                        context.close()
                    contexts.clear()
                    server.terminate()
                    server.wait(timeout=10)
                    server = None
    finally:
        if server is not None:
            stop_process(server)
        fixture.shutdown()
        fixture.server_close()


if __name__ == "__main__":
    main()
