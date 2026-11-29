# xianxia-sword-array：云海断阶与浮空太极剑阵

`build_scene.py` 按《BLENDER 5.0 完整实战操作手册 · 东方仙侠全流程重构版》（上篇 10 章 + 下篇 12 章）一键生成完整工程：集合规范、石阶与残阶碎块、喀斯特峰林、相机动画、三类实例资产、几何节点剑阵与悬浮碎石、太极灵盘、全部材质、云海与薄雾体积、天空、灯光、粒子力场、Cycles/AgX 与合成器。与本仓库 App 发布无关，不影响任何发布通道。

## 用法

```bash
# 真实 Blender 5.0（推荐，可用 GPU）
blender -b --python build_scene.py -- --out xianxia_sword_array.blend
# 同时渲染开/中/尾三帧低清预览（下篇 11）
blender -b --python build_scene.py -- --out scene.blend --preview previews --frames 1,150,300 --preview-scale 25 --preview-samples 16
# 或 bpy 模块（Python 3.11 + bpy==5.0.1）
<bvenv>/bin/python build_scene.py -- --out scene.blend
```

生成后用 Blender 打开 `.blend`，所有修改器、几何节点组（`Sword_Ring`、`xianxia_array`）参数和材质节点都可以继续手动调。全部可调数值集中在脚本顶部的 `P` 字典，注释标明了对应章节。

测试只使用脚本生成的场景，不涉及任何私有资产：

```bash
uv pip install --python <bvenv>/bin/python pytest
<bvenv>/bin/python -m pytest blender/xianxia-sword-array/tests -q
```

测试覆盖：44 柄剑（28+16）剑尖全部指向阵心，剑环平面正对镜头；“镜头→阵眼”通道内没有悬浮碎石；相机推进 18 m，外环 −45°、中环 +75°，且为线性插值；Cycles、体积反弹 2、30 fps / 300 帧、AgX Medium High Contrast、Fog Glow、Single Scattering 天空；粒子参数与两个力场。

## 章节对应

| 手册 | 脚本 |
|---|---|
| 导读 集合规范 | `COLLECTIONS`（6 个顶层集合 + `stairs_cells`/`stone_shards`/`spirit_swords`/`lingqi_pt`） |
| 上篇 01–03 | `stair_frame`、`build_stairs`、`voronoi_cells`、`build_peaks` |
| 上篇 04、09 | `build_camera`（26 mm、裁剪 1500 m、遮罩 0.85、300 帧线性推进）、`build_taiji` |
| 上篇 05 | `build_assets`、`sword_bm`（剑尖朝 +Z、原点居中） |
| 上篇 06–08、下篇 05 | `build_sword_ring_group`、`build_xianxia_array_group`（4D 噪波漂移、防遮挡通道） |
| 上篇 10、下篇 03–04 | `cloud_sea` / `sky_mist` 体积、`build_world` |
| 下篇 01–02、06、08 | `build_materials`（Ancient_Bronze、Jade_Core、Wet_Bluestone、Spirit_Sword_Mat） |
| 下篇 07、11 | `build_lights`（天青轮廓光、暖金阵光、中段补光） |
| 下篇 09–10 | `Air_Lingqi`、`build_particles`（涡流 + 湍流） |
| 下篇 12 | `build_render_settings`（AgX、5.0 合成器节点组、Glare、色彩平衡） |

## 与手册的差异（均已在 Blender 5.0.1 中核实或渲染验证）

1. **Cell Fracture**：它是扩展插件，无界面环境下不一定装了。脚本改用等效的凸 Voronoi 平面切分（Own Verts 思路），保留 Margin 0.005、Recenter 和 Source Limit 600。
2. **石阶**：不再“阵列 + 曲线修改器，然后应用”，而是按曲线解析摆放（结果等价），这样每一级都能独立碎裂。另附一条 `Stair_Guide` 参考曲线。
3. **5.0 API 变化**：Nishita 天空改名为 `SINGLE_SCATTERING`。Glare 节点的“大小 7 / 混合 −0.2”改成接口：相对大小 0.5、强度 0.4（目视近似，不是精确换算）。合成器在 5.0 里是节点组 `scene.compositing_node_group`。4D 噪波的时间改用“场景时间”节点，不再写 `#frame/150`。旋转对齐使用“对齐旋转到矢量”（旧的欧拉节点已弃用）。
4. **关键帧插值**：在后台运行时，偏好里的“新关键帧插值”设置不生效，所以脚本直接把动作曲线逐帧设为线性。
5. **按渲染结果调整的数值**（原值见 `P` 中的注释）：
   - 太阳旋转 145° 改为 35°：本场景镜头朝 +Y，145° 会变成顺光。
   - 碎石布点密度 0.015 改为 0.004、灵粒密度 0.15 改为 0.02：原值约有 1.1 万个点，满屏遮挡阵眼。
   - 玉核发光 20 改为 6：AgX 下会过曝成白球。
   - 云海顶面 1.2 m、白标 0.62：让低处石阶没入云中，镜头留在云面之上。
6. **自行补充的部分**（手册未给参数）：峰林材质 `Karst_Rock`、八卦凹槽（布尔切口）、铭文遮罩（只出现在正反平面上，约占 3–5% 的表面）、残阶缺块。

## 已知不足

- 预览只在 CPU、最高 960×540 / 32 采样下看过，没做过 GPU 或 256 采样的成片渲染。
- 云海在镜头里只表现为底部的暖色雾，“翻涌云团”层次还不明显。还需要在界面里继续调云海密度、灯光和镜头构图。
- 铭文在低分辨率下看起来像斑块，要高分辨率才能分辨笔画。
- 粒子没有烘焙。脚本渲染预览时是从第 −40 帧逐帧推进的；正式渲染前，建议在界面里先烘焙粒子缓存。
