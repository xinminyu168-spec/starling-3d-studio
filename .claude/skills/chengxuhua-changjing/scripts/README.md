# 测试脚本

- `shot.js`：批量截图，同时收集控制台错误和 eval 结果。
- `ui.js`：手机竖屏交互测试模板（当前写的是孢子之森的按钮，换主题时改 id）。

```bash
export THREE_PKG=<本地 three@0.160.0 包目录>  BASE=http://127.0.0.1:8766/index.html
NODE_PATH=$(npm root -g) node shot.js '[{"q":"?stage=1&wd=0&pause","out":"s1.png","wait":2500}]'
NODE_PATH=$(npm root -g) node ui.js
```

环境准备见 `../references/验收与测试.md`。
