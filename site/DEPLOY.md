# 部署产品展示页

`site/dist` 是纯静态文件，不需要 Node.js 运行时、数据库、反向代理或后端服务器。TabOOM 的本机 API 只跑在用户电脑上，与这个站点无关。

当前生产地址：**https://taboom.loc.cc/**

默认构建会把该地址写入 canonical、`sitemap.xml`、`og:url` 和 robots 的 Sitemap 行。Fork 或本地预览可以用 `SITE_URL` 覆盖。

## 构建

在仓库根目录执行：

```powershell
npm --prefix site ci
npm run build:site
```

产物在 `site/dist`，包括：

- `index.html`：已预渲染的静态 HTML，含 SoftwareApplication 与 FAQPage JSON-LD
- `sitemap.xml`、`robots.txt`
- `og-image.png`、`apple-touch-icon.png`、`logo-192.png`
- `llms.txt`、`CNAME`、`.nojekyll`

覆盖生产地址：

```powershell
$env:SITE_URL = "https://preview.example"
npm run build:site
```

## DNS 设置

`taboom.loc.cc` 是子域名，通常用 CNAME 指向托管平台。在 `loc.cc` 的 DNS 面板添加：

| 托管平台 | 记录类型 | 主机记录 | 记录值 |
| --- | --- | --- | --- |
| Cloudflare Pages | CNAME | `taboom` | `<项目名>.pages.dev`（控制台会给出） |
| GitHub Pages | CNAME | `taboom` | `requiem-a.github.io` |
| Vercel | CNAME | `taboom` | `cname.vercel-dns.com` |
| Netlify | CNAME | `taboom` | `<站点名>.netlify.app` |

如果 `loc.cc` 面板只允许 A 记录、不允许 CNAME，建议改用支持 CNAME 的 DNS 服务，或把 DNS 托管到 Cloudflare（前提是 `loc.cc` 允许修改 NS）。不要直接填一个猜出来的 A 记录 IP。

当前 `taboom.loc.cc` 还没有解析记录。配置完成后用下面的命令确认：

```powershell
nslookup taboom.loc.cc
```

### loc.cc / Yunamo 注意事项

`taboom.loc.cc` 属于 Yunamo 提供的 `loc.cc` 免费子域。Yunamo 后台有域名健康检查：域名必须有可访问的 A 或 CNAME 记录，否则会被标记为不健康，长期不健康可能被自动删除。当前 `taboom.loc.cc` 还没有解析记录，建议先完成下面的托管配置，再回 Yunamo 面板点「健康 → 立即复查」。

`loc.cc` 已加入 Public Suffix List，因此可以把 `taboom.loc.cc` 当作独立站点添加到 Cloudflare：在 Yunamo 的 DNS 设置里把 NS 改成 Cloudflare 分配的两条地址，等 Cloudflare 区域激活后，再在 Cloudflare Pages 中绑定自定义域名。这条路径通常比直接在 Yunamo 面板添加 CNAME 到 `*.pages.dev` 更稳，后者有时会卡在 Cloudflare 的外部域名校验。

参考：

- [Yunamo 官方仓库](https://github.com/nodeloc/yunamo)
- [Yunamo 域名接入 Cloudflare Pages 的社区说明](https://www.nodeloc.com/zh-TW/n/yunamo#1)
- [loc.cc 域名健康检查讨论](https://www.nodeloc.com/t/116483#1)

## Cloudflare Pages（推荐）

1. 在 Cloudflare Pages 连接 GitHub 仓库。
2. 构建命令：`npm --prefix site ci && npm --prefix site run build`
3. 输出目录：`site/dist`
4. 推荐先在 Yunamo 把 `taboom.loc.cc` 的 NS 改为 Cloudflare 分配的两条，等区域激活。
5. 在 **Custom domains** 添加 `taboom.loc.cc`。如果域名已在同一个 Cloudflare 账号下，通常不需要再手动加 CNAME。
6. HTTPS 证书由 Cloudflare 自动签发。

根路径托管意味着 `https://taboom.loc.cc/robots.txt` 和 `/sitemap.xml` 都在域名根目录，爬虫可以直接读取。

## GitHub Pages

1. 仓库 **Settings → Pages** 选择 GitHub Actions 或部署 `site/dist` 到 Pages 分支。
2. 自定义域名填 `taboom.loc.cc`，DNS 添加 CNAME `taboom` → `requiem-a.github.io`。
3. `site/public/CNAME` 已包含 `taboom.loc.cc`，构建时会复制到 `site/dist`。
4. 等 Pages 完成域名验证并开启 HTTPS。

注意：如果使用项目页地址 `https://requiem-a.github.io/taboom/` 而不是自定义域名，`robots.txt` 会落在 `/taboom/` 子路径下，爬虫不会把它当作域名根 robots；canonical 和 sitemap 仍可用，也可以手动提交 sitemap。

## Vercel / Netlify

- Root directory 选 `site`
- Build command：`npm ci && npm run build`
- Output directory：`dist`
- 在平台添加自定义域名 `taboom.loc.cc`，按提示配置 CNAME。

## 上线后检查

```powershell
Invoke-WebRequest https://taboom.loc.cc/ -Method Head
Invoke-WebRequest https://taboom.loc.cc/sitemap.xml
Invoke-WebRequest https://taboom.loc.cc/robots.txt
Invoke-WebRequest https://taboom.loc.cc/llms.txt
```

然后：

1. 在 Google Search Console / Bing Webmaster Tools 添加 `taboom.loc.cc`，提交 `https://taboom.loc.cc/sitemap.xml`。
2. 用 Rich Results Test 检查 SoftwareApplication 与 FAQPage JSON-LD。
3. 用社交平台调试工具检查 `og:image`（`https://taboom.loc.cc/og-image.png`）。
4. 确认只保留一个主地址：`https://taboom.loc.cc/`（不要同时让 `www.taboom.loc.cc` 返回 200）。

## 关于 loc.cc

`loc.cc` 是免费子域名服务，适合起步和验证。它的域名信任度、DNS 能力和长期稳定性不如独立注册的域名；如果站点开始承载正式品牌和搜索流量，建议后续迁移到独立域名，并在迁移时保留 301 跳转。
