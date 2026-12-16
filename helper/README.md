# 可选的 Windows Profile 启动助手

这个助手让 TabOOM 从当前面板唤起已经连接过的 Chrome 或 Edge Profile。目标 Profile 还没有运行时也可以使用。助手只打开该 Profile 中固定的 TabOOM 收件面板，由目标扩展处理后续请求。

助手不会接收网页地址，也不会在当前 Profile 打开目标网页。它没有常驻服务，不会扫描 Profile、修改 Cookie 或操作浏览器数据文件。只有你在 TabOOM 中明确点击启动时，它才检查指定的标准 Profile 目录是否存在并启动浏览器。

## 安装

需要 Windows 和已经安装的 Node.js 20 或更新版本。每个需要参与的 Profile 都要先加载具有固定 ID 的 TabOOM 扩展。

在这个文件夹内打开 PowerShell，运行下面的命令。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

安装只作用于当前 Windows 用户。脚本将助手复制到 `%LOCALAPPDATA%\Tabloom\helper`，记录 Node.js 的完整路径，并在当前用户的 Chrome、Edge 原生消息注册项中登记 `com.tabloom.launcher`。不需要管理员权限。安装过程不会检查或启动任何 Profile。

然后在 TabOOM 设置中开启可选助手，并允许扩展使用本机消息权限。你可以在安装前阅读脚本。本项目的开发和测试过程没有替你运行安装脚本。

## 配置 Profile

助手支持 Chrome、Edge 默认的 `User Data` 目录。Profile 目录名称只能使用 `Default` 或 `Profile 2` 这样的格式。可在相应 Profile 内打开 `chrome://version` 或 `edge://version`，查看“个人资料路径”的最后一级目录。面板里的显示名称可以自由填写，启动目录应与实际目录一致。

Chrome 的标准目录为 `%LOCALAPPDATA%\Google\Chrome\User Data`，Edge 为 `%LOCALAPPDATA%\Microsoft\Edge\User Data`。自定义 `--user-data-dir`、便携版、Chrome Beta/Dev/Canary 和非标准安装路径暂不支持。助手不会创建缺失的 Profile。

## 使用范围

启动成功只说明浏览器接受了启动请求。面板必须等目标 Profile 的扩展实际连接之后，才能确认它准备好处理操作。浏览器策略、扩展尚未加载或命令行页面限制都可能使收件面板没有自动打开。此时请手动打开目标 Profile，点击其 TabOOM 图标即可。

助手仅用固定扩展地址 `chrome-extension://idmhanbmflcepmihpaclmdiaekddehhm/index.html#inbox` 启动。它本身不会保存、关闭、恢复或摘要标签页。

## 卸载

在交付包的这个文件夹内运行下面的命令。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

脚本只删除指向本助手的注册项及固定的三个安装文件。归档库、浏览器 Profile 和网页数据不会被删除。

## 扩展接口

扩展先申请可选的 `nativeMessaging` 权限，再发送一条消息。

```javascript
const result = await chrome.runtime.sendNativeMessage('com.tabloom.launcher', {
  browser: 'Chrome',
  directory: 'Profile 2'
});
```

响应为 `{ "ok": true }` 或 `{ "ok": false, "error": "简短原因" }`。每次调用只处理一条消息，输入最多 8192 字节。原生消息采用四字节小端长度和 UTF-8 JSON。只允许固定扩展 ID 连接。

## 验证情况

单元测试用虚构路径和模拟启动函数验证参数、目录限制、消息分帧和错误返回，不会读取你的 Profile 或启动真实浏览器。安装和真实浏览器启动尚需在用户主动启用后验证。`.cmd` 启动方式参考 [Chrome 官方原生消息示例](https://github.com/GoogleChrome/chrome-extensions-samples/tree/main/api-samples/nativeMessaging/host)。
