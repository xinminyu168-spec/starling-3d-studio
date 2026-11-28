# 碎裂重聚开场动画：设备验收清单

## 1. 目的与状态

为 Starling 开场动画（碎片虚空 → 舞台 → 重聚 → 闪光 → 落定）制作碎片资产，并在真机上逐项验收。

- 状态：**待设备验收**
- CI 编译证据（仅证明能编译，**不能用于验收**）：见第 6 节记录的 `starling-native.yml` run；APK 产物名 "Starling-Filament-3.0-alpha"。

### 1.1 验收必须使用正式签名 APK

CI 产物 `app-debug.apk` 是调试证书签名的。`SignedAssets` 会校验应用自身签名证书（`CERT` 常量），非正式证书时一律拒绝资产包并报 **“非正式版签名”**，因此在 CI 调试包上**开场动画永远不会播放**，导入也会失败。

> ⚠️ **验收通过前，不要把本分支合并到 `main`，也不要手动运行 “Starling permanent signed update”（`permanent-release.yml`）或 `sign-and-publish.yml`。**
> 合并到 `main` 会触发 `main` 上的编译；编译成功后 `permanent-release.yml` 会自动用永久密钥重签、写入 `app-update-v2.json`（`enabled: true`）并推送到 `main`——**所有用户的手机都会收到这个未验收的 8.1 热更新**。

验收用 APK 请在**你自己的电脑上本地重签**，整个过程不发布给任何人：

1. 在 GitHub Actions 里打开本分支（或 PR）最新一次成功的 **“Starling native Android”** 运行，下载产物 `Starling-Filament-3.0-alpha`，解压得到 `app-debug.apk`。
2. 把永久私钥转成 `apksigner` 能读的**仍然加密**的 PKCS#8（不要用 `-nocrypt`，私钥不能以明文落盘）：
   ```
   openssl pkcs8 -topk8 -v2 aes-256-cbc -inform PEM -outform DER \
     -in migration-key.encrypted.pem -out migration-key.pk8
   ```
3. 用 Android SDK 的 `apksigner` 重签并核对证书：
   ```
   apksigner sign --key migration-key.pk8 --cert migration-cert.der \
     --key-pass stdin --out starling-8.1-test.apk app-debug.apk
   apksigner verify --print-certs starling-8.1-test.apk
   ```
   输出中的证书 SHA-256 必须是 `065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba`。
4. `adb install -r starling-8.1-test.apk` 装到测试手机（覆盖安装，签名一致所以保留数据），再按第 2 节导入碎片资产。
5. 用完删除 `migration-key.pk8` 和测试 APK；这些文件都不要提交、不要上传。

全部验收通过后，再合并 PR——**合并的那一刻就是正式发布 8.1**。

注意：正式发布的 APK 就是调试构建（`app-debug.apk`）重签而来，仍带 `FLAG_DEBUGGABLE`，所以 WebView 调试与 `introReverse` 命令在生产包中同样存在（只是没有界面按钮，见第 5 节）。

## 2. 资产制作（仅在所有者本机）

**严禁提交**：`mobile.glb`、`shards.glb`、签名 zip、私钥、证书、密码，以及任何截图或 A/B 对比帧。

### 2.1 碎裂（需安装 Blender 5.0 的电脑）

```
blender -b --python blender/shatter-intro/fracture_character.py -- mobile.glb shards.glb --shards 300 --seed 7
```

### 2.2 签名打包

```
python3 scripts/build-signed-asset.py shards.glb starling-intro.zip \
  --profile shards1 --id <新 id，>=5> --character-id starling \
  --source-sha256 d55824a6514a6ab52f0e3d9d0cc0ed9ba3d346207d64e60595326db912fd66f4 \
  --key <私钥路径> --cert <证书路径>
```

（若脚本要求密码，按其提示提供；密码不要写入命令历史或仓库。）

### 2.3 导入手机

把 `starling-intro.zip` 拷到手机。在应用控制面板点击按钮 **“导入独立签名资产更新包”**（原生文件选择器，代码中为 `signedAssetImport` → `SignedAssets.install`），选择该 zip。成功后状态栏显示：**开场动画资产已导入：starling**。失败则显示“资产包未启用：<原因>”。导入需在无加载/导出进行时操作。

## 3. 验收结果表

先记录设备内存（每台设备、每次冷启动前各记一次；用 `adb shell cat /proc/meminfo`，`MemTotal`≈`totalMem`，`MemAvailable`≈`availMem`，单位换算为 MB）：

| 设备型号 | Android 版本 | totalMem (MB) | availMem (MB，冷启动前) | isLowRamDevice | 是否播放 | 备注 |
|---|---|---|---|---|---|---|
| | | | | | | |

预期：`availMem` < 1024 MB（`MIN_AVAIL_MEM`）时一律不播放（含热启动）；`isLowRamDevice` 或 `totalMem` < 4096 MB 时仅热启动才播放。

| 检查项 | 步骤 | 预期 | 结果 | 备注 |
|---|---|---|---|---|
| 冷启动播放 | 杀掉应用后重新启动 | 播放开场动画并落入正常视图 | | |
| 点击跳过 | 开场中点击屏幕 | 立即结束，进入正常视图 | | |
| 闪光处无可见替换 | 在闪光前后录屏/截取 A/B 帧（仅本地保留） | 模型无可见跳变或替换 | | |
| 后台切换 | 开场中切到后台再返回 | 恢复后显示正常视图 | | |
| 开场中旋转屏幕 | 开场中旋转设备 | 不崩溃，动画结束后进入正常视图且视角正常 | | |
| 模型加载失败 | 制造模型加载失败（如移走/损坏模型）后冷启动 | 开场最迟 12 秒内结束，并显示正常错误状态 | | |
| 落定无雾/泛光突变 | 观察落定（SETTLE）阶段 | 雾与泛光平滑过渡，无突然跳变 | | |
| 完整/影视画质下无位移 | 画质模式设为 完整 / 影视，观察闪光瞬间 | 真实模型不发生位移（碎片来自 mobile.glb） | | |
| 启动期间被切后台则跳过开场 | 冷启动过程中立即切后台，稍后返回 | 开场被跳过，直接显示正常视图 | | |
| 删除碎片资产 | 删除已导入的碎片资产后冷启动 | 无开场动画，启动时间正常 | | |
| 开关关闭 | 点击“开场动画：开/关”切到关，重启 | 无开场动画 | | |
| 系统动画关闭 | 系统设置中关闭动画（动画缩放=关），冷启动 | 无开场动画 | | |
| 调试 introReverse | 按第 5 节在 chrome://inspect 控制台执行 `Studio.send('introReverse','{}')` | 模型先碎裂再重新聚拢 | | |
| FPS | 30 次运行取平均 | 平均 ≥ 50 | | |
| 温度 | 连续运行后记录机身温度 | 无异常发热（记录数值） | | |

## 4. 调参位置（设备测试不达标时）

| 目的 | 位置 |
|---|---|
| 内存门槛（低内存机不播放） | `native-v3/intro-logic/src/main/kotlin/com/starling/intro/IntroGate.kt`：`MIN_AVAIL_MEM`（当前 `1L shl 30`，即 1 GiB；当前可用内存 `availMem` 低于它则一律不播放，热启动也不例外）；`MIN_TOTAL_MEM`（当前 `4L shl 30`，即 4 GiB；`lowRamDevice` 或总内存低于门槛时仅热启动播放）。注意 4 GB 手机系统报告的 `totalMem` 通常略低于 4 GiB |
| 碎片数量 | 碎裂命令的 `--shards`（当前 300），需重新碎裂、签名、导入 |
| 各阶段时长 | `native-v3/intro-logic/src/main/kotlin/com/starling/intro/IntroTimeline.kt` 的 `IntroTimeline` 构造默认值：`voidSec=1`、`stageSec=2`、`characterSec=1.5`、`flashSec=0.15`、`settleSec=0.35`、`maxExtraWaitSec=3`、`hardCapSec=12` |
| 泛光/雾数值 | `native-v3/bootstrap.sh` 中 `ShatterIntro.kt` heredoc 的 `setLook(...)` 调用（约 2565 行：泛光 `.15+.6*bloom`，雾密度 `.08`）与 `setLook` 函数（约 2590 行，雾色 `.04,.11,.23`） |
| 碎片/板片飘散幅度 | 同一 heredoc 的 `ShatterIntro` companion：`SHARD_DRIFT=1.6f`（单位为归一化单位立方体，已按每块碎片的父级缩放换算，与资产是厘米还是米无关）、`SLAB_DRIFT=2.5f`（舞台组空间，舞台缩放固定为 `STAGE_SCALE`）；光点数 `GLOWS=160` |

注：行号会随提交变动，以符号名搜索为准。

### 调试与开关

- 开关：控制面板按钮 **“开场动画：开/关”**（`studio-controls.js` 在 bootstrap.sh 中的 heredoc；点击发送 `introToggle`，状态栏提示“开场动画：开启（下次启动生效）/ 关闭”）。
- 调试：`introReverse` 仅在可调试（`FLAG_DEBUGGABLE`）构建中、无开场进行且无加载、已有模型时生效，使用 starling 碎片资产演示“碎裂再重聚”。界面上没有按钮，触发方法见第 5 节。

## 5. 触发 introReverse

1. 应用为可调试构建（正式 APK 亦然，见 1.1），系统会自动开启其 WebView 调试，无需额外设置。
2. 手机开启“开发者选项 → USB 调试”，USB 连接电脑，在电脑 Chrome 打开 `chrome://inspect`，在设备列表中找到 `com.xs.character.viewer` 的 WebView，点击 **inspect**。
3. 等模型加载完成、开场结束后，在 Console 中执行：

```
Studio.send('introReverse','{}')
```

（`Studio` 是 `addJavascriptInterface(Controls(),"Studio")` 注入的对象，`Controls.send(command:String,data:String)` 的 `data` 必须是 JSON 字符串；`studio-controls.js` 自身的 `send(c,d)` 也是调用 `Studio.send(c,JSON.stringify(d))`。）条件不满足（无碎片资产、正在加载、已有开场）时静默无反应。

## 6. CI 编译证据

- run 46148541785（`workflow_dispatch`，分支 `ccr-24c4dca4-56v9qu`，commit `5155140`）：成功。包含 intro-logic 单元测试、`:app:assembleDebug` 和 APK 签名校验。
- 只证明能编译；验收结果以第 3 节真机记录为准。

