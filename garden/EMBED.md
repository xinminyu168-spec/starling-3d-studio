# 嵌入「空境 APP」或其他宿主

花园是一个自包含的静态包（`npm run build` 生成 `dist/`），全部使用相对路径，不访问网络。它可以：

- 单独打开（浏览器、PWA、任意静态托管）；
- 放进 iframe；
- 放进 Android WebView（例如用 `WebViewAssetLoader` 从 `assets/garden/` 提供）或 iOS 的 WKWebView。

运行要求：WebGL2。宿主应开启 JavaScript 和 DOM Storage。如果需要自动存档，还要允许 IndexedDB；嵌入模式下推荐由宿主自己保存存档。

## 加载

```
index.html?embed=1&ui=minimal&lang=zh&quality=low
```

`embed=1` 会关闭游戏自己的自动存档：存档交给宿主保存和读取。

## 消息协议 v1

所有消息都是这样的信封：

```json
{ "ns": "kongjing-garden", "v": 1, "type": "<类型>", "id": "可选回执 id", "payload": … }
```

### 宿主 → 游戏

宿主可以用以下任一方式发消息：
- `iframe.contentWindow.postMessage(msg, '*')`
- 在 WebView 里执行 `window.KongjingGarden.receive(msg)`（`msg` 可以是对象，也可以是 JSON 字符串）

| type | payload | 作用 / 回复 |
|---|---|---|
| `load` | 存档 JSON | 读档，回复 `loaded` |
| `save` | — | 回复 `saved`，payload 为存档 JSON |
| `setTimeOfDay` | `"day"` / `"night"` | 切换昼夜 |
| `setTool` | 画笔 id：`grass` `flower` `bush` `tree` `stone` `path` `water` `eraser` `light` `wind` `daynight` `undo` | 选择画笔 |
| `pause` / `resume` | — | 暂停或恢复渲染（宿主切到后台时用，省电） |
| `newWorld` | `{ seed?: number }` | 新建世界，回复 `loaded` |
| `getStats` | — | 回复 `stats`（块数、道具数、池塘、萤火虫等） |

如果命令带了 `id`，回复里会带上同一个 `id`。

### 游戏 → 宿主

游戏会同时走以下几条通道（存在哪条就用哪条）：
- `window.parent.postMessage(msg, hostOrigin)`；
- Android：`window.KongjingHost.postMessage(json)`，或 `window.KongjingHost.onGardenEvent(json)`（通过 `addJavascriptInterface` 注入）；
- iOS：`window.webkit.messageHandlers.kongjing.postMessage(msg)`；
- 页面内事件：`window` 上派发的 `kongjing-garden` CustomEvent。

| type | 何时发出 |
|---|---|
| `ready` | 首屏加载完成，payload 包含 `version`、`protocol` 和 `tools` |
| `changed` | 每完成一笔（宿主可以据此做防抖保存） |
| `saved` / `loaded` / `stats` | 对应命令的回复 |
| `error` | 命令不合法或执行失败，payload 为 `{ message, command? }` |

## Android 示例（Kotlin，示意）

```kotlin
class GardenHost(private val onEvent: (String) -> Unit) {
    @JavascriptInterface fun postMessage(json: String) = onEvent(json)
}
webView.settings.javaScriptEnabled = true
webView.settings.domStorageEnabled = true
webView.addJavascriptInterface(GardenHost { json -> /* 解析 type == "saved" 后写入私有存储 */ }, "KongjingHost")
webView.loadUrl("https://appassets.androidplatform.net/garden/index.html?embed=1")
// 宿主 → 游戏
webView.evaluateJavascript("window.KongjingGarden.receive(${JSONObject.quote(cmdJson)})", null)
```

## 安全约定

- 存档只是 JSON 数据，游戏不接受文件路径。宿主收到存档后自行决定存放在哪里。
- `load` 会先校验 `format`、`version` 和字段类型，不合法的数据会回复 `error`，不会改动当前世界。
- 嵌入时建议传 `hostOrigin=<宿主来源>`，限定 postMessage 的来源和目标。
- 本仓库现有的星灵 APP，其 WebView 白名单和发布资产清单都是锁定的。把花园打包进 APK 属于发布变更，需要单独评审，并遵守根目录 `AGENTS.md`。
