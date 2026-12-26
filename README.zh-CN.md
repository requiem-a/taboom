<p align="center">
  <img src="extension/icon128.png" width="104" height="104" alt="TabOOM" />
</p>

<h1 align="center">TabOOM</h1>

<p align="center">
  <strong>收起标签，留住上下文。</strong><br />
  面向本机所有 Chrome 与 Edge 个人资料的本地优先标签归档工具。
</p>

<p align="center">
  <strong>简体中文</strong> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2ea44f.svg" /></a>
  <a href="https://nodejs.org/"><img alt="Node.js 22.22+" src="https://img.shields.io/badge/node-%E2%89%A522.22-5FA04E.svg?logo=nodedotjs&amp;logoColor=white" /></a>
  <a href="extension/manifest.json"><img alt="Manifest V3" src="https://img.shields.io/badge/Chrome%20%7C%20Edge-Manifest%20V3-4285F4.svg" /></a>
  <a href="docs/VALIDATION.md"><img alt="134 项测试通过" src="https://img.shields.io/badge/tests-134%20passing-2ea44f.svg" /></a>
  <a href="#状态与路线图"><img alt="状态：alpha" src="https://img.shields.io/badge/status-alpha-orange.svg" /></a>
</p>

<p align="center">
  <img src="docs/images/pages.png" width="900" alt="TabOOM 网页控制台中的去重网页库" />
</p>

TabOOM 取名自 **Tab** 与 **OOM**（Out of Memory），把堆积如山的标签变成可检索的本机归档。同一篇文章开了三次，网页库只显示一行，但每条出现记录仍然保留各自的窗口和个人资料来源。

整套系统只在本机运行：绑定 `127.0.0.1` 的 Node.js 服务、数据目录（默认 `%LOCALAPPDATA%\TabOOM\data`，旧项目中的 `.tabloom-data/` 仍兼容）下的 SQLite 数据库，以及每个浏览器个人资料中的 Manifest V3 扩展。没有账号、没有云同步，也没有埋点。

**TabOOM 是什么？** TabOOM 是一款开源、本地优先的 **Chrome / Edge 标签管理器与标签归档工具**。它把多个浏览器个人资料（Profile）中打开的窗口和标签保存到本机 SQLite 数据库，支持按标题、网址、正文或 AI 摘要检索已保存网页，并能恢复到原来的个人资料、窗口和标签顺序。它不是云端书签服务，也不需要账号。

| 项目 | 说明 |
| --- | --- |
| 类别 | 浏览器标签管理器、标签归档、会话恢复工具 |
| 浏览器 | Chrome 116+、Microsoft Edge 116+（Manifest V3） |
| 操作系统 | Windows（已验证）；macOS 与 Linux 预期可用但尚未验证 |
| 存储 | 本机 SQLite，位于数据目录的 `archive.sqlite`（默认 `%LOCALAPPDATA%\TabOOM\data`） |
| 网络 | 仅本机回环 API；只有显式配置摘要模型时才会联网 |
| 许可 | MIT，免费开源 |
| 版本 | `0.1.0`（alpha） |

> **项目状态：** 早期 alpha（`0.1.0`）。归档 → 关闭 → 恢复的完整链路已用真实扩展和一次性浏览器个人资料验证，但还不足以替代你日常使用的会话管理器。请为不能丢失的内容保留备份。

---

<details>
<summary><strong>目录</strong></summary>

- [为什么选 TabOOM](#为什么选-taboom)
  - [谁适合使用](#谁适合使用-taboom)
  - [与常见方案的区别](#taboom-与常见方案的区别)
- [截图](#截图)
- [工作原理](#工作原理)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
  - [环境要求](#环境要求)
  - [1. 获取代码](#1-获取代码)
  - [2. 启动本机服务和网页控制台](#2-启动本机服务和网页控制台)
  - [3. 连接控制台](#3-连接控制台)
  - [4. 在各个人资料中加载扩展](#4-在各个人资料中加载扩展)
  - [5. 登记个人资料](#5-登记个人资料)
  - [6. 归档、查找与恢复](#6-归档查找与恢复)
- [可选 AI 摘要](#可选-ai-摘要)
- [配置](#配置)
- [HTTP API](#http-api)
- [安全与隐私](#安全与隐私)
- [数据、备份与恢复](#数据备份与恢复)
- [开发](#开发)
- [测试与验证](#测试与验证)
- [状态与路线图](#状态与路线图)
- [故障排查](#故障排查)
- [常见问题](#常见问题)
- [引用本项目](#引用本项目)
- [参与贡献](#参与贡献)
- [许可与致谢](#许可与致谢)

</details>

---

## 为什么选 TabOOM

大多数标签管理器止步于书签：它们把所有浏览器个人资料压成一张列表，丢掉了让这次会话有价值的窗口、个人资料和标签顺序。TabOOM 保留了这些来源信息。

- **以窗口为单位归档。** 在按个人资料分组的实时窗口列表里勾选整扇窗口，不必在上百个标签中逐个挑选。控制台知道哪些是普通窗口（不含无痕和内部页），也知道哪些标签可以归档。
- **实时智能去重。** 网页控制台可以让目标 Profile 的扩展在本地扫描当前完整 URL，并显示唯一网址、内容估计、疑似项、保护项与扫描耗时。每份报告都可从扩展下载，不把完整网址发送给服务端。
- **恢复到原个人资料。** 单个标签、单个窗口或整批记录都会回到当初捕获它的个人资料。把 A 的归档恢复到 B 会被服务端拒绝，而不是悄悄换一个去向。
- **一个网页，保留全部出现记录。** 网址身份会去掉 `utm_*` 跟踪参数，但保留协议、`www`、有效查询参数、端口、末尾斜杠和 hash 路由。网页库只显示一行，来源列表仍记录它出现过的每个批次、窗口和标签。
- **能搜索正文。** 对标题、网址、已保存正文和 AI 摘要做中英文规范化子串搜索，多个词按 AND 组合。本机原句摘录不调用任何模型。
- **带保护的关闭。** 只有批次提交到 SQLite 并返回 `persisted: true` 之后，标签才会关闭。固定页、正在发声、休眠、检测到草稿和无法检查的页面会保留。若窗口内所有普通标签都可关闭，扩展会用一次 `windows.remove` 关闭整窗。
- **可审计的命令队列。** 每次归档和恢复都是带幂等键、心跳和明确 `unknown` 状态的租约命令。已经开始的浏览器操作不会被自动重放。
- **Chrome 与 Edge，想接几个个人资料就接几个。** 每个个人资料装一次扩展，所有个人资料共用一个控制台、一个数据库，各自身份互不混用。
- **模型由你决定。** AI 摘要完全可选，默认关闭。可以接 Ollama 或任意 OpenAI 兼容服务；除此之外归档过程不需要联网。
- **真正的本机 API。** 提供 OpenAPI 3.1 契约、TypeScript 类型和版本化 REST 接口，方便你基于归档数据构建自己的客户端。

### 谁适合使用 TabOOM

如果你符合下面任意一条，TabOOM 会比较好用：

- 同时使用多个 Chrome 或 Edge 个人资料，希望在一个地方检索全部归档；
- 长期开着几十到几百个标签做研究、写作或调试，需要释放内存但不想丢掉线索；
- 记得文章里说过什么，却想不起标题或网址；
- 希望归档数据留在本机，不要账号、云同步或埋点；
- 想基于自己的归档做本地工具，需要一份有文档的 REST API。

### TabOOM 与常见方案的区别

| 方案 | 优势 | TabOOM 的不同 |
| --- | --- | --- |
| 浏览器书签 | 永久保存、随浏览器同步、便于手工整理。 | 书签会丢失窗口、个人资料和标签上下文，也不保存正文。TabOOM 归档会话并保留来源，但不替代精心维护的书签列表。 |
| 标签休眠 / 挂起 | 立即释放内存，标签仍留在原处。 | 休眠标签仍然打开，不能按正文搜索。TabOOM 先保存网页，再决定是否关闭。 |
| 会话管理器 | 浏览器重启后恢复窗口。 | 会话恢复通常只覆盖单一个人资料，也不是可检索的网页库。TabOOM 按 Profile 归档并支持正文搜索，但同样不能恢复完整页面状态。 |
| 稍后读 / 云书签 | 可以在多台设备访问已保存链接。 | 这类工具需要账号和云服务，并且只在当前 Profile 打开链接。TabOOM 保持本机存储，并恢复到原个人资料。 |
| **TabOOM** | 按 Profile 归档、网页去重、保留出现来源、正文检索、带保护关闭和原 Profile 恢复。 | 需要本机 Node.js 服务和手动加载扩展；仍是 alpha 软件。 |

这些方案解决的是不同问题。TabOOM 可以和书签、会话管理器或稍后读工具一起使用，而不是要求你全部替换。

## 截图

| 按窗口归档 | 网页库 | 工作台 |
| --- | --- | --- |
| <img src="docs/images/collect.png" width="420" alt="带实时窗口和标签的归档对话框" /> | <img src="docs/images/pages.png" width="420" alt="带来源记录的去重网页库" /> | <img src="docs/images/saved.png" width="420" alt="带归档统计的工作台" /> |
| 选择整扇窗口、核对标签，决定是否保存正文，并在归档落盘后才关闭。 | 重复的网址合并成一行，每行仍保留全部来源窗口、个人资料和时间。 | 统计只包含批次数、窗口快照、去重网页和网站数，不把出现次数说成访问次数或停留时长。 |

## 工作原理

```mermaid
flowchart LR
  subgraph Profiles["Chrome / Edge 个人资料"]
    A["个人资料 A<br/>TabOOM 扩展"]
    B["个人资料 B<br/>TabOOM 扩展"]
  end

  UI["网页控制台<br/>localhost:5173"]
  API["本机服务<br/>127.0.0.1:43127"]
  DB[("SQLite<br/>archive.sqlite")]

  A -- "Profile 令牌" --> API
  B -- "Profile 令牌" --> API
  UI -- "控制端令牌" --> API
  API --- DB
```

1. **网页控制台**向本机服务查询已登记的个人资料、实时窗口和归档。
2. 你派发一条 **归档** 或 **恢复** 命令。服务把它持久化为 `queued` 并返回 `202`。
3. 目标个人资料中的扩展用自己的 Profile 令牌**领取**命令，拿到一次性 30 秒租约，确认 `start` 之后才操作浏览器。
4. 归档会上传一个不可变批次。服务在单个 SQLite 事务里写入批次、窗口、出现记录和正文，返回 `persisted: true`。只有收到这个确认，扩展才允许关闭标签。
5. 恢复把归档 ID 解析成网址，在原个人资料中重新打开，并尽量保留窗口分组、顺序、固定状态和活动标签。

控制台通常通过页面内桥接（`dashboard-bridge.js`）立即唤醒扩展；没有控制台页面时，每 30 秒一次的 `chrome.alarms` 轮询作为兜底。重新加载扩展后，请刷新控制台页面，让桥接重新注入。

### 组件

| 目录 | 作用 |
| --- | --- |
| [`extension/`](extension/) | Manifest V3 扩展：实时窗口发现、归档、带保护的关闭、恢复、正文提取、个人资料登记与命令轮询。 |
| [`server/`](server/) | 无运行时依赖的 Node.js HTTP 服务：Bearer 认证、SQLite 仓库、命令租约、摘要任务、OpenAPI 契约。 |
| [`web/`](web/) | React 19 + TypeScript 控制台：工作台、窗口整理、网页库、归档批次、命令中心、个人资料和摘要。 |
| [`site/`](site/) | 静态产品页与交互式架构说明（Vite，端口 5174）。 |
| [`helper/`](helper/) | 可选的 Windows 原生消息启动助手，用于完全关闭的个人资料。控制台常规唤起路径不需要它。 |
| [`docs/`](docs/) | 深入文档：API 交接、真实环境测试手册、验证记录。 |
| [`tests/`](tests/) | `node:test` 用例、Playwright 端到端脚本和归档基准。 |

### 数据模型

```text
profiles ──< batches ──< windows ──< occurrences >── resources
                                       │
                                       └──< bodies（按需读取正文）
```

- `profiles` 保存稳定 UUID、浏览器类型、显示名称、启动目录和最近心跳。
- `batches` 是不可变快照。批次可以删除，不能在原地修改。
- `windows` 保留原浏览器窗口 ID、顺序和焦点状态。
- `occurrences` 保留原标签 ID、网址、标题、索引、固定/活动状态、正文状态和摘要。
- `resources` 保存合并重复网页用的规范化网址键。
- `bodies` 只在显式请求正文时读取，让默认的网页库查询保持轻量。

### 命令生命周期

```text
queued ──领取──> leased ──start──> started ──> succeeded
   │                │                  │    ├──> failed
   │                │                  │    └──> unknown
   │                └── 租约到期 ──────┘
   └── 取消
```

进入 `started` 的命令可能以 `unknown` 结束（超时、部分恢复或浏览器结果不明确）。它不会被自动重放；请先核对实际窗口和归档，再决定是否派发新的操作。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 扩展 | Manifest V3、原生 ES 模块、Service Worker、`chrome.storage`、IndexedDB |
| 网页控制台 | React 19、TypeScript 5.8、Vite 6、Lucide 图标 |
| 本机服务 | Node.js ≥ 22.22、内置 `node:http`、内置 `node:sqlite`（WAL）、无运行时依赖 |
| 数据库 | SQLite、WAL 模式、外键、文件式临时表、8 MiB 页面缓存 |
| 产品展示页 | React 19、TypeScript、Vite |
| 测试 | `node:test`、Python Playwright、Chromium |

## 快速开始

### 环境要求

| 要求 | 说明 |
| --- | --- |
| **Node.js 22.22 或更高版本** | API 使用内置 `node:sqlite` 模块。`npm run start:dev-api` 不需要在根目录安装依赖。 |
| **Chrome 116+ 或 Microsoft Edge 116+** | 支持 Manifest V3 的 Chromium 浏览器理论上都能用，当前重点测试 Chrome 与 Edge。 |
| **npm** | 用于安装和运行两个 Vite 前端。 |
| **一个单独的个人资料（推荐）** | 先在不常用的个人资料里试用，再接入日常环境。 |

项目在 Windows 上开发和验证。代码本身不依赖平台，但其他操作系统和可选的 Windows 启动助手尚未实际验证。

### 1. 获取代码

```bash
git clone https://github.com/requiem-a/taboom.git
cd taboom
```

也可以从仓库顶部选择 **Code → Download ZIP**，解压到一个长期保留的位置。

### 2. 启动本机服务和网页控制台

在项目根目录打开两个终端。

```powershell
# 终端 1 —— 本机服务 http://127.0.0.1:43127
npm run start:dev-api
```

```powershell
# 终端 2 —— 网页控制台 http://localhost:5173
npm --prefix web ci
npm run dev:web
```

`npm --prefix web ci` 只在首次或锁文件变化后需要执行。打开[健康检查](http://127.0.0.1:43127/health)，应看到 `data.status` 为 `"ok"`；响应同时带有一次性 `nonce` 与 `proof`，控制台在发送令牌前会用它验证目标确实是本机的 TabOOM 服务。

### 3. 连接控制台

1. 打开 [http://localhost:5173](http://localhost:5173)。
2. 服务地址保持 `http://127.0.0.1:43127`（或你实际使用的端口）。
3. 点击**选择令牌文件**，选择数据目录中的 `controller.token`，也可以直接粘贴令牌原文。该文件在服务首次启动时生成。数据目录默认是当前用户的应用数据目录（Windows 为 `%LOCALAPPDATA%\TabOOM\data`，其他系统为 `~/.local/share/tabloom`）；如果启动目录下已存在旧的 `.tabloom-data`，则继续使用它。也可以运行 `npm run token` 直接取得令牌。
4. 点击**验证并连接**，左侧应显示 **Live 已连接**。

控制端令牌可以管理所有已登记的个人资料。不要把它放进截图、问题反馈或聊天记录。只在本机终端里复制时，可以运行：

```powershell
node server/main.mjs token | Set-Clipboard
```

> **端口被占用？** Windows 的 Hyper-V、WSL 或容器运行时可能整段保留 43127。如果服务打印 `TabOOM API could not start (EADDRINUSE)`，改用 `npm run start:dev-api -- --port 5175`，并把健康检查、控制台服务地址和扩展端口都改成 `5175`。控制台本身仍使用 5173。

### 4. 在各个人资料中加载扩展

对**每一个**需要管理的个人资料：

1. 打开 `chrome://extensions` 或 `edge://extensions`。
2. 开启**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择 [`extension/`](extension/) 文件夹——也就是直接包含 [`manifest.json`](extension/manifest.json) 的那一层。
4. 确认出现 **TabOOM · 标签归档**。更新源码后，在扩展管理页点一次重新加载，并关闭原来的扩展工作台标签。

| 浏览器 | 扩展页 | 按钮 |
| --- | --- | --- |
| Chrome | `chrome://extensions` | 加载已解压的扩展程序（[说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)） |
| Edge | `edge://extensions` | 加载解压缩的扩展（[说明](https://learn.microsoft.com/microsoft-edge/extensions/getting-started/extension-sideloading)） |

开发版扩展使用固定 ID，本机服务已经允许它的 Origin。同一 Profile 里的多个窗口共用这个扩展。
单击扩展图标会打开网页控制台 `http://localhost:5173/`，或切回已经打开的标签页。

### 5. 登记个人资料

启动本机服务并打开控制台后，扩展会自动给当前 Profile 建立一次性本机连接、保存专属令牌并上报窗口。每个 Profile 自动登记一次，无需手动复制令牌。

安装清单只声明本机 IPv4 回环 API 访问权限。读取网页正文或检查关闭前的编辑状态仍需单独授予网站权限。若 Profile 已经登记但当前扩展没有原专属令牌，自动连接会停止，不会覆盖服务端凭据。

手动连接用于服务不可用、恢复旧 Profile 或排障。打开扩展选项（右键 TabOOM 图标 → **选项**，或**详情 → 扩展程序选项**）：

1. 填写显示名称（例如「工作」）和实际服务端口。
2. 粘贴控制端令牌。它只用于这次登记，返回的 Profile 令牌只保存在当前个人资料中。
3. 需要保存正文、检查关闭前的编辑状态时，勾选网站访问选项。浏览器会请求普通网站权限。
4. 点击**连接本机服务**并按提示授权。
5. 回到控制台，打开**浏览器配置 → 刷新心跳**，确认名称、浏览器和 ID。

扩展会生成稳定的 UUID，无需在网页端手工生成 ID。

### 6. 归档、查找与恢复

1. 在试用个人资料中打开几个可丢弃的网页。在控制台打开**窗口整理**，展开对应个人资料的窗口，核对标题和标签数。
2. 点击**归档此窗口**，或点击**选择多个窗口**勾选同一配置下的几个窗口。顶部**立刻归档**也可以直接勾选，默认选中当前所有可归档窗口。
3. 首次试用请保持「归档确认落盘后关闭普通标签」未勾选，点击**开始归档**。控制台会立即唤醒扩展并显示进度；完成后统计自动刷新。
4. 打开**网页库**，搜索只出现在正文里的词语。展开一条来源记录，点击**检查正文 / 摘要 → 生成摘录**，在本机阅读原句。
5. 在来源记录旁点击**恢复至原 Profile**，或在**归档批次**里恢复单个窗口或整批。核对页面是否在原个人资料中打开，而不是在控制台所在的个人资料。

只有普通 `http(s)` 网页可以归档。无痕窗口不会显示。启用关闭时，固定页、正在发声的页面、检测到草稿的页面和无法检查的页面会保存但保持打开。
休眠或已被浏览器回收的标签可能只保存网址，没有正文。

### 7. 在同一个个人资料中整理重复标签

在目标 Edge 或 Chrome 个人资料的扩展选项中点**仅扫描网址**可先看统计，无需网站权限。点**整理重复标签**可直接核对，也可以在同一资料的网页控制台进入**窗口整理 → 整理重复标签**。更新本地扩展后请先在扩展管理页重新加载，再刷新控制台。

1. **智能去重**在当前个人资料中本机扫描，分别显示唯一完整网址、估计的独立内容和按勾选预计保留的网页数。扫描不关页，不上传网址，也不调用 AI。
2. 默认只整理**完全重复**的副本。切换到**相同内容**可按 Linux.do 主题 ID 对照不同楼层，或整理仅已知跟踪参数不同的普通网址。建议保留最近访问的阅读位置，可点**改为保留**更换保留项。
3. 两个小铺的商品与资源链接按候选 ID、店铺和规格展示，规则待核实。同名网址、未核实的小铺候选和可选的跨站相似标题只作提示。订单、固定、发声、休眠、加载中、存在草稿或无法检查的页面受保护。
4. 勾选表示准备关闭。点击**归档并去重**并确认后，先归档、再复查并逐个关闭。已登记资料须由本机服务和扩展确认保存。**重新打开上次关闭的标签**按原网址恢复，论坛还可单独打开记录的阅读楼层。请先保存重要编辑内容。

详见[智能去重与分批恢复](docs/DUPLICATE-TABS.md)中的计数示例、网站规则和保护范围。

**归档全部标签**会保存当前 Profile 中所有可归档标签，包括重复网址，而且不会关闭现有标签。点击**打开去重后的标签页**预览恢复计划。默认按原窗口分组、跳过当前打开的网址，每窗最多 20 个标签，每批最多 20 个标签和 3 个窗口。支持改成按网站分窗、调整上限，并在刷新后继续同一个计划。

默认先打开本机占位标签，显示归档标题和网址。点击占位标签中的**加载网页**才访问网站，打开网页后是否使用 HTTP 缓存由浏览器决定。恢复不关闭现有标签，也不改变完整归档。

## 可选 AI 摘要

摘要按网页显式创建。在你创建任务之前，本机服务不会调用任何模型。

在项目根目录创建 `models.local.json`（该文件已被 `.gitignore` 排除）：

```json
[
  {
    "id": "local",
    "provider": "ollama",
    "endpoint": "http://localhost:11434/api/chat",
    "model": "替换为本机已有的模型名"
  }
]
```

用 `ollama list` 查看本机模型名称。停止正在运行的服务，再带配置启动：

```powershell
npm run start:dev-api -- --models .\models.local.json
```

使用 OpenAI 兼容服务时，填写完整的聊天接口地址，使用 HTTPS（本机回环地址可用 HTTP），并通过环境变量读取密钥：

```json
[
  {
    "id": "remote",
    "provider": "openai",
    "endpoint": "https://模型服务地址/v1/chat/completions",
    "model": "服务支持的模型名称",
    "apiKeyEnv": "TABOOM_MODEL_API_KEY"
  }
]
```

然后在网页库展开出现记录 → **检查正文 / 摘要** → **创建摘要任务**，选择模型并提交，结果会出现在 **AI 摘要**。每次最多发送已保存正文的前 16,000 个字符；默认同时执行一个任务（可配置为两个），单次模型请求超时 45 秒。配置格式可参考 [`server/models.example.json`](server/models.example.json)。

## 配置

### 服务命令行

```powershell
node server/main.mjs [start|token] [选项]
```

| 参数 | 环境变量 | 默认值 | 作用 |
| --- | --- | --- | --- |
| `--data-dir PATH` | `TABLOOM_DATA_DIR` | 用户级数据目录（见下文） | 私有数据目录（SQLite、令牌、锁文件）。旧项目中的 `.tabloom-data` 仍会被自动沿用。 |
| `--port N` | `TABLOOM_PORT` | `43127` | 本机回环 HTTP 端口。 |
| `--models FILE` | `TABLOOM_MODELS_FILE` | 无 | 模型配置 JSON。 |
| `--ui-origin URL` | `TABLOOM_UI_ORIGINS` | 无 | 允许的控制台 Origin，可重复指定；环境变量用逗号分隔。 |
| `--concurrency N` | — | `1` | 摘要任务并发数，可选 `1` 或 `2`。 |
| `--retention-days N` | — | `0`（永久保留） | 启动时删除早于 N 天的批次；需要定期清理时设置。 |
| `--max-db-bytes N` | — | `2147483648`（2 GiB） | 归档库容量上限，达到后 `POST /api/v1/batches` 返回 507。 |
| `--harden-acl` | — | 关闭（可选） | Windows 上移除 `Users`、`Authenticated Users` 等宽泛 ACE，保留当前用户、SYSTEM、Administrators 以及沙箱/服务主体。单用户机器无需开启。 |

`node server/main.mjs token` 会输出指定数据目录的控制端令牌。`start` 会创建数据目录、令牌和 `server.lock`，并拒绝与另一个运行中的进程共用数据目录。

### npm 脚本

| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动 API，不额外允许开发控制台 Origin。 |
| `npm run start:dev-api` | 启动 API，并允许 `http://localhost:5173` 与 `http://127.0.0.1:5173`。 |
| `npm run token` | 输出控制端令牌。 |
| `npm run dev:web` | 在 5173 启动控制台的 Vite 开发服务。 |
| `npm run dev:site` | 在 5174 启动产品展示页的 Vite 开发服务。 |
| `npm run build:web` | 类型检查并构建控制台。 |
| `npm run build:site` | 类型检查并构建产品展示页。 |
| `npm run build:all` | 构建两个前端。 |
| `npm test` | 运行全部 Node 测试。 |
| `npm run test:backend` | 后端、SQLite、命令和摘要测试（80 项）。 |
| `npm run test:web` | Web/API 契约测试（5 项）。 |

## HTTP API

服务在 `127.0.0.1` 上提供带版本号的 REST API，使用 Bearer 认证。机器可读契约见 [`server/openapi.json`](server/openapi.json)（OpenAPI 3.1，也可通过 `GET /openapi.json` 获取），TypeScript 类型见 [`server/api-types.d.ts`](server/api-types.d.ts)，详细交接说明见 [`docs/API.md`](docs/API.md)。

| 分组 | 代表性路由 | 权限 |
| --- | --- | --- |
| 系统 | `GET /health`（公开，含挑战应答）、`POST /api/v1/session/verify`（控制端）、`GET /openapi.json`（控制端）、`GET /api/v1/capabilities`（任一令牌） | 见左 |
| 个人资料 | `POST /api/v1/profiles`、`GET/PATCH /api/v1/profiles/{id}`、心跳、唤起、领取 | 控制端或自身 Profile |
| 归档批次 | `POST/GET /api/v1/batches`、批次详情、单标签详情、摘录 | 控制端或所属 Profile |
| 检索 | `GET /api/v1/pages`、`GET /api/v1/stats`、`GET /api/v1/sites` | 控制端或所属 Profile |
| 命令 | `POST /api/v1/commands`、领取/start/心跳/complete/取消 | 控制端派发，目标 Profile 执行 |
| 摘要 | `GET /api/v1/models`、`POST/GET /api/v1/summary-jobs`、取消、重试 | 控制端或所属 Profile |

所有 JSON 请求体都要求 `Content-Type: application/json`；创建命令和摘要任务要求 `Idempotency-Key`。成功响应使用 `{ data, requestId }` 信封，错误使用 `{ error: { code, message }, requestId }`。CORS 只允许显式配置的控制台 Origin 和固定扩展 Origin。

```javascript
const response = await fetch('http://127.0.0.1:43127/api/v1/stats', {
  headers: { Authorization: `Bearer ${controllerToken}` },
  credentials: 'omit',
  redirect: 'error'
})
const envelope = await response.json()
if (!response.ok) throw new Error(envelope.error.message)
const { counts, sites } = envelope.data
```

## 安全与隐私

TabOOM 按单用户本机工具设计。

- API 只绑定 `127.0.0.1` 并校验 `Host` 请求头，不会暴露到局域网。
- **两类令牌。** 控制端令牌可以管理所有个人资料；每个 Profile 令牌只能读取自己的归档、执行自己的命令。令牌保存在磁盘上，通过 `Authorization: Bearer` 发送，不放进网址。
- **端点身份挑战。** `GET /health` 返回 30 秒轮换的 `nonce` 和 `HMAC-SHA256(令牌, 'taboom-session-v1:'+nonce)`。控制台在发送令牌前先核对该挑战，本机伪造的监听端口拿不到令牌。
- **默认私有数据目录。** 新安装把数据目录放在当前用户的应用数据目录；如果确实需要收紧 Windows ACL，可显式传入 `--harden-acl`（默认关闭，避免干扰单用户环境）。
- **Origin 校验。** 浏览器请求只接受已配置的控制台 Origin 和固定扩展 Origin；任意网站无法调用本机 API。
- **不使用 Cookie。** API 不做 Cookie 认证，恶意页面无法借用会话。
- **明确的 AI 边界。** 统计、搜索和本机摘录都不离开本机。只有你显式创建摘要任务的网页，才会把对应正文发送给已配置的模型。
- **短期预览。** 实时窗口列表只保存在内存中，90 秒没有更新即清除；轮换令牌或重启服务也会清空。预览只含标题和网站，不含正文。
- **请求配额。** 每个凭据有每分钟请求预算（通用 900、批次写入 240、摘要任务 30），超出返回 429 并带 `Retry-After`，防止令牌被盗后刷爆模型费用或磁盘。
- **可删除性。** 数据库启用 `secure_delete`，删除批次时会覆盖其页；`--retention-days` 可设置保留期。
- **没有埋点、账号或云同步。** 不存在需要连接的 TabOOM 服务器。

需要注意，数据目录中的 `archive.sqlite` 包含完整网址、标题，可能还包含正文和摘要，**没有自动加密**；`controller.token` 也以明文保存。请用操作系统账户权限和磁盘加密保护数据目录，不要把数据目录提交到仓库（随附的 `.gitignore` 已排除）。在 Windows 上可以用 `icacls <数据目录>` 检查权限，确认没有 `BUILTIN\Users` 或 `NT AUTHORITY\Authenticated Users` 的授权。

## 数据、备份与恢复

下述路径相对于实际数据目录（默认 `%LOCALAPPDATA%\TabOOM\data`，存在旧 `.tabloom-data` 时为该目录）：

| 路径 | 内容 |
| --- | --- |
| `archive.sqlite` | 个人资料、批次、窗口、出现记录、正文、命令和摘要任务。 |
| `archive.sqlite-wal`、`-shm` | SQLite 运行时文件；服务运行期间可能存在。 |
| `controller.token` | 控制端令牌，明文。 |
| `server.lock` | 防止两个进程同时使用同一数据目录。 |

备份时：先正常停止 API（`Ctrl+C`），把**整个**数据目录复制到受保护的位置，再重新启动。服务运行期间只复制主 SQLite 文件不是一致备份。网页端的批次 JSON 导出只含元数据，不能替代整库备份。

扩展还会在每个个人资料中保留一份本地归档，用于旧版/离线场景。删除个人资料或扩展前，可在**扩展选项 → 导出当前 Profile** 保存 JSON。这些数据不会自动迁入 SQLite。

恢复会重建网址、窗口分组、标签顺序、固定状态和活动标签，**不会**恢复表单内容、Cookie、滚动位置、标签组或其他页面运行时状态。启用自动关闭前，请先保存未提交的草稿。

## 开发

```text
taboom/
├── extension/       # Manifest V3 扩展
│   ├── background.js        # Service Worker 与消息路由
│   ├── capture.js           # 窗口/标签捕获与带保护的关闭
│   ├── extractor.js         # 按需正文提取
│   ├── backend-agent.js     # 登记与命令轮询
│   ├── backend-client.js    # Profile 维度的 HTTP 客户端
│   ├── dashboard-bridge.js  # 从控制台页面立即唤醒扩展
│   ├── options.html/js      # 登记界面
│   └── manifest.json
├── server/          # Node.js API 与 SQLite 仓库
│   ├── main.mjs             # CLI、数据目录、令牌、模型配置
│   ├── app.mjs              # 路由、认证、校验
│   ├── repository.mjs       # 表结构与查询
│   ├── commands.mjs         # 命令状态机
│   ├── jobs.mjs             # 摘要队列
│   ├── auth.mjs             # 令牌与 Origin
│   ├── openapi.json         # OpenAPI 3.1 契约
│   └── api-types.d.ts
├── web/             # React 控制台
│   └── src/
│       ├── views/           # 工作台、网页库、批次、命令、个人资料、摘要
│       ├── components/      # 归档对话框、检查抽屉、连接弹窗
│       └── api/             # HTTP 客户端、桥接、幂等、存储
├── site/            # 产品展示页与架构说明
├── helper/          # 可选的 Windows 原生消息启动助手
├── docs/            # API、真实测试与验证记录
└── tests/           # node:test 用例、Playwright 脚本、基准
```

### 值得保持的不变量

1. **先落盘再关闭。** 只有服务确认批次和正文保存成功，才允许关闭标签。
2. **不猜结果。** 浏览器操作结果不明确时进入 `unknown`，不自动重试。
3. **只回原个人资料。** 恢复命令引用归档 ID；服务拒绝跨 Profile 恢复和任意网址。
4. **明确用户动作。** 安装时允许访问本机回环 API 后，扩展可在本机控制台发起的一次性授权票据下自动登记当前 Profile；归档、关闭、恢复和创建摘要仍需由用户主动发起。
5. **默认本机。** 新功能不得引入静默联网、埋点或云端依赖。

### 构建

```powershell
npm --prefix web ci
npm --prefix site ci
npm run build:all
```

控制台和产品页分别输出到 `web/dist` 与 `site/dist`。扩展没有构建步骤，直接加载 `extension/` 即可。

产品页构建会预渲染落地页并注入 `FAQPage` JSON-LD，让不执行 JavaScript 的爬虫也能读取内容。默认按生产地址 `https://taboom.loc.cc` 生成 canonical、`sitemap.xml` 和 `.nojekyll`；Fork 或本地预览可以覆盖 `SITE_URL`：

```powershell
$env:SITE_URL = "https://your-domain.example"
npm run build:site
```

生产域名的托管与 DNS 步骤见 [`site/DEPLOY.md`](site/DEPLOY.md)。

## 测试与验证

```powershell
npm test              # 全部 Node 测试（当前 134 项通过）
npm run test:backend  # API、SQLite、命令、摘要（80 项）
npm run test:web      # HTTP 契约与 CORS 测试（5 项）
```

端到端测试需要 Python Playwright 和 Chromium：

```powershell
python tests/browser-backend.py
python tests/archive-benchmark.py
```

脚本会启动真实 API、真实 SQLite 和一次性浏览器 User Data 目录，用真实扩展完成登记、归档、关闭和恢复，不会读取、关闭或修改你的日常个人资料。

验证要点（详见 [`docs/VALIDATION.md`](docs/VALIDATION.md)）：

- 两个独立个人资料完成两轮归档：3 个窗口快照、5 条出现记录和 3 个去重网页。
- 个人资料 A 的普通标签在落盘确认后关闭；固定标签和带草稿的标签保持打开。
- 跨 Profile 恢复返回 `409`；B 的令牌尝试领取 A 的命令返回 `403`。
- 恢复 A 的 4 个原标签只改变 A。
- 页面桥接在 0.5–0.6 秒内唤醒扩展，不再等待 30 秒 alarm。
- 100 个标签的归档并关闭耗时 **1.36–1.44 秒**（改用整窗关闭前为 2.75–2.84 秒）。

| 基准场景 | 实测耗时 |
| --- | --- |
| 100 标签，仅保存，轻页面 | 0.45 秒 |
| 200 标签，仅保存，轻页面 | 0.79 秒 |
| 60 标签，重型页面 | 0.61 秒 |
| 30 标签，超大页面，正文提取 | 1.36 秒（45 毫秒/标签） |
| 100 标签，只存网址不提取正文 | 0.11 秒 |
| 100 标签，归档并关闭 | 1.36–1.44 秒 |

基准使用合成夹具页面，不是你的真实浏览会话。请把数字当作数量级参考，而不是特定硬件的性能保证。

## 状态与路线图

TabOOM 是 **alpha 软件**。以下是已知缺口，不是藏起来的免责声明：

- **以 Windows 验证为主。** 端到端测试在 Windows 上运行。macOS 和 Linux 理论上可用，但尚未验证。
- **Edge 覆盖有限。** 2026 年 12 月 26 日，已连接的 Edge 个人资料报告了 16 个窗口、1,209 个标签。临时 Chromium 和 Edge 个人资料也通过了合成数据集成测试。完全关闭的真实资料唤起、企业策略和受管设备仍未验证。
- **唤起尽力而为。** 可选的 Windows 助手和服务端唤起接口尚未在完全关闭的真实个人资料上验收。启动请求成功不等于个人资料已连接。
- **没有静态加密。** SQLite、控制端令牌和私有模型配置都是明文文件，请启用操作系统磁盘加密。
- **没有云、账号或同步。** 这是设计选择。跨机器迁移归档需要复制数据目录。
- **恢复不是会话快照。** 表单内容、Cookie、滚动位置、标签组和 Service Worker 状态都不会恢复。
- **真实模型质量未测量。** 摘要测试使用本机模拟模型；真实 Ollama/OpenAI 的质量、费用和延迟仍需基准。
- **大文库需要真实测量。** 查询聚合已下沉到 SQLite 并使用有界分页，但真实磁盘数据库在数万级标签下的表现和长期运行行为尚未验证。
- **界面仅中文。** 控制台和扩展选项尚未本地化；英文 README 里的按钮名是翻译，并附有实际中文标签。
- **尚未上架。** 目前没有 Chrome Web Store 或 Edge Add-ons 条目，扩展需要手动加载。

后续工作与验收条件见[开发计划](docs/OPTIMIZATION-PLAN.zh-CN.md)。这不是对发布日期的承诺。

## 故障排查

| 现象 | 怎么处理 |
| --- | --- |
| 加载扩展提示找不到清单 | 选择直接包含 `manifest.json` 的 `extension` 子目录，而不是它的上级目录。更新源码后，在扩展管理页点重新加载。 |
| 启动服务失败并提示 `EADDRINUSE` | 端口被系统整段保留或被其他程序占用。改用 `--port 5175`，并同步修改健康检查、控制台服务地址和扩展端口。 |
| 控制台未连接或连接失败 | 确认后端地址与实际端口一致，令牌文件为 `.tabloom-data/controller.token`（注意 `tabloom` 里的字母 `l`），Web 端口为 5173。 |
| 命令一直排队 | 目标个人资料必须正在运行且扩展已启用。检查登记状态和心跳，回到控制台刷新浏览器配置。 |
| 命令显示 `unknown` | 操作可能已部分完成。先检查原窗口和归档记录，避免重复恢复或关闭。 |
| 没有正文或摘要按钮 | 重新打开网页，等待加载完成，确认已授予网站权限并勾选保存正文，再归档一次。 |
| 恢复时找不到原 Profile | 手动打开它；或在**浏览器配置 → 编辑**里填写 `chrome://version` / `edge://version` 中个人资料路径的末级目录名（如 `Default`、`Profile 2`），再点**唤起配置**。 |
| 扩展工作台标签页状态过期 | 关闭它，再点一次工具栏图标；重新加载扩展后刷新控制台页面。 |

## 常见问题

### TabOOM 是书签管理器吗？

它和书签有重叠，但解决的问题不同。TabOOM 归档打开的窗口和标签，保留每条记录的个人资料、窗口和标签身份，并恢复到原 Profile；书签仍然更适合保存少量、永久、手工挑选的链接。

### TabOOM 会在多台设备之间同步吗？

不会。归档是单台机器上 `.tabloom-data` 目录中的 SQLite 文件，没有账号，也没有云服务。需要迁移时，先停止服务，再把整个目录复制到另一台机器。

### 支持哪些浏览器和操作系统？

Chrome 116+ 和 Microsoft Edge 116+（Manifest V3）。Windows 是已验证平台；Node.js 服务和扩展本身不依赖平台，macOS 与 Linux 预期可用但尚未验证。其他 Chromium 浏览器可能可用，但未测试。

### 自动关闭标签会不会弄丢草稿？

关闭是显式选项，并且只有批次提交到 SQLite 之后才会发生。固定页、正在播放声音的页面、检测到草稿的页面和无法检查的页面会保留。首次流程默认只保存、不关闭；恢复也不会带回表单输入，所以启用自动关闭前请先保存重要草稿。

### 数据会上传到云端吗？

不会。项目没有埋点、云同步，API 只监听 `127.0.0.1`。正文唯一的出站路径是你显式创建的 AI 摘要任务：它会把选中网页正文的前 16,000 个字符发送给已配置的模型服务。搜索和本机摘录从不联网。

### 需要安装 Node.js、数据库或注册账号吗？

需要 Node.js 22.22 或更高版本，以及用于网页控制台和产品页的 npm。SQLite 已内置在 Node.js 中，不需要另装数据库服务，也不需要注册 TabOOM 账号。浏览器扩展从 `extension/` 目录手动加载。

### 能恢复表单、Cookie 和滚动位置吗？

不能。恢复会重建网址、窗口分组、标签顺序、固定状态和活动标签。表单内容、Cookie、滚动位置、标签组和其他页面运行时状态不在浏览器扩展 API 能重建的范围内。

### 现在适合日常使用吗？

目前是早期 alpha（`0.1.0`）。归档 → 落盘 → 关闭 → 恢复链路已用真实扩展和一次性浏览器个人资料验证，但 Edge 行为、Windows 唤起、真实模型质量、静态加密和大文库性能仍需完善。建议先在单独的个人资料中试用，并保留备份。

### 有 Chrome 商店或 Edge 加载项版本吗？

还没有。当前版本需要在开发者模式下手动加载。商店打包在路线图中，开发版数据不会自动迁移到未来的商店版。

### TabOOM 和 OneTab、Toby 有什么区别？

OneTab 是列表式标签保存工具，Toby 是云端收藏工具。TabOOM 保存按 Profile、按窗口组织的归档，保留去重网页的完整出现来源，支持正文检索，只有落盘确认后才关闭标签，并恢复到原 Profile。它完全本机运行，可以和这两类工具一起使用。

### AI 摘要可以完全在本机运行吗？

可以。配置本机的 Ollama 或局域网内的 OpenAI 兼容服务后，正文不会离开本机。AI 完全可选：没有配置模型时，TabOOM 不会调用任何模型，归档功能仍然可用。

## 引用本项目

如果你在文章、论文或数据集中提到 TabOOM，可以引用仓库：

```bibtex
@software{taboom2026,
  author  = {{TabOOM contributors}},
  title   = {TabOOM: Local-first multi-profile tab archiver for Chrome and Edge},
  year    = {2026},
  version = {0.1.0},
  url     = {https://github.com/requiem-a/taboom},
  license = {MIT}
}
```

机器可读的引用元数据见 [`CITATION.cff`](CITATION.cff)，面向 AI 的项目摘要与规范链接见 [`llms.txt`](llms.txt)。

## 参与贡献

欢迎提交 Issue 和 Pull Request。提交 PR 前请：

1. 运行 `npm test`；如果改动了 HTTP 契约，再运行 `npm run test:web`。
2. 遵守[开发](#开发)中的不变量：先落盘再关闭、不自动重试、只回原个人资料、明确用户动作、默认本机。
3. 改动 API 时同步更新 [`server/openapi.json`](server/openapi.json) 和 [`server/api-types.d.ts`](server/api-types.d.ts)。
4. 说明测试所用的浏览器和操作系统，不同 Chromium 版本和平台的行为可能不同。

深度文档目前以中文撰写，英文 Issue 和 PR 同样欢迎。需要手动走完整流程时，请用单独的个人资料按 [`docs/LIVE-TEST.md`](docs/LIVE-TEST.md) 操作。

## 许可与致谢

TabOOM 采用 [MIT 许可](LICENSE)。

部分正文提取逻辑改编自 [Kaivou v2.2.38](https://github.com/philffm/kaivou/tree/v2.2.38)，保留了[原版权与许可](extension/upstream-license.txt)。

感谢 Chromium 扩展、Node.js 和 SQLite 社区，它们扎实的文档让本机优先的方案变得可行。

_最后更新：2026-12-20。_
