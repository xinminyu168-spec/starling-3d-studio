#!/usr/bin/env python3
"""Isolated Godot-only candidate overlay, AFTER ordinary bootstrap.
Never used by production publishing workflows.
"""
from pathlib import Path
import shutil
root=Path(__file__).resolve().parents[2]
app=root/'native-v3/app'
java=app/'src/main/java/com/starling/filament'
keep={'ModelFiles.kt','ModelHierarchy.kt','ProjectArchive.kt','StudioAssets.kt','AppUpdates.kt','StarlingUpdateProvider.kt','GodotPreviewActivity.kt','GodotPreviewBudget.kt','GodotPoseExchange.kt','GodotCompatibility.kt'}
for path in java.glob('*.kt'):
    if path.name not in keep:
        path.unlink()
shutil.copyfile(root/'godot-migration/android/GodotOnlyMainActivity.kt',java/'MainActivity.kt')
gradle=app/'build.gradle'
lines=gradle.read_text().splitlines()
lines=[line for line in lines if 'com.google.android.filament:' not in line and 'externalNativeBuild' not in line and 'ndkVersion' not in line]
gradle.write_text('\n'.join(lines)+'\n')
# Reserve a new version only for the independent candidate, not production.
s=gradle.read_text()
assert s.count('versionCode 103')==1 and s.count("versionName '9.9.1'")==1
gradle.write_text(s.replace('versionCode 103','versionCode 104').replace("versionName '9.9.1'","versionName '10.0.0'"))
assert 'com.google.android.filament:' not in gradle.read_text()
assert 'org.godotengine:godot:' in gradle.read_text()
# Only the standalone renderer has no simultaneous Filament allocation.
budget=java/'GodotPreviewBudget.kt'
s=budget.read_text()
assert s.count('64_000_000L')==1
budget.write_text(s.replace('64_000_000L','150_000_000L').replace('Godot 实验阶段仅支持 64 MB 以下素材','仅支持 150 MB 以内的 GLB'))
print('GODOT_ONLY_CANDIDATE_OVERLAY_READY')
