# Arbor Earth · 地球生境

[浏览九个实时生境](https://xinminyu168-spec.github.io/starling-3d-studio/arbor-earth/) · [下载源码与离线构建素材](./Arbor-Earth-source.zip)

![九种生境实机截图](./Earth.jpg)

拖动旋转，滚轮缩放，左右箭头切换生境，空格环绕，V 隐藏操作界面，F 还原镜头。选择「编辑植物」可修改 156 种植物、调整光照与风动，导出植物模型或无界面 PNG。浏览器需要 WebGL 2。

源码包内的 source 目录使用 Node 24。执行 `npm ci`、`npm run build` 得到单文件 dist/Arbor.html，支持断网使用。在线版将大材质分为可单独缓存的 ES 模块。

植物编辑器基于 [ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree) 的 MIT 许可代码。地貌是艺术近似，CC0 环境素材来自 [Poly Haven](https://polyhaven.com/)，各材质的作者与链接见源码包中 README.md。此目录是独立的静态演示，不依赖仓库中的 Android 应用。
