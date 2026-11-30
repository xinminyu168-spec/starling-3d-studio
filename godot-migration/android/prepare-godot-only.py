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
assert 'com.google.android.filament:' not in gradle.read_text()
assert 'org.godotengine:godot:' in gradle.read_text()
print('GODOT_ONLY_CANDIDATE_OVERLAY_READY')
