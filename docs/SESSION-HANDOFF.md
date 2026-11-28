# 星灵项目跨会话交接与发布约定

## 每次新对话先恢复项目状态
1. 读取本文件、app-update-v2.json、最新 main 提交和 GitHub Actions 构建结果，区分源码版本、构建版本和正式发布版本。
2. 永久证书 SHA-256: 065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba. 包名 com.xs.character.viewer。禁止擅自换证书、卸载应用、覆盖原始资产或提交私钥。
3. 如果缺少临时签名环境，优先检索用户私有历史对话及文件库，寻找 Starling-signing-backup.zip、migration-key.encrypted.pem、migration-cert.der 和该备份对应的历史解锁信息。不要仅凭当前会话上下文认定密码丢失，不要重复要求用户提供已经存在的信息。2026-11-28 已实际恢复并验证匹配原证书的私钥。任何密码或私钥均不得写入公开仓库、构建日志、交接文档。
4. 优先使用 .github/workflows/permanent-release.yml 和仓库 Secrets；未配置时允许按已验证的离线签名方案使用 updates/publish-v2.json 和 .github/workflows/publish-shell-v2.yml。离线签名仅提交针对指定 APK 的公开签名块和哈希，不提交私钥。
5. 必须等待云端实际签名校验、版本校验、发布任务及 app-update-v2.json 生效后，才可宣称热更新完成。

## 长期目标
使用 scripts/configure-permanent-signing.sh 由仓库所有者授权一次，将原密钥安全配置为 STARLING_MIGRATION_KEY_PK8_B64 和 STARLING_MIGRATION_CERT_DER_B64 两个 Actions Secrets；之后云端签名不依赖 ChatGPT 临时会话。未获得该权限前，采用上述可恢复离线发布路线，不声称完全自动化。

## 当前交接点
V7.9 build 81: native build 46127704070 and publication 46129157738 succeeded.
V8.0 build 82: native source 2824f7b922fa71a04f987d9a94b5e9ff262ebd64, native CI 46129762509 success. Original private key recovered from historical conversation dated 2026-11-27 20:08 UTC, verified against permanent certificate. Public signature metadata commit 0bf64fc58183f1a258179cb2fe6db12e072313f3, publish run 46131370654. Manifest v82 observed: true; publication job success observed: true. Recheck live state. APK SHA256 82a8e35582e23f7b1227c986e4302425b7efd944c4e30f5f2f02f47b3e41fbff.
First signed independent asset: Starling-Asset05.zip (110486587 bytes), SHA256 2876cb8ae4a324808ecf0674112fd435ec38d7731c414bdf6f4ac3e08d0df79e, ID5, packages Candidate04 lens-specific model; locally verified signature, GLB semantic8 self-contained profile, ZIP integrity and hash, rejected modified manifest and signature in local cryptographic tests. Private model not uploaded to GitHub. Android import and PBR comparison not yet verified. Asset import is opt-in local ZIP, not automatic remote delivery. Next: on-device tests and compact lens texture / close-up optics. GitHub Secrets still not configured; retain offline recovery procedure and never expose password.

Asset06 compact lens atlas: docs/asset06-compact-lens.md. Asset07 eye topology audit and material-only trial: docs/eye-optics-asset07.md. Both local unsigned candidates; no production asset update. Next prioritize correct eye segmentation/geometry and device validation instead of blindly changing eye shaders.

Asset08 bilateral visible eye segmentation (248 faces, no geometry/texture/optical change): docs/eye-segmentation-asset08.md. Local unsigned candidate. Next validate eye-opening boundaries and a reversible local topology trial; no production update yet.

Asset09 boundary-locked local eye geometry trial (74 modified interior vertices, 105 locked): docs/eye-curvature-asset09.md. Local unsigned candidate, no PBR acceptance. Next prioritize actual same-camera PBR comparison and validated eye-opening boundaries before independent anatomy.

V8.1 build 83: native source commit 0d4293bd01aaf4e7f6e2e0cb6708e031ed6266e8. Build run 46142343663; latest source not yet verified on-device or formally published when recorded. Adds explicit local GLB import, persistent content-addressed model library, current-source GLB export via Android Storage Access Framework, independent native glTF material loading (no signature needed for explicitly chosen local models). Limits: self-contained GLB 2.0 <=150 MB, embedded PNG/JPEG, texture and geometry budgets, not all glTF extensions supported/tested. Export preserves source bytes; runtime shaders/lights/camera are not baked. Source asset and signed update channels unchanged. Next confirm latest CI, recover original permanent signing credentials per handoff, publish and test import/export byte equality with sample and Asset09 on device. No private model upload.

V8.1 verification: CI 46142343663 completed successfully; artifact 15261918780 ZIP SHA256 e8deb2810f8a12c67a37e9c1640c4ec4158ad00e37e11c9bd533f8575b622352 verified locally; APK SHA256 41cf28093e0b74c0a094a5ad00c279f2e5143016e9fa5fa5ff39fd5a4b2b08cc, ZIP integrity and five shader files verified. Permanent release run 46142452019 failed credential preflight. Historical retrieval twice did not return unlock credential, STARLING_PASSWORD absent. No signature generated in this turn; official manifest still V8.0. Host-side GLB structural and byte-copy tests: Asset09 (93819948 bytes, 8 materials, 4 embedded 4096 images, 67108864 total pixels, 7186529 summed POSITION counts, 5881956 indices) fits V8.1 file budgets and byte-copy hash matches. Generated 1324-byte untextured two-material GLB test fixture SHA256 14e28efc2c804c9fd48f5ed83655b829d1fe2c7e8e682f9b126363b8d68faf9c; local structural and copy checks passed. No Android SAF, actual ModelFiles execution or GPU test yet. Next resolve existing credential via owner-authorized permanent GitHub Secrets setup, publish successful build 46142343663 before expiry, then device import/export tests. Do not repeatedly rebuild unchanged code or generate replacement key.
