# 星灵：测试与正式发布隔离

## 状态
本方案必须先独立合并至 main 后才生效。合并前旧自动发布规则仍存在；不得先合并开场动画或其他 native-v3 改动。
本 PR 不修改原应用、包名、存档、签名证书或正式更新清单。正式渠道仍为 app-update-v2.json。

## 1. 一次性准备
- 保持现有永久签名 Secrets，不重新生成签名密钥。
- 仓库为公开仓库。在 Settings → Secrets and variables → Actions 新建 STARLING_PREVIEW_ARCHIVE_PASSWORD，使用密码管理器生成至少 20 个随机字符，勿把密码写入源码、聊天或 PR。
- 有条件时为正式发布增加 GitHub Environment 审批限制，禁止非 main 的发布。此 PR 的 PUBLISH 输入是手动确认，不等同于独立审核人审批。

## 2. 安卓手机测试（无需电脑或 ADB）
1. 由开发者在 preview/ 分支完成集成，确保 versionCode 高于测试机和已发布版本。不要将测试版本号任意抬高。
2. Actions 中手动运行 Starling native Android，选择对应分支，记录成功 run ID 和完整 commit SHA。
3. 在 main 上手动运行 Starling encrypted device preview，填写 run_id、expected_sha、confirmation=PREVIEW。只对已审查的本仓库构建执行。
4. 下载 starling-encrypted-preview 附件，在手机解压外层 ZIP，再用支持 AES 加密 7z 的应用和预先保存的密码解压 APK。核对 SHA-256 后安装。包名和证书匹配的覆盖安装通常保留存档；测试前先备份。此包不写入任何正式更新清单，附件三天过期；公开仓库中加密附件仍可被他人下载，保密依赖密码强度及保管。
5. 若测试版本已高于正式版本，Android 正常安装不允许直接降级。不要卸载应用来强制降级，以免丢失存档；修复版使用更高 versionCode，或等待正式版本追平。
6. 开场碎片资产仍需要合法的源模型和签名资产；未导入时不能将动画判为验收通过。

## 3. 最终验收与正式发布
- 首先确认本 PR 已合并且永久发布工作流仅允许手动触发。
- 合并经过审查的功能 PR 后，main 的正常 CI 只编译，不会自动发布。
- 从 main 当前最新 commit 的成功构建生成加密预览，验证合并后的最终 APK。分支预览不替代最终验收。
- 检查原模型、导入导出、设置、存档、冷启动、动画跳过、后台切换、帧率与发热，记录 run ID/完整 SHA 和验收结果。
- 验收通过后，手动运行 Starling permanent signed update，输入相同的 run_id、expected_sha 和 PUBLISH。工作流要求构建来源为 main、提交为当前 main HEAD、版本号更高、永久证书和 APK 完整性校验通过，才更新 app-update-v2.json。
- 如果 main 在验收后又有提交，重新构建和验收；旧批准不再有效。
- 旧证书渠道 sign-and-publish.yml 独立存在，仍是人工触发，不用于本流程。

## 4. 验收门禁
- [ ] 本 PR 独立合并且不改变正式清单。
- [ ] 普通 main 构建完成不触发永久发布。
- [ ] 错误确认词、错误 SHA、低版本号均拒绝发布。
- [ ] 内部签名附件可解密、证书匹配、无正式清单变更。
- [ ] 真机确认数据、渲染、导入导出和开场动画。
- [ ] 正式发布只在用户批准后执行。

注意：目前流程仍沿用项目原有 debug APK 重签方式；生产构建的 debuggable 标志应另行整改。当前改造只隔离发布路径，不声称已完成真机验收。
