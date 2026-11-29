# 仙阶（Godot 4.5 独立 App）

把 `blender/xianxia-kit` 资产库的示范场景放进手机里实时漫游。
- **漫游**（第一人称）：左半屏拖动行走，右半屏拖动环顾；沿石阶自动上下台阶，走出石阶会坠入云海并回到起点。
- **全局**（上帝视角）：单指旋转，双指缩放与平移。
- 界面只有右上角一个切换按钮（漫游 / 全局）。桌面调试时也可用 WASD + 鼠标。

## 与 Blender 效果一致的做法
- 几何与逐实例随机值由 `blender/xianxia-kit/export_godot.py` 原样导出（`scene/meshes.bin` + `scene/scene.json`），同一批基础网格在 Godot 中用 MultiMesh 实例化。
- Blender 的程序化着色器组（`XK_SH_Stone/Karst/Bronze/Jade/SpiritSteel/Foliage/Sky`）已逐一移植为 Godot 着色器（`shaders/`），读取相同的 `xk_wear / xk_h / xk_polar / xk_local` 属性。
- 云海用体积雾（FogVolume）实现，与 `XK_CloudSea` 用同一套覆盖率、风场参数；色调映射用 AgX，并配合辉光与空气透视雾。
- 法阵、剑环、灵流按 Blender 中同样的速度实时转动。

噪波算法与 Blender 不是逐像素一致：纹样的统计特征相同，但具体花纹会不同。

## 更新场景
```bash
blender -b --python blender/xianxia-kit/export_godot.py --   # 改了资产库后重新导出到 godot/xianxia/scene
```

## 构建
GitHub Actions `xianxia-godot-apk` 会导出 arm64 调试签名 APK（包名 `com.starling.xianxia`）。它是一个独立的新 App，与星灵 App 的签名、更新通道无关。需要支持 Vulkan 的安卓手机。
本地截图验证：`godot --path godot/xianxia -- --shot=out.png [--god]`
