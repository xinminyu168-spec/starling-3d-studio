# 星灵：原 APP 的 Godot 迁移（阶段二）
基线：正式 V9.8.1 / Build101，发布任务 46280730467 成功，main ea084a1add507580866db7cf4a732c4d84fc2eeb。用户已验收该版。AAA 材质优化明确冻结到所有主要功能完成之后。
## 选择
采用 Godot 4.5.1 stable（固定版本，用于本次可复现验证，不声称最新）与 Android AAR 官方嵌入方案。保留 applicationId com.xs.character.viewer、原签名、原启动入口和确认式更新。Android 原生层拥有存储、网络、权限、导入导出和模型库；Godot 负责 3D 场景、模型与镜头。第一步仅验证独立 Godot 适配器，不替换生产 renderer。起步使用 Compatibility/GLES3，Vulkan Mobile 作为后续实测选项，不能假设一定更快。
## 数据不变量
- 原 GLB 仍由 ModelFiles 校验和管理，filesDir/user-models/<sha256>.glb；回收站 user-models-trash 不可被渲染器打开。Android 解析并验证 modelId 后，将受信任的私有绝对路径交给引擎；用户输入不得直接成为路径。
- 保留 studio_ui 的 model-name-<id> 和 studio_model_projects 的 project-<id>、lastModel、art-parent-*；旧 schema=1 完整保留。Godot 只读加载原 GLB，不重写文件，不接管删除/恢复。
- 引擎桥接 v1 输入：model_id、validated_path、pose（yaw/pitch/zoom/x/y）。实际宿主必须先执行 ModelFiles.verifyStored，验证 model_id/路径/哈希一致；独立原型不负责安全边界。返回 success/error；失败保留上一模型。关闭/切换时释放上一场景；不得将完整 GLB 作为 JSON/base64 穿过桥接。
- 初版适配器只接受镜头字段，不把 Filament 的材质、层 ID、灯光配置假装等效。宿主原样保留未知字段；后续通过节点/材质源索引映射、相机矩阵对照、导出验收再启用。原材质渲染效果暂不要求一致。
## 阶段三实施门禁
1. Godot Android AAR/Fragment 与旧 Android 宿主做独立编译验证（同一应用的非默认实验入口，不新建独立用户 APP）。Activity 生命周期、Surface 互斥，不能让两个重型渲染器同时占用前台资源。先验证 ARM64、竖屏、进入退出和内存释放。
2. 原 Android 模型库提供经过校验的文件与只读工程状态；Godot 从 GLB 生成场景，先覆盖原生测试 GLB，再测试真实私有用户大模型。不上传私有资产。
3. 对齐旋转、缩放、平移、镜头复位；验证重启恢复、材质/几何层可见性、截图及 GLB/工程导出。未经对照验证不覆盖原工程参数。
4. 旧 Filament 作为安全回退；Godot 崩溃、加载失败或能力不足时保留/回到旧渲染模式，不删除任何数据。通过测试和用户真机确认后，才将 Godot 设为默认，再移除不再需要的旧依赖。
5. 后续顺序固定：专业竖屏 UI → 性能专项 → 资产及系统热更新 → 场景整合 → 最后询问是否做 AAA 材质。
## 官方参考
https://docs.godotengine.org/en/4.5/tutorials/platform/android/android_library.html
https://docs.godotengine.org/en/4.5/classes/class_gltfdocument.html
https://docs.godotengine.org/en/4.5/tutorials/platform/android/javaclasswrapper_and_androidruntimeplugin.html
本分支新增独立运行时 GLB 加载与姿态兼容原型及 headless 测试。尚未集成 Android AAR，未生成迁移 APK，未在手机上渲染，正式版本保持不变。

## Android 嵌入第一步（实验构建，不发布）
独立 headless smoke 46281341800 成功。新增官方 GodotActivity 宿主，非导出 :godot_preview 进程，以 model_id 重新解析原素材库并校验 SHA256，传递镜头字段而非整份工程。设置入口仅由实验 overlay 生成，生产 bootstrap 不变。实验限制 32MB，原 Filament onPause 停止绘制但仍可能持有 GPU/内存，因此不宣称完成资源互斥与大模型支持。Godot Activity 退出路径、真实 Android 初始化、帧显示待真机验证；本轮只新增 ARM64 构建/结构验收工作流，不生成正式发布版本。后续需独立 Android runtime 验证、相机归一化、手势、释放与回退、完整模型/工程兼容。不能将 debug APK 覆盖生产安装。

### First Android integration failure and repair
Run 46282516949 failed at manifest merge because both the Godot AAR and original update provider used androidx.core.content.FileProvider with different authorities and path resources. Headless 46282516892 passed. The overlay now assigns the original update provider a distinct StarlingUpdateProvider subclass, retaining com.xs.character.viewer.updates and @xml/update_paths; Godot keeps its own .fileprovider and resource. Added compiled manifest checks for both authorities and the subclass. No production code or update manifest changed. Await exact Android build and runtime evidence.

### Embedded runtime verification
459e0f43 passed ARM64 build 46282856609 (artifact 15318653530) and headless 46282856603. Added x86_64 emulator instrumentation on actual same-package Android host: synthetic verified model, wait for real Godot frame-post-draw marker, screenshot central pixel contrast, back returns to existing MainActivity, original asset bytes unchanged. GodotActivity default forceQuit removes task; override to finish only preview Activity and kill its dedicated process, never original task. Actual runtime evidence pending. Production 101 unchanged; ARM64 debug artifact is not an installable production update.

### Android runtime succeeded; fit and touch implementation
5967b090 passed headless 46284220273 and Android embedding 46284220262, including android-runtime job 141413056691 OK (1 test), two frame/return cycles and source bytes unchanged. Evidence artifact 15319681815; ARM64 debug artifact 15319586035. New model AABB normalization (wrapper only), bounded single-finger rotate and two-finger pinch/pan, reset button, gesture marker, headless math checks and Android swipe injection regression. No claim that new changes pass until exact CI completes. 32MB experimental cap and inactive Filament allocations remain; engine default switch not done. Production 101 unchanged.

### Model-level memory handoff
714f6b01 headless 46284881038 and Android embedding 46284881033 passed (runtime 141415136467, ARM64 141415136789). New overlay releases the active imported Filament model/explicit resources via discardLoadedModel after successful project save, then starts Godot. When original Activity resumes it reloads the exact stored file and old project state; catches start failure and attempts recovery. Renderer object and shared assets remain resident; actual GPU memory usage not quantified. Instrumentation now launches from real original workspace with persisted fixture, invokes same preview entry, asserts old loaded file null before preview, rendered frame, gesture, preview-process exit, restored original model and persisted ID after two cycles. 32MB cap remains. New test results pending. Production 101 unchanged.

### Larger-model admission and stress fixture
7024b66e headless 46285552502 and Android 46285552475 succeeded. Model-level release/restore regression passed. New experimental cap 64,000,000 bytes (old 32,000,000) plus Android ActivityManager available-memory/low-memory guard, used before handoff and in preview process. Conservative heuristic is not a guaranteed peak allocation prediction. Added generated 850x850 indexed grid with actual geometry buffers, 724,201 vertices, 1,445,000 triangles, approximately 40.5 MB, no private content or padding-based fake size. Emulator runs small two-cycle and larger one-cycle render/gesture/return tests, streaming file hashes and before/active/restored meminfo evidence. Larger-model texture-heavy and actual ARM64 device behavior remain unverified. No production changes or new APK release. Await exact new CI before asserting pass.

### Large fixture test failure, precise repair
3a162dd0: headless 46286244288 passed. Android 46286244264 ARM64 job 141419425932 failed dependency resolution HTTP 429 Maven Central (not source compile); runtime job 141419426184 generated actual 40,515,520-byte fixture, 724201 vertices, 1445000 triangles. Large test reached initial rendered-frame screenshot/contrast and gesture marker, then failed line 98 checkNotNull(uiAutomation.takeScreenshot()) after rotation; cannot claim full stress success, safe return or measured memory numbers. Small test passed. Runtime evidence artifact 15319808581. New changes wait for a real post-gesture frame marker, retry null screenshot bounded 20s while checking preview process and activity stack, require post-rotation pixel contrast and keep all original exit/hash tests. Gradle retry only for explicit Maven/HTTP 429, max 3 attempts with backoff; other failures remain hard failures. No cap increase beyond experimental 64MB, no production release, no assumption screenshot failure proves memory exhaustion. Exact new CI pending.

### Audit of previous runtime evidence and complete process sampling
Verified original artifact 15319808581 (run 46286244264): large-before-0 main PSS 254662 KiB (248.7 MiB); large-active-0 main PSS 139016 KiB (135.8 MiB), 45.4% lower. Actual large-frame-0 screenshot contains the rendered synthetic orange wavy grid. Logcat records model ready 16:54:35.385, frame ready 16:54:36.116, gesture applied 16:54:40.916; preview PID 5224 remained until instrumentation teardown 16:54:51.119. Thus no evidence of a spontaneous preview crash on the failed screenshot; no completed large return cycle or measured combined PSS. Old package-name dumpsys captured main only. New instrumentation samples exact main and preview PIDs, requires preview only during active phase, records separate raw meminfo and JSON with combined two-process PSS, not claimed total GPU memory. Earlier screenshot/retry fix 49688249 headless 46287305727 passed; Android 46287305706 still in progress at this change. Do not infer later test outcomes or change 64MB experimental cap before exact runtime evidence. Production 101 unchanged.

### V9.9.0 Build102 user experience candidate gate
User asks when a new version can be published. ecc35cd4 exact headless 46287514769 and Android 46287514773 both passed; Android runtime job 141423415396, ARM64 job 141423415055; evidence artifact 15320942129, old-version debug artifact 15320596424. Both small and 40,515,520-byte geometry cycles passed including post-rotation frame, return, original bytes and two-process PSS evidence. Decide staged delivery: opt-in dual-engine experience candidate 9.9.0/102, Filament remains default, Godot read-only local GLB preview with 64MB and memory guard. No claim full engine replacement or texture-heavy/real-device support. Bump ONLY experimental overlay, keep production bootstrap and manifest at 101. Require exact new ARM64 version/package/zipalign and emulator tests; sign with original certificate only and verify before delivering candidate. User must confirm actual V9.9.0 phone acceptance before formal publication. Production release scripts currently whitelist old assets and permanent-release expects main native workflow; need explicit reviewed integration of Godot public code assets (no private models), main build and verified signing before formal update. Do not publish debug APK or bypass gates. AAA polish remains deferred.
