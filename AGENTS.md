# 星灵渲染工作台 · 工程协作规范

This file is the repository-wide instruction entry point for coding agents.

## Before modifying anything
- Read `.agents/skills/starling-release/SKILL.md` for any build, APK, signing, release, CI, merge or update task.
- Read current `app-update-v2.json`, relevant source on the actual branch, and `docs/SESSION-HANDOFF.md`. Reconcile historical notes with live GitHub facts; do not assume older states still hold.
- Check open PRs, main HEAD and existing changes before edits. Never overwrite other sessions' work or silently undo a completed fix.
- User's current priority: finish and release existing work; no scope expansion until explicitly requested.


## Mandatory signing recovery preflight (all future sessions)
- For ANY APK/signing/release/hot-update request, proactively search the connected private Google Drive before declaring a signing blocker. Do not wait for the user to remind you. Locate the folder named **星灵渲染工作台**, then read **Starling-release-recovery.txt** and locate **Starling-signing-backup.zip** in that same folder. Do not confuse the separate wind project signing backup with Starling. Use exact filename or parent folder lookup if general search misses the ZIP.
- A GitHub Secrets or preview-password failure is NOT evidence that the original signing key is unavailable. Recover through the existing authorized offline route before proposing new setup, uninstall, fresh-install/debug APK, or rebuilding.
- Reuse the exact already-built APK and `scripts/prepare-offline-release.py` with the original encrypted backup. Follow the recovery index's existing authorization/unlock lookup; verify the original certificate fingerprint and APK content. Never expose unlock material, passwords, private keys, private cloud URLs, or signing backup bytes in a public repository or logs.
- Only after checking the Drive recovery index, backup availability, authorized unlock route and the offline signer may an agent report a concrete unresolved blocker. State the precise failed check, not “no signature.” Keep user-data-preserving original-signature delivery as default.

## Non-negotiable release constraints
- Keep original applicationId, installed app signing certificate, user data and update channel.
- Do not create replacement signing keys, print secrets, commit credentials, publish debug packages as updates, or bypass acceptance gates.
- Verify permanent signing separately from per-version signing. Reuse repository Secrets only through approved workflows; report missing permissions accurately.
- A feature is not finished merely because source is committed. Verify exact build, device behavior where accessible, and published manifest for release claims.
- Keep release fixes separate from new feature work; check existing test results and reuse successful builds when provenance matches.
- Before ending a substantial change, write exact commits, tests, artifact/run identifiers and unresolved blockers into the repository handoff. Do not store sensitive credentials.
