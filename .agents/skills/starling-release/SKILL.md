---
name: starling-release
description: Use for Starling Android builds, signing, updates, CI failures, merge readiness, release recovery, and cross-session handoff. Prevent repeated signing failures and false release claims.
---
# 星灵 Android 发布与连续性交付


## 强制第一步：云盘签名恢复（每次发布都执行）
在检查 GitHub Secrets、重编译或报告签名障碍前，先通过已连接 Google Drive 搜索 **星灵渲染工作台** 文件夹，读取 **Starling-release-recovery.txt**，在同一目录定位 **Starling-signing-backup.zip**（搜索未命中时按父目录列举）。2026-11-30 已确认这两份文件存在并用于原证书恢复。不要将“私有签名保管”内的 wind-release-v1.p12 当作星灵密钥。
- 按恢复索引既有授权和解锁检索流程恢复加密备份，复用已编译的目标 APK 和 scripts/prepare-offline-release.py；核验固定证书 SHA-256 及 APK 内容。优先交付可覆盖安装的原签名 APK。
- Secrets/预览密码不可用仅说明该 CI 路径不可用，不代表原签名不存在。离线原签名路线是已验证的恢复路径，不得未经检查就要求用户提供新密钥、重配签名或卸载。
- 不在公开仓库、交接文档、日志或回复存放密码、私钥、私密云盘链接或备份内容。只有在实际检查恢复索引、备份、授权解锁及本地签名路径后仍失败，才报告具体失败原因。

## 先读取事实，不靠聊天记忆
1. Read current main app-update-v2.json (production truth), native-v3/bootstrap.sh (applicationId/versionCode/versionName), docs/SESSION-HANDOFF.md (historical evidence, not necessarily current), active PR and latest exact commit's build result.
2. Read .github/workflows/permanent-release.yml and scripts/configure-permanent-signing.sh before making release changes. Check for parallel branches and newer main commits.
3. Freeze scope when user says release/finish old work. No new features until acceptance. Do not rebuild unchanged APK just to recover signing.

## 原签名不变量
- applicationId: com.xs.character.viewer
- Original certificate SHA-256: 065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba
- Never create replacement key, uninstall app, clear data, or overwrite production manifest with debug APK.
- GitHub Actions encrypted Secrets: STARLING_MIGRATION_KEY_PK8_B64 / STARLING_MIGRATION_CERT_DER_B64 (legacy aliases STARLING_SIGN_KEY_PK8_B64 / STARLING_SIGN_CERT_DER_B64). Never expose private key/password in repo, logs, messages or artifacts.
- A successful signed APK is not proof of persistent credentials. Check signing-credentials-check.yml successful result; credentials setup is independent of build/version, must be owner-authorized. If missing, complete the mandatory Drive/offline recovery preflight first; use scripts/configure-permanent-signing.sh only if persistent credential configuration is actually needed. Do not repeatedly run doomed builds. Do not infer that secrets were deleted merely because a workflow could not access them.
- Never put signing credentials into public workflow files, AGENTS.md, skills, base64 text, handoff or public release.

## 并行开发与版本冲突
- Before merging, re-read current main HEAD and production versionCode. If a parallel branch already published the intended versionCode, never reuse that version or revert its changes. Reconcile on latest main and allocate a higher build number only when the existing pending work is ready for release.
- A version number is not a feature identity: inspect the actual merged PR/commit and manifest. Build87 opening intro release is distinct from pending Singularity PR #2.
- Reusable offline signer scripts/prepare-offline-release.py is the established recovery route when CI signing is unavailable; it still requires owner-authorized original encrypted key unlock. It does not prove persistent Secrets are configured. Follow current release workflow acceptance policy.

## 发布闭环
1. Confirm exact source commit, matching main native build, package/version and artifact provenance.
2. Verify original certificate, APK structure, signature and hash. Verify device test and user approval required by current production workflow. Preserve old user data and original assets.
3. Use approved permanent-release.yml with its actual current inputs (run_id, expected_sha, confirmation), never bypass test gate.
4. Check production manifest after publication: enabled, versionCode, versionName, certificate, SHA256, size and actual APK availability. A successful build alone is not a release.
5. Record exact commit, run ID, artifact, verification, device test, published manifest and remaining blockers in durable repository handoff. No credentials or secret values.
6. On next session, reconcile handoff against live facts before any write.

## CI failure procedure
Inspect exact run/job/failed step and logs. Separate source compile, tests, credential permissions, signing, and publication failures. Fix only root cause; use known-good baseline and regression evidence. Avoid changing unrelated source files or workflows. Stop and disclose if the active connection lacks required administrator/Secrets permission. Do not claim successful installation or release until independently verified.

References: https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets ; https://developer.android.com/studio/publish/app-signing ; https://github.com/openai/skills/tree/main/skills/.curated/gh-fix-ci
