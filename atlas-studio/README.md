# Atlas Studio · 万象图鉴

[浏览自然地貌](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/#mountains) · [浏览建筑工程](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/#station) · [浏览交通航天](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/#rover) · [地球生境](https://xinminyu168-spec.github.io/starling-3d-studio/arbor-earth/)

[拖动查看两版截图](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/compare.html#delta) · [下载图鉴源码与材质](./Atlas-source.zip) · [下载 6 款 GLB 模型](./Atlas-Models.zip)

![特写镜头](./preview/Details.jpg)

![18 景浏览器实时截图](./preview/Atlas.jpg)

解压本地完整包后，双击 **Atlas.html**。可断网运行，需要支持 WebGL 2 和硬件加速的浏览器。点击左上方「地球生境」会打开同目录中的 Arbor.html。在线版可从标签跳转到对应网页，后退即可返回。

## 2.0 更新

每个场景都有远景和特写两个机位。点击底部的对焦按钮或按 D，换到专门选取的观察角度。可直接进入 [河口沙洲](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/?detail#delta)、[站台列车](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/?detail#station)、[跑车前轮](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/?detail#coupe) 或 [发动机与机翼](https://xinminyu168-spec.github.io/starling-3d-studio/atlas-studio/?detail#airliner)。按 V 隐藏界面，F 回到初始视角。

地貌新增岸线浪花、浅水沉积、岩石纹理、立体树冠和草丛。建筑新增地面与墙体材质、站台标牌、车流细节和泄流效果。机库搭建了钢屋架、门窗和设备柜，地坪能实时反射车身和机翼。光照设置可在工业机库与摄影棚间切换。金属漆面采用独立的实拍机库 HDR 环境贴图。

网页在半分辨率下根据深度重建表面方向，估算邻近遮蔽和漫反射颜色，再结合深度边缘滤波、景深、光散射及 ACES 色调映射输出。流畅档关闭部分后期和机库平面反射，超清档启用最高 4096 像素阴影贴图。光照和水面都使用实时近似，遮蔽和间接光受屏幕可见范围限制。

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
- 地面使用 Rob Tuytel 的 [Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02) 和 [Asphalt 02](https://polyhaven.com/a/asphalt_02)。混凝土使用 Charlotte Baglioni 与 Dario Barresi 的 [Concrete Wall 004](https://polyhaven.com/a/concrete_wall_004)。河岸使用 [Sand 03](https://polyhaven.com/a/sand_03)。车身曲面反射使用 Dimitrios Savva 与 Jarod Guest 的 [Hangar Interior](https://polyhaven.com/a/hangar_interior)。以上均为 Poly Haven 的 CC0 素材。
- 空间站地球底图取自 [NASA Earth Observatory 的 Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/)，使用 2004 年 7 月地形和海底地形合成图，Robert Simmon 与 Reto Stöckli 制作，基于 NASA GSFC 的 MODIS 数据。云层由本地示意纹理和程序噪声组合，非实时天气。
- 地标造型参考 [金门大桥管理方的工程资料](https://www.goldengate.org/bridge/history-research/statistics-data/design-construction-stats/)、[埃菲尔铁塔公开数据](https://www.toureiffel.paris/en/the-monument/key-figures) 和 [悉尼歌剧院外观照片](https://unsplash.com/photos/Lhg4SEhK7SI)。图鉴内的地标和交通设备由代码生成。
