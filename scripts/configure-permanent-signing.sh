#!/usr/bin/env bash
# One-time owner-authorized setup. Never generate a replacement signing key.
set +x
set -euo pipefail
umask 077
repo=xinminyu168-spec/starling-3d-studio
expected=065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba
for cmd in gh openssl sha256sum base64 unzip tr python sed; do command -v "$cmd" >/dev/null || { echo "缺少工具 $cmd"; exit 1; }; done
gh auth status --hostname github.com >/dev/null 2>&1 || { echo '请先使用 gh auth login 登录仓库所有者账号。'; exit 1; }
# Find a successful main build that exactly matches the current generator.
current=$(gh api "repos/$repo/contents/native-v3/bootstrap.sh?ref=main" --jq .sha)
source=$(gh api "repos/$repo/contents/native-v3/bootstrap.sh?ref=main" --jq .content | base64 -d)
version=$(printf '%s\n' "$source" | sed -nE 's/^[[:space:]]*versionCode ([0-9]+)$/\1/p')
published=$(gh api "repos/$repo/contents/app-update-v2.json?ref=main" --jq .content | base64 -d | python -c 'import json,sys; m=json.load(sys.stdin); assert m["certificateSha256"]=="065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba"; print(m["versionCode"])')
[[ "$version" =~ ^[0-9]+$ && "$published" =~ ^[0-9]+$ && "$version" -gt "$published" ]] || { echo '当前源码没有更新版本可发布。'; exit 1; }
runs=$(gh api "repos/$repo/actions/workflows/starling-native.yml/runs?branch=main&status=success&per_page=20" --jq '.workflow_runs[] | [.id,.head_sha] | @tsv')
run=""
while IFS=
secret_names=$(gh secret list --repo "$repo" --json name --jq '.[].name')
if { grep -qx STARLING_MIGRATION_KEY_PK8_B64 <<<"$secret_names" && grep -qx STARLING_MIGRATION_CERT_DER_B64 <<<"$secret_names"; } || { grep -qx STARLING_SIGN_KEY_PK8_B64 <<<"$secret_names" && grep -qx STARLING_SIGN_CERT_DER_B64 <<<"$secret_names"; }; then
  echo '两个签名 Secrets 已存在，先交由云端验证；不会覆盖现有密钥。'
  gh workflow run permanent-release.yml --repo "$repo" --ref main -f run_id="$run"
  exit 0
fi
root="$HOME/storage/downloads"
key="$HOME/.starling-signing/migration-key.encrypted.pem"
cert="$HOME/.starling-signing/migration-cert.der"
work=$(mktemp -d)
trap 'unset pass; rm -rf "$work"' EXIT
if [[ ! -f "$key" || ! -f "$cert" ]]; then
  backup="$root/Starling-signing-backup.zip"
  if [[ $# -gt 0 ]]; then backup="$1"; fi
  if [[ -f "$backup" ]]; then
    for n in migration-key.encrypted.pem migration-cert.der SHA256SUMS.txt; do
      unzip -p "$backup" "Starling-signing-backup/$n" > "$work/$n"
    done
    (cd "$work"; sha256sum -c SHA256SUMS.txt)
    key="$work/migration-key.encrypted.pem"
    cert="$work/migration-cert.der"
  else
    key="$root/Starling-signing-backup/migration-key.encrypted.pem"
    cert="$root/Starling-signing-backup/migration-cert.der"
  fi
fi
[[ -s "$key" && -s "$cert" ]] || { echo '缺少原加密私钥或证书。'; exit 1; }
[[ $(sha256sum "$cert" | cut -d' ' -f1) == "$expected" ]] || { echo '证书不匹配，拒绝继续。'; exit 1; }
read -rsp '原签名备份密码（不回显，仅本机）：' pass </dev/tty; echo
kp=$(openssl pkey -in "$key" -passin fd:3 -pubout -outform DER 3<<<"$pass" | sha256sum | cut -d' ' -f1)
cpub=$(openssl x509 -in "$cert" -inform DER -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum | cut -d' ' -f1)
[[ "$kp" == "$cpub" ]] || { echo '私钥与原证书不匹配。'; exit 1; }
read -rp '授权将原密钥保存到本仓库加密 Actions Secrets 并发布？输入 YES：' answer </dev/tty
[[ "$answer" == YES ]] || exit 0
# Stream key bytes without printing or persisting the decrypted key.
openssl pkcs8 -topk8 -nocrypt -in "$key" -passin fd:3 -outform DER 3<<<"$pass" | base64 | tr -d '\n' | gh secret set STARLING_MIGRATION_KEY_PK8_B64 --repo "$repo"
unset pass
base64 < "$cert" | tr -d '\n' | gh secret set STARLING_MIGRATION_CERT_DER_B64 --repo "$repo"
gh workflow run permanent-release.yml --repo "$repo" --ref main -f run_id="$run"
echo "发布任务已提交。最终结果：https://github.com/$repo/actions/workflows/permanent-release.yml"
\t' read -r id sha; do
  [[ "$id" =~ ^[0-9]+$ && "$sha" =~ ^[a-f0-9]{40}$ ]] || continue
  blob=$(gh api "repos/$repo/contents/native-v3/bootstrap.sh?ref=$sha" --jq .sha) || continue
  if [[ "$blob" == "$current" ]]; then run="$id"; break; fi
done <<<"$runs"
[[ -n "$run" ]] || { echo '尚无与当前源码一致的成功构建，不发布旧包。'; exit 1; }
echo "已锁定待发布 Build $version，构建 $run。"
secret_names=$(gh secret list --repo "$repo" --json name --jq '.[].name')
if grep -qx STARLING_MIGRATION_KEY_PK8_B64 <<<"$secret_names" && grep -qx STARLING_MIGRATION_CERT_DER_B64 <<<"$secret_names"; then
  echo '两个签名 Secrets 已存在，先交由云端验证；不会覆盖现有密钥。'
  gh workflow run permanent-release.yml --repo "$repo" --ref main -f run_id="$run"
  exit 0
fi
root="$HOME/storage/downloads"
key="$HOME/.starling-signing/migration-key.encrypted.pem"
cert="$HOME/.starling-signing/migration-cert.der"
work=$(mktemp -d)
trap 'unset pass; rm -rf "$work"' EXIT
if [[ ! -f "$key" || ! -f "$cert" ]]; then
  backup="$root/Starling-signing-backup.zip"
  if [[ $# -gt 0 ]]; then backup="$1"; fi
  if [[ -f "$backup" ]]; then
    for n in migration-key.encrypted.pem migration-cert.der SHA256SUMS.txt; do
      unzip -p "$backup" "Starling-signing-backup/$n" > "$work/$n"
    done
    key="$work/migration-key.encrypted.pem"
    cert="$work/migration-cert.der"
  else
    key="$root/Starling-signing-backup/migration-key.encrypted.pem"
    cert="$root/Starling-signing-backup/migration-cert.der"
  fi
fi
[[ -s "$key" && -s "$cert" ]] || { echo '缺少原加密私钥或证书。'; exit 1; }
[[ $(sha256sum "$cert" | cut -d' ' -f1) == "$expected" ]] || { echo '证书不匹配，拒绝继续。'; exit 1; }
read -rsp '原签名备份密码（不回显，仅本机）：' pass; echo
kp=$(openssl pkey -in "$key" -passin fd:3 -pubout -outform DER 3<<<"$pass" | sha256sum | cut -d' ' -f1)
cpub=$(openssl x509 -in "$cert" -inform DER -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum | cut -d' ' -f1)
[[ "$kp" == "$cpub" ]] || { echo '私钥与原证书不匹配。'; exit 1; }
read -rp '授权将原密钥保存到本仓库加密 Actions Secrets 并发布？输入 YES：' answer
[[ "$answer" == YES ]] || exit 0
# Stream key bytes without printing or persisting the decrypted key.
openssl pkcs8 -topk8 -nocrypt -in "$key" -passin fd:3 -outform DER 3<<<"$pass" | base64 | tr -d '\n' | gh secret set STARLING_MIGRATION_KEY_PK8_B64 --repo "$repo"
unset pass
base64 < "$cert" | tr -d '\n' | gh secret set STARLING_MIGRATION_CERT_DER_B64 --repo "$repo"
gh workflow run permanent-release.yml --repo "$repo" --ref main -f run_id="$run"
echo "发布任务已提交。最终结果：https://github.com/$repo/actions/workflows/permanent-release.yml"
