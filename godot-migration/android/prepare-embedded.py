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
replace(java/'MainActivity.kt', '  group("系统与更新",listOf(', '''  group("引擎实验",listOf("Godot 体验预览" to {openGodotPreview()}))
  group("系统与更新",listOf(''')
replace(java/'MainActivity.kt', ' private fun showStandaloneSettings(){', ''' private var godotResumeFile:File?=null
 private var godotPoseSession:String?=null
 private var godotPoseBaseline:String?=null
 private fun restoreAfterGodot(){
  val file=godotResumeFile?:return
  godotResumeFile=null
  val session=godotPoseSession;godotPoseSession=null
  val baseline=godotPoseBaseline;godotPoseBaseline=null
  var saved=false
  if(session!=null){
   val result=GodotPoseExchange.consume(this,session,file.name,baseline,projectPrefs.getString("project-"+file.name,null))
   if(result!=null && file.isFile){
    saved=projectPrefs.edit().putString("project-"+file.name,result.toString()).putString("lastModel",file.name).commit()
    if(saved)android.util.Log.i("StarlingEngine","STARLING_GODOT_POSE_COMMITTED")
   }
  }
  // The source and persisted project are still owned by the original Android model store.
  if(!file.isFile){status.text="原素材不存在，请从模型库重新选择";return}
  selectLocalModel(file)
  if(!load(file))status.text="返回工作台后模型加载失败，请重新打开原素材"
  else if(saved)Toast.makeText(this,"Godot 视角已保存",Toast.LENGTH_SHORT).show()
 }
 private fun openGodotPreview(){
  val file=importedFile
  if(file==null||selected!="imported"||loadedModelFile!=file||modelBusy()){
   Toast.makeText(this,"请先打开本地素材",Toast.LENGTH_SHORT).show();return
  }
  GodotPreviewBudget.rejection(this,file)?.let{reason->
   Toast.makeText(this,reason,Toast.LENGTH_LONG).show();return
  }
  if(godotResumeFile!=null)return
  if(!saveLocalProject()){
   Toast.makeText(this,"工程保存未完成，暂不切换引擎",Toast.LENGTH_LONG).show();return
  }
  val pose=localState().toString()
  val baseline=projectPrefs.getString("project-"+file.name,null)
  if(baseline==null){Toast.makeText(this,"工程状态不可用",Toast.LENGTH_SHORT).show();return}
  val session=GodotPoseExchange.newSession(this)
  if(session==null){Toast.makeText(this,"无法创建视角保存会话",Toast.LENGTH_SHORT).show();return}
  godotPoseSession=session;godotPoseBaseline=baseline
  // Release model resources before the second renderer can load its own copy.
  // Keep the Filament renderer object/host UI; only the current model is discarded.
  godotResumeFile=file
  discardLoadedModel()
  status.text="正在切换 Godot 引擎"
  android.util.Log.i("StarlingEngine","STARLING_FILAMENT_MODEL_RELEASED")
  try{
   startActivity(Intent(this,GodotPreviewActivity::class.java).putExtra("model_id",file.name).putExtra("pose",pose).putExtra("pose_session",session))
  }catch(e:Exception){
   restoreAfterGodot()
   Toast.makeText(this,"Godot 启动失败，已尝试恢复原模型",Toast.LENGTH_LONG).show()
  }
 }
 private fun showStandaloneSettings(){''')
replace(java/'MainActivity.kt', 'override fun onResume() { super.onResume(); active=true; lastPreviewFrame=0L;', 'override fun onResume() { super.onResume(); active=true; restoreAfterGodot(); lastPreviewFrame=0L;')
for name in ['GodotPreviewActivity.kt','GodotPreviewBudget.kt','GodotPoseExchange.kt']:
    shutil.copyfile(root/'godot-migration/android'/name,java/name)
assets=app/'src/main/assets'
for name in ['project.godot','viewer.gd','viewer.tscn']:
    shutil.copyfile(root/'godot-migration'/name,assets/name)
print('Embedded Godot overlay ready; production bootstrap unchanged.')
