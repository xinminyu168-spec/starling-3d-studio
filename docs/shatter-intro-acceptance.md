# 碎裂重聚开场动画：设备验收清单

## 1. 目的与状态

为 Starling 开场动画（碎片虚空 → 舞台 → 重聚 → 闪光 → 落定）制作碎片资产，并在真机上逐项验收。

- 状态：**待设备验收**
- CI 构建证据：run 46147258209 成功，提交 31e3e7e；APK 产物名 "Starling-Filament-3.0-alpha"（取自该 run）。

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
| 调试 introReverse | 调试包下触发 `introReverse` | 模型先碎裂再重新聚拢 | | |
| FPS | 30 次运行取平均 | 平均 ≥ 50 | | |
| 温度 | 连续运行后记录机身温度 | 无异常发热（记录数值） | | |

## 4. 调参位置（设备测试不达标时）

| 目的 | 位置 |
|---|---|
| 内存门槛（低内存机不播放） | `native-v3/intro-logic/src/main/kotlin/com/starling/intro/IntroGate.kt` 中 `MIN_TOTAL_MEM`（当前 `4L shl 30`，即 4 GiB；`lowRamDevice` 或低于门槛且非热启动则不播放） |
| 碎片数量 | 碎裂命令的 `--shards`（当前 300），需重新碎裂、签名、导入 |
| 各阶段时长 | `native-v3/intro-logic/src/main/kotlin/com/starling/intro/IntroTimeline.kt` 的 `IntroTimeline` 构造默认值：`voidSec=1`、`stageSec=2`、`characterSec=1.5`、`flashSec=0.15`、`settleSec=0.35`、`maxExtraWaitSec=3`、`hardCapSec=12` |
| 泛光/雾数值 | `native-v3/bootstrap.sh` 中 `ShatterIntro.kt` heredoc 的 `setLook(...)` 调用（约 2565 行：泛光 `.15+.6*bloom`，雾密度 `.08`）与 `setLook` 函数（约 2590 行，雾色 `.04,.11,.23`） |
| 碎片/板片飘散幅度 | 同一 heredoc 的 `ShatterIntro` companion：`SHARD_DRIFT=1.6f`、`SLAB_DRIFT=2.5f`（约 2421–2422 行）；光点数 `GLOWS=160` |

注：行号会随提交变动，以符号名搜索为准。

### 调试与开关

- 开关：控制面板按钮 **“开场动画：开/关”**（`studio-controls.js` 在 bootstrap.sh 中的 heredoc；点击发送 `introToggle`，状态栏提示“开场动画：开启（下次启动生效）/ 关闭”）。
- 调试：`introReverse` 仅在可调试（debuggable）构建中、无开场进行且无加载、已有模型时生效，使用 starling 碎片资产演示“碎裂再重聚”。
