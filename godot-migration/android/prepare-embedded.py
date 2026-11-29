#!/usr/bin/env python3
"""Opt-in experimental build overlay. Run AFTER native-v3/bootstrap.sh."""
from pathlib import Path
import shutil
root = Path(__file__).resolve().parents[2]
app = root / 'native-v3/app'
java = app / 'src/main/java/com/starling/filament'
def replace(path, old, new):
    s=path.read_text()
    assert s.count(old)==1, f'Expected exactly one anchor: {path}: {old}'
    path.write_text(s.replace(old,new))
replace(app/'build.gradle', "implementation 'androidx.core:core:1.13.1'", """implementation 'androidx.core:core:1.13.1'
 implementation 'org.godotengine:godot:4.5.1.stable'
 implementation 'androidx.fragment:fragment:1.8.5'
""")
# Separate provider classes so Android's manifest merger does not combine their authorities.
# Original update content URI and path permissions remain exactly the same.
replace(app/'src/main/AndroidManifest.xml', 'android:name="androidx.core.content.FileProvider" android:authorities="com.xs.character.viewer.updates"', 'android:name="com.starling.filament.StarlingUpdateProvider" android:authorities="com.xs.character.viewer.updates"')
(java/'StarlingUpdateProvider.kt').write_text('package com.starling.filament\n\nclass StarlingUpdateProvider : androidx.core.content.FileProvider()\n')
replace(app/'src/main/AndroidManifest.xml', '  <activity android:name="com.starling.filament.MainActivity"', '''  <activity android:name="com.starling.filament.GodotPreviewActivity" android:exported="false" android:process=":godot_preview" android:screenOrientation="portrait" android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden"/>
  <activity android:name="com.starling.filament.MainActivity"''')
replace(java/'MainActivity.kt', '  group("系统与更新",listOf(', '''  group("引擎实验",listOf("Godot 只读预览" to {openGodotPreview()}))
  group("系统与更新",listOf(''')
replace(java/'MainActivity.kt', ' private fun showStandaloneSettings(){', ''' private fun openGodotPreview(){
  val file=importedFile
  if(file==null||selected!="imported"||loadedModelFile!=file||modelBusy()){
   Toast.makeText(this,"请先打开本地素材",Toast.LENGTH_SHORT).show();return
  }
  if(file.length()>32_000_000L){
   Toast.makeText(this,"实验阶段仅支持 32 MB 以下素材",Toast.LENGTH_LONG).show();return
  }
  saveLocalProject()
  startActivity(Intent(this,GodotPreviewActivity::class.java).putExtra("model_id",file.name).putExtra("pose",localState().toString()))
 }
 private fun showStandaloneSettings(){''')
shutil.copyfile(root/'godot-migration/android/GodotPreviewActivity.kt',java/'GodotPreviewActivity.kt')
assets=app/'src/main/assets'
for name in ['project.godot','viewer.gd','viewer.tscn']:
    shutil.copyfile(root/'godot-migration'/name,assets/name)
print('Embedded Godot overlay ready; production bootstrap unchanged.')
