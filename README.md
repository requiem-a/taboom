# TabOOM 后端

这是本机运行的标签归档后端，面向 Chrome、Edge 的多个 Profile。产品名为 TabOOM，取自 Tab 与 OOM（Out of Memory）。新前端可以根据独立 API 契约实现，已有调试页面暂时保留。

后端采用 Node.js 内置 HTTP 服务和 SQLite，浏览器扩展只负责各 Profile 内的采集与恢复。选择这一结构，是为了集中保存记录，同时让浏览器操作保持原来的账号环境。

## 运行

需要 Node.js 22.22 或更新版本，无需安装 npm 依赖。

~~~powershell
npm start
~~~

默认监听 http://127.0.0.1:43127，数据放在当前目录的 .tabloom-data。服务启动不会读取浏览器标签，扩展需要显式登记后才会领取命令。

前端开发时可以指定允许的 Origin。

~~~powershell
node server/main.mjs --ui-origin http://localhost:5173
~~~

控制令牌在 .tabloom-data/controller.token，所有业务接口均需要 Bearer 认证。密钥和数据库目录不应随项目代码公开。

## 已实现

| 能力 | 实现 |
| --- | --- |
| 多 Profile | 稳定 UUID、浏览器绑定、独立令牌、登记、心跳、改名和凭据轮换 |
| 归档 | SQLite 事务保存批次、窗口、标签、正文，成功后返回 persisted 确认 |
| 去重 | 合并页面展示，完整保留每次出现记录和原始来源 |
| 搜索与统计 | 中文正文/标题/摘要检索，网站跨批次、窗口、日期和 Profile 的出现统计 |
| 恢复 | 命令固定目标 Profile，代理只读取原归档中的网址，不接受任意恢复 URL |
| 命令可靠性 | 幂等键、领取租约、开始确认、心跳、取消与未知结果，无自动重放已开始操作 |
| 离线 Profile | 可显式请求 Windows 唤起已登记的原 Profile，启动与执行成功分别确认 |
| AI | 已保存正文的原句摘录，Ollama/OpenAI 兼容服务，持久摘要队列、取消和显式重试 |
| 接口交接 | 33 个操作的 OpenAPI 3.1 契约、TypeScript 数据类型和中文接入文档 |

## 前端和扩展接入

- 阅读 [API 接入文档](docs/API.md)，包含认证、请求示例、分页、状态与错误约定。
- 使用 [OpenAPI 契约](server/openapi.json) 生成自己的客户端，服务运行时也提供 /openapi.json。
- [TypeScript 数据类型](server/api-types.d.ts) 供前端引用。
- [扩展代理模块](extension/backend-agent.js) 提供登记、状态、单次轮询和停用。
- [命令执行客户端](extension/backend-client.js) 连接 HTTP API，保存确认后才允许关闭标签。
- [模型配置示例](server/models.example.json) 供服务启动时加载，按文档保留实际使用的模型条目。

参与的每个 Profile 都要加载 extension 文件夹，并使用自己的稳定 ID 登记。固定扩展 ID 为 idmhanbmflcepmihpaclmdiaekddehhm。登记后后台按 30 秒间隔轮询，停用后清除轮询。

## 验证

~~~powershell
npm run test:backend
npm test
python tests/browser-backend.py
~~~

前两个命令无需第三方依赖。全量测试中的两项原生 IndexedDB 测试需要可用 Chromium，会使用临时配置。Python 集成测试需要 Playwright 和可用 Chromium，可用 TABLOOM_CHROMIUM 指定可执行文件。

后端与双临时 Profile 的真实 Chromium 流程已经验证，见 [验证记录](docs/VALIDATION.md)。没有对用户正在使用的 Profile、标签或模型服务进行操作。

Microsoft Edge 可执行文件、Windows 唤起、真实模型质量、可选权限弹窗以及大规模归档的性能尚未完成实测。当前统计和去重仍需聚合归档元数据。恢复包含网址、窗口、标签顺序、固定状态和活动标签，表单、Cookie、标签组与页面完整状态不属于恢复范围。

## 来源与许可

正文提取的一部分逻辑改编自 Kaivou v2.2.38，原 MIT 版权与许可保留在 [upstream-license.txt](extension/upstream-license.txt)。项目采用 [MIT 许可](LICENSE)。仓库没有包含当前 AGPL 主分支的后续代码。

改名保留既有扩展 ID、数据库名、默认数据目录和通信标识，以继续读取原有归档及配置。
