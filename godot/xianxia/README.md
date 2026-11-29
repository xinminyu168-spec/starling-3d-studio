# 仙阶（Godot 4.5 独立 App）

三个场景放在手机里实时漫游：
- **仙阶**：`blender/xianxia-kit` 资产库的示范场景，即云海断阶与浮空太极剑阵。
- **风蚀之境**：沙漠风蚀峡谷，来自 artifact 11drreQ3kDBNgeQy9y4aws。
- **碎域**：碎裂道路与能量方块，来自 artifact ChSR3aV4wZx4bzaorM5ArJ。

左上角的按钮切换场景。右上角的「设置」里可以选画质，选择会被保存：
- **高品质：** 所有效果全开。
  - 风蚀之境：沿用原作「高」档。天空扬尘随时间漂移；原版光线步进沙尘墙走 12 步，另加 2 步阴影，带光束；岩柱风蚀掉渣和扬尘团；3000 颗跃移颗粒；低空流沙带；辉光；暗角和胶片颗粒。
  - 碎域：原作桌面档的全部数量，星云漂移、星星闪烁，以及原作的 FogExp2 雾公式。
  - 仙阶：噪波 8 倍频（Blender 原值），开启屏幕空间反射和间接光。
  - 全局：4096 阴影、4x MSAA。
- **流畅：**
  - 风蚀之境：沿用原作「流畅」档，沙尘 5 步，另加 1 步阴影，1200 颗粒，不显示流沙带，关闭辉光。
  - 碎域：原作在手机上的 0.55 倍数量。
  - 仙阶：噪波 4 倍频。
  - 全局：静态天空，0.75 渲染比例（FSR 放大），1024 阴影。
  - 两档的效果种类相同，流畅档只减少数量和精度。
- **漫游**（第一人称）：左半屏拖动行走，右半屏拖动环顾；沿石阶自动上下台阶，走出石阶会坠入云海并回到起点。
- **全局**（上帝视角）：单指旋转，双指缩放与平移。
- 界面只有右上角一个切换按钮（漫游 / 全局）。桌面调试时也可用 WASD + 鼠标。

## 与 Blender 效果一致的做法
- 几何与逐实例随机值由 `blender/xianxia-kit/export_godot.py` 原样导出（`scene/meshes.bin` + `scene/scene.json`），同一批基础网格在 Godot 中用 MultiMesh 实例化。
- Blender 的程序化着色器组（`XK_SH_Stone/Karst/Bronze/Jade/SpiritSteel/Foliage/Sky`）已逐一移植为 Godot 着色器（`shaders/`），读取相同的 `xk_wear / xk_h / xk_polar / xk_local` 属性。
- 云海用体积雾（FogVolume）实现，与 `XK_CloudSea` 用同一套覆盖率、风场参数；色调映射用 AgX，并配合辉光与空气透视雾。
- 法阵、剑环、灵流按 Blender 中同样的速度实时转动。

噪波算法与 Blender 不是逐像素一致：纹样的统计特征相同，但具体花纹会不同。

## 风蚀之境 / 碎域 的移植方式
- **几何：** 原样运行原作的生成代码（`tools/desert_src/*.js`，以及 `tools/export_shattered.mjs` 里摘出的生成函数），种子相同，所以沙丘、120 根岩柱、14 座台地、420 块碎裂平台、2000 块碎石、碎裂道路、悬浮碎石和粒子坐标都与网页版一致。运行 `cd tools && npm i && node export_desert.mjs && node export_shattered.mjs`，结果输出到 `data/`。
- **着色器：** 逐个移植到 `shaders/desert/` 和 `shaders/shattered/`，包括砂岩分层、沙纹与闪光、Preetham 天空与地平线沙尘、流沙天幕密度场、跃移颗粒、低空流沙、星云天空、能量方块、发光颗粒与圆环湍流。
- **有意的差异：**
  - 天空动画：用 Sky 的增量模式分帧更新环境光，不再整张逐帧重算。
  - 碎域的推镜时间轴改成了两种视角自由浏览。
  - 碎域的光强按画面对齐过：three.js 的物理光强单位与 Godot 不同。
- **对照方法：** 用 headless 浏览器渲染原网页，再用 App 的 `--cam=x,y,z,tx,ty,tz --fov=` 参数在同一机位截图比较。

## 更新场景
```bash
blender -b --python blender/xianxia-kit/export_godot.py --   # 改了资产库后重新导出到 godot/xianxia/scene
```

## 构建
GitHub Actions `xianxia-godot-apk` 会导出 arm64 调试签名 APK（包名 `com.starling.xianxia`）。它是一个独立的新 App，与星灵 App 的签名、更新通道无关。需要支持 Vulkan 的安卓手机。
本地截图验证：`godot --path godot/xianxia -- --scene=0|1|2 --shot=out.png [--god] [--cam=x,y,z,tx,ty,tz --fov=52]`
