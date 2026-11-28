---
name: starling-release
description: Use for Starling Android builds, signing, updates, CI failures, merge readiness, release recovery, and cross-session handoff. Prevent repeated signing failures and false release claims.
---
# 星灵 Android 发布与连续性交付

## 先读取事实，不靠聊天记忆
1. Read current main app-update-v2.json (production truth), native-v3/bootstrap.sh (applicationId/versionCode/versionName), docs/SESSION-HANDOFF.md (historical evidence, not necessarily current), active PR and latest exact commit's build result.
2. Read .github/workflows/permanent-release.yml and scripts/configure-permanent-signing.sh before making release changes. Check for parallel branches and newer main commits.
3. Freeze scope when user says release/finish old work. No new features until acceptance. Do not rebuild unchanged APK just to recover signing.

## 原签名不变量
- applicationId: com.xs.character.viewer
- Original certificate SHA-256: 065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba
- Never create replacement key, uninstall app, clear data, or overwrite production manifest with debug APK.
- GitHub Actions encrypted Secrets: STARLING_MIGRATION_KEY_PK8_B64 / STARLING_MIGRATION_CERT_DER_B64 (legacy aliases STARLING_SIGN_KEY_PK8_B64 / STARLING_SIGN_CERT_DER_B64). Never expose private key/password in repo, logs, messages or artifacts.
- A successful signed APK is not proof of persistent credentials. Check signing-credentials-check.yml successful result; credentials setup is independent of build/version, must be owner-authorized. If missing, follow scripts/configure-permanent-signing.sh; do not repeatedly run doomed builds. Do not infer that secrets were deleted merely because a workflow could not access them.
- Never put signing credentials into public workflow files, AGENTS.md, skills, base64 text, handoff or public release.

## 并行开发与版本冲突
- Before merging, re-read current main HEAD and production versionCode. If a parallel branch already published the intended versionCode, never reuse that version or revert its changes. Reconcile on latest main and allocate a higher build number only when the existing pending work is ready for release.
- A version number is not a feature identity: inspect the actual merged PR/commit and manifest. Build87 opening intro release is distinct from pending Singularity PR #2.
- Reusable offline signer scripts/prepare-offline-release.py is a fallback only; it still requires owner-authorized original encrypted key unlock. It does not prove persistent Secrets are configured. Follow current release workflow acceptance policy.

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
