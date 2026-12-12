# Atlas Studio · 万象图鉴

[浏览自然地貌](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/#mountains) · [浏览建筑工程](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/#station) · [浏览交通航天](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/#rover) · [地球生境](https://xinminyu168-spec.github.io/starling-3d-studio/arbor-earth/)

[下载图鉴源码与材质](./Atlas-source.zip) · [下载 6 款 GLB 模型](./Atlas-Models.zip)

![18 个场景的实时网页截图](./preview/Atlas.jpg)

解压本地完整包后，双击 **Atlas.html**。可断网运行，需要支持 WebGL 2 和硬件加速的浏览器。点击左上方「地球生境」会打开同目录中的 Arbor.html。在线版可从标签跳转到对应网页，后退即可返回。

## 本期 18 景

| 展厅 | 场景 | 可以观察的细节 |
| --- | --- | --- |
| 自然地貌 | 雪峰群山、梯田丘陵、田野平原、赤岩峡谷、火山熔流、河口三角洲 | 雪线、湖面倒影、河道、农田、林带、熔岩和烟柱 |
| 建筑工程 | 高铁枢纽、多层立交、金门大桥、埃菲尔铁塔、悉尼歌剧院、峡谷拱坝 | 列车与站台、匝道车流、桥塔与缆索、钢桁架、港湾和泄洪水流 |
| 交通航天 | 野外保障车、双门跑车、双发客机、航拍无人机、救援直升机、曙光空间站 | 非武装后勤车辆外观、车身反射、旋翼、舱体、可转动的太阳翼和地球弧光 |

地形和建筑采用程序化建模，地标为艺术近似，周边景物经过重新编排。车辆与空间站为原创概念外观。时间、交通、飞行、轨道、流体与物理光照均为视觉演示，不用于测绘、建筑设计或工程计算。本项目使用 Three.js 和 WebGL 2，全程在网页中渲染，不包含 Unreal 工程和脚本。

## 交互

- 拖动旋转，滚轮或双指缩放，右键拖动平移。点底部实拍缩略图选场景，窄屏可横向滑动。← / → 上下一个场景，跨展厅循环。空格切换环绕，P 暂停或继续动画，F 恢复视角，V 隐藏控件，Esc 返回。
- 顶部的相机按钮导出无界面 PNG。调节按钮提供晴昼、夕照、阴天，四档画质和曝光、光照方向、雾浓度、景深、动画速度。切换场景会恢复各自的默认光照。低功耗显卡可使用标准或流畅档。
- 在交通航天展厅打开调节面板，点「导出主体 GLB」保存当前姿态的静态模型。地面、灯光、轨道背景和动画不在 GLB 内。地貌和建筑使用了场景着色器、反射和实例化效果，这两类提供网页与 PNG 输出。
- 另有 9 处生境和 156 款植物，可在 Arbor Earth 中编辑与导出。生态版的单株、森林、光追和材质编辑保持独立。

## 构建与复测

在源码目录中使用 Node.js 24 执行以下命令。

```sh
npm ci
npm run build
npm test
```

开发模式使用 `npm run dev`。构建产物为单文件 Atlas.html，在线模块可用 `node tools/web.mjs Atlas.html qa/pages` 生成。单独构建图鉴无需生态版。要在本地跳转到生态版，请在同一目录保留 Arbor.html，或从 [生态版源码](https://github.com/xinminyu168-spec/starling-3d-studio/blob/main/arbor-earth/Arbor-Earth-source.zip) 构建后复制。

浏览器测试使用 Chrome，支持 CHROME_PATH 指定可执行文件。npm test 用无网络浏览器逐个渲染 18 景，输出截图及 WebGL 绘制提交记录。完整包中另有交互与 GLB 校验记录，复现时在放有两个 HTML 的源码目录执行 `node tools/controls.mjs`。性能随 GPU、窗口和画质变化。首次切换会生成几何并编译着色器。

## 来源与许可

代码采用 MIT 许可。共用的天空和镜头组件来自同工作区的 Arbor Earth，保留上游 [ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree) 的许可。离线网页内包含 Three.js、Lucide 和 Inter 的许可信息。

- 天空使用 Poly Haven 的 [Kloofendal 48d Partly Cloudy](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) 和 [Kloppenheim 06](https://polyhaven.com/a/kloppenheim_06_puresky)。岩壁和植被贴图使用 [Mossy Rock](https://polyhaven.com/a/mossy_rock) 与 [Forest Ground 04](https://polyhaven.com/a/forest_ground_04)。这些素材遵循 [CC0](https://polyhaven.com/license)。
- 空间站地球底图取自 [NASA Earth Observatory 的 Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/)，使用 2004 年 7 月地形和海底地形合成图，Robert Simmon 与 Reto Stöckli 制作，基于 NASA GSFC 的 MODIS 数据。云层由本地示意纹理和程序噪声组合，非实时天气。
- 地标造型参考 [金门大桥管理方的工程资料](https://www.goldengate.org/bridge/history-research/statistics-data/design-construction-stats/)、[埃菲尔铁塔公开数据](https://www.toureiffel.paris/en/the-monument/key-figures) 和 [悉尼歌剧院外观照片](https://unsplash.com/photos/Lhg4SEhK7SI)。图鉴内的地标和交通设备由代码生成。

