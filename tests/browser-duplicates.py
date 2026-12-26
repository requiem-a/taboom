"""Check the unpacked extension in a disposable Chromium-family profile with offline fixtures."""
import os
import json
import shutil
import tempfile
import time
from pathlib import Path
from playwright.sync_api import sync_playwright
from importlib.util import module_from_spec, spec_from_file_location

spec = spec_from_file_location("backend", Path(__file__).with_name("browser-backend.py"))
backend = module_from_spec(spec)
spec.loader.exec_module(backend)
extension = backend.ROOT / "extension"


def wait_for_install(context):
    # The install handler opens the options page. On Edge that can navigate
    # a newly created blank tab while the test is trying to load a fixture.
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        for tab in context.pages:
            if tab.url == f"chrome-extension://{backend.EXTENSION_ID}/options.html":
                tab.locator("button[type=submit]:enabled").wait_for(timeout=8000)
                return
        context.pages[0].wait_for_timeout(50)
    raise AssertionError("The unpacked extension did not finish installing")


def check_large_inventory(page):
    """Exercise the real rendering path without opening 1,209 browser tabs."""
    sample = page.evaluate("""async () => {
      const {inventoryDuplicates} = await import('./duplicates.js');
      const {showInventory, showSelection, renderGroups, renderHints} = await import('./duplicate-review.js');
      const tabs = [];
      const add = (url, title) => tabs.push({id:100000+tabs.length, index:tabs.length, title, url, discarded:true});
      for (let i=0;i<51;i++) add('https://linux.do/t/topic/'+(10+i%21)+(i<21?'':'/'+i), '主题 '+(10+i%21));
      for (let i=0;i<14;i++) add('https://wzyp.cn/product/'+i+'?sku='+i, '商品 '+(i%10));
      for (let i=0;i<5;i++) add('https://16688.com.cn/resource/'+i, '资源 '+(i%3));
      for (let i=0;i<1120;i++) {
        const key = i%900;
        add('https://site'+(key%100)+'.example/p?id='+key, '文章 '+key);
      }
      for (let i=0;i<19;i++) add('edge://settings', '设置');
      const start = performance.now();
      const snapshot = inventoryDuplicates([{type:'normal', id:1, tabs}]);
      const indexed = performance.now();
      showInventory(snapshot);
      document.getElementById('site').value = '';
      document.getElementById('kind').value = 'breakdown';
      renderHints(snapshot.review);
      renderGroups(snapshot, snapshot.groups, new Set(), () =>
        showSelection(snapshot, snapshot.groups, new Set(), new Set()));
      return {scan:Math.round(indexed-start), render:Math.round(performance.now()-indexed),
        heights:document.getElementById('groups').offsetHeight};
    }""")
    assert [page.locator("#"+key).inner_text() for key in ("tab-count", "total", "unique", "distinct", "remaining")] == [
        "1,209", "1,190", "970", "940", "1,190"]
    assert page.locator("#hints details").count() == 103
    assert page.locator("#hints .hint-entry").count() == 0
    assert page.locator("#groups article").count() == 220
    assert page.locator("#submit").is_disabled()
    for width in (1080, 390, 320):
        page.set_viewport_size({"width":width, "height":880})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert sample["heights"] > 0
    print(f"PASS: synthetic 1,209 tabs, 103 hosts, 220 exact groups. Index {sample['scan']} ms, DOM creation {sample['render']} ms")


fixtures = [
    "https://linux.do/t/topic/105",
    "https://linux.do/t/topic/105",
    "https://linux.do/t/topic/105/8",
    "https://linux.do/t/topic/105/24",
    "https://wzyp.cn/product/1?sku=green",
    "https://wzyp.cn/product/1?sku=green&utm_source=feed",
    "https://wzyp.cn/product/1?sku=red",
    "https://www.16688.com.cn/order",
    "https://www.16688.com.cn/order",
    "https://www.16688.com.cn/a",
    "https://www.16688.com.cn/b",
]
with tempfile.TemporaryDirectory() as profile, sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(
        profile, executable_path=str(backend.chromium_path()), headless=True,
        args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}",
              "--no-first-run", "--no-default-browser-check"])
    try:
        wait_for_install(ctx)
        ctx.route("https://**/*", lambda route: route.fulfill(
            status=200, content_type="text/html; charset=utf-8",
            body="<title>示例页面</title><p>测试内容</p>"))
        for url in fixtures:
            ctx.new_page().goto(url)
        options = next(tab for tab in ctx.pages if tab.url.endswith("/options.html"))
        with ctx.expect_page() as new_review:
            options.locator("#scan-only").click()
        page = new_review.value
        page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.locator("#review").wait_for()
        assert page.url.endswith("/duplicates.html#scan")
        assert page.locator("#cleanup").is_hidden()
        assert page.locator("#access").is_hidden()
        assert page.locator("#unique").inner_text() == "9"
        page.locator("#view-details").click()
        page.locator("#cleanup").wait_for()
        def read(selector):
            return page.locator(selector).inner_text()
        assert [read("#"+name) for name in ("total","extra","unique")] == ["11","2","9"]
        assert page.locator("#groups article").count() == 2
        assert page.locator("#groups article").filter(has_text="16688").locator("input:disabled").count() == 2
        assert [read("#"+name) for name in ("distinct","content-extra","suspected","independent")] == ["7","2","2","1"]
        assert page.locator("#hints details").count() == 3
        assert page.locator("#hints .hint-entry").count() == 0
        assert page.locator("#submit").is_disabled(), "No host permissions: all exact matches must stay open"
        if os.getenv("TABOOM_REVIEW_DIR"):
            page.set_viewport_size({"width":1080,"height":940})
            page.screenshot(path=str(Path(os.environ["TABOOM_REVIEW_DIR"])/"sites.png"), full_page=True)
        page.select_option("#site","linux.do")
        assert page.locator("#groups article").count() == 1
        page.locator("#hints summary").click()
        page.get_by_text("主题 #105 · 第 8 楼",exact=True).wait_for()
        assert "第 24 楼" in read("#hints")
        assert page.locator("#hints input").count() == 0
        assert not errors, errors
        for width in (1080,768,390,320):
            page.set_viewport_size({"width":width,"height":850})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if os.getenv("TABOOM_REVIEW_DIR"):
                page.screenshot(path=str(Path(os.environ["TABOOM_REVIEW_DIR"])/f"review-{width}.png"))
        page.select_option("#site","www.16688.com.cn")
        page.select_option("#kind","similar")
        assert "1 组 · 2 个网址" in read("#hint-count")
        page.select_option("#kind","breakdown")
        page.locator("#hints summary").click()
        page.get_by_text("交易或账户页",exact=True).wait_for()
        page.locator("#scan").click()
        page.locator("#review").wait_for()
        assert page.locator("#site").input_value() == "www.16688.com.cn"
        assert page.locator("#access").is_hidden() and page.locator("#cleanup").is_hidden()
        assert page.locator("#groups input").count() == 0
        assert page.locator("#unique").inner_text() == "9"
        page.locator("#view-details").click()
        page.locator("#cleanup").wait_for()
        assert page.locator("#groups article").count() == 1
        assert page.locator("#submit").is_disabled()
        assert sorted(p.url for p in ctx.pages if p.url.startswith("https:")) == sorted(fixtures)
        assert not errors, errors
        print("PASS: exact counts, forum floors, SKU, protected orders, read-only hints, filters and responsive layout")
        check_large_inventory(page)
        assert not errors, errors
    finally:
        ctx.close()


def serve_fixture(route):
    url = route.request.url
    title = "Linux.do 测试主题"
    body = '<article data-post-number="9" style="height:2800px">阅读位置</article>'
    if url.endswith("/77"):
        body = "<textarea>unsaved-draft-marker</textarea>"
    elif url.endswith("/99"):
        body = '<iframe src="https://other.example/form"></iframe>'
    elif url.endswith("/110"):
        body = '<div id="editor"></div>'
    elif url.endswith("/120"):
        body = '<iframe srcdoc="<textarea>nested-draft-marker</textarea>"></iframe>'
    elif "docs.example" in url or "guide.example" in url:
        title = "浏览器如何保留长文阅读进度与标签页分组"
        body = "相同标题示例"
    elif url.endswith("/form"):
        body = "<textarea>inaccessible-draft-marker</textarea>"
    elif "linux.do" in url and not url.endswith("/8"):
        body = '<article style="height:2800px">主题示例</article>'
    route.fulfill(status=200, content_type="text/html; charset=utf-8",
                  body=f'<!doctype html><meta charset="utf-8"><title>{title}</title>{body}')


# Only the temporary extension receives test host access. No browser permission
# prompts, real profiles, live website traffic or configured backend are needed.
with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
    unpacked = Path(temp) / "extension"
    shutil.copytree(extension, unpacked)
    manifest_file = unpacked / "manifest.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    manifest["host_permissions"] = ["https://linux.do/*", "https://docs.example/*"]
    manifest_file.write_text(json.dumps(manifest), encoding="utf-8")
    ctx = pw.chromium.launch_persistent_context(
        str(Path(temp) / "profile"), executable_path=str(backend.chromium_path()), headless=True,
        args=[f"--disable-extensions-except={unpacked}", f"--load-extension={unpacked}",
              "--no-first-run", "--no-default-browser-check"])
    try:
        wait_for_install(ctx)
        ctx.route("https://**/*", serve_fixture)
        forum = "https://linux.do/t/topic/105"
        guide = "https://docs.example/guide"
        urls = [forum + suffix for suffix in ["", "/8", "/24", "/77", "/88", "/99", "/110", "/120"]]
        urls += ["https://linux.do/t/topic/106", guide, guide, guide+"?utm_source=forum",
                 "https://guide.example/repost", *fixtures[4:9]]
        opened = []
        for url in urls:
            tab = ctx.new_page()
            tab.goto(url)
            opened.append(tab)
        opened[1].evaluate("window.scrollTo(0, 420)")
        opened[6].evaluate("""() => {
          const editor = document.querySelector('#editor').attachShadow({mode:'open'});
          editor.innerHTML = '<input>';
          editor.querySelector('input').value = 'shadow-draft-marker';
        }""")
        page = ctx.new_page()
        page.set_default_timeout(8000)
        errors, requests = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(f"chrome-extension://{backend.EXTENSION_ID}/options.html")
        page.evaluate("""async url => {
          const tab = (await chrome.tabs.query({})).find(t => t.url === url);
          await chrome.tabs.update(tab.id, {pinned:true});
        }""", forum+"/88")
        opened[2].bring_to_front()
        page.bring_to_front()
        ctx.on("request", lambda req: requests.append(req.url) if req.url.startswith(("https:", "http:")) else None)
        page.goto(f"chrome-extension://{backend.EXTENSION_ID}/duplicates.html")
        page.locator("#review").wait_for()
        assert page.locator("#groups article").count() == 2
        assert page.locator("#groups input:checked").count() == 1
        count_before = page.locator("#remaining").inner_text()
        page.locator("#similarity").click()
        assert page.locator("#cross-results details").count() == 1
        page.locator("#cross-results summary").click()
        page.locator("#cross-results .hint-entry").first.wait_for()
        assert page.locator("#cross-results input").count() == 0
        assert page.locator("#remaining").inner_text() == count_before
        assert page.locator("#groups input:checked").count() == 1
        page.select_option("#site", "wzyp.cn")
        assert page.locator("#submit").is_disabled()
        page.locator('[data-level="similar"]').click()
        page.locator("#hints summary").click()
        page.locator("#hints .hint-entry").first.wait_for()
        assert "sku=green" in page.locator("#hints").inner_text() and "sku=red" not in page.locator("#hints").inner_text()
        assert page.locator("#groups article").count() == 0
        page.select_option("#site", "linux.do")
        page.locator('[data-level="content"]').click()
        page.locator("#view-details").click()
        page.locator('#content-mode[aria-pressed="true"]').wait_for()
        assert page.locator("#groups article").count() == 1
        rows = page.locator("#groups .item")
        assert rows.count() == 8
        assert page.locator("#groups input:checked").count() == 0
        assert page.locator("#groups").get_by_text("含草稿 · 保护", exact=True).count() == 3
        assert page.locator("#groups").get_by_text("固定 · 保护", exact=True).count() == 1
        assert page.locator("#groups").get_by_text("无法检查 · 保护", exact=True).count() == 1
        assert "读至第 9 楼" in page.locator("#groups").inner_text()
        floor8 = rows.filter(has=page.get_by_text(forum + "/8", exact=True))
        floor24 = rows.filter(has=page.get_by_text(forum + "/24", exact=True))
        floor8.locator("input").check()
        assert floor8.locator("input").is_checked()
        floor8.locator(".keep").click()
        assert not floor8.locator("input").is_checked()
        assert floor24.locator("input").is_checked()
        floor24.locator(".keep").click()
        assert not floor24.locator("input").is_checked()
        assert floor8.locator("input").is_checked()
        assert page.locator("#remaining").inner_text() == str(len(urls) - 2)
        if os.getenv("TABOOM_REVIEW_DIR"):
            for width in (1080,390,320):
                page.set_viewport_size({"width":width,"height":850})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                page.screenshot(path=str(Path(os.environ["TABOOM_REVIEW_DIR"])/f"content-{width}.png"),full_page=True)
        page.locator("#submit").click()
        assert "不同楼层" in page.locator("#description").inner_text()
        page.get_by_role("button", name="取消", exact=True).click()
        assert not requests, requests
        assert sorted(p.url for p in ctx.pages if p.url.startswith("https:")) == sorted(urls)
        # A newly scrolled background tab must stay open, even at the same URL.
        opened[0].evaluate("window.scrollTo(0, 250)")
        page.locator("#submit").click()
        page.locator("#confirm").click()
        page.locator("#status").filter(has_text="已关闭 1 个，跳过 1 个").wait_for()
        assert opened[1].is_closed()
        assert not opened[0].is_closed() and not opened[2].is_closed()
        assert not requests, requests
        saved = page.evaluate("""async () => {
          const store = await import('./store.js');
          const receipt = await store.getSetting('lastDuplicateCleanup');
          return await store.getBatchMetadata(receipt.batchId);
        }""")
        assert len(saved["windows"]) == 1 and len(saved["windows"][0]["tabs"]) == 1
        record = saved["windows"][0]["tabs"][0]
        assert record["url"] == forum+"/8" and record["reading"]["floor"] == "9"
        assert record["reading"]["scrollY"] == 420 and "draft-marker" not in json.dumps(saved)
        page.reload()
        page.locator("#positions summary").click()
        assert "读至第 9 楼" in page.locator("#position-list").inner_text()
        with ctx.expect_page() as resumed:
            page.locator("#position-list button").click()
        resumed.value.wait_for_url(forum + "/9")
        resumed.value.close()
        page.locator("#restore").click()
        with ctx.expect_page() as restored:
            page.locator("#confirm").click()
        restored.value.wait_for_url(forum + "/8", timeout=8000)
        page.locator("#status").filter(has_text="已重新打开 1 个").wait_for()
        assert sorted(p.url for p in ctx.pages if p.url.startswith("https:")) == sorted(urls)
        assert not errors, errors
        print("PASS: scoped content review, keeper override, frame/editor protection, changed scroll, local floor records and original-URL restore")
    finally:
        ctx.close()
