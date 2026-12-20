# TabOOM

把堆了一整天的标签收起来，需要时再回到打开它们的 Chrome 或 Edge 个人资料（Profile）。同一篇文章开了三次，搜索结果里只占一行。展开后，仍然能看到它来自哪个窗口、哪个 Profile。

[网页控制台](http://localhost:5173/) 统一管理标签、归档和恢复。本机服务保存 SQLite 数据，每个需要管理的 Chrome 或 Edge 个人资料（Profile）各加载一次 [扩展](extension/)，负责执行命令。首次试用建议使用单独的浏览器个人资料，按 [真实环境测试手册](docs/LIVE-TEST.md) 验证。

## 安装扩展

1. 从仓库顶部选择 **Code → Download ZIP**，解压到一个长期保留的位置。也可以运行 `git clone https://github.com/requiem-a/taboom.git`。
2. 切换到想整理的浏览器个人资料，在地址栏输入下表中的地址，开启开发者模式。
3. 点击加载按钮，选择解压后的 **`extension` 文件夹**。打开这个文件夹就能看到 [manifest.json](extension/manifest.json)。
4. 在扩展管理页确认出现 **TabOOM · 标签归档**。如果已安装旧版，点一次重新加载并关闭原来的扩展工作台标签。启动下方服务后，单击扩展图标即可打开或切回网页控制台。

| 浏览器 | 地址栏输入 | 加载按钮 |
| --- | --- | --- |
| [Chrome 安装说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) | `chrome://extensions` | 加载已解压的扩展程序（Load unpacked） |
| [Edge 安装说明](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading) | `edge://extensions` | 加载解压缩的扩展（Load unpacked） |

比如你有 Chrome 工作、Chrome 个人和 Edge 个人三个 Profile，就在这三个环境各做一次第 2 至 4 步。同一 Profile 里的多个窗口共用这个扩展。

## 体验网页控制台

安装 [Node.js](https://nodejs.org/) 22.22 或更高版本，打开解压后的项目根目录，在地址栏输入 `powershell` 并回车。以下命令都从带有 [package.json](package.json) 的根目录运行。

~~~powershell
node --version
npm --prefix web ci
npm run dev:web
~~~

打开 [Web 控制台](http://localhost:5173)。首次打开时会提示连接本机服务，成功后只显示本机登记的浏览器和真实归档。

## 连接真实浏览器

实际使用时请保持本机服务和网页控制台运行。旧版扩展本地保存的数据可在扩展选项里导出，不会自动迁入 SQLite。

### 1. 启动服务和控制台

新开一个 PowerShell 窗口，在项目根目录运行以下命令，保持该窗口开启。

~~~powershell
npm run start:dev-api
~~~

打开 [健康检查](http://127.0.0.1:43127/health)，应看到 `data.status` 为 `ok`。如果终端打印 `TabOOM API could not start (EADDRINUSE)`，说明该端口不可用——Windows 的 Hyper-V、WSL 或容器运行时可能整段保留动态端口。改用 `npm run start:dev-api -- --port 5175`，并把之后的健康检查、控制台服务地址和扩展端口都换成 5175。

在另一个项目根目录终端里运行以下命令，复制本机控制令牌。如果上节的控制台还在运行，跳过最后一行。

~~~powershell
(Get-Content -LiteralPath .\.tabloom-data\controller.token -Raw).Trim() | Set-Clipboard
npm run dev:web
~~~

打开 [控制台](http://localhost:5173)，确认服务地址为 `http://127.0.0.1:43127`，或填写实际启动端口。点「选择令牌文件」并选择 `.tabloom-data/controller.token`，也可粘贴令牌原文。点「验证并连接本机后端」，确认显示「Live 已连接」。

### 2. 在各 Profile 中登记一次

1. 右键 TabOOM 图标 → **选项**，或在扩展管理页打开 **详情 → 扩展程序选项**。
2. 填写当前资料名称、服务端口和控制令牌。默认端口为 `43127`。若用 `npm run start:dev-api -- --port 5175` 启动，扩展填 `5175`，网页控制台的服务地址填 `http://127.0.0.1:5175`。
3. 需要提取正文和检查关闭前的编辑状态时，勾选网站访问选项。点击 **连接本机服务** 并按浏览器提示授权。扩展会用自己的稳定 ID 登记，无需在网页端生成随机 UUID。
4. 打开 **网页控制台 → 浏览器配置 → 刷新心跳**，确认名称、浏览器和 ID。其他 Profile 按相同步骤分别接入。

### 3. 从控制台发起归档并恢复

1. 在试用资料中打开几个可以重开的网页。打开 **窗口整理**，按浏览器配置查看各个普通窗口，展开标题核对网页。点 **归档此窗口** 只选这一扇窗口，或点 **选择多个窗口** 勾选同一配置下的几个窗口。顶部 **立刻归档** 也能直接勾选，默认选中首次显示的所有可归档窗口。首次试用请保持「归档确认落盘后关闭普通标签」未勾选。
2. 点击 **开始归档**。控制台会立即通知扩展领取命令（后台仍有每 30 秒一次的兜底检查），页面顶部会显示进度。完成后统计自动刷新，点击 **查看本次归档** 核对窗口和标签。勾选关闭选项时，提交按钮会显示「归档并关闭普通标签」；如果某个窗口里的普通标签全部被归档并关闭，该窗口会整体关闭。
3. 在 **网页库** 输入正文关键词，展开出现记录，点 **检查正文 / 摘要 → 生成摘录**，即可在本机阅读原句。
4. 选择来源记录旁的 **恢复至原 Profile → 确认派发恢复命令**，或在 **归档批次** 恢复单个窗口或整批。核对页面是否在原 Profile 打开。

窗口列表会自动更新。只包含内部页或控制台的普通窗口也会显示，但无法勾选。无痕窗口不显示。勾选后新开的窗口不会自动加入，已选窗口内的网页以执行时为准。「手动输入 ID」模式下留空会处理执行时该配置的所有普通窗口。

升级时重启本机服务，在各个浏览器配置中重新加载扩展并刷新控制台。已连接的扩展会向本机服务发送普通窗口的状态、标签数及可归档网页的标题、域名和标签状态。预览不提取正文，服务仅在内存中保留最近一次列表，90 秒未更新即清除。

先保存重要草稿，再尝试自动关闭。固定页、正在发声的页面、检测到草稿或无法检查的普通页面会保留。休眠标签可能只存网址并关闭。恢复会尝试保留网址、顺序、固定状态和活动标签，无法恢复未提交的输入、滚动位置或标签组。

## 按需生成 AI 摘要

模型由本机后端加载。以已在运行的 Ollama 为例，用 `ollama list` 查看模型名称。在项目根目录创建 `models.local.json`，把下面的模型名替换成实际名称。

~~~json
[
  {
    "id": "local",
    "provider": "ollama",
    "endpoint": "http://localhost:11434/api/chat",
    "model": "替换为本机已有的模型名"
  }
]
~~~

在后端窗口按 `Ctrl + C` 停止原服务，再运行以下命令。

~~~powershell
npm run start:dev-api -- --models .\models.local.json
~~~

在 **网页库 → 展开出现记录 → 检查正文 / 摘要** 里点击 **创建摘要任务**，选择模型并提交，到 **AI 摘要** 查看结果。若用远程服务，参考 [OpenAI 兼容配置](server/models.example.json)，只保留实际使用的条目。每次最多发送已保存正文的前 16,000 个字符到选定服务。

## 常见问题

| 现象 | 怎么处理 |
| --- | --- |
| 加载扩展提示找不到清单 | 选择直接含 `manifest.json` 的 `extension` 子目录。更新源码后，在扩展管理页点重新加载。 |
| 启动服务失败并提示 `EADDRINUSE` | 端口被系统整段保留或被其他程序占用。换 `npm run start:dev-api -- --port 5175`，同步修改健康检查、控制台服务地址和扩展端口。 |
| 控制台未连接或连接失败 | 确认后端地址与实际启动端口一致，Web 端口为 5173。默认令牌文件保留旧名称 `.tabloom-data/controller.token`，注意其中的字母 `l`。 |
| 命令一直排队 | 打开目标 Profile，确认扩展仍启用。在扩展选项检查登记状态和服务端口，回到网页控制台刷新心跳。 |
| 命令显示 `unknown` | 操作可能已部分完成。先检查原窗口和归档记录，避免重复恢复。 |
| 没有正文或摘要按钮 | 重新打开网页，等待加载完成，确认已授予网站权限并勾选保存正文，再归档一次。 |
| 原 Profile 已经关闭 | 手动打开它。Windows 标准安装也可在「浏览器配置 → 编辑」填写 `chrome://version` 或 `edge://version` 中个人资料路径的末级目录名，如 `Default` 或 `Profile 2`，再点「唤起配置」。Web 端无需另装原生助手。 |

## 数据与备份

扩展本地归档保存在各 Profile 内。卸载前可在 **扩展选项 → 导出当前 Profile** 保存 JSON。Web 服务默认把数据保存在 `.tabloom-data/archive.sqlite`。备份前先停止后端，复制整个数据目录并妥善保管。数据库没有自动加密。不要公开归档、控制令牌或私有模型配置。

## 开发与验证

- [扩展](extension/) 使用 Manifest V3。[Web 控制台](web/) 使用 React、TypeScript 和 Vite。[本机服务](server/) 使用 Node.js 内置 HTTP 和 SQLite。详见 [API 接入说明](docs/API.md)、[OpenAPI 契约](server/openapi.json) 和 [TypeScript 类型](server/api-types.d.ts)。
- `npm test` 运行全部 Node 测试。`npm run test:backend` 和 `npm run test:web` 分别检查后端与 Web 接口。安装 Python Playwright 和 Chromium 后，可运行 `python tests/browser-backend.py` 验证双临时 Profile 流程，运行 `python tests/archive-benchmark.py` 统计不同标签数和页面重量下的归档耗时，详见 [验证记录](docs/VALIDATION.md)。
- [产品展示页](site/) 可用 `npm --prefix site ci` 和 `npm run dev:site` 启动，默认端口 5174。两个前端都安装依赖后，运行 `npm run build:all` 构建。

## 来源与许可

TabOOM 取名自 Tab 和 OOM（Out of Memory），采用 [MIT 许可](LICENSE)。部分正文提取逻辑改编自 [Kaivou v2.2.38](https://github.com/philffm/kaivou/tree/v2.2.38)，保留了[原版权与许可](extension/upstream-license.txt)。
