# 星灵渲染工作台 · 工程协作规范

This file is the repository-wide instruction entry point for coding agents.

## Before modifying anything
- Read `.agents/skills/starling-release/SKILL.md` for any build, APK, signing, release, CI, merge or update task.
- Read current `app-update-v2.json`, relevant source on the actual branch, and `docs/SESSION-HANDOFF.md`. Reconcile historical notes with live GitHub facts; do not assume older states still hold.
- Check open PRs, main HEAD and existing changes before edits. Never overwrite other sessions' work or silently undo a completed fix.
- User's current priority: finish and release existing work; no scope expansion until explicitly requested.

## Non-negotiable release constraints
- Keep original applicationId, installed app signing certificate, user data and update channel.
- Do not create replacement signing keys, print secrets, commit credentials, publish debug packages as updates, or bypass acceptance gates.
- Verify permanent signing separately from per-version signing. Reuse repository Secrets only through approved workflows; report missing permissions accurately.
- A feature is not finished merely because source is committed. Verify exact build, device behavior where accessible, and published manifest for release claims.
- Keep release fixes separate from new feature work; check existing test results and reuse successful builds when provenance matches.
- Before ending a substantial change, write exact commits, tests, artifact/run identifiers and unresolved blockers into the repository handoff. Do not store sensitive credentials.
