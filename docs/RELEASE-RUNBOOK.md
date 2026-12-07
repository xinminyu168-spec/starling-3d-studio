# 星灵正式更新发布手册（下一会话优先阅读）

用户要求：不要每个新版本重复询问密钥或进行多轮无效排查。先交付可覆盖安装的更新，再增加功能。

## 固定入口：下一会话发布前必须先读取（V9.7 已验证）
- 用户明确要求后续发布不反复索取密钥、不重建已通过的安装包。每次先调取既有原签名授权；只使用同一原证书。
- 私有 Google Drive 目录：星灵渲染工作台，文件夹 ID 1H4U2KcD2KCce_OZTp-Dgy6AXFMZYLOUw。已核验仅所有者权限。
- 加密原签名备份：Starling-signing-backup.zip，Drive ID 1LxKy8qYTuqrvEux4wEYFkuEkr0PNCnDx；SHA256 da02c9c72a2945dbcdc8dee08f8f571077c6f6d32ca81866bdc28984be5537c9。已从云盘重新下载，ZIP CRC 正常，私钥确认为加密 PEM，证书指纹一致。
- 恢复索引：Starling-release-recovery.txt，Drive ID 1Gv-7WfuyZVUqYP-iF03OzZLCoIQBhccV。仅在私有授权环境读取；不输出凭据。
- V9.7 正式 APK：Drive ID 11agplVDj7bQ8KV9cnvsnf7sArsl8UOL-，已重新下载核验 CRC 和 SHA256 与线上一致。构建/测试/发布记录见末节。
- 持久化 Secrets 尚未配置验证成功。不得将云盘备份或一次签名成功称为免密码永久签名。优先复用原密钥授权及已验证离线流程；若授权无法获取，禁止改证书、卸载旧包或假报发布。严禁把明文密码/私钥保存到仓库或普通记忆。

## 历史已验证基线
- V8.4 / Build 86 已正式发布：构建 46154780595，发布 46160092452。
- 应用包名 com.xs.character.viewer；更新清单 app-update-v2.json。
- 原证书 SHA-256：065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba。
- 永久 GitHub Actions Secrets 尚未配置，不能把单次成功当成永久授权。

## 下次发布的固定顺序
1. 先读取本文、docs/SESSION-HANDOFF.md 和线上清单，确认用户当前版本与目标版本。
2. 选择与目标源码一致的成功原生构建，核验产物哈希、包名与递增版本号；已成功构建则不重复编译。
3. 优先复用已经授权的原签名环境。若永久 Secrets 不可用，直接沿用 V8.4 成功的离线签名流程；不要重复触发已知缺密钥的任务。
4. 原加密备份名 Starling-signing-backup.zip，包含 migration-key.encrypted.pem 与 migration-cert.der。恢复路径已在交接文档 V8.4 RELEASE 段记录。优先核对原始 V5.4 备份创建记录以及 V8.3、V8.4 成功签名记录；中文自然语言检索曾成功，单纯英文标题检索曾失败。不得把密码、私钥或其他凭据放进公开仓库、日志、聊天输出或普通记忆。
5. 若已有可用原签名，核验私钥与原证书匹配后签署目标 APK，复用 updates/publish-v2.py 和 .github/workflows/publish-shell-v2.yml。仅提交针对目标 APK 的公开签名块、哈希与发布元数据，不提交私钥。
6. 核对云端 apksigner、zipalign、包名、版本、发布任务和线上清单全部成功，才通知用户检查更新。确认手机安装版本如有权限；不能把线上发布等同于真机安装。
7. 若仍无法访问原签名授权，明确真实阻碍，不猜密码、不更换签名、不卸载旧 APP、不清空数据、不编造发布结果。已签名安装包存在时直接交付，不重复制作。

## 长期解决
一次性由仓库所有者在可信本机运行 scripts/configure-permanent-signing.sh，将既有密钥授权给仓库加密 Secrets（STARLING_MIGRATION_KEY_PK8_B64、STARLING_MIGRATION_CERT_DER_B64）。脚本自动选择与当前源码匹配的成功构建。此步骤尚未完成，不得宣称已经具备永久自动发布能力。

## 可复用离线签名工具（已测试）
`scripts/prepare-offline-release.py` 是本地签名及元数据生成工具，Python 3 + cryptography 即可使用，无需临时重新编写 APK v2 签名代码。使用 `--build <CI ZIP> --backup <原加密备份 ZIP> --run <构建ID> --version <versionCode> --name <versionName> --output <新APK路径> --metadata <新JSON路径>`；仅在可信本机不回显输入备份密码。若已有正式签名 APK，可用 `--signed <APK>` 代替 `--backup` 验证并生成元数据，无需密码。输出路径必须不存在。V8.3 和 V8.4 的原构建及正式 APK 已实际验证，能复现签名块和摘要；临时测试密钥验证了签名生成、错误证书、篡改和错误构建拒绝逻辑，不用于正式发布。正式发布仍须云端 apksigner/zipalign/aapt 验证，仍依赖可用的原密钥授权。

## V8.8 原签名恢复（跨会话实际成功）
原备份 ZIP 确实在用户 ChatGPT 文件库中，根目录 `/Starling-signing-backup.zip`，3859 bytes。语义搜索常漏掉 ZIP；直接使用文件库列表按 ZIP 类型、创建日期 2026-11-26 之后筛选（递归、按创建时间倒序），准确取得文件引用后 materialize 到私有工作目录。2026-11-29 实际成功读取该文件，证书 SHA-256 与上述固定指纹一致。历史解锁记录应使用中文自然语言查找 2026-11-28 凌晨（2026-11-27 20:08:01 UTC）“V5.4 完整安装包已制作完成”的原文及备份恢复说明，直接索取密码的检索反而失败。不要输出或持久化密码。V8.8 Build90 已实际用同一密钥签名，构建 46184468844、产物 15279510154、原生纹理回归测试 46184564738 均成功。签名 APK SHA256 6320ae4718f9a70ee67591fb83f9b5a676b9a18858e5177dd31521795e733266，10954586 bytes，发布请求提交 6bd859158f4ef9338815ae1fb02ab5a93d5b1c62，发布任务 46225732522，需核验在线清单才算完成。永久 Secrets 尚未配置。下一版本先按本段查找原备份，不重复要求用户提供密钥。

## V9.7 Build99 signed publication and recovery index (2026-11-29)
Original certificate unlock was successfully recovered from the historical V5.4 completion response, using the following exact natural-language retrieval query rather than a broad credential query:
> 请找之前关于星灵渲染工作台 APP 5.4 版（安卓原应用 com.xs.character.viewer）的对话：当时迁移签名完成后，助手提供“V5.4 完整安装包已制作完成”，并说明怎样用 Starling-signing-backup.zip 在未来恢复发布。请给出那一条原始历史回复及紧接的恢复授权说明，而不是现在的 V9.7 工具或文件摘要。
Historical response UTC 2026-11-27 20:08:01. Keep all private material out of source and logs. The encrypted backup and recovery index are now in the user's Google Drive folder 星灵渲染工作台 (1H4U2KcD2KCce_OZTp-Dgy6AXFMZYLOUw), together with signed V9.7 APK. Build 46265139157 / regression 46265190960 (8 tests) / publication 46269262328 all succeeded. Production manifest Build99 / 9.7 SHA256 2d80537c7065541c3e2693b8a9e093e2a4aa31ced2a6a1713adfec97872e580d, 12175349 bytes. R6 opt-in manifest enabled after publishing. Real user-character visual acceptance remains pending. Permanent Actions Secrets are NOT confirmed configured; use the verified offline route without rebuilding or requesting a new key. A repository-owner environment is still needed for permanent secret provisioning.
