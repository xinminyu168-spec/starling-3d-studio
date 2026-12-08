# 寒江独钓 · 独立复刻 R1

原作品：Felix Yang / [Vitrine](https://github.com/felixpy/vitrine) / Solitary Angler on Snowy River。
固定来源提交：`9d76fc1196644748b1b6a87c32aa1238a252dc83`。原始 LICENSE 保留；原始代码和资产共 48 个文件按 Git blob SHA 原样复制。
本分支是独立预览工程，不包含风浊 APP 的发布工作流，不能直接合并到 main。新增中文控制外壳，未改原渲染算法。手机触控设备初始 DPR 上限为 1；桌面为 2。原版 Three.js WebGPU / TSL 场景依赖保持一致，未转换为 Godot。

## 运行（需网络安装依赖）
Node 22+，pnpm。完整原始锁文件及依赖声明保留。
```sh
pnpm install --frozen-lockfile
pnpm run verify
pnpm run build
pnpm run dev
```
本地 localhost 或 HTTPS 安全上下文需要设备支持 WebGPU。普通 HTTP 局域网访问通常不足以启用 WebGPU。原版预览图在初始化前显示并明确标注为参考图，不是本次截图。R1 还没有 APK。

## 已完成与未完成
- 原始 GLB、19 张 WebP 贴图、3 个 Draco 文件、6 个场景源码、14 个引擎与应用公共依赖文件、Blender 建模脚本、原版图像及视频、依赖锁和 LICENSE 已迁移；详细以 manifest 为准。
- 原始 GLB 已检查文件头、105 节点、77 网格、24 材质、100372 三角面。
- 源码实际降雪常量 8192，主光阴影 1536×1536；元数据中较高数字不是本次实测。
- 未运行 pnpm 安装、TypeScript 编译、WebGPU 真机渲染、截图对照、帧率及内存测试；不宣称通过。
- 下一验收：四机位原版对比、触控、四种光照、波纹、树雪、鱼/鸟/熊猫、音效；Android WebView 兼容性、退出重进及内存回收。独立测试通过后再决定风浊集成。
- LICENSE 与原作者信息保留；其他资源如有单独许可条件应在再分发或商业集成前核实。
