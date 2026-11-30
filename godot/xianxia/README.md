# 仙阶（Godot 4.5 独立 App）

六个场景放在手机里实时漫游（v2.0）：
- **仙阶**：`blender/xianxia-kit` 资产库的示范场景，即云海断阶与浮空太极剑阵。
- **风蚀之境**：沙漠风蚀峡谷，来自 artifact 11drreQ3kDBNgeQy9y4aws。
- **碎域**：碎裂道路与能量方块，来自 artifact ChSR3aV4wZx4bzaorM5ArJ。
- **孢子之森**（原生移植，`scenes/spore.gd`）：原作 `realtime/spore-forest` 的生成代码原样导出几何（`tools/export_spore.mjs`），菌菇生长、花纹、透光、夜光、苔藓、菌丝、露珠、林冠缝隙光、GPU 孢子、四个时段都已移植成 Godot 着色器。场景按钮：时段、重新生长。环境声没有移植。
- **磁暴之域**（原生移植，`scenes/ferro.gd`）：场函数在 GDScript 和着色器里用同一套公式；尖峰高度图用「深度测试求最大值」生成；液团和液柱用光线步进的 SDF 渲染；影棚天空、液滴、颗粒链、微粒、场线都已移植。场景按钮：磁铁（打开后按住画面放置）。
- **潮痕之境**（导入入口，`scenes/web.gd`）：不做移植。原作网页由 `tools/build_web_scene.mjs` 打成离线单文件 `data/web/tide.html`，在安卓内置浏览器（WebView）里运行，效果和网页版同源。视角、步行、飞行、潮汐都在网页自己的界面里操作。以后新场景默认走这个入口：把网页打成单文件，在 `main.gd` 的 `SCENES` 里加一行 `{"web": ..., "title": ...}` 即可。

### v2.0 新增
- **防坠落**：每一步落脚前，在脚下和胶囊边缘一圈（半径 0.35 m，外扩 0.6 / 0.9 m）检测地面。连续 4 个以上的点没有地面就判定为边缘，不走这一步，而是贴着边滑过去。脚下正好是裂缝时，两侧对岸都有地面才放行，所以碎裂的路面照样能走。万一出现下落，会落回最近的安全落脚点，不会回到出生点。测试：`tests/movement.gd`。
- **飞行**：右上角按钮循环切换「漫游 → 飞行 → 全局」。飞行时没有重力，沿视线方向移动；右侧按住「升」「降」。速度随离地高度在 3–20 m/s 之间变化，与地面保持 0.6 m 净空。切回漫游时，脚下有地就落下，没有地就回到最近的安全点。潮痕之境的飞行在网页里，右下角有「飞行」按钮。
- **导出**：设置 → 导出当前场景，输出到「下载/仙阶导出/<场景>_<时间>/」（没有写入权限时退回到应用数据目录）。
  - **场景包**：效果与 App 完全一致。
    - 原生场景导出 `<场景>_场景包.zip`：一个最小 Godot 4.5 工程，包含同一份外壳、场景脚本、着色器、数据，加上 `snapshot.json`（导出那一刻的机位、视角、状态）。用 Godot 4.5 打开后运行即可。
    - 网页场景导出 `.html`：用浏览器打开即可。
  - **烘焙 GLB**：给 Blender、Unity 用，包含当时的几何、标准 PBR 颜色和灯光（KHR_lights_punctual）。天空、雾、体积光、后期、粒子、着色器动画是任何通用模型格式都带不走的，这些只在场景包里。导出目录里附有 `说明.txt`。
  - 测试：`tests/export_test.gd`。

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
- **漫游**（第一人称）：左半屏拖动行走，右半屏拖动环顾。沿石阶会自动上下台阶，走到边缘会被挡住，不会掉下去。
- **飞行**：见上文。
- **全局**（上帝视角）：单指旋转，双指缩放和平移。
- 右上角的切换按钮在「漫游 / 飞行 / 全局」之间循环。桌面调试时也可以用 WASD + 鼠标操作，Q / E 下降、上升。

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
本地构建（v2.0 的做法）：
- 在编辑器设置里填好 `export/android/android_sdk_path`。导出未签名包时，只需要 `platform-tools/adb` 和 `build-tools/<版本>/apksigner` 这两个文件存在，不会真的调用它们。
- 把 `package/signed` 临时改成 false，运行 `godot --headless --export-release "Android" out.apk`，再用 uber-apk-signer 签名。
- 仙阶的签名密钥不入库。v2.0 换了新密钥，所以从 v1.x 升级要先卸载旧版。

GitHub Actions `xianxia-godot-apk` 会导出 arm64 调试签名 APK（包名 `com.starling.xianxia`）。它是一个独立的新 App，与星灵 App 的签名、更新通道无关。需要支持 Vulkan 的安卓手机。
本地截图验证：`godot --path godot/xianxia -- --scene=0|1|2 --shot=out.png [--god] [--cam=x,y,z,tx,ty,tz --fov=52]`
