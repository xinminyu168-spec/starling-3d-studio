# 星灵正式更新发布手册（下一会话优先阅读）

用户要求：不要每个新版本重复询问密钥或进行多轮无效排查。先交付可覆盖安装的更新，再增加功能。

## 当前已验证基线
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
