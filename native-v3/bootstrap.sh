#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p app/src/main/java/com/starling/filament app/src/main/assets
cp SingularityParticles.kt app/src/main/java/com/starling/filament/SingularityParticles.kt
cp SingularityLens.kt app/src/main/java/com/starling/filament/SingularityLens.kt
cp SingularityMist.kt app/src/main/java/com/starling/filament/SingularityMist.kt
# Optional local scene asset: original project archive, never overwrite character resources.
if [ -f scene-presets/singularity.starling.zip ]; then
 mkdir -p app/src/main/assets/scene-presets
 cp scene-presets/singularity.starling.zip app/src/main/assets/scene-presets/singularity.starling.zip
fi
cat > gradle.properties <<'EOF'
android.useAndroidX=true
org.gradle.jvmargs=-Xmx3g -Dfile.encoding=UTF-8
EOF
cat > settings.gradle <<'EOF'
pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS); repositories { google(); mavenCentral() } }
rootProject.name = 'StarlingFilament'
include ':app'
EOF
cat > build.gradle <<'EOF'
plugins {
 id 'com.android.application' version '8.7.3' apply false
 id 'org.jetbrains.kotlin.android' version '2.0.21' apply false
}
EOF
cat > app/build.gradle <<'EOF'
plugins { id 'com.android.application'; id 'org.jetbrains.kotlin.android' }
android {
 sourceSets { main { java.srcDirs += '../intro-logic/src/main/kotlin' } }
 namespace 'com.starling.filament'
 compileSdk 35
 defaultConfig {
  applicationId 'com.xs.character.viewer'
  minSdk 26
  targetSdk 32
  versionCode 88
  versionName '8.6'
  ndk { abiFilters 'arm64-v8a' }
 }
 compileOptions { sourceCompatibility JavaVersion.VERSION_17; targetCompatibility JavaVersion.VERSION_17 }
 kotlinOptions { jvmTarget = '17' }
}
dependencies {
 implementation 'androidx.core:core:1.13.1'
 implementation 'com.google.android.filament:filament-android:1.56.0'
 implementation 'com.google.android.filament:gltfio-android:1.56.0'
 implementation 'com.google.android.filament:filament-utils-android:1.56.0'
}
EOF
cat > app/src/main/AndroidManifest.xml <<'EOF'
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
 <uses-permission android:name="android.permission.INTERNET"/>
 <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/>
 <uses-feature android:glEsVersion="0x00030000" android:required="true"/>
 <application android:label="星灵 · 3D 查看器" android:theme="@android:style/Theme.Material.NoActionBar" android:allowBackup="false" android:usesCleartextTraffic="false" android:largeHeap="true">
  <provider android:name="androidx.core.content.FileProvider" android:authorities="com.xs.character.viewer.updates" android:exported="false" android:grantUriPermissions="true"><meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/update_paths"/></provider>
  <activity android:name="com.starling.filament.MainActivity" android:exported="true" android:configChanges="orientation|screenSize|keyboardHidden">
   <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
  </activity>
 </application>
</manifest>
EOF
cat > app/src/main/java/com/starling/filament/MainActivity.kt <<'EOF'
package com.starling.filament
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.*
import android.widget.*
import android.graphics.Color
import com.google.android.filament.*
import com.google.android.filament.utils.ModelViewer
import com.google.android.filament.utils.Utils
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

class MainActivity : Activity() {
 companion object { init { Utils.init() } }
 private lateinit var viewer: ModelViewer
 private lateinit var status: TextView
 private lateinit var surface: SurfaceView
 private lateinit var ibl: IndirectLight
 private var active = false
 private lateinit var appUpdates: AppUpdates
 private var selected = "full"
 private var modelVersion = ""
 private var resourcePrompted = ""
 private var resourceDialog: android.app.AlertDialog? = null
 private var checking = false
 private var version = ""
 private var lastCheck = 0L
 private var intro: ShatterIntro? = null
 private val frames = Choreographer.getInstance()
 private val ticker = object : Choreographer.FrameCallback {
  override fun doFrame(t: Long) {
   if (!active) return
   if(spinning&&!exportBusy){yaw=(yaw+0.45f)%360f;applyTransform()}
   if(viewer.view.viewport.width!=lastLensW||viewer.view.viewport.height!=lastLensH)applyLensProjection()
   intro?.tick(t)
   updateSceneMotion(t)
   viewer.render(t)
   loadProgress()
   if (t-lastCheck>30_000_000_000L) { lastCheck=t; if(initialized&&!pausedResources)sync() }
   frames.postFrameCallback(this)
  }
 }
 private lateinit var web:android.webkit.WebView
 private var initialized=false
 private var loadBuffer:ByteBuffer?=null
 private var loading=false
 private var exportBusy=false
 private var maxPresetPending=false
 private var eyePreparing=false
 private var eyeActive=false
 private var irisBoundSlots=0
 private var irisStrength=1f
 private val irisMaterials=mutableListOf<MaterialInstance>()
 private var irisLastResult="尚未启用"
 private var lightProfile=4
 private var advancedMask=0
 private var loadStart=0L
 private var lastLoadPercent=-1
 private var diagnostic=false
 private var uvResult="尚未运行"
 private var uvProbeShader:Material?=null
 private var uvProbeInstance:MaterialInstance?=null
 private val uvProbeBindings=mutableListOf<SkinBinding>()
 private var modelAudit=""
 private val explicitTextures=mutableListOf<Texture>()
 private val boundAtlas=mutableMapOf<String,Texture>()
 private var skinShader:Material?=null
 private var skinMicroDetail=0f
 private var skinOpticalDetail=0f
 private var hairShader:Material?=null
 private var hairOpticalDetail=0f
 private var shellShader:Material?=null
 private var shellInstance:MaterialInstance?=null
 private var shellDetail=0f
 private val shellBindings=mutableListOf<SkinBinding>()
 private var clothShader:Material?=null
 private var clothInstance:MaterialInstance?=null
 private var fabricDetail=0f
 private val clothBindings=mutableListOf<SkinBinding>()
 private var hairInstance:MaterialInstance?=null
 private val hairBindings=mutableListOf<SkinBinding>()
 private var sssInstance:MaterialInstance?=null
 private data class SkinBinding(val entity:Int,val primitive:Int,val original:MaterialInstance)
 private val skinBindings=mutableListOf<SkinBinding>()
 private data class Atlas(val parameter:String,val image:ByteArray,val srgb:Boolean)
 private var pendingAtlas=listOf<Atlas>()
 private fun clearExplicit(){hiddenInstance?.let{viewer.engine.destroyMaterialInstance(it)};hiddenInstance=null;for(mi in activeLayerShaders.values)viewer.engine.destroyMaterialInstance(mi);activeLayerShaders.clear();activeLayerEffects.clear();localLayers.clear();nodeEntities.clear();nodeTree=null;sceneMotionNodes.clear();sceneMotionLast=0L;disposeFissurePulses();disposeSpaceMist();disposeSceneParticles();disposeSpaceLens();studioBlackSky?.let{viewer.scene.skybox=it};layerTextures.clear();layerTexturePixels=0;irisBoundSlots=0;irisMaterials.clear();irisStrength=1f;uvProbeBindings.clear();uvProbeInstance?.let{viewer.engine.destroyMaterialInstance(it)};uvProbeInstance=null;shellBindings.clear();shellInstance?.let{viewer.engine.destroyMaterialInstance(it)};shellInstance=null;clothBindings.clear();clothInstance?.let{viewer.engine.destroyMaterialInstance(it)};clothInstance=null;hairBindings.clear();hairInstance?.let{viewer.engine.destroyMaterialInstance(it)};hairInstance=null;skinMaterials.clear();skinBindings.clear();sssInstance?.let{viewer.engine.destroyMaterialInstance(it)};sssInstance=null;boundAtlas.clear();for(t in explicitTextures)viewer.engine.destroyTexture(t);explicitTextures.clear();pendingAtlas=emptyList()}
 // The shared atlas has no semantic material ID. Only refine conservative
 // colour/roughness candidates; do not relabel arbitrary regions as skin/cloth.
 private fun decodedAtlas(a:Atlas,mutable:Boolean=false):android.graphics.Bitmap{
  val opts=android.graphics.BitmapFactory.Options().apply{
   inPreferredConfig=android.graphics.Bitmap.Config.ARGB_8888;inScaled=false;inMutable=mutable
   inPreferredColorSpace=android.graphics.ColorSpace.get(android.graphics.ColorSpace.Named.SRGB)
  }
  return android.graphics.BitmapFactory.decodeByteArray(a.image,0,a.image.size,opts)?:error("Android 图片解码失败："+a.parameter)
 }
 private fun ramp(x:Float,lo:Float,hi:Float):Float=((x-lo)/(hi-lo)).coerceIn(0f,1f).let{it*it*(3f-2f*it)}
 private fun refineMaterialMap(bmp:android.graphics.Bitmap,base:android.graphics.Bitmap):Long{
  if(base.width!=bmp.width||base.height!=bmp.height)return 0
  val w=bmp.width;val h=bmp.height
  val src=IntArray(w);val mr=IntArray(w)
  var modified=0L
  for(y in 0 until h){
   base.getPixels(src,0,w,0,y,w,1);bmp.getPixels(mr,0,w,0,y,w,1)
   for(x in 0 until w){
    val c=src[x];val m=mr[x]
    val r=((c ushr 16) and 255).toFloat();val g=((c ushr 8) and 255).toFloat();val b=(c and 255).toFloat()
    val metal=(m and 255).toFloat();val rough=((m ushr 8) and 255).toFloat()
    val dielectric=1f-ramp(metal,5f,24f)
    val warm=dielectric*ramp(r,108f,150f)*ramp(r-g,12f,32f)*ramp(g-b,6f,20f)*ramp(r-b,25f,55f)
    val cool=dielectric*ramp(b,80f,125f)*ramp(b-r,25f,65f)*ramp(b-g,12f,38f)*ramp(rough,120f,155f)
    // Smoothly lift roughness in already matte areas. No base-colour or metal change.
    // Existing baked roughness detail is retained; delta is at most 18/255.
    val delta=warm*9f+cool*18f
    val adjusted=(rough+delta+.5f).toInt().coerceIn(0,255)
    if(adjusted!=rough.toInt()){mr[x]=(m and 0xffff00ff.toInt()) or (adjusted shl 8);modified++}
   }
   bmp.setPixels(mr,0,w,0,y,w,1)
  }
  return modified
 }
 private fun bindAtlas(){
  val asset=viewer.asset?:error("无可绑定模型")
  val rm=viewer.engine.renderableManager
  val instances=mutableListOf<MaterialInstance>()
  for(entity in asset.entities){val ri=rm.getInstance(entity);if(ri==0)continue;for(i in 0 until rm.getPrimitiveCount(ri))instances.add(rm.getMaterialInstanceAt(ri,i))}
  require(instances.isNotEmpty()){"无材质实例"}
  val notes=mutableListOf<String>()
  val baseAtlas=pendingAtlas.firstOrNull{it.parameter=="baseColorMap"}
  for(a in pendingAtlas){
   val targets=instances.filter{it.material.hasParameter(a.parameter)}
   require(targets.isNotEmpty()){"缺少采样器 "+a.parameter}
   val polish=refineAtlas&&cinematic&&!diagnostic&&a.parameter=="metallicRoughnessMap"&&baseAtlas!=null
   val bmp=decodedAtlas(a,polish)
   if(polish){
    val base=decodedAtlas(baseAtlas!!)
    try{val changed=refineMaterialMap(bmp,base);notes.add("局部粗糙度精修 "+changed+" 像素")}finally{base.recycle()}
   }
   val w=bmp.width;val h=bmp.height;require(w in 1..4096&&h in 1..4096)
   val levels=32-Integer.numberOfLeadingZeros(maxOf(w,h))
   val tex=Texture.Builder().width(w).height(h).levels(levels).sampler(Texture.Sampler.SAMPLER_2D).format(if(a.srgb)Texture.InternalFormat.SRGB8_A8 else Texture.InternalFormat.RGBA8).build(viewer.engine)
   explicitTextures.add(tex)
   boundAtlas[a.parameter]=tex
   com.google.android.filament.android.TextureHelper.setBitmap(viewer.engine,tex,0,bmp,android.os.Handler(mainLooper),Runnable{bmp.recycle()})
   tex.generateMipmaps(viewer.engine)
   val sampler=TextureSampler(TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.REPEAT)
   sampler.setAnisotropy(8f)
   for(mi in targets){mi.setParameter(a.parameter,tex,sampler)}
   notes.add(a.parameter+" "+w+"×"+h)
  }
  require(notes.isNotEmpty()){"未绑定任何纹理"}
  if(regionModel)notes.add(refineRegions(instances))
  if(eyeActive)notes.add(bindIrisParameters(instances))
  modelAudit+="\nAndroid 独立解码与显式绑定："+notes.joinToString("；")
  pendingAtlas=emptyList()
 }
 private fun bindIrisParameters(instances:List<MaterialInstance>):String{
  val names=setOf("Iris_candidate_General","Iris_candidate_Skin_candidate")
  val iris=instances.filter{it.name in names}
  require(iris.map{it.name}.toSet()==names){"虹膜候选材质未完整绑定"}
  val params=listOf("metallicFactor","roughnessFactor","normalScale")
  require(iris.all{mi->params.all{mi.material.hasParameter(it)}}){"虹膜 PBR 参数不兼容"}
  irisMaterials.clear();irisMaterials.addAll(iris)
  irisBoundSlots=iris.size
  irisStrength=1f
  applyIrisStrength()
  irisLastResult="已绑定 2 个候选材质 / "+irisBoundSlots+" 个图元实例"
  return "虹膜 PBR："+irisLastResult+"；支持同网格 A/B 对照"
 }
 private fun applyIrisStrength(){
  val t=irisStrength.coerceIn(0f,1f)
  val soft=skinSoftness.coerceIn(0f,1f)
  for(mi in irisMaterials){
   val skin=mi.name=="Iris_candidate_Skin_candidate"
   // Match original General and runtime-refined Skin PBR at strength zero.
   val baselineRough=if(skin)1f-.08f*(1f-soft) else 1f
   val baselineNormal=if(skin).55f-.32f*soft else .55f
   mi.setParameter("metallicFactor",1f-t)
   mi.setParameter("roughnessFactor",baselineRough+(.65f-baselineRough)*t)
   mi.setParameter("normalScale",baselineNormal+(.20f-baselineNormal)*t)
  }
  js("window.studioIrisStrength&&studioIrisStrength("+t+")")
 }
 private fun evidenceMask():Int=(if(sssInstance!=null)1 else 0) or (if(hairInstance!=null)2 else 0) or (if(clothInstance!=null)4 else 0) or (if(shellInstance!=null)8 else 0)
 private fun applyEvidenceMask(mask:Int){
  disableSkinShader();disableHairShader();disableClothShader();disableShellShader()
  val notes=mutableListOf<String>()
  if(mask and 1!=0)notes.add(installSkinShader())
  if(mask and 2!=0)notes.add(installHairShader())
  if(mask and 4!=0)notes.add(installClothShader())
  if(mask and 8!=0)notes.add(installShellShader())
  require(evidenceMask()==mask){"材质绑定未完成："+notes.joinToString("；")}
 }
 private fun exportIrisEvidence()=exportEvidence(false)
 private fun exportMaterialEvidence()=exportEvidence(true)
 private fun exportEvidence(materials:Boolean,lights:Boolean=false,aaTest:Boolean=false,fabricTest:Boolean=false,shellTest:Boolean=false,skinTest:Boolean=false,opticalTest:Boolean=false,hairTest:Boolean=false){
  val unavailable=loading||eyePreparing||exportBusy||!active||flat||diagnostic||!regionModel||viewer.asset==null
  if(aaTest&&(unavailable||!cinematic||qualityLevel<2||selected!="full")){Toast.makeText(this,"请先开启最高画质并加载高精模型，再将目标部位放大到合适位置",Toast.LENGTH_LONG).show();return}
  if(fabricTest&&(unavailable||eyeActive||!cinematic||qualityLevel<2||selected!="full")){Toast.makeText(this,"请先开启最高画质、关闭虹膜试验并对准服装",Toast.LENGTH_LONG).show();return}
  if(hairTest&&(unavailable||eyeActive||!cinematic||qualityLevel<2||selected!="full")){Toast.makeText(this,"请先开启最高画质、关闭虹膜试验并对准头发",Toast.LENGTH_LONG).show();return}
  if((skinTest||opticalTest)&&(unavailable||eyeActive||!cinematic||qualityLevel<2||selected!="full")){Toast.makeText(this,"请先开启最高画质、关闭虹膜试验并对准面部",Toast.LENGTH_LONG).show();return}
  if(shellTest&&(unavailable||eyeActive||!cinematic||qualityLevel<2||selected!="full")){Toast.makeText(this,"请先开启最高画质、关闭虹膜试验并对准机械外壳",Toast.LENGTH_LONG).show();return}
  if(!aaTest&&!fabricTest&&!shellTest&&!skinTest&&!opticalTest&&!hairTest&&(unavailable||(!lights&&(if(materials)eyeActive else !eyeActive||irisMaterials.isEmpty())))){
   Toast.makeText(this,if(lights)"请加载高精度分区模型并打开正常光照" else if(materials)"请关闭虹膜试验，加载高精度分区模型并打开正常光照" else "请先开启虹膜试验，完成加载并打开正常光照",Toast.LENGTH_LONG).show();return
  }
  val masks=intArrayOf(0,1,2,4,8,15)
  val labels=if(hairTest)arrayOf("A / V7.6 HAIR","B / HAIR OPTICAL 50%","C / HAIR OPTICAL 100%") else if(opticalTest)arrayOf("A / V7.5 SKIN","B / OPTICAL 50%","C / OPTICAL 100%") else if(skinTest)arrayOf("A / ORIGINAL PBR","B / MICRO SKIN 50%","C / MICRO SKIN 100%") else if(shellTest)arrayOf("A / ORIGINAL PBR","B / PREVIOUS COAT","C / PRECISION COAT") else if(fabricTest)arrayOf("A / ORIGINAL PBR","B / PREVIOUS FABRIC","C / MICRO WEAVE") else if(aaTest)arrayOf("A / FXAA + MSAA 4x","B / MSAA 4x only") else if(lights)arrayOf("A  /  STANDARD","B  /  SOFT","C  /  RIM","D  /  PORTRAIT","E  /  BALANCED","F  /  RIM PLUS") else if(materials)arrayOf("A  /  PBR","B  /  SKIN PBR","C  /  HAIR","D  /  FABRIC","E  /  SHELL","F  /  ALL TEST") else arrayOf("A  /  0%","B  /  50%","C  /  100%")
  val previousLight=lightProfile
  val previousMask=evidenceMask()
  val previousFabric=fabricDetail
  val previousCloth=clothInstance!=null
  val previousShell=shellDetail
  val previousShellOn=shellInstance!=null
  val previousSkin=skinMicroDetail
  val previousSkinOn=sssInstance!=null
  val previousOptical=skinOpticalDetail
  val previousHair=hairOpticalDetail
  val previousHairOn=hairInstance!=null
  val vp=viewer.view.viewport
  if(vp.width<=0||vp.height<=0)return
  val edge=if(aaTest||fabricTest||shellTest||skinTest||opticalTest||hairTest)2560 else 1536
  val w=if(vp.width>=vp.height)edge else (edge.toDouble()*vp.width/vp.height).toInt().coerceAtLeast(2)
  val h=if(vp.height>=vp.width)edge else (edge.toDouble()*vp.height/vp.width).toInt().coerceAtLeast(2)
  val am=getSystemService(ACTIVITY_SERVICE) as android.app.ActivityManager
  val mem=android.app.ActivityManager.MemoryInfo();am.getMemoryInfo(mem)
  if(mem.lowMemory||mem.availMem-mem.threshold<w.toLong()*h*(if(fabricTest||shellTest||skinTest||opticalTest||hairTest)144L else if(aaTest)120L else if(materials||lights)144L else 104L)+256L*1024*1024){
   Toast.makeText(this,"可用内存不足，未执行对照导出",Toast.LENGTH_LONG).show();return
  }
  val previous=irisStrength
  val engine=viewer.engine
  val handler=android.os.Handler(mainLooper)
  val strengths=floatArrayOf(0f,.5f,1f)
  var color:Texture?=null;var depth:Texture?=null;var target:RenderTarget?=null;var v:com.google.android.filament.View?=null
  var released=false
  exportBusy=true
  js("window.studioExportLock&&studioExportLock(true)")
  status.text=if(hairTest)"正在采集发束光学三档对照" else if(opticalTest)"正在采集皮肤光学三档对照" else if(skinTest)"正在采集皮肤三档近景对照" else if(shellTest)"正在采集机械漆面三档近景对照" else if(fabricTest)"正在采集织物三档近景对照" else if(aaTest)"正在采集同构图抗锯齿 A/B 原图" else if(lights)"正在采集固定构图六档布光对照" else if(materials)"正在采集固定构图六档材质对照" else "正在采集固定构图虹膜对照"
  var restoreError=""
  fun release(){
   if(released)return
   released=true
   try{
    if(hairTest){
     hairOpticalDetail=previousHair
     if(previousHairOn){val msg=installHairShader();require(hairInstance!=null){msg};hairInstance?.setParameter("opticalDetail",previousHair)}else disableHairShader()
     syncAdvancedUI()
    } else if(skinTest||opticalTest){
     skinMicroDetail=previousSkin
     skinOpticalDetail=previousOptical
     if(previousSkinOn){val msg=installSkinShader();require(sssInstance!=null){msg};sssInstance?.setParameter("microDetail",previousSkin);sssInstance?.setParameter("opticalDetail",previousOptical)}else disableSkinShader()
     syncAdvancedUI()
    } else if(shellTest){
     shellDetail=previousShell
     if(previousShellOn){val msg=installShellShader();require(shellInstance!=null){msg};shellInstance?.setParameter("detailStrength",previousShell)}else disableShellShader()
     syncAdvancedUI()
    } else if(fabricTest){
     fabricDetail=previousFabric
     if(previousCloth){val msg=installClothShader();require(clothInstance!=null){msg};clothInstance?.setParameter("detailStrength",previousFabric)}else disableClothShader()
     syncAdvancedUI()
    } else if(aaTest){/* Only the temporary offscreen view changes. */} else if(lights){lightProfile=previousLight;lighting(exp,keyPower,ambientPower);js("window.studioLightProfile&&studioLightProfile("+lightProfile+")")}
    else if(materials){applyEvidenceMask(previousMask);syncAdvancedUI()}
    else{irisStrength=previous;if(eyeActive&&irisMaterials.isNotEmpty())applyIrisStrength()}
   }catch(e:Throwable){restoreError="；原材质恢复异常："+e.message;syncAdvancedUI()}
   v?.let{it.setRenderTarget(null);it.setScene(null);it.setCamera(null);engine.destroyView(it)}
   target?.let{engine.destroyRenderTarget(it)};depth?.let{engine.destroyTexture(it)};color?.let{engine.destroyTexture(it)}
  }
  fun finish(message:String){
   exportBusy=false
   js("window.studioExportLock&&studioExportLock(false)")
   if(!isDestroyed){status.text=message+restoreError;Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()}
  }
  try{
   val buffers=Array(labels.size){ByteBuffer.allocateDirect(w*h*4).order(ByteOrder.LITTLE_ENDIAN)}
   val c=Texture.Builder().width(w).height(h).levels(1).sampler(Texture.Sampler.SAMPLER_2D).format(Texture.InternalFormat.RGBA8).usage(Texture.Usage.COLOR_ATTACHMENT or Texture.Usage.SAMPLEABLE or Texture.Usage.BLIT_SRC).build(engine);color=c
   val d=Texture.Builder().width(w).height(h).levels(1).sampler(Texture.Sampler.SAMPLER_2D).format(Texture.InternalFormat.DEPTH24).usage(Texture.Usage.DEPTH_ATTACHMENT).build(engine);depth=d
   val rt=RenderTarget.Builder().texture(RenderTarget.AttachmentPoint.COLOR,c).texture(RenderTarget.AttachmentPoint.DEPTH,d).build(engine);target=rt
   val off=engine.createView();v=off
   off.setScene(viewer.scene);off.setCamera(viewer.camera);off.setRenderTarget(rt);off.setViewport(Viewport(0,0,w,h))
   configureLook(off,cinematic,true,edge,false)
   fun capture(i:Int){
    if(hairTest){
     hairOpticalDetail=strengths[i]
     val msg=installHairShader();require(hairInstance!=null){msg}
     hairInstance?.setParameter("opticalDetail",hairOpticalDetail)
    } else if(opticalTest){
     skinOpticalDetail=strengths[i]
     val msg=installSkinShader();require(sssInstance!=null){msg}
     sssInstance?.setParameter("opticalDetail",skinOpticalDetail)
    } else if(skinTest){
     skinOpticalDetail=0f
     sssInstance?.setParameter("opticalDetail",0f)
     if(i==0)disableSkinShader() else {
      skinMicroDetail=if(i==1).5f else 1f
      val msg=installSkinShader();require(sssInstance!=null){msg}
      sssInstance?.setParameter("microDetail",skinMicroDetail)
     }
    } else if(shellTest){
     if(i==0)disableShellShader() else {
      shellDetail=if(i==1)0f else 1f
      val msg=installShellShader();require(shellInstance!=null){msg}
      shellInstance?.setParameter("detailStrength",shellDetail)
     }
    } else if(fabricTest){
     if(i==0)disableClothShader() else {
      fabricDetail=if(i==1)0f else 1f
      val msg=installClothShader();require(clothInstance!=null){msg}
      clothInstance?.setParameter("detailStrength",fabricDetail)
     }
    } else if(aaTest){configureLook(off,true,true,edge,false,detailOverride=i==1)} else if(lights){lightProfile=i;lighting(exp,keyPower,ambientPower)} else if(materials)applyEvidenceMask(masks[i]) else {irisStrength=strengths[i];applyIrisStrength()}
    viewer.renderer.renderStandaloneView(off)
    viewer.renderer.readPixels(rt,0,0,w,h,Texture.PixelBufferDescriptor(buffers[i],Texture.Format.RGBA,Texture.Type.UBYTE,1,0,0,0,handler,Runnable{
     try{
      if(isDestroyed||!active){release();finish("对照中断：APP 离开前台");return@Runnable}
      if(i+1<labels.size){capture(i+1);return@Runnable}
      release()
      Thread{
       try{
        saveEvidenceSheet(buffers,w,h,labels,materials,lights,aaTest,fabricTest,shellTest,skinTest,opticalTest,hairTest)
        runOnUiThread{finish(if(hairTest)"发束光学三档对照已保存到相册 / Starling" else if(opticalTest)"皮肤光学三档对照已保存到相册 / Starling" else if(skinTest)"皮肤三档近景对照已保存到相册 / Starling" else if(shellTest)"机械漆面三档近景对照已保存到相册 / Starling" else if(fabricTest)"织物三档近景对照已保存到相册 / Starling" else if(aaTest)"抗锯齿 A/B 原图已保存到相册 / Starling，请以文件方式分享" else if(lights)"六档灯光对照已保存到相册 / Starling" else if(materials)"六档材质对照已保存到相册 / Starling" else "虹膜三档对照已保存到相册 / Starling")}
       }catch(e:Throwable){runOnUiThread{finish("对照输出失败："+e.message)}}
      }.start()
     }catch(e:Throwable){release();finish("对照采集失败："+e.message)}
    }))
    engine.flush()
   }
   capture(0)
  }catch(e:Throwable){release();finish("对照采集失败："+e.message)}
 }
 private fun saveEvidenceSheet(buffers:Array<ByteBuffer>,w:Int,h:Int,labels:Array<String>,materials:Boolean,lights:Boolean,aaTest:Boolean=false,fabricTest:Boolean=false,shellTest:Boolean=false,skinTest:Boolean=false,opticalTest:Boolean=false,hairTest:Boolean=false){
  val band=64
  val cols=if(materials||lights)2 else 1
  val sheet=android.graphics.Bitmap.createBitmap(w*cols,(h+band)*((buffers.size+cols-1)/cols),android.graphics.Bitmap.Config.ARGB_8888)
  try{
   val canvas=android.graphics.Canvas(sheet)
   canvas.drawColor(android.graphics.Color.rgb(22,25,31))
   val paint=android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply{color=android.graphics.Color.WHITE;textSize=28f}
   val row=IntArray(w)
   for(i in buffers.indices){
    val offset=(i/cols)*(h+band)
    val left=(i%cols)*w
    canvas.drawText(labels[i],left+20f,(offset+42).toFloat(),paint)
    val rgba=buffers[i].asIntBuffer()
    var colored=false
    for(y in 0 until h){
     rgba.position(y*w);rgba.get(row,0,w)
     for(x in 0 until w){val q=row[x];if((q and 0xffffff)!=0)colored=true;row[x]=0xff000000.toInt() or ((q and 255) shl 16) or (q and 0xff00) or ((q ushr 16) and 255)}
     sheet.setPixels(row,0,w,left,offset+band+y,w,1)
    }
    require(colored){"第 "+(i+1)+" 帧回读为空"}
   }
   val values=android.content.ContentValues().apply{
    put(android.provider.MediaStore.Images.Media.DISPLAY_NAME,(if(hairTest)"Starling_HairOptical_ABC_" else if(opticalTest)"Starling_SkinOptical_ABC_" else if(skinTest)"Starling_Skin_ABC_" else if(shellTest)"Starling_Shell_ABC_" else if(fabricTest)"Starling_Fabric_ABC_" else if(aaTest)"Starling_Detail_AA_AB_" else if(lights)"Starling_Lights_ABCDEF_" else if(materials)"Starling_Materials_ABCDEF_" else "Starling_Iris_ABC_")+System.currentTimeMillis()+".png")
    put(android.provider.MediaStore.Images.Media.MIME_TYPE,"image/png")
    put(android.provider.MediaStore.Images.Media.RELATIVE_PATH,"Pictures/Starling")
    put(android.provider.MediaStore.Images.Media.IS_PENDING,1)
   }
   val uri=contentResolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,values)?:error("无法创建对照文件")
   try{
    contentResolver.openOutputStream(uri,"w")!!.use{require(sheet.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it))}
    values.clear();values.put(android.provider.MediaStore.Images.Media.IS_PENDING,0);require(contentResolver.update(uri,values,null,null)>0)
   }catch(e:Throwable){contentResolver.delete(uri,null,null);throw e}
  }finally{sheet.recycle()}
 }
 private fun chooseIrisStrength(){
  if(loading||eyePreparing||exportBusy||!eyeActive||irisMaterials.isEmpty()){
   Toast.makeText(this,"请先开启虹膜反射试验并完成加载",Toast.LENGTH_SHORT).show();return
  }
  val labels=arrayOf("A · 原 PBR 参数（0%）","B · 柔和反射（50%）","C · 完整试验（100%）")
  val values=floatArrayOf(0f,.5f,1f)
  android.app.AlertDialog.Builder(this).setTitle("虹膜反射 · 同网格对照")
   .setSingleChoiceItems(labels,if(irisStrength==0f)0 else if(irisStrength==.5f)1 else 2){dialog,i->
    dialog.dismiss()
    if(loading||eyePreparing||exportBusy||!eyeActive||irisMaterials.isEmpty())return@setSingleChoiceItems
    irisStrength=values[i];applyIrisStrength()
    status.text=labels[i]+" · 相机与光照不变"
   }.setNegativeButton("关闭",null).show()
 }
 // The actual glTF instance labels are supplied by AssetLoader; unknown names
 // always retain the original glTF values. No whole-model metal or color override.
 private fun refineRegions(instances:List<MaterialInstance>):String{
  val applied=mutableSetOf<String>()
  skinMaterials.clear()
  for(mi in instances){
   val label=mi.name?:""
   val normal=when(label){
    "Skin_candidate"->.40f
    "Hair_candidate"->.48f
    "Blue_fabric_candidate"->.62f
    "Painted_shell_candidate"->.48f
    else->continue
   }
   if(label=="Skin_candidate")skinMaterials.add(mi)
   if(mi.material.hasParameter("normalScale"))mi.setParameter("normalScale",normal)
   if(mi.material.hasParameter("roughnessFactor")){
    val factor=when(label){"Painted_shell_candidate"->.94f;"Hair_candidate"->.97f;else->1f}
    mi.setParameter("roughnessFactor",factor)
   }
   // Keep the authored metallic texture and factor for all slots.
   applied.add(label)
  }
  require(applied.size==4){"分区材质名称未完整匹配："+applied.joinToString(",")}
  applySkinDetail()
  return "独立候选材质 "+applied.size+" 个："+applied.joinToString(",")
 }
 // This is a bounded PBR surface adjustment, not subsurface scattering.
 // The candidate slot alone is adjusted; no base color or metallic override.
 private fun applySkinDetail(){
  if(selected=="imported"){for((id,mi) in activeLayerShaders)if(activeLayerEffects[id]=="skin"){mi.setParameter("softness",skinSoftness);mi.setParameter("poreStrength",poreStrength)};return}
  if(!regionModel||diagnostic)return
  val t=skinSoftness.coerceIn(0f,1f)
  sssInstance?.setParameter("softness",t)
  if(eyeActive&&irisMaterials.isNotEmpty())applyIrisStrength()
  for(mi in skinMaterials){
   if(mi.material.hasParameter("normalScale"))mi.setParameter("normalScale",.55f-.32f*t)
   if(mi.material.hasParameter("roughnessFactor"))mi.setParameter("roughnessFactor",1f-.08f*(1f-t))
  }
 }
 // Opt-in shader until real-device visual verification passes.
 private fun chooseSkinOpticalDetail(){
  if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive||viewer.asset==null){Toast.makeText(this,"请加载高精度分区模型并关闭虹膜试验",Toast.LENGTH_SHORT).show();return}
  val labels=arrayOf("关闭光学精修（保留微表面）","皮肤光学精修 · 50%","皮肤光学精修 · 100%","关闭全部皮肤精修并恢复原 PBR")
  android.app.AlertDialog.Builder(this).setTitle("皮肤光学精修 · 实验近似").setItems(labels){_,i->
   if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive)return@setItems
   if(i==3){disableSkinShader();skinOpticalDetail=0f;skinMicroDetail=0f;status.text="已恢复原 PBR"}
   else if(i==0){skinOpticalDetail=0f;sssInstance?.setParameter("opticalDetail",0f);status.text=labels[i]}
   else {
    val previous=skinOpticalDetail
    skinOpticalDetail=floatArrayOf(0f,.5f,1f)[i]
    val msg=installSkinShader()
    if(sssInstance!=null){sssInstance?.setParameter("opticalDetail",skinOpticalDetail);status.text=labels[i]}else{skinOpticalDetail=previous;status.text=msg}
   }
   syncAdvancedUI()
  }.setNegativeButton("取消",null).show()
 }
 private fun chooseSkinMicroDetail(){
  if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive||viewer.asset==null){Toast.makeText(this,"请加载高精度分区模型并关闭虹膜试验",Toast.LENGTH_SHORT).show();return}
  val labels=arrayOf("原皮肤 PBR 精修","皮肤微表面 · 50%","皮肤微表面 · 100%","关闭并恢复原 PBR")
  android.app.AlertDialog.Builder(this).setTitle("皮肤微表面近景精修").setItems(labels){_,i->
   if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive)return@setItems
   if(i==3){disableSkinShader();skinMicroDetail=0f;skinOpticalDetail=0f;status.text="已恢复原 PBR"}else{
    skinMicroDetail=floatArrayOf(0f,.5f,1f)[i]
    val msg=installSkinShader()
    sssInstance?.setParameter("microDetail",skinMicroDetail)
    status.text=if(sssInstance!=null)labels[i] else msg
   }
   syncAdvancedUI()
  }.setNegativeButton("取消",null).show()
 }
 private fun installSkinShader():String{
  if(!regionModel||diagnostic||loading)return "请先加载高精度分区模型"
  if(sssInstance!=null)return "皮肤 PBR 精修已开启"
  val asset=viewer.asset?:return "无可用模型"
  val rm=viewer.engine.renderableManager
  var created:MaterialInstance?=null
  try{
   val material=skinShader?:run{
    val bytes=resources.openRawResource(R.raw.studio_skin).use{it.readBytes()}
    val buffer=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());buffer.put(bytes);buffer.flip()
    Material.Builder().payload(buffer,bytes.size).build(viewer.engine).also{skinShader=it}
   }
   val eligible=mutableListOf<SkinBinding>()
   for(entity in asset.entities){
    val ri=rm.getInstance(entity);if(ri==0)continue
    for(i in 0 until rm.getPrimitiveCount(ri)){
     val old=rm.getMaterialInstanceAt(ri,i)
     if(old.name!="Skin_candidate")continue
     require(rm.getEnabledAttributesAt(ri,i).containsAll(material.requiredAttributes)){"皮肤顶点属性不兼容"}
     eligible.add(SkinBinding(entity,i,old))
    }
   }
   require(eligible.isNotEmpty()){"未找到皮肤候选分区"}
   val mi=material.createInstance("Studio_skin_PBR");created=mi
   val sampler=TextureSampler(TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.REPEAT)
   sampler.setAnisotropy(8f)
   for(name in listOf("baseColorMap","normalMap","metallicRoughnessMap"))mi.setParameter(name,boundAtlas[name]?:error("缺少皮肤图集 "+name),sampler)
   mi.setParameter("softness",skinSoftness)
   mi.setParameter("poreStrength",poreStrength)
   mi.setParameter("microDetail",skinMicroDetail)
   mi.setParameter("opticalDetail",skinOpticalDetail)
   for(binding in eligible){skinBindings.add(binding);rm.setMaterialInstanceAt(rm.getInstance(binding.entity),binding.primitive,mi)}
   sssInstance=mi
   return "独立保真 PBR 着色器 · "+eligible.size+" 个图元"
  }catch(e:Exception){
   for(binding in skinBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
   skinBindings.clear();created?.let{viewer.engine.destroyMaterialInstance(it)};sssInstance=null
   return "皮肤 PBR 精修未启用，保留原 PBR："+e.message
  }
 }
 private fun disableSkinShader(){
  val rm=viewer.engine.renderableManager
  for(binding in skinBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
  skinBindings.clear();sssInstance?.let{viewer.engine.destroyMaterialInstance(it)};sssInstance=null
 }
 private fun chooseHairOpticalDetail(){
  if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive||viewer.asset==null){Toast.makeText(this,"请加载高精度分区模型并关闭虹膜试验",Toast.LENGTH_SHORT).show();return}
  val labels=arrayOf("原发束反射（关闭光学精修）","发束光学精修 · 50%","发束光学精修 · 100%","关闭全部发束精修并恢复原 PBR")
  android.app.AlertDialog.Builder(this).setTitle("发束光学精修 · 实验").setItems(labels){_,i->
   if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive)return@setItems
   if(i==3){disableHairShader();hairOpticalDetail=0f;status.text="已恢复头发原 PBR"}
   else{
    val previous=hairOpticalDetail
    hairOpticalDetail=floatArrayOf(0f,.5f,1f)[i]
    val msg=installHairShader()
    if(hairInstance!=null){hairInstance?.setParameter("opticalDetail",hairOpticalDetail);status.text=labels[i]}else{hairOpticalDetail=previous;status.text=msg}
   }
   syncAdvancedUI()
  }.setNegativeButton("取消",null).show()
 }
 private fun installHairShader():String{
  if(!regionModel||diagnostic||loading)return "请先加载高精度分区模型"
  if(hairInstance!=null)return "发束反射已开启"
  val asset=viewer.asset?:return "无可用模型"
  val rm=viewer.engine.renderableManager
  var created:MaterialInstance?=null
  try{
   val material=hairShader?:run{
    val bytes=resources.openRawResource(R.raw.studio_hair).use{it.readBytes()}
    val buffer=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());buffer.put(bytes);buffer.flip()
    Material.Builder().payload(buffer,bytes.size).build(viewer.engine).also{hairShader=it}
   }
   val eligible=mutableListOf<SkinBinding>()
   for(entity in asset.entities){
    val ri=rm.getInstance(entity);if(ri==0)continue
    for(i in 0 until rm.getPrimitiveCount(ri)){
     val old=rm.getMaterialInstanceAt(ri,i)
     if(old.name!="Hair_candidate")continue
     require(rm.getEnabledAttributesAt(ri,i).containsAll(material.requiredAttributes)){"发束顶点属性不兼容"}
     eligible.add(SkinBinding(entity,i,old))
    }
   }
   require(eligible.isNotEmpty()){"未找到头发候选分区"}
   val mi=material.createInstance("Studio_hair_anisotropic");created=mi
   val sampler=TextureSampler(TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.REPEAT)
   sampler.setAnisotropy(8f)
   for(name in listOf("baseColorMap","normalMap","metallicRoughnessMap"))mi.setParameter(name,boundAtlas[name]?:error("缺少头发图集 "+name),sampler)
   mi.setParameter("strength",0.55f)
   mi.setParameter("opticalDetail",hairOpticalDetail)
   for(binding in eligible){hairBindings.add(binding);rm.setMaterialInstanceAt(rm.getInstance(binding.entity),binding.primitive,mi)}
   hairInstance=mi
   return "独立各向异性着色器 · "+eligible.size+" 个图元"
  }catch(e:Exception){
   for(binding in hairBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
   hairBindings.clear();created?.let{viewer.engine.destroyMaterialInstance(it)};hairInstance=null
   return "发束反射未启用，保留原 PBR："+e.message
  }
 }
 private fun disableHairShader(){
  val rm=viewer.engine.renderableManager
  for(binding in hairBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
  hairBindings.clear();hairInstance?.let{viewer.engine.destroyMaterialInstance(it)};hairInstance=null
 }
 private fun chooseFabricDetail(){
  if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive||viewer.asset==null){Toast.makeText(this,"请加载高精度分区模型并关闭虹膜试验",Toast.LENGTH_SHORT).show();return}
  val labels=arrayOf("原织物微表面","近景织物 · 50%","近景织物 · 100%","关闭并恢复原 PBR")
  android.app.AlertDialog.Builder(this).setTitle("近景织物细节").setItems(labels){_,i->
   if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive)return@setItems
   if(i==3){disableClothShader();fabricDetail=0f;status.text="已恢复原 PBR"}else{
    fabricDetail=floatArrayOf(0f,.5f,1f)[i]
    val msg=installClothShader()
    clothInstance?.setParameter("detailStrength",fabricDetail)
    status.text=if(clothInstance!=null)labels[i] else msg
   }
   syncAdvancedUI()
  }.setNegativeButton("取消",null).show()
 }
 private fun installClothShader():String{
  if(!regionModel||diagnostic||loading)return "请先加载高精度分区模型"
  if(clothInstance!=null)return "织物微表面已开启"
  val asset=viewer.asset?:return "无可用模型"
  val rm=viewer.engine.renderableManager
  var created:MaterialInstance?=null
  try{
   val material=clothShader?:run{
    val bytes=resources.openRawResource(R.raw.studio_cloth).use{it.readBytes()}
    val buffer=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());buffer.put(bytes);buffer.flip()
    Material.Builder().payload(buffer,bytes.size).build(viewer.engine).also{clothShader=it}
   }
   val eligible=mutableListOf<SkinBinding>()
   for(entity in asset.entities){
    val ri=rm.getInstance(entity);if(ri==0)continue
    for(i in 0 until rm.getPrimitiveCount(ri)){
     val old=rm.getMaterialInstanceAt(ri,i)
     if(old.name!="Blue_fabric_candidate")continue
     require(rm.getEnabledAttributesAt(ri,i).containsAll(material.requiredAttributes)){"织物微表面顶点属性不兼容"}
     eligible.add(SkinBinding(entity,i,old))
    }
   }
   require(eligible.isNotEmpty()){"未找到织物微表面候选分区"}
   val mi=material.createInstance("Studio_cloth_sheen");created=mi
   val sampler=TextureSampler(TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.REPEAT)
   sampler.setAnisotropy(8f)
   for(name in listOf("baseColorMap","normalMap","metallicRoughnessMap"))mi.setParameter(name,boundAtlas[name]?:error("缺少织物微表面图集 "+name),sampler)
   mi.setParameter("strength",0.55f)
   mi.setParameter("detailStrength",fabricDetail)
   for(binding in eligible){clothBindings.add(binding);rm.setMaterialInstanceAt(rm.getInstance(binding.entity),binding.primitive,mi)}
   clothInstance=mi
   return "织物微表面着色器 · "+eligible.size+" 个图元"
  }catch(e:Exception){
   for(binding in clothBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
   clothBindings.clear();created?.let{viewer.engine.destroyMaterialInstance(it)};clothInstance=null
   return "织物微表面未启用，保留原 PBR："+e.message
  }
 }
 private fun disableClothShader(){
  val rm=viewer.engine.renderableManager
  for(binding in clothBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
  clothBindings.clear();clothInstance?.let{viewer.engine.destroyMaterialInstance(it)};clothInstance=null
 }
 private fun chooseShellDetail(){
  if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive||viewer.asset==null){Toast.makeText(this,"请加载高精度分区模型并关闭虹膜试验",Toast.LENGTH_SHORT).show();return}
  val labels=arrayOf("原双层烤漆","精密漆面 · 50%","精密漆面 · 100%","关闭并恢复原 PBR")
  android.app.AlertDialog.Builder(this).setTitle("机械外壳近景精修").setItems(labels){_,i->
   if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||eyeActive)return@setItems
   if(i==3){disableShellShader();shellDetail=0f;status.text="已恢复原 PBR"}else{
    shellDetail=floatArrayOf(0f,.5f,1f)[i]
    val msg=installShellShader()
    shellInstance?.setParameter("detailStrength",shellDetail)
    status.text=if(shellInstance!=null)labels[i] else msg
   }
   syncAdvancedUI()
  }.setNegativeButton("取消",null).show()
 }
 private fun installShellShader():String{
  if(!regionModel||diagnostic||loading)return "请先加载高精度分区模型"
  if(shellInstance!=null)return "外壳双层烤漆已开启"
  val asset=viewer.asset?:return "无可用模型"
  val rm=viewer.engine.renderableManager
  var created:MaterialInstance?=null
  try{
   val material=shellShader?:run{
    val bytes=resources.openRawResource(R.raw.studio_shell).use{it.readBytes()}
    val buffer=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());buffer.put(bytes);buffer.flip()
    Material.Builder().payload(buffer,bytes.size).build(viewer.engine).also{shellShader=it}
   }
   val eligible=mutableListOf<SkinBinding>()
   for(entity in asset.entities){
    val ri=rm.getInstance(entity);if(ri==0)continue
    for(i in 0 until rm.getPrimitiveCount(ri)){
     val old=rm.getMaterialInstanceAt(ri,i)
     if(old.name!="Painted_shell_candidate")continue
     require(rm.getEnabledAttributesAt(ri,i).containsAll(material.requiredAttributes)){"外壳双层烤漆顶点属性不兼容"}
     eligible.add(SkinBinding(entity,i,old))
    }
   }
   require(eligible.isNotEmpty()){"未找到外壳双层烤漆候选分区"}
   val mi=material.createInstance("Studio_shell_clearcoat");created=mi
   val sampler=TextureSampler(TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.REPEAT)
   sampler.setAnisotropy(8f)
   for(name in listOf("baseColorMap","normalMap","metallicRoughnessMap"))mi.setParameter(name,boundAtlas[name]?:error("缺少外壳双层烤漆图集 "+name),sampler)
   mi.setParameter("strength",0.55f)
   mi.setParameter("detailStrength",shellDetail)
   for(binding in eligible){shellBindings.add(binding);rm.setMaterialInstanceAt(rm.getInstance(binding.entity),binding.primitive,mi)}
   shellInstance=mi
   return "外壳双层烤漆着色器 · "+eligible.size+" 个图元"
  }catch(e:Exception){
   for(binding in shellBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
   shellBindings.clear();created?.let{viewer.engine.destroyMaterialInstance(it)};shellInstance=null
   return "外壳双层烤漆未启用，保留原 PBR："+e.message
  }
 }
 private fun disableShellShader(){
  val rm=viewer.engine.renderableManager
  for(binding in shellBindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)}
  shellBindings.clear();shellInstance?.let{viewer.engine.destroyMaterialInstance(it)};shellInstance=null
 }
 private fun fallbackRegion(reason:String):Boolean{
  if(!regionModel)return false
  if(eyeActive){irisLastResult="试验失败，恢复原分区："+reason;eyeActive=false;js("window.studioIris&&studioIris(false)");if(loadAsset("native_full.glb"))return true}
  regionModel=false
  status.text="分区加载失败，恢复原模型："+reason
  return loadAsset("full.glb")
 }
 private fun loadProgress(){
  if(!loading)return
  val p=viewer.progress.coerceIn(0f,1f)
  val percent=(p*100).toInt()
  if(percent!=lastLoadPercent){lastLoadPercent=percent;js("window.studioProgress&&studioProgress("+percent+")")}
  if(p>=.9999f){
   loading=false;loadBuffer=null
   android.util.Log.i("StarlingModel","native resources loaded; local="+(selected=="imported"))
   try{
    if((sourceBaseline||candidateMode!=0||selected=="imported")&&!diagnostic){
     pendingAtlas=emptyList()
     modelAudit+="\n源 GLB 原生 glTF 材质加载：未进行显式图集重绑、粗糙度修饰、分区法线调整或自定义着色器替换。灯光及色调映射仍为当前工作台设置。"
    }else bindAtlas()
   }catch(e:Exception){
    if(candidateMode!=0||selected=="imported"){returnToBuiltIn();return}
    if(fallbackRegion(e.message?:"纹理绑定异常"))return
    status.text="显式纹理绑定失败："+e.message;js("window.studioFailure&&studioFailure("+JSONObject.quote(status.text.toString())+")");return
   }
   if(selected=="imported"){
    buildLocalLayers()
    buildNodeLayers()
    runCatching{prepareSceneMotion()}.onFailure{sceneMotionNodes.clear();sceneMotionLast=0L;modelAudit+="\n场景动态初始化失败，保留静态模型："+it.message}
    prepareSceneParticles()
    prepareFissurePulses()
    prepareSpaceMist()
    val failed=mutableListOf<String>()
    for((id,effect) in layerEffects.toMap())localLayers.find{it.id==id}?.let{layer->runCatching{applyLocalLayer(layer,effect)}.onFailure{failed.add(layer.label+"："+it.message)}}
    for(layer in localLayers)if(layer.id in hiddenLayers)runCatching{refreshLayerVisibility(layer)}.onFailure{failed.add(layer.label+" 显隐："+it.message)}
    runCatching{refreshNodeVisibility()}.onFailure{failed.add("几何层："+it.message)}
    if(failed.isNotEmpty())modelAudit+="\n工程效果未恢复："+failed.joinToString("；")
   }
   applyStudioLook()
   js("window.studioIris&&studioIris("+eyeActive+")")
   if(eyeActive)modelAudit+="\n虹膜试验：69 个候选面 · 原模型未覆盖"
   val presetReport=if(maxPresetPending){maxPresetPending=false;"最高画质 · 均衡影视 + 基础分区材质；自定义着色器关闭"}else null
   status.text=presetReport?:if(eyeActive)"虹膜反射试验 · "+irisLastResult else if(diagnostic)"仅色彩图诊断 · 已加载" else if(selected=="imported")"本地工程 · "+localLayers.size+" 个材质层" else if(candidateMode!=0)"候选 "+candidateMode+" · glTF 原生独立贴图" else if(sourceBaseline)"原始 GLB PBR · 未修改材质" else if(cinematic)"影视渲染 · 纹理绑定完成" else "保真渲染 · 纹理绑定完成"
   if(selected=="imported"){saveLocalProject();syncLocalUi()}
   js("studioLoaded("+JSONObject.quote(selected)+");window.studioDiagnostic&&studioDiagnostic("+diagnostic+");window.studioRegions&&studioRegions("+regionModel+");window.studioSSS&&studioSSS("+(sssInstance!=null)+");window.studioHair&&studioHair("+(hairInstance!=null)+");window.studioCloth&&studioCloth("+(clothInstance!=null)+");window.studioShell&&studioShell("+(shellInstance!=null)+")")
   intro?.modelReady()
  }else if(android.os.SystemClock.elapsedRealtime()-loadStart>60000L){
   loading=false
   viewer.destroyModel();clearExplicit();loadBuffer=null;loadedModelFile=null
   if(candidateMode!=0||selected=="imported"){returnToBuiltIn();return}
   if(fallbackRegion("纹理加载超时"))return
   status.text="纹理加载超时，请切换轻量模型"
   js("window.studioFailure&&studioFailure("+JSONObject.quote(status.text.toString())+")")
  }
 }
 private var builtInReady=false
 private var standaloneBar:LinearLayout?=null
 private var localDoc:JSONObject?=null
 private var localJsonSize=0
 private data class ModelLayer(val id:Int,val label:String,val definition:JSONObject,val bindings:List<SkinBinding>)
 private val localLayers=mutableListOf<ModelLayer>()
 private val layerEffects=linkedMapOf<Int,String>()
 private val hiddenLayers=mutableSetOf<Int>()
 private val hiddenNodes=mutableSetOf<Int>()
 private var soloNode=-1
 private var nodeTree:ModelHierarchy.Tree?=null
 private val nodeEntities=mutableMapOf<Int,MutableList<Int>>()
 private var fissureMaterial:Material?=null
 private val fissurePulses=mutableListOf<MaterialInstance>()
 private val fissureBindings=mutableMapOf<Int,Pair<MaterialInstance,MaterialInstance>>()
 private fun disposeFissurePulses(){
  val rm=viewer.engine.renderableManager
  for((entity,pair) in fissureBindings){
   val ri=rm.getInstance(entity)
   if(ri!=0&&rm.getPrimitiveCount(ri)==1&&rm.getMaterialInstanceAt(ri,0)==pair.second)rm.setMaterialInstanceAt(ri,0,pair.first)
  }
  fissureBindings.clear()
  for(mi in fissurePulses)viewer.engine.destroyMaterialInstance(mi)
  fissurePulses.clear()
  fissureMaterial?.let{viewer.engine.destroyMaterial(it)};fissureMaterial=null
 }
 private fun prepareFissurePulses(){
  if(!isSingularityScene())return
  val tree=nodeTree?:return
  val rm=viewer.engine.renderableManager
  val groups=Array(12){mutableListOf<Int>()}
  for((id,entities) in nodeEntities){
   val name=tree.nodes[id].name
   if(!name.startsWith("fissure_"))continue
   val parts=name.split('_');if(parts.size!=3)continue
   val g=parts[1].toIntOrNull()?:continue
   if(g !in groups.indices)continue
   groups[g].addAll(entities)
  }
  if(groups.any{it.size!=4}||groups.any{group->group.any{entity->val ri=rm.getInstance(entity);ri==0||rm.getPrimitiveCount(ri)!=1}}){
   modelAudit+="\n裂隙映射不完整，保留原始发光材质";return
  }
  runCatching{
   val mat=localShader(R.raw.singularity_fissure);fissureMaterial=mat
   for(g in groups.indices){
    val pulse=mat.createInstance("Singularity_fissure_"+g);fissurePulses.add(pulse)
    pulse.setParameter("color",.13f,.62f,1f)
    pulse.setParameter("intensity",2.5f)
    for(e in groups[g]){
     val ri=rm.getInstance(e)
     fissureBindings[e]=rm.getMaterialInstanceAt(ri,0) to pulse
    }
   }
   localLayers.forEach{refreshLayerVisibility(it)}
   updateFissurePulses()
   modelAudit+="\n裂隙动态：12 组 / 48 段，独立慢脉冲"
  }.onFailure{disposeFissurePulses();modelAudit+="\n裂隙动态不可用，保留原始材质："+it.message}
 }
 private fun updateFissurePulses(){
  for(i in fissurePulses.indices){
   val period=3.0+(i%7)*4.0/6.0
   val phase=sceneMotionTime*6.283185307/period+i*2.39996323
   val intensity=(2.5+kotlin.math.sin(phase)).toFloat()
   fissurePulses[i].setParameter("intensity",intensity)
  }
 }
 private var spaceMist:SingularityMist?=null
 private fun disposeSpaceMist(){spaceMist?.destroy();spaceMist=null}
 private fun prepareSpaceMist(){
  if(!isSingularityScene())return
  val mist=SingularityMist(viewer.engine,viewer.scene)
  runCatching{mist.build(this);spaceMist=mist;syncSpaceMist();modelAudit+="\n局部雾：5 个独立低透明度代理"}
   .onFailure{mist.destroy();spaceMist=null;modelAudit+="\n局部雾不可用，保留距离雾："+it.message}
 }
 private fun syncSpaceMist(){val root=viewer.asset?.root?:return;spaceMist?.update(root,viewer.camera,sceneMotionTime.toFloat(),cinematic&&qualityLevel>=2&&!diagnostic&&intro==null&&!spaceSafeLook)}
 private var spaceParticles:SingularityParticles?=null
 private fun disposeSceneParticles(){spaceParticles?.destroy();spaceParticles=null}
 private fun prepareSceneParticles(){
  if(!isSingularityScene())return
  val root=viewer.asset?.root?:return
  val particles=SingularityParticles(viewer.engine,viewer.scene)
  runCatching{particles.build(this,root);spaceParticles=particles;modelAudit+="\nGPU 粒子：300 / 1200 / 800"}
   .onFailure{particles.destroy();modelAudit+="\n粒子初始化失败，保留原场景："+it.message}
 }
 private fun syncSceneParticles(){val root=viewer.asset?.root?:return;spaceParticles?.update(root,sceneMotionTime.toFloat(),cinematic&&qualityLevel>=2)}
 private var spaceLens:SingularityLens?=null
 private var spaceLensFailed=false
 private var spaceLensEnabled=false
 private var spaceSafeLook=false
 private fun disposeSpaceLens(){spaceLens?.destroy();spaceLens=null}
 private fun syncSpaceLens(){val root=viewer.asset?.root?:return;spaceLens?.update(root,viewer.camera,(ibl.intensity*exp/30720f).coerceIn(0f,1f))}
 private var studioBlackSky:Skybox?=null
 private var singularitySky:Skybox?=null
 private var singularitySkyFailed=false
 private fun updateSceneSky(){
  val black=studioBlackSky?:return
  if(!isSingularityScene()||spaceSafeLook){
   spaceLens?.show(false)
   viewer.scene.skybox=black
   return
  }
  if(singularitySky==null&&!singularitySkyFailed){
   runCatching{
    val id=resources.getIdentifier("singularity_sky","raw",packageName)
    require(id!=0){"星空资源不存在"}
    val bytes=resources.openRawResource(id).use{it.readBytes()}
    val data=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
    data.put(bytes);data.flip()
    singularitySky=com.google.android.filament.utils.KTX1Loader.createSkybox(viewer.engine,data)
   }.onFailure{singularitySkyFailed=true;modelAudit+="\n星空载入失败，保留黑色背景："+it.message}
  }
  val sky=singularitySky
  if(sky!=null&&spaceLensEnabled&&!spaceSafeLook&&cinematic&&qualityLevel>=2&&!diagnostic&&intro==null&&!spaceLensFailed){
   if(spaceLens==null){
    val lens=SingularityLens(viewer.engine,viewer.scene)
    runCatching{lens.build(this,requireNotNull(sky.texture));spaceLens=lens;modelAudit+="\n引力透镜：仅背景光线偏移"}
     .onFailure{lens.destroy();spaceLensFailed=true;modelAudit+="\n透镜不可用，保留普通星空："+it.message}
   }
   if(spaceLens!=null){syncSpaceLens();spaceLens?.show(true);viewer.scene.skybox=null;return}
  }
  spaceLens?.show(false)
  viewer.scene.skybox=sky?:black
 }
 private val singularityHash="9e3be78ef219566f75d5f3d3696ba9c28bb8476ec8cf4dce49ab5b0b36818633"
 private data class SceneMotionNode(val entity:Int,val base:FloatArray,val disk:Boolean,val phase:Float,val speed:Float)
 private val sceneMotionNodes=mutableListOf<SceneMotionNode>()
 private val sceneMotionScratch=FloatArray(16)
 private val sceneMotionRotation=FloatArray(16)
 private var sceneMotionEnabled=true
 private var sceneMotionTime=0.0
 private var sceneMotionLast=0L
 private fun isSingularityScene()=selected=="imported"&&loadedModelFile?.name==singularityHash+".glb"
 private fun prepareSceneMotion(){
  sceneMotionNodes.clear();sceneMotionTime=0.0;sceneMotionLast=0L
  if(!isSingularityScene())return
  sceneMotionEnabled=projectPrefs.getBoolean("scene-motion-"+singularityHash,true)
  spaceLensEnabled=projectPrefs.getBoolean("space-lens-exposure-fixed-"+singularityHash,false)
  spaceSafeLook=projectPrefs.getBoolean("space-safe-look-"+singularityHash,false)
  val tree=nodeTree?:return
  val tm=viewer.engine.transformManager
  for((id,entities) in nodeEntities){
   val name=tree.nodes[id].name
   val disk=name.startsWith("disk_band_")
   if(!disk&&!name.startsWith("rock_"))continue
   val index=name.substringAfterLast('_').toIntOrNull()?:continue
   val phase=(index*2.39996323%6.2831853).toFloat()
   val speed=if(disk) 24f-index.coerceIn(0,61)*.29f else .38f+(index%13)*.035f
   for(entity in entities){
    if(sceneMotionNodes.size>=512)break
    val ti=tm.getInstance(entity);if(ti==0)continue
    sceneMotionNodes.add(SceneMotionNode(entity,tm.getTransform(ti,FloatArray(16)),disk,phase,speed))
   }
  }
  val diskCount=sceneMotionNodes.count{it.disk}
  modelAudit+="\n场景动态节点：吸积盘 "+diskCount+"/62 · 碎岩 "+(sceneMotionNodes.size-diskCount)+"/450"
  if(diskCount!=62||sceneMotionNodes.size!=512){sceneMotionNodes.clear();modelAudit+="\n节点映射不完整，使用静态场景避免错误动画。"}
 }
 private fun updateSceneMotion(t:Long){
  if(!sceneMotionEnabled||!isSingularityScene()||loading||exportBusy||candidateImporting||intro!=null||sceneMotionNodes.isEmpty()){sceneMotionLast=0L;return}
  val last=sceneMotionLast
  if(last!=0L&&t-last<33_333_333L)return
  sceneMotionLast=t
  if(last==0L)return
  sceneMotionTime+=((t-last)/1_000_000_000.0).coerceIn(0.0,0.10)
  val tm=viewer.engine.transformManager
  for(node in sceneMotionNodes){
   val ti=tm.getInstance(node.entity);if(ti==0)continue
   if(node.disk){
    android.opengl.Matrix.setRotateM(sceneMotionRotation,0,((sceneMotionTime*node.speed)%360.0).toFloat(),-.13613183f,.96862834f,.20791169f)
    android.opengl.Matrix.multiplyMM(sceneMotionScratch,0,sceneMotionRotation,0,node.base,0)
   }else{
    node.base.copyInto(sceneMotionScratch)
    val a=sceneMotionTime*node.speed
    sceneMotionScratch[12]+=((kotlin.math.sin(a+node.phase)-kotlin.math.sin(node.phase.toDouble()))*.32).toFloat()
    sceneMotionScratch[13]+=((kotlin.math.sin(a*.73+node.phase)-kotlin.math.sin(node.phase.toDouble()))*.42).toFloat()
    sceneMotionScratch[14]+=((kotlin.math.cos(a*.82+node.phase)-kotlin.math.cos(node.phase.toDouble()))*.32).toFloat()
   }
   tm.setTransform(ti,sceneMotionScratch)
  }
  syncSceneParticles()
  updateFissurePulses()
  syncSpaceMist()
 }
 private fun toggleSceneMotion(){
  if(loading||exportBusy||candidateImporting||!isSingularityScene()||sceneMotionNodes.isEmpty()){
   Toast.makeText(this,"请先加载引力奇点场景",Toast.LENGTH_SHORT).show();return
  }
  sceneMotionEnabled=!sceneMotionEnabled;sceneMotionLast=0L
  projectPrefs.edit().putBoolean("scene-motion-"+singularityHash,sceneMotionEnabled).apply()
  status.text=if(sceneMotionEnabled)"场景动态已继续" else "场景动态已暂停"
 }
 private val layerStrengths=mutableMapOf<Int,Float>()
 private var hiddenShader:Material?=null
 private var hiddenInstance:MaterialInstance?=null
 private val activeLayerShaders=mutableMapOf<Int,MaterialInstance>()
 private val activeLayerEffects=mutableMapOf<Int,String>()
 private val layerTextures=mutableMapOf<String,Texture>()
 private var layerTexturePixels=0L
 private val projectPrefs by lazy{getSharedPreferences("studio_model_projects",0)}
 private var loadedModelFile:File?=null
 private var importedFile:File?=null
 private var pendingProject:ProjectArchive.Snapshot?=null
 private var pendingModelExport:File?=null
 private var modelPickerOpen=false
 private var candidateMode=0
 private var candidateImporting=false
 private val candidateSpecs=mapOf(
  3 to (93047160L to "397f12af674a7e48c0b568aa1975fae6adc24e9a92f420d2a7083b9ce05295fb"),
  4 to (110485464L to "e287533d912d8f46bd0af4df795f71e73d19ddea3ea632cf644a582859f4e5e2")
 )
 private fun candidateFile(id:Int)=File(filesDir,"studio-candidates/candidate-"+id+".glb")
 private fun candidateSpec(id:Int):Pair<Long,String>?=candidateSpecs[id]?:runCatching{SignedAssets.read(this,id).let{it.size to it.hash}}.getOrNull()
 private var sourceBaseline=false
 private var lensZoom=true
 private var lastLensW=-1
 private var lastLensH=-1
 private var baseTransform:FloatArray?=null
 private var yaw=0f
 private var pitch=0f
 private var zoom=1f
 private var panX=0f
 private var panY=0f
 private var spinning=false
 private var exp=1.04f
 private var keyPower=1f
 private var ambientPower=1f
 private var reflectPower=.85f
 private var envTexture:Texture?=null
 private var envSH:FloatArray?=null
 private var lastAmbient=-1f
 private var lastReflect=-1f
 private var rough=1.13f
 private var normal=0.38f
 private var flat=false
 private var cinematic=true
 private var refineAtlas=true
 private var regionModel=false
 private var skinSoftness=.55f
 private var poreStrength=.35f
 private val skinMaterials=mutableListOf<MaterialInstance>()
 private var qualityLevel=2.0
 private var detailAA=false
 private var cinematicGrading:ColorGrading?=null
 private var neutralGrading:ColorGrading?=null
 private var mainLamp=0
 private var fillLamp=0
 private var rimLamp=0
 private var pausedResources=false
 private val prefs by lazy { getSharedPreferences("studio_ui",0) }
 private fun js(code:String){if(builtInReady&&::web.isInitialized&&!isDestroyed&&web.visibility==android.view.View.VISIBLE)web.evaluateJavascript(code,null)}
 override fun onCreate(savedInstanceState: Bundle?) {
  super.onCreate(savedInstanceState)
  window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_FULLSCREEN)
  val frame=FrameLayout(this)
  frame.setBackgroundColor(Color.rgb(16,20,27))
  surface=SurfaceView(this)
  frame.addView(surface,FrameLayout.LayoutParams(-1,-1))
  web=android.webkit.WebView(this)
  web.setBackgroundColor(Color.TRANSPARENT)
  web.settings.javaScriptEnabled=true
  web.settings.domStorageEnabled=true
  web.settings.allowFileAccess=false
  web.settings.allowContentAccess=false
  web.settings.allowFileAccessFromFileURLs=false
  web.settings.allowUniversalAccessFromFileURLs=false
  web.addJavascriptInterface(Controls(),"Studio")
  frame.addView(web,FrameLayout.LayoutParams(-1,-1))
  setContentView(frame)
  appUpdates=AppUpdates(this)
  status=TextView(this)
  status.addTextChangedListener(object:android.text.TextWatcher{
   override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
   override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){js("window.studioStatus&&studioStatus("+JSONObject.quote(s.toString())+")")}
   override fun afterTextChanged(s:android.text.Editable?){}
  })
  viewer=ModelViewer(surface)
  val engine=viewer.engine
  ibl=IndirectLight.Builder().irradiance(1,floatArrayOf(0.65f,0.68f,0.72f)).intensity(18000f).build(engine)
  viewer.scene.indirectLight=ibl
  try{
   val bytes=assets.open("studio_ibl.ktx").use{it.readBytes()}
   val b=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());b.put(bytes);b.flip()
   val env=com.google.android.filament.utils.KTX1Loader.createIndirectLight(engine,b)
   env.intensity=22000f
   val previous=ibl
   viewer.scene.indirectLight=env
   ibl=env
   engine.destroyIndirectLight(previous)
  }catch(e:Exception){status.text="HDR 环境载入失败，使用基础环境光"}
  studioBlackSky=Skybox.Builder().color(0f,0f,0f,1f).build(engine)
  viewer.scene.skybox=studioBlackSky
  viewer.view.ambientOcclusion=com.google.android.filament.View.AmbientOcclusion.NONE
  viewer.view.antiAliasing=com.google.android.filament.View.AntiAliasing.FXAA
  viewer.view.renderQuality=viewer.view.renderQuality.apply { hdrColorBuffer=com.google.android.filament.View.QualityLevel.HIGH }
  viewer.view.dynamicResolutionOptions=viewer.view.dynamicResolutionOptions.apply { enabled=false }
  viewer.view.multiSampleAntiAliasingOptions=viewer.view.multiSampleAntiAliasingOptions.apply { enabled=true; sampleCount=4 }
  val lm=engine.lightManager
  lm.setIntensity(lm.getInstance(viewer.light),0f)
  lm.setShadowCaster(lm.getInstance(viewer.light),false)
  mainLamp=addStudioLight(.58f,-.58f,-.58f,46000f,1f,.96f,.92f,true)
  fillLamp=addStudioSpot(3.0f,1.2f,4.0f,.97f,.98f,1f)
  rimLamp=addStudioSpot(2.3f,2.8f,-3.6f,.90f,.96f,1f)
  cinematicGrading=ColorGrading.Builder().quality(ColorGrading.QualityLevel.ULTRA).toneMapping(ColorGrading.ToneMapping.ACES).saturation(.94f).contrast(1.025f).build(engine)
  neutralGrading=ColorGrading.Builder().quality(ColorGrading.QualityLevel.HIGH).toneMapping(ColorGrading.ToneMapping.LINEAR).saturation(1f).contrast(1f).build(engine)
  applyStudioLook()
  web.webViewClient=object:android.webkit.WebViewClient(){
   override fun shouldOverrideUrlLoading(view:android.webkit.WebView,request:android.webkit.WebResourceRequest)=true
   override fun shouldInterceptRequest(view:android.webkit.WebView,request:android.webkit.WebResourceRequest):android.webkit.WebResourceResponse{
    val u=request.url
    val name=u.path?.removePrefix("/studio/")?:""
    if(u.scheme!="https"||u.host!="appassets.androidplatform.net"||name !in listOf("viewer.html","reference.png"))return android.webkit.WebResourceResponse("text/plain","UTF-8",403,"Forbidden",emptyMap(),java.io.ByteArrayInputStream(ByteArray(0)))
    return try{
     if(name=="reference.png")android.webkit.WebResourceResponse("image/png",null,StudioAssets.file(this@MainActivity,name).inputStream())
     else {
      val original=StudioAssets.file(this@MainActivity,"viewer.html").readText()
      val ui=original.substringBefore("<script").replace("V2.3","V8.6").replace("前台每30秒检查资源；回退后暂停，手动同步可恢复。不更新 APP 程序。","自动检测版本，确认后才下载更新。").replace("检查并同步","检查更新")
      val script=assets.open("studio-controls.js").bufferedReader().use{it.readText()}
      val html=ui+"<style>html,body,canvas{background:transparent!important}body.compare canvas{margin-left:43%;width:57%}</style><script>"+script+"</script></body></html>"
      android.webkit.WebResourceResponse("text/html","UTF-8",java.io.ByteArrayInputStream(html.toByteArray(Charsets.UTF_8)))
     }
    }catch(e:Exception){android.webkit.WebResourceResponse("text/plain","UTF-8",500,"Error",emptyMap(),java.io.ByteArrayInputStream("资源读取失败".toByteArray()))}
   }
   override fun onPageFinished(view:android.webkit.WebView,url:String){if(initialized)js("window.studioReady&&studioReady()")}
  }
  prepareStartupAssets()
 }
 private fun prepareStartupAssets(){
  Thread{
   try{
    val warm=listOf("mobile.glb","full.glb","native_full.glb").all{runCatching{StudioAssets.file(this,it)}.isSuccess}
    StudioAssets.prepare(this)
    val shards=if(introPrefs.getBoolean("enabled",true))SignedAssets.introShards(this,"starling") else null
    runOnUiThread{
    if(!isDestroyed){
     candidateImporting=false
     builtInReady=true
     hideStandaloneControls()
     initialized=true
     pausedResources=prefs.getBoolean("paused",false)
     cinematic=prefs.getBoolean("cinematic",true)
     lightProfile=prefs.getInt("lightProfile",4).coerceIn(0,5)
     refineAtlas=prefs.getBoolean("refineAtlas",true)
     skinSoftness=prefs.getFloat("skinSoftness",.55f)
     poreStrength=prefs.getFloat("poreStrength",.35f).coerceIn(0f,1f)
     applyStudioLook()
     if(!prefs.getBoolean("baseline36",false)){prefs.edit().remove("params").putBoolean("baseline36",true).putBoolean("paused",true).putString("model","full").apply();pausedResources=true}
     if(!prefs.getBoolean("cinematic39",false)){prefs.edit().putString("model","full").putBoolean("cinematic39",true).apply()}
     selected=prefs.getString("model","full")?:"full"
     if(selected!="mobile")selected="full"
     web.loadUrl("https://appassets.androidplatform.net/studio/viewer.html")
     lighting(1.04f,1f,1f)
     if(!resumeLocalProject(startup=true)){
      loadMode(selected)
      startStartupIntro(shards,warm)
     }
     if(active){appUpdates.start();if(!pausedResources)sync()}
    }
   }}catch(e:Exception){runOnUiThread{if(!isDestroyed&&!isFinishing){candidateImporting=false;enterStandaloneMode(e.message?:"原始资源不可用")}}}
  }.start()
 }
 private val introPrefs by lazy { getSharedPreferences("intro",0) }
 private var introDecided=false
 private var startupPaused=false
 private fun startStartupIntro(shards:File?,warm:Boolean){
  if(introDecided)return
  introDecided=true
  if(!active||startupPaused||(!loading&&viewer.asset==null))return
  val manager=getSystemService(ACTIVITY_SERVICE) as android.app.ActivityManager
  val memory=android.app.ActivityManager.MemoryInfo().also{manager.getMemoryInfo(it)}
  val scale=android.provider.Settings.Global.getFloat(contentResolver,android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,1f)
  val facts=com.starling.intro.DeviceFacts(introPrefs.getBoolean("enabled",true),shards!=null,shards!=null,memory.totalMem,memory.availMem,manager.isLowRamDevice,warm,scale,stageOnly=shards==null)
  if(!com.starling.intro.IntroGate.shouldPlay(facts))return
  val controls=if(builtInReady)web else standaloneBar
  val visibility=controls?.visibility
  val animation=ShatterIntro(this,viewer,shards,{},{
   intro=null
   if(visibility!=null)controls?.visibility=visibility
   applyStudioLook()
   applyTransform()
   applyLensProjection()
  },::poseMatrix)
  intro=animation
  controls?.visibility=android.view.View.INVISIBLE
  animation.start()
  if(!loading&&viewer.asset!=null)animation.modelReady()
 }
 private fun toggleIntro(){
  val enabled=!introPrefs.getBoolean("enabled",true)
  introPrefs.edit().putBoolean("enabled",enabled).apply()
  js("window.studioIntro&&studioIntro("+enabled+")")
  status.text=if(enabled)"开场动画：开启（下次启动生效）" else "开场动画：关闭"
 }
 override fun dispatchTouchEvent(event:MotionEvent):Boolean{
  val animation=intro?:return super.dispatchTouchEvent(event)
  if(event.actionMasked==MotionEvent.ACTION_UP)animation.abort()
  return true
 }
 private fun enterStandaloneMode(reason:String){
  builtInReady=false;initialized=true;pausedResources=true;regionModel=false;diagnostic=false
  web.visibility=android.view.View.GONE
  if(standaloneBar==null){
   val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setBackgroundColor(Color.rgb(25,32,43));setPadding(8,8,8,8)}
   fun row():LinearLayout=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;panel.addView(this,LinearLayout.LayoutParams(-1,-2))}
   fun action(target:LinearLayout,label:String,primary:Boolean=false,fn:()->Unit){
    target.addView(Button(this).apply{
     text=label;isAllCaps=false;textSize=12f;minWidth=0;minimumWidth=0;minHeight=0;minimumHeight=0;setPadding(4,9,4,9)
     setTextColor(Color.WHITE)
     if(primary)backgroundTintList=android.content.res.ColorStateList.valueOf(Color.rgb(45,104,191))
     setOnClickListener{if(!loading&&!candidateImporting&&!exportBusy&&!modelPickerOpen&&!eyePreparing)fn()
     else Toast.makeText(this@MainActivity,"请先完成当前操作",Toast.LENGTH_SHORT).show()}
    },LinearLayout.LayoutParams(0,-2,1f).apply{setMargins(2,2,2,2)})
   }
   val files=row()
   action(files,"导入模型/工程",true){Controls().send("modelImport","{}")}
   action(files,"导出模型",true){beginModelExport()}
   action(files,"模型库"){showModelLibrary()}
   action(files,"设置"){showStandaloneSettings()}
   val tools=row()
   action(tools,"几何层"){showGeometryLayers()}
   action(tools,"材质层"){showLocalLayers()}
   action(tools,"最高画质"){if(viewer.asset!=null)maximumPreset() else status.text="请先导入模型"}
   action(tools,"渲染图片"){chooseExport()}
   action(tools,"场景动态"){toggleSceneMotion()}
   val cameraTools=row()
   action(cameraTools,"－ 缩小"){changeStandaloneZoom(1f/1.2f,true)}
   action(cameraTools,"复位视角"){if(viewer.asset!=null){yaw=0f;pitch=0f;zoom=1f;panX=0f;panY=0f;spinning=false;applyTransform();saveLocalProject();status.text="视角已复位 · 100%"}}
   action(cameraTools,"＋ 放大"){changeStandaloneZoom(1.2f,true)}
   action(cameraTools,"画面修复"){showSpaceLookRecovery()}
   status.setTextColor(Color.WHITE);status.setPadding(8,6,8,8);status.maxLines=3
   panel.addView(status,LinearLayout.LayoutParams(-1,-2))
   (surface.parent as FrameLayout).addView(panel,FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM))
   standaloneBar=panel
   // A fresh baseline whenever fingers enter or leave prevents the rotation jump.
   var lastX=0f;var lastY=0f
   var span=0f
   var fingerA=-1;var fingerB=-1
   var pointer=-1
   fun distance(event:MotionEvent,a:Int,b:Int):Float{
    val dx=event.getX(a)-event.getX(b);val dy=event.getY(a)-event.getY(b)
    return kotlin.math.sqrt(dx*dx+dy*dy)
   }
   fun resetGesture(event:MotionEvent,skip:Int=-1){
    val remaining=(0 until event.pointerCount).filter{it!=skip}
    span=0f;fingerA=-1;fingerB=-1;pointer=-1
    if(remaining.size>=2){
     val i=remaining[0];val j=remaining[1]
     fingerA=event.getPointerId(i);fingerB=event.getPointerId(j);span=distance(event,i,j)
    }else if(remaining.size==1){
     val i=remaining[0];pointer=event.getPointerId(i);lastX=event.getX(i);lastY=event.getY(i)
    }
   }
   surface.setOnTouchListener{_,event->
    val ready=!loading&&!candidateImporting&&!exportBusy&&!modelPickerOpen&&!eyePreparing&&viewer.asset!=null
    when(event.actionMasked){
     MotionEvent.ACTION_DOWN,MotionEvent.ACTION_POINTER_DOWN->resetGesture(event)
     MotionEvent.ACTION_POINTER_UP->resetGesture(event,event.actionIndex)
     MotionEvent.ACTION_MOVE->{
      if(ready&&event.pointerCount>=2){
       val i=event.findPointerIndex(fingerA);val j=event.findPointerIndex(fingerB)
       if(i<0||j<0||i==j)resetGesture(event)
       else{
        val next=distance(event,i,j)
        if(span>=8f&&next>=8f)changeStandaloneZoom((next/span).coerceIn(.7f,1.43f),false)
        span=next
       }
      }else if(ready&&event.pointerCount==1){
       val i=event.findPointerIndex(pointer)
       if(i<0)resetGesture(event)
       else{
        val x=event.getX(i);val y=event.getY(i)
        yaw=(yaw+(x-lastX)*.35f)%360f;pitch=(pitch+(y-lastY)*.25f).coerceIn(-85f,85f)
        lastX=x;lastY=y;spinning=false;applyTransform()
       }
      }else resetGesture(event)
     }
     MotionEvent.ACTION_UP,MotionEvent.ACTION_CANCEL->{span=0f;fingerA=-1;fingerB=-1;pointer=-1;if(ready)saveLocalProject()}
    }
    true
   }
  }
  if(viewer.asset==null){selected="full";importedFile=null;candidateMode=0}
  lighting(1.04f,1f,1f)
  status.text="本地模型模式 · 可直接导入 GLB，无需恢复原角色"
  if(viewer.asset==null)resumeLocalProject(startup=true)
  if(active)appUpdates.start()
 }
 private fun showSpaceLookRecovery(){
  if(!isSingularityScene()){status.text="请先加载引力奇点";return}
  android.app.AlertDialog.Builder(this).setTitle("空间渲染模式")
   .setItems(arrayOf("正常星空（推荐）","引力透镜（修正版，实验）","安全画面（黑色背景，无雾无辉光）")){_,i->
    if(loading||exportBusy||candidateImporting||!isSingularityScene())return@setItems
    spaceLensEnabled=i==1;spaceSafeLook=i==2
    projectPrefs.edit().putBoolean("space-lens-exposure-fixed-"+singularityHash,spaceLensEnabled).putBoolean("space-safe-look-"+singularityHash,spaceSafeLook).apply()
    if(spaceSafeLook){exp=1f;keyPower=1f;ambientPower=1f;flat=false}
    applyStudioLook();saveLocalProject()
    status.text=if(i==2)"安全画面 · 黑色背景" else if(i==1)"修正版引力透镜" else "正常星空 · 透镜已关闭"
   }.setNegativeButton("取消",null).show()
 }
 private fun changeStandaloneZoom(factor:Float,commit:Boolean){
  if(loading||candidateImporting||exportBusy||modelPickerOpen||eyePreparing||viewer.asset==null||!factor.isFinite()||factor<=0f)return
  zoom=(zoom*factor).coerceIn(.3f,2.5f)
  spinning=false;applyTransform()
  if(commit){saveLocalProject();status.text="镜头缩放："+(zoom*100f).toInt()+"%"}
 }
 private fun showStandaloneSettings(){
  val categories=arrayOf("模型与工程","画质与灯光","几何与材质","视角与构图","输出与备份","系统与更新")
  android.app.AlertDialog.Builder(this).setTitle("设置").setItems(categories){_,i->
   if(loading||candidateImporting||exportBusy||modelPickerOpen||eyePreparing)return@setItems
   when(i){
    0->standaloneMenu("模型与工程",arrayOf("导入模型 GLB","模型库","导入完整工程 ZIP","保存当前工程","恢复原角色")){n->when(n){0->Controls().send("modelImport","{}");1->showModelLibrary();2->beginProjectImport();3->{saveLocalProject();status.text="当前模型工程已保存"};4->showAssetRecovery("原角色素材尚未恢复")}}
    1->showLocalRenderSettings()
    2->standaloneMenu("几何与材质",arrayOf("几何部件树","材质层与效果")){n->if(n==0)showGeometryLayers()else showLocalLayers()}
    3->standaloneMenu("视角与构图",arrayOf("正面","侧面","背面","放大","缩小","自动旋转 / 停止","复位")){n->
     when(n){0,1,2->{yaw=n*90f;pitch=0f;spinning=false};3->zoom=(zoom*1.15f).coerceAtMost(2.5f);4->zoom=(zoom/1.15f).coerceAtLeast(.3f);5->spinning=!spinning;6->{yaw=0f;pitch=0f;zoom=1f;panX=0f;panY=0f;spinning=false}}
     applyTransform();saveLocalProject()
    }
    4->standaloneMenu("输出与备份",arrayOf("导出模型 GLB","导出完整工程 ZIP","渲染图片")){n->when(n){0->beginModelExport();1->beginProjectExport();2->chooseExport()}}
    5->standaloneMenu("系统与更新",arrayOf("检查更新","恢复原角色素材","开场动画："+if(introPrefs.getBoolean("enabled",true))"开" else "关")){n->
     when(n){0->appUpdates.check(true);1->showAssetRecovery("原角色素材尚未恢复");2->toggleIntro()}
    }
   }
  }.setNegativeButton("关闭",null).show()
 }
 private fun standaloneMenu(title:String,items:Array<String>,fn:(Int)->Unit){
  android.app.AlertDialog.Builder(this).setTitle(title).setItems(items){_,i->if(!loading&&!candidateImporting&&!exportBusy&&!modelPickerOpen&&!eyePreparing)fn(i)}.setNegativeButton("关闭",null).show()
 }
 private fun hideStandaloneControls(){
  standaloneBar?.let{panel->panel.removeView(status);(panel.parent as? android.view.ViewGroup)?.removeView(panel)}
  standaloneBar=null
  surface.setOnTouchListener(null)
  web.visibility=android.view.View.VISIBLE
 }
 private fun showAssetRecovery(reason:String){
  android.app.AlertDialog.Builder(this).setTitle("恢复原模型素材")
   .setMessage("本地资源尚未准备完成："+reason+"\n请选择从旧版备份转换的 Starling-assets.zip。七项资源全部通过 SHA-256 校验后才会恢复。")
   .setPositiveButton("选择素材备份"){_,_->startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),81)}
   .setNegativeButton("取消",null).show()
 }
 private fun applyTransform(){
  val asset=viewer.asset?:return
  val base=baseTransform?:return
  val m=poseMatrix();val result=FloatArray(16)
  android.opengl.Matrix.multiplyMM(result,0,m,0,base,0)
  val tm=viewer.engine.transformManager
  tm.setTransform(tm.getInstance(asset.root),result)
  syncSceneParticles()
  syncSpaceLens()
  syncSpaceMist()
  positionStudioSpots()
  applyLensProjection()
 }
 // Display pose about the (0,0,-4) pivot; also lands the intro on the same framing.
 private fun poseMatrix():FloatArray{
  val m=FloatArray(16)
  android.opengl.Matrix.setIdentityM(m,0)
  android.opengl.Matrix.translateM(m,0,if(lensZoom)0f else panX,if(lensZoom)0f else panY,-4f)
  android.opengl.Matrix.rotateM(m,0,pitch,1f,0f,0f)
  android.opengl.Matrix.rotateM(m,0,yaw,0f,1f,0f)
  val scale=if(lensZoom)1f else zoom
  android.opengl.Matrix.scaleM(m,0,scale,scale,scale)
  android.opengl.Matrix.translateM(m,0,0f,0f,4f)
  return m
 }
 private fun applyLensProjection(){
  val vp=viewer.view.viewport
  if(vp.width<=0||vp.height<=0)return
  lastLensW=vp.width;lastLensH=vp.height
  val focal=28f*(if(lensZoom)zoom else 1f)
  if(viewer.cameraFocalLength!=focal)viewer.cameraFocalLength=focal
  val aspect=vp.width.toDouble()/vp.height
  // Match pan approximately to the former 28 mm lens at the 4-unit pivot.
  // Pan is now a screen-space optical shift, independent of object and lamps.
  viewer.camera.setShift(if(lensZoom)panX*0.583333333/aspect else 0.0,if(lensZoom)panY*0.583333333 else 0.0)
 }
 private fun setEnvironment(a:Float){
  // The installed IBL has coupled diffuse SH and prefiltered specular reflections.
  // Do not advertise independent reflection strength without a calibrated split.
  ibl.intensity=22000f*a.coerceIn(.25f,2f)
 }
 private fun applyUiParams(j:JSONObject){
  exp=j.optDouble("exposure",1.04).toFloat().coerceIn(.55f,1.7f)
  keyPower=j.optDouble("key",1.0).toFloat().coerceIn(0f,2f)
  ambientPower=j.optDouble("ambient",1.0).toFloat().coerceIn(0f,2f)
  rough=j.optDouble("rough",1.13).toFloat().coerceIn(.65f,1.6f)
  normal=j.optDouble("normal",.38).toFloat().coerceIn(0f,1f)
  reflectPower=j.optDouble("reflect",.85).toFloat().coerceIn(0f,2f)
  flat=j.optBoolean("flat",false)
  skinSoftness=j.optDouble("skin",.55).toFloat().coerceIn(0f,1f)
  applySkinDetail()
  lighting(exp,if(flat)0f else keyPower,if(flat)2f else ambientPower)
 }
 inner class Controls {
  @android.webkit.JavascriptInterface fun send(command:String,data:String){
   if(data.length>4096)return
   runOnUiThread{
    if(!initialized||isDestroyed)return@runOnUiThread
    if((exportBusy||eyePreparing||candidateImporting||modelPickerOpen)&&command!="ready")return@runOnUiThread
    try{
     val j=JSONObject(data)
     when(command){
      "ready"->{js("window.studioIntro&&studioIntro("+introPrefs.getBoolean("enabled",true)+")");if(selected=="imported")syncLocalUi();syncDetailAA();js("window.studioCandidate&&studioCandidate("+candidateMode+")");js("window.studioSourceBaseline&&studioSourceBaseline("+sourceBaseline+");window.studioLensZoom&&studioLensZoom("+lensZoom+")");js("window.studioLightProfile&&studioLightProfile("+lightProfile+")");js("window.studioIris&&studioIris("+(eyeActive&&!loading)+");window.studioIrisStrength&&studioIrisStrength("+irisStrength+")");js("window.studioPores&&studioPores("+poreStrength+")");js("window.studioSkin&&studioSkin("+skinSoftness+")");js("window.studioRefine&&studioRefine("+refineAtlas+")");js("window.studioLook&&studioLook("+cinematic+")");js("studioStatus("+JSONObject.quote(status.text.toString())+");studioModel("+JSONObject.quote(selected)+")");if(loading)js("window.studioProgress&&studioProgress("+lastLoadPercent.coerceAtLeast(0)+")") else if(viewer.asset!=null)js("studioLoaded("+JSONObject.quote(selected)+");window.studioDiagnostic&&studioDiagnostic("+diagnostic+");window.studioRegions&&studioRegions("+regionModel+");window.studioSSS&&studioSSS("+(sssInstance!=null)+");window.studioHair&&studioHair("+(hairInstance!=null)+");window.studioCloth&&studioCloth("+(clothInstance!=null)+");window.studioShell&&studioShell("+(shellInstance!=null)+")")}
      "pose"->{yaw=j.optDouble("yaw",0.0).toFloat();pitch=j.optDouble("pitch",0.0).toFloat().coerceIn(-85f,85f);zoom=j.optDouble("zoom",1.0).toFloat().coerceIn(.3f,2.5f);panX=j.optDouble("x",0.0).toFloat().coerceIn(-1.5f,1.5f);panY=j.optDouble("y",0.0).toFloat().coerceIn(-1.5f,1.5f);spinning=j.optBoolean("spin",false);applyTransform()}
      "model"->{val m=j.optString("mode");if(m=="imported"){showModelLibrary()}else if(m in listOf("full","mobile")&&(m!=selected||viewer.asset==null||candidateMode!=0)){leaveLocalProject();diagnostic=false;selected=m;prefs.edit().putString("model",m).apply();loadMode(m)}}
      "diagnose"->{
       android.app.AlertDialog.Builder(this@MainActivity).setTitle("纹理加载诊断")
        .setMessage("引擎：Filament 1.56.0\n"+modelAudit+"\n加载进度："+lastLoadPercent.coerceAtLeast(0)+"%\n仅色彩图诊断使用当前规格的临时原始模型，绕过光照、金属度与法线，不修改原文件。进入后点击 UV 采样对照可切换 glTF 原材质与自定义采样器。")
        .setNegativeButton("关闭",null).setPositiveButton(if(diagnostic)"恢复原模型" else "仅色彩图诊断"){_,_->
         if(loading||exportBusy)return@setPositiveButton
         if(selected=="imported"||candidateMode!=0){status.text="本地及候选模型已使用原生 glTF；此诊断仅用于内置模型";return@setPositiveButton}
         sourceBaseline=false;js("window.studioSourceBaseline&&studioSourceBaseline(false)");diagnostic=!diagnostic;loadMode(selected)
        }.show()
      }
      "quality"->{qualityLevel=j.optDouble("value",2.0);applyStudioLook();syncDetailAA()}
      "detailAA"->toggleDetailAA()
      "detailEvidence"->exportEvidence(false,aaTest=true)
      "fabricDetail"->chooseFabricDetail()
      "fabricEvidence"->exportEvidence(false,fabricTest=true)
      "shellDetail"->chooseShellDetail()
      "shellEvidence"->exportEvidence(false,shellTest=true)
      "skinMicroDetail"->chooseSkinMicroDetail()
      "skinMicroEvidence"->exportEvidence(false,skinTest=true)
      "skinOpticalDetail"->chooseSkinOpticalDetail()
      "skinOpticalEvidence"->exportEvidence(false,opticalTest=true)
      "hairOpticalDetail"->chooseHairOpticalDetail()
      "hairOpticalEvidence"->exportEvidence(false,hairTest=true)
      "cinematic"->{val changed=cinematic!=j.optBoolean("enabled",true);cinematic=j.optBoolean("enabled",true);prefs.edit().putBoolean("cinematic",cinematic).apply();applyStudioLook();js("window.studioLook&&studioLook("+cinematic+")");if(changed&&refineAtlas&&!diagnostic&&selected!="imported"&&candidateMode==0)loadMode(selected)}
      "refineAtlas"->{val next=j.optBoolean("enabled",true);if(next!=refineAtlas){refineAtlas=next;prefs.edit().putBoolean("refineAtlas",next).apply();if(!diagnostic&&selected!="imported"&&candidateMode==0)loadMode(selected)};js("window.studioRefine&&studioRefine("+refineAtlas+")")}
      "sss"->{
       if(!loading&&regionModel&&!diagnostic){
        status.text=if(j.optBoolean("enabled",false))installSkinShader()else{disableSkinShader();"已恢复皮肤 PBR"}
       }
       js("window.studioSSS&&studioSSS("+(sssInstance!=null)+");window.studioHair&&studioHair("+(hairInstance!=null)+");window.studioCloth&&studioCloth("+(clothInstance!=null)+");window.studioShell&&studioShell("+(shellInstance!=null)+")")
      }
      "hair"->{
       if(!loading&&regionModel&&!diagnostic){
        status.text=if(j.optBoolean("enabled",false))installHairShader()else{disableHairShader();"已恢复头发 PBR"}
       }
       js("window.studioHair&&studioHair("+(hairInstance!=null)+");window.studioCloth&&studioCloth("+(clothInstance!=null)+");window.studioShell&&studioShell("+(shellInstance!=null)+")")
      }
      "cloth"->{
       if(!loading&&regionModel&&!diagnostic){
        status.text=if(j.optBoolean("enabled",false))installClothShader()else{disableClothShader();"已恢复织物微表面 PBR"}
       }
       js("window.studioCloth&&studioCloth("+(clothInstance!=null)+")")
      }
      "shell"->{
       if(!loading&&regionModel&&!diagnostic){
        status.text=if(j.optBoolean("enabled",false))installShellShader()else{disableShellShader();"已恢复外壳双层烤漆 PBR"}
       }
       js("window.studioShell&&studioShell("+(shellInstance!=null)+")")
      }
      "pores"->{poreStrength=j.optDouble("value",.35).toFloat().coerceIn(0f,1f);sssInstance?.setParameter("poreStrength",poreStrength);if(selected=="imported")applySkinDetail() else prefs.edit().putFloat("poreStrength",poreStrength).apply()}
      "export"->chooseExport()
      "exportProof"->packageExportProof()
      "maximum"->maximumPreset()
      "portrait"->portraitPreset()
      "irisTest"->toggleIrisTest()
      "irisStrength"->chooseIrisStrength()
      "irisEvidence"->exportIrisEvidence()
      "materialEvidence"->exportMaterialEvidence()
      "lightEvidence"->exportEvidence(false,true)
      "lightProfile"->chooseLightProfile()
      "materialCompare"->compareMaterials()
      "safeMaterials"->restoreSafeMaterials()
      "sourceBaseline"->toggleSourceBaseline()
      "modelImport"->{if(!loading&&!exportBusy){modelPickerOpen=true;try{startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),7)}catch(e:Exception){modelPickerOpen=false;throw e}}}
      "modelLibrary"->{if(!loading&&!exportBusy)showModelLibrary()}
      "sceneMotion"->toggleSceneMotion()
      "modelLayers"->showLocalLayers()
      "geometryLayers"->showGeometryLayers()
      "projectSettings"->showLocalRenderSettings()
      "projectSave"->{saveLocalProject();status.text="模型工程已保存"}
      "projectExport"->beginProjectExport()
      "projectImport"->beginProjectImport()
      "modelExport"->{if(!loading&&!exportBusy)beginModelExport()}
      "candidateImport"->{if(!loading&&!exportBusy)startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),83)}
      "candidateSelect"->{if(!loading&&!exportBusy)chooseCandidate()}
      "signedAssetImport"->{if(!loading&&!exportBusy)startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),84)}
      "lensZoom"->{if(!loading){lensZoom=!lensZoom;applyTransform();js("window.studioLensZoom&&studioLensZoom("+lensZoom+")");status.text=if(lensZoom)"镜头缩放：固定模型比例与灯光位置" else "旧版缩放：仅供对照"}}
      "uvProbe"->toggleUvProbe()
      "uvAuto"->runUvComparison()
      "renderAudit"->showRenderAudit()
      "introToggle"->toggleIntro()
      "params"->applyUiParams(j)
      "save"->{if(selected=="imported"){saveLocalProject();status.text="当前模型工程已保存"}else{prefs.edit().putString("params",data).putFloat("skinSoftness",skinSoftness).apply();status.text="渲染参数已保存"}}
      "restore"->{if(selected=="imported")syncLocalUi() else js("studioRestore("+JSONObject.quote(prefs.getString("params","")?:"")+")")}
      "compare"->{val p=surface.layoutParams as FrameLayout.LayoutParams;p.leftMargin=if(j.optBoolean("show"))(web.width*.43f).toInt() else 0;surface.layoutParams=p}
      "check"->{pausedResources=false;prefs.edit().putBoolean("paused",false).apply();appUpdates.check(true);sync(manual=true)}
      "rollback"->{android.app.AlertDialog.Builder(this@MainActivity).setTitle("恢复内置资源？").setMessage("仅恢复内置模型和光照，保留原始素材。").setNegativeButton("取消",null).setPositiveButton("恢复"){_,_->for(m in listOf("full","mobile")){File(filesDir,"model-"+m+".glb").delete()};getSharedPreferences("native_resource_updates",0).edit().clear().apply();pausedResources=true;prefs.edit().putBoolean("paused",true).apply();returnToBuiltIn();js("studioDefaults()");status.text="已恢复内置资源，自动资源检测已暂停"}.show()}
     }
    }catch(e:Exception){status.text="操作失败："+e.message}
    if(command!="ready"&&command!="restore"&&!candidateImporting&&!loading&&!exportBusy&&!eyePreparing)saveLocalProject()
   }
  }
 }
 private fun loadMode(mode:String) {
  if(mode=="imported"){
   val file=importedFile
   if(file!=null&&file.isFile&&openImportedNow(file))return
   returnToBuiltIn();return
  }
  candidateMode=0;js("window.studioCandidate&&studioCandidate(0)")
  eyeActive=false
  js("window.studioIris&&studioIris(false)")
  regionModel=!sourceBaseline&&!diagnostic&&mode=="full"&&cinematic&&refineAtlas
  if(regionModel){
   if(loadAsset("native_full.glb"))return
   regionModel=false
  }
  if(!loadAsset(if(mode=="mobile")"mobile.glb" else "full.glb"))maxPresetPending=false
 }
 private fun toggleIrisTest(){
  if(loading||exportBusy||eyePreparing||diagnostic||!regionModel||viewer.asset==null){Toast.makeText(this,"请先加载高精度分区模型",Toast.LENGTH_SHORT).show();return}
  if(eyeActive){irisLastResult="用户关闭试验";loadMode(selected);return}
  eyePreparing=true
  irisLastResult="正在生成缓存"
  status.text="正在生成虹膜试验模型 · 原始资源不变"
  Thread{
   val result=runCatching{IrisPatch.prepare(StudioAssets.file(this,"native_full.glb"),cacheDir)}
   runOnUiThread{
    eyePreparing=false
    if(isDestroyed||isFinishing||loading||!regionModel||diagnostic||selected!="full")return@runOnUiThread
    result.fold(onSuccess={file->
     eyeActive=true
     if(!load(file)){irisLastResult="试验模型加载失败："+status.text;eyeActive=false;loadMode(selected)}
    },onFailure={e->irisLastResult="缓存生成失败："+e.message;status.text=irisLastResult})
   }
  }.start()
 }
 private fun loadAsset(name:String):Boolean {
  return try {
   val dst=StudioAssets.file(this,name)
   load(dst)
  } catch(e:Exception) { status.text="内置模型加载失败："+e.message;false }
 }
 private fun addStudioLight(x:Float,y:Float,z:Float,power:Float,r:Float,g:Float,b:Float,shadow:Boolean):Int {
  val id=EntityManager.get().create()
  val options=LightManager.ShadowOptions().apply{
   mapSize=2048;shadowCascades=1;shadowBulbRadius=.045f;constantBias=.001f;normalBias=.5f
  }
  LightManager.Builder(LightManager.Type.DIRECTIONAL).color(r,g,b).intensity(power).direction(x,y,z).shadowOptions(options).castShadows(shadow).build(viewer.engine,id)
  viewer.scene.addEntity(id)
  return id
 }
 // Filament 1.56 supports a single directional light. Fill/rim use positional spots.
 private fun addStudioSpot(dx:Float,dy:Float,dz:Float,r:Float,g:Float,b:Float):Int{
  val id=EntityManager.get().create()
  val length=kotlin.math.sqrt(dx*dx+dy*dy+dz*dz)
  LightManager.Builder(LightManager.Type.SPOT).position(panX+dx,panY+dy,-4f+dz)
   .direction(-dx/length,-dy/length,-dz/length).color(r,g,b)
   .spotLightCone(.50f,.85f).falloff(12f).intensityCandela(0f).castShadows(false).build(viewer.engine,id)
  viewer.scene.addEntity(id)
  return id
 }
 private fun positionStudioSpots(){
  val lm=viewer.engine.lightManager
  if(fillLamp!=0)lm.setPosition(lm.getInstance(fillLamp),(if(lensZoom)0f else panX)+3.0f,(if(lensZoom)0f else panY)+1.2f,0f)
  if(rimLamp!=0)lm.setPosition(lm.getInstance(rimLamp),(if(lensZoom)0f else panX)+2.3f,(if(lensZoom)0f else panY)+2.8f,-7.6f)
 }
 // Render a second view of the actual scene. Never capture or upscale the WebView.
 private fun enableAdvancedMaterials():String{
  if(!regionModel||diagnostic||loading)return "最高画质：分区模型不可用，保留原材质"
  val results=listOf(installSkinShader(),installHairShader(),installClothShader(),installShellShader())
  val count=listOf(sssInstance,hairInstance,clothInstance,shellInstance).count{it!=null}
  modelAudit+="\n最高画质："+results.joinToString("；")
  return "最高画质 · "+count+"/4 高级材质已启用"
 }
 private fun syncAdvancedUI(){
  js("window.studioSSS&&studioSSS("+(sssInstance!=null)+");window.studioHair&&studioHair("+(hairInstance!=null)+");window.studioCloth&&studioCloth("+(clothInstance!=null)+");window.studioShell&&studioShell("+(shellInstance!=null)+")")
 }
 private fun localState():JSONObject=JSONObject()
  .put("schema",1).put("exposure",exp.toDouble()).put("key",keyPower.toDouble()).put("ambient",ambientPower.toDouble())
  .put("rough",rough.toDouble()).put("normal",normal.toDouble()).put("reflect",reflectPower.toDouble()).put("skin",skinSoftness.toDouble()).put("pores",poreStrength.toDouble())
  .put("flat",flat).put("cinematic",cinematic).put("quality",qualityLevel).put("lightProfile",lightProfile).put("detailAA",detailAA).put("lensZoom",lensZoom)
  .put("yaw",(yaw%360f).toDouble()).put("pitch",pitch.toDouble()).put("zoom",zoom.toDouble()).put("x",panX.toDouble()).put("y",panY.toDouble())
  .put("effects",JSONObject().also{j->for((id,effect) in layerEffects)j.put(id.toString(),effect)})
  .put("hiddenLayers",org.json.JSONArray(hiddenLayers.sorted()))
  .put("hiddenNodes",org.json.JSONArray(hiddenNodes.sorted())).put("soloNode",soloNode)
  .put("layerStrengths",JSONObject().also{j->for((id,value) in layerStrengths)j.put(id.toString(),value.toDouble())})
 private fun saveLocalProject(){
  val f=importedFile?:return
  if(selected!="imported"||loadedModelFile!=f||loading||viewer.asset==null||exportBusy)return
  projectPrefs.edit().putString("project-"+f.name,localState().toString()).putString("lastModel",f.name).apply()
 }
 private fun restoreLocalProject(f:File){
  val saved=projectPrefs.getString("project-"+f.name,null)
  val j=runCatching{JSONObject(saved?:localState().put("effects",JSONObject()).put("hiddenLayers",org.json.JSONArray()).put("hiddenNodes",org.json.JSONArray()).put("soloNode",-1).put("layerStrengths",JSONObject()).toString())}.getOrDefault(JSONObject())
  restoreLook(j)
  soloNode=j.optInt("soloNode",-1).coerceIn(-1,16383)
  hiddenNodes.clear();j.optJSONArray("hiddenNodes")?.let{a->for(i in 0 until a.length()){val id=a.optInt(i,-1);if(id in 0..16383)hiddenNodes.add(id)}}
  hiddenLayers.clear();j.optJSONArray("hiddenLayers")?.let{a->for(i in 0 until a.length()){val id=a.optInt(i,-1);if(id in 0..2047)hiddenLayers.add(id)}}
  layerStrengths.clear();j.optJSONObject("layerStrengths")?.let{o->for(k in o.keys()){val id=k.toIntOrNull()?:continue;val v=o.optDouble(k,.5).toFloat();if(id in 0..2047&&v.isFinite())layerStrengths[id]=v.coerceIn(0f,1f)}}
  layerEffects.clear();j.optJSONObject("effects")?.let{effects->for(key in effects.keys()){val id=key.toIntOrNull()?:continue;val effect=effects.optString(key);if(id>=0&&effect in listOf("skin","hair","cloth","shell","eye","metal"))layerEffects[id]=effect}}
 }
 private fun restoreLook(j:JSONObject){
  fun number(name:String,default:Float,min:Float,max:Float)=j.optDouble(name,default.toDouble()).toFloat().let{if(it.isFinite())it.coerceIn(min,max)else default}
  exp=number("exposure",1.04f,.55f,1.7f);keyPower=number("key",1f,0f,2f);ambientPower=number("ambient",1f,0f,2f)
  rough=number("rough",1.13f,.65f,1.6f);normal=number("normal",.38f,0f,1f);reflectPower=number("reflect",.85f,0f,2f);skinSoftness=number("skin",.55f,0f,1f);poreStrength=number("pores",.35f,0f,1f)
  flat=j.optBoolean("flat",false);cinematic=j.optBoolean("cinematic",true);qualityLevel=j.optDouble("quality",2.0).let{if(it.isFinite())it.coerceIn(0.0,2.0)else 2.0}
  lightProfile=j.optInt("lightProfile",4).coerceIn(0,5);detailAA=j.optBoolean("detailAA",false);lensZoom=j.optBoolean("lensZoom",true)
  yaw=number("yaw",0f,-360f,360f);pitch=number("pitch",0f,-85f,85f);zoom=number("zoom",1f,.3f,2.5f);panX=number("x",0f,-1.5f,1.5f);panY=number("y",0f,-1.5f,1.5f)
 }
 private fun leaveLocalProject(){
  if(selected!="imported")return
  saveLocalProject()
  projectPrefs.edit().remove("lastModel").apply()
  projectPrefs.getString("builtInLook",null)?.let{runCatching{restoreLook(JSONObject(it))}}
  layerEffects.clear();hiddenLayers.clear();hiddenNodes.clear();soloNode=-1;layerStrengths.clear()
 }
 private fun syncLocalUi(){js("window.studioLocalState&&studioLocalState("+localState()+")")}
 private fun resumeLocalProject(startup:Boolean=false):Boolean{
  val name=projectPrefs.getString("lastModel",null)?:return false
  val f=ModelFiles.list(this).firstOrNull{it.name==name}?:return false
  openLibraryModel(f,startup);return true
 }
 // Material identifiers are rewritten only in the transient engine buffer, never the original GLB.
 // A stable material ID is preserved even for duplicate or unnamed source material slots.
 private fun namedLocalBuffer(f:File):ByteBuffer{
  java.io.RandomAccessFile(f,"r").use{r->
   fun read()=Integer.reverseBytes(r.readInt())
   require(read()==0x46546c67&&read()==2&&read().toLong()==f.length())
   val n=read();require(n in 2..4_000_000&&n%4==0&&20L+n+8<=f.length()&&read()==0x4e4f534a)
   val raw=ByteArray(n);r.readFully(raw)
   val original=JSONObject(String(raw,Charsets.UTF_8).trim())
   val doc=JSONObject(original.toString())
   val materials=doc.optJSONArray("materials")?:org.json.JSONArray().also{doc.put("materials",it)}
   val sourceMaterials=original.optJSONArray("materials")?:org.json.JSONArray().also{original.put("materials",it)}
   // Exact legacy scene only: exporter divided a unit RGBA factor by 255.
   // Repair the transient GLB metadata, not the persisted model or its identity.
   if(f.name==singularityHash+".glb"){
    for(i in 0 until materials.length()){
     val mat=materials.getJSONObject(i)
     if(mat.optString("name") !in listOf("platform","rim","rock"))continue
     val pbr=mat.optJSONObject("pbrMetallicRoughness")?:continue
     val factor=pbr.optJSONArray("baseColorFactor")?:continue
     if(pbr.has("baseColorTexture")&&factor.length()==4&&(0..3).all{kotlin.math.abs(factor.optDouble(it)-1.0/255.0)<1e-7}){
      pbr.put("baseColorFactor",org.json.JSONArray(listOf(1.0,1.0,1.0,1.0)))
      sourceMaterials.getJSONObject(i).getJSONObject("pbrMetallicRoughness").put("baseColorFactor",org.json.JSONArray(listOf(1.0,1.0,1.0,1.0)))
     }
    }
   }
   var defaultId=-1
   val meshes=doc.getJSONArray("meshes")
   for(i in 0 until meshes.length()){
    val ps=meshes.getJSONObject(i).getJSONArray("primitives")
    for(k in 0 until ps.length()){
     val p=ps.getJSONObject(k)
     if(!p.has("material")){
      if(defaultId<0){defaultId=materials.length();materials.put(JSONObject());sourceMaterials.put(JSONObject().put("name","默认材质"))}
      p.put("material",defaultId)
     }
    }
   }
   require(materials.length()<=2048){"材质层数量超限"}
   for(i in 0 until materials.length())materials.getJSONObject(i).put("name","Starling_layer_"+i)
   ModelHierarchy.renameNodes(doc)
   val json=doc.toString().toByteArray(Charsets.UTF_8);val padded=(json.size+3)/4*4
   require(padded<=4_000_000)
   val remaining=f.length()-20-n;val total=20L+padded+remaining;require(total<=155_000_000L)
   val b=ByteBuffer.allocateDirect(total.toInt()).order(ByteOrder.LITTLE_ENDIAN)
   b.putInt(0x46546c67).putInt(2).putInt(total.toInt()).putInt(padded).putInt(0x4e4f534a)
   b.put(json);repeat(padded-json.size){b.put(32.toByte())}
   val ch=r.channel;while(b.hasRemaining())if(ch.read(b)<0)error("模型文件不完整")
   b.flip();localDoc=original;localJsonSize=n
   return b
  }
 }
 private fun buildLocalLayers(){
  localLayers.clear()
  val doc=localDoc?:return;val materials=doc.optJSONArray("materials")?:return
  val rm=viewer.engine.renderableManager;val groups=mutableMapOf<Int,MutableList<SkinBinding>>()
  for(entity in viewer.asset?.entities?:IntArray(0)){
   val ri=rm.getInstance(entity);if(ri==0)continue
   for(i in 0 until rm.getPrimitiveCount(ri)){
    val mi=rm.getMaterialInstanceAt(ri,i);val name=mi.name
    if(!name.startsWith("Starling_layer_"))continue
    val id=name.removePrefix("Starling_layer_").toIntOrNull()?:continue
    if(id in 0 until materials.length())groups.getOrPut(id){mutableListOf()}.add(SkinBinding(entity,i,mi))
   }
  }
  for((id,bindings) in groups.toSortedMap()){
   val def=materials.getJSONObject(id);localLayers.add(ModelLayer(id,def.optString("name","").ifBlank{"材质 "+(id+1)},def,bindings))
  }
  modelAudit+="\n独立模型材质层："+localLayers.size+" / "+materials.length()
 }
 private fun buildNodeLayers(){
  nodeEntities.clear()
  val doc=localDoc?:return
  val tree=ModelHierarchy.parse(doc);nodeTree=tree
  val asset=viewer.asset?:return
  val rm=viewer.engine.renderableManager
  for(entity in asset.entities){
   if(rm.getInstance(entity)==0)continue
   val name=asset.getName(entity)?:continue
   if(!name.startsWith("Starling_node_"))continue
   val id=name.removePrefix("Starling_node_").toIntOrNull()?:continue
   if(id in tree.nodes.indices)nodeEntities.getOrPut(id){mutableListOf()}.add(entity)
  }
  modelAudit+="\n几何部件层："+nodeEntities.size+" / "+tree.nodes.size+" 个节点"
 }
 private fun refreshNodeVisibility(){
  val tree=nodeTree?:return
  val rm=viewer.engine.renderableManager
  val visible=tree.visible(hiddenNodes,soloNode)
  for((id,entities) in nodeEntities)for(entity in entities){
   val ri=rm.getInstance(entity);if(ri!=0)rm.setLayerMask(ri,0xff,if(visible[id])0x01 else 0x00)
  }
 }
 private fun showGeometryLayers(){
  if(selected!="imported"||loading||candidateImporting||exportBusy||viewer.asset==null){Toast.makeText(this,"请先加载本地模型工程",Toast.LENGTH_SHORT).show();return}
  val tree=nodeTree?:return
  if(nodeEntities.isEmpty()){status.text="未识别独立几何节点 · 请使用材质层";return}
  val rows=tree.rows(nodeEntities.keys)
  val visible=tree.visible(hiddenNodes,soloNode)
  val labels=arrayOf("显示全部几何部件")+rows.map{row->
   val node=tree.nodes[row.id]
   (if(!visible[row.id])"[隐藏] " else "[显示] ")+ "  ".repeat(row.depth.coerceAtMost(12))+node.name+(if(row.id in nodeEntities)" · 网格" else " · 组")
  }.toTypedArray()
  android.app.AlertDialog.Builder(this).setTitle("几何部件树 · "+nodeEntities.size+" 网格节点").setItems(labels){_,i->
   if(loading||candidateImporting||exportBusy||nodeTree!==tree)return@setItems
   if(i==0){hiddenNodes.clear();soloNode=-1;refreshNodeVisibility();saveLocalProject();status.text="全部几何部件已显示"}
   else showNodeActions(tree,rows[i-1].id)
  }.setNegativeButton("关闭",null).show()
 }
 private fun showNodeActions(tree:ModelHierarchy.Tree,id:Int){
  val current=tree.visible(hiddenNodes,soloNode)[id]
  val actions=arrayOf(if(current)"隐藏本部件及子部件" else "显示本部件（含祖先）","仅显示本部件及子部件","显示全部几何部件","查看本部件材质")
  android.app.AlertDialog.Builder(this).setTitle(tree.nodes[id].name).setItems(actions){_,i->
   if(loading||candidateImporting||exportBusy||nodeTree!==tree)return@setItems
   when(i){
    0->{if(current)hiddenNodes.add(id)else{soloNode=-1;hiddenNodes.remove(id);tree.ancestors(id).forEach{hiddenNodes.remove(it)}}}
    1->{hiddenNodes.clear();soloNode=id}
    2->{hiddenNodes.clear();soloNode=-1}
    3->{val ids=tree.descendants(id);val entities=nodeEntities.filterKeys{it in ids}.values.flatten().toSet();val layers=localLayers.filter{l->l.bindings.any{it.entity in entities}};if(layers.isEmpty()){status.text="本部件无可编辑材质";return@setItems};android.app.AlertDialog.Builder(this).setTitle("部件材质（共享材质修改会影响其他部件）").setItems(layers.map{it.label}.toTypedArray()){_,k->showLayerActions(layers[k])}.setNegativeButton("关闭",null).show();return@setItems}
   }
   refreshNodeVisibility();saveLocalProject();status.text="几何层已更新并保存"
  }.setNegativeButton("关闭",null).show()
 }
 private fun resetLocalLayer(layer:ModelLayer){
  val rm=viewer.engine.renderableManager
  val p=layer.definition.optJSONObject("pbrMetallicRoughness")?:JSONObject()
  val previous=activeLayerEffects.remove(layer.id)
  for(binding in layer.bindings){
   val ri=rm.getInstance(binding.entity);if(ri==0)continue
   rm.setMaterialInstanceAt(ri,binding.primitive,binding.original)
   val mi=binding.original
   if(previous=="eye"||previous=="metal"){
    if(mi.material.hasParameter("metallicFactor"))mi.setParameter("metallicFactor",p.optDouble("metallicFactor",1.0).toFloat())
    if(mi.material.hasParameter("roughnessFactor"))mi.setParameter("roughnessFactor",p.optDouble("roughnessFactor",1.0).toFloat())
   }
  }
  activeLayerShaders.remove(layer.id)?.let{viewer.engine.destroyMaterialInstance(it)}
 }
 private fun layerTexture(layer:ModelLayer,ref:JSONObject?,parameter:String):Texture{
  val srgb=parameter=="baseColorMap"
  val doc=localDoc?:error("模型元数据不可用")
  val p=layer.definition.optJSONObject("pbrMetallicRoughness")?:JSONObject()
  var imageId=-1
  if(ref!=null){
   require(ref.optInt("texCoord",0)==0&&!ref.has("extensions")){"需要 UV0 且无纹理坐标扩展"}
   val t=doc.getJSONArray("textures").getJSONObject(ref.getInt("index"));require(!t.has("extensions")){"纹理扩展暂不支持"}
   val sampler=t.optInt("sampler",-1)
   if(sampler>=0){val sp=doc.getJSONArray("samplers").getJSONObject(sampler);require(sp.optInt("wrapS",10497)==10497&&sp.optInt("wrapT",10497)==10497){"非重复纹理采样器暂不支持"}}
   imageId=t.getInt("source")
  }
  val key=if(imageId>=0)"image-"+imageId+"-"+srgb else "constant-"+layer.id+"-"+parameter
  layerTextures[key]?.let{return it}
  val bmp=if(imageId>=0){
   val im=doc.getJSONArray("images").getJSONObject(imageId)
   val v=doc.getJSONArray("bufferViews").getJSONObject(im.getInt("bufferView"))
   val len=v.getInt("byteLength");require(len in 1..32_000_000)
   val bytes=ByteArray(len)
   java.io.RandomAccessFile(importedFile?:error("无模型"),"r").use{it.seek(28L+localJsonSize+v.optLong("byteOffset",0));it.readFully(bytes)}
   decodedAtlas(Atlas(parameter,bytes,srgb))
  }else android.graphics.Bitmap.createBitmap(1,1,android.graphics.Bitmap.Config.ARGB_8888).apply{
   fun channel(v:Double)=(v.coerceIn(0.0,1.0)*255+.5).toInt()
   fun encode(v:Double):Int{val t=v.coerceIn(0.0,1.0);return channel(if(t<=.0031308)t*12.92 else 1.055*Math.pow(t,1.0/2.4)-.055)}
   val color=when(parameter){
    "baseColorMap"->{val factor=p.optJSONArray("baseColorFactor");Color.argb(channel(factor?.optDouble(3,1.0)?:1.0),encode(factor?.optDouble(0,1.0)?:1.0),encode(factor?.optDouble(1,1.0)?:1.0),encode(factor?.optDouble(2,1.0)?:1.0))}
    "normalMap"->Color.rgb(128,128,255)
    else->Color.rgb(255,channel(p.optDouble("roughnessFactor",1.0)),channel(p.optDouble("metallicFactor",1.0)))
   };eraseColor(color)
  }
  val w=bmp.width;val h=bmp.height;val pixels=w.toLong()*h
  if(w !in 1..4096||h !in 1..4096||layerTexturePixels+pixels>50_331_648L){bmp.recycle();error("高级材质纹理内存预算超限")}
  val levels=32-Integer.numberOfLeadingZeros(maxOf(w,h))
  val tex=Texture.Builder().width(w).height(h).levels(levels).sampler(Texture.Sampler.SAMPLER_2D).format(if(srgb)Texture.InternalFormat.SRGB8_A8 else Texture.InternalFormat.RGBA8).build(viewer.engine)
  explicitTextures.add(tex);layerTextures[key]=tex;layerTexturePixels+=pixels
  com.google.android.filament.android.TextureHelper.setBitmap(viewer.engine,tex,0,bmp,android.os.Handler(mainLooper),Runnable{bmp.recycle()})
  tex.generateMipmaps(viewer.engine);return tex
 }
 private fun refreshLayerVisibility(layer:ModelLayer){
  val mi=if(layer.id in hiddenLayers)hiddenInstance?:run{val mat=hiddenShader?:localShader(R.raw.studio_hidden).also{hiddenShader=it};mat.createInstance("Studio_hidden").also{hiddenInstance=it}}else activeLayerShaders[layer.id]
  val rm=viewer.engine.renderableManager
  for(binding in layer.bindings){val ri=rm.getInstance(binding.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,binding.primitive,mi?:(if(activeLayerEffects[layer.id]==null&&binding.primitive==0)fissureBindings[binding.entity]?.second else null)?:binding.original)}
 }
 private fun layerStrength(id:Int)=layerStrengths[id]?:.5f
 private fun updateLayerStrength(layer:ModelLayer){
  val effect=activeLayerEffects[layer.id]?:return;val t=layerStrength(layer.id)
  if(effect=="eye"||effect=="metal"){
   val p=layer.definition.optJSONObject("pbrMetallicRoughness")?:JSONObject();val m=p.optDouble("metallicFactor",1.0).toFloat();val r=p.optDouble("roughnessFactor",1.0).toFloat()
   for(binding in layer.bindings){binding.original.setParameter("metallicFactor",m+((if(effect=="eye")0f else 1f)-m)*t);binding.original.setParameter("roughnessFactor",r+((if(effect=="eye").24f else .28f)-r)*t)}
  }else activeLayerShaders[layer.id]?.let{mi->when(effect){"skin"->{mi.setParameter("microDetail",t);mi.setParameter("opticalDetail",t)};"hair"->{mi.setParameter("strength",t);mi.setParameter("opticalDetail",t)};"cloth","shell"->{mi.setParameter("strength",t);mi.setParameter("detailStrength",t)}}}
 }
 private fun applyLocalLayer(layer:ModelLayer,effect:String){
  resetLocalLayer(layer)
  if(effect=="original"){refreshLayerVisibility(layer);return}
  val rm=viewer.engine.renderableManager
  if(effect=="eye"||effect=="metal"){
   require(layer.bindings.all{it.original.material.hasParameter("metallicFactor")&&it.original.material.hasParameter("roughnessFactor")}){"该材质不支持原生金属度/粗糙度参数"}
   for(binding in layer.bindings){
    binding.original.setParameter("metallicFactor",if(effect=="eye")0f else 1f)
    binding.original.setParameter("roughnessFactor",if(effect=="eye").24f else .28f)
   };activeLayerEffects[layer.id]=effect;updateLayerStrength(layer);refreshLayerVisibility(layer);return
  }
  val def=layer.definition;val p=def.optJSONObject("pbrMetallicRoughness")?:JSONObject()
  require(def.optString("alphaMode","OPAQUE")=="OPAQUE"&&!def.has("extensions")&&!def.has("emissiveTexture")&&!def.has("occlusionTexture")&&
    (def.optJSONArray("emissiveFactor")?.let{a->(0 until a.length()).all{a.optDouble(it)==0.0}}?:true)){"保留透明、发光、遮蔽及扩展材质的原始 PBR"}
  val base=p.optJSONObject("baseColorTexture");val mr=p.optJSONObject("metallicRoughnessTexture")
  if(base!=null)require(p.optJSONArray("baseColorFactor")?.let{a->(0 until a.length()).all{a.optDouble(it)==1.0}}?:true){"非单位色彩图因子暂不支持高级替换"}
  if(mr!=null)require(p.optDouble("metallicFactor",1.0)==1.0&&p.optDouble("roughnessFactor",1.0)==1.0){"非单位金属粗糙度因子暂不支持高级替换"}
  val shader=when(effect){
   "skin"->skinShader?:localShader(R.raw.studio_skin).also{skinShader=it}
   "hair"->hairShader?:localShader(R.raw.studio_hair).also{hairShader=it}
   "cloth"->clothShader?:localShader(R.raw.studio_cloth).also{clothShader=it}
   "shell"->shellShader?:localShader(R.raw.studio_shell).also{shellShader=it}
   else->error("未知材质效果")
  }
  require(layer.bindings.all{binding->rm.getEnabledAttributesAt(rm.getInstance(binding.entity),binding.primitive).containsAll(shader.requiredAttributes)}){"当前网格缺少高级着色器所需顶点属性"}
  val mi=shader.createInstance("Studio_project_"+layer.id)
  try{
   val sampler=TextureSampler(TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.REPEAT);sampler.setAnisotropy(8f)
   mi.setParameter("baseColorMap",layerTexture(layer,base,"baseColorMap"),sampler)
   mi.setParameter("normalMap",layerTexture(layer,def.optJSONObject("normalTexture"),"normalMap"),sampler)
   mi.setParameter("metallicRoughnessMap",layerTexture(layer,mr,"metallicRoughnessMap"),sampler)
   when(effect){
    "skin"->{mi.setParameter("softness",skinSoftness);mi.setParameter("poreStrength",poreStrength);mi.setParameter("microDetail",.5f);mi.setParameter("opticalDetail",.5f)}
    "hair"->{mi.setParameter("strength",.55f);mi.setParameter("opticalDetail",.5f)}
    "cloth","shell"->{mi.setParameter("strength",.55f);mi.setParameter("detailStrength",.5f)}
   }
   for(binding in layer.bindings)rm.setMaterialInstanceAt(rm.getInstance(binding.entity),binding.primitive,mi)
   activeLayerShaders[layer.id]=mi;activeLayerEffects[layer.id]=effect;updateLayerStrength(layer);refreshLayerVisibility(layer)
  }catch(e:Exception){
   for(binding in layer.bindings)rm.setMaterialInstanceAt(rm.getInstance(binding.entity),binding.primitive,binding.original)
   activeLayerShaders.remove(layer.id);activeLayerEffects.remove(layer.id);viewer.engine.destroyMaterialInstance(mi);throw e
  }
 }
 private fun localShader(id:Int):Material{
  val bytes=resources.openRawResource(id).use{it.readBytes()};val b=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());b.put(bytes);b.flip()
  return Material.Builder().payload(b,bytes.size).build(viewer.engine)
 }
 private fun effectLabel(effect:String)=when(effect){"skin"->"皮肤光学精修";"hair"->"头发各向异性";"cloth"->"织物微表面";"shell"->"双层烤漆";"eye"->"眼部 PBR";"metal"->"金属 PBR";else->"原始 PBR"}
 private fun showLocalLayers(){
  if(loading||candidateImporting||exportBusy||selected!="imported"||viewer.asset==null){Toast.makeText(this,"请先加载本地模型工程",Toast.LENGTH_SHORT).show();return}
  if(localLayers.isEmpty()){status.text="未识别可编辑材质层";return}
  val layers=localLayers.toList()
  val labels=layers.map{layer->(if(layer.id in hiddenLayers)"[隐藏] " else "[显示] ")+(layer.id+1)+" · "+layer.label+" · "+effectLabel(activeLayerEffects[layer.id]?:"original")+(if(activeLayerEffects.containsKey(layer.id))" "+(layerStrength(layer.id)*100).toInt()+"%" else "")+(if(layerEffects.containsKey(layer.id)&&activeLayerEffects[layer.id]!=layerEffects[layer.id])"（预设未恢复）" else "")}.toTypedArray()
  android.app.AlertDialog.Builder(this).setTitle("模型材质层 · "+layers.size).setItems(labels){_,i->showLayerActions(layers[i])}.setNegativeButton("关闭",null).show()
 }
 private fun showLayerActions(layer:ModelLayer){
  if(!localLayers.contains(layer)||selected!="imported"||loading||candidateImporting||exportBusy)return
  val actions=arrayOf(if(layer.id in hiddenLayers)"显示本层" else "隐藏本层","仅显示本层（隔离）","显示所有材质层","选择材质效果","调节效果强度","返回原始材质")
  android.app.AlertDialog.Builder(this).setTitle(layer.label).setItems(actions){_,i->
   if(!localLayers.contains(layer)||selected!="imported"||loading||candidateImporting||exportBusy)return@setItems
   try{
    when(i){
     0->{if(!hiddenLayers.remove(layer.id))hiddenLayers.add(layer.id);refreshLayerVisibility(layer)}
     1->{hiddenLayers.clear();hiddenLayers.addAll(localLayers.filter{it.id!=layer.id}.map{it.id});localLayers.forEach{refreshLayerVisibility(it)}}
     2->{hiddenLayers.clear();localLayers.forEach{refreshLayerVisibility(it)}}
     3->{chooseLocalEffect(layer);return@setItems}
     4->{showLayerStrength(layer);return@setItems}
     5->{applyLocalLayer(layer,"original");layerEffects.remove(layer.id)}
    }
    saveLocalProject();status.text="材质层已更新并保存"
   }catch(e:Exception){status.text="材质层操作失败："+e.message;Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()}
  }.setNegativeButton("关闭",null).show()
 }
 private fun showLayerStrength(layer:ModelLayer){
  if(!activeLayerEffects.containsKey(layer.id)){Toast.makeText(this,"请先为本层选择材质效果",Toast.LENGTH_SHORT).show();return}
  val old=layerStrength(layer.id)
  val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(24,8,24,8)}
  val label=TextView(this);panel.addView(label);label.text="效果强度 "+(old*100).toInt()+"%"
  val slider=SeekBar(this).apply{max=100;progress=(old*100).toInt()};panel.addView(slider)
  slider.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
   override fun onProgressChanged(s:SeekBar?,progress:Int,fromUser:Boolean){if(fromUser&&localLayers.contains(layer)){layerStrengths[layer.id]=progress/100f;label.text="效果强度 "+progress+"%";updateLayerStrength(layer)}}
   override fun onStartTrackingTouch(s:SeekBar?){}
   override fun onStopTrackingTouch(s:SeekBar?){}
  })
  fun restore(){if(localLayers.contains(layer)){layerStrengths[layer.id]=old;updateLayerStrength(layer)}}
  android.app.AlertDialog.Builder(this).setTitle(layer.label+" · 效果强度").setView(panel).setPositiveButton("保存"){_,_->saveLocalProject()}.setNegativeButton("取消"){_,_->restore()}.setOnCancelListener{restore()}.show()
 }
 private fun chooseLocalEffect(layer:ModelLayer){
  val options=listOf("original","skin","hair","cloth","shell","eye","metal")
  android.app.AlertDialog.Builder(this).setTitle("材质 "+(layer.id+1)+" · "+layer.label).setItems(options.map{effectLabel(it)}.toTypedArray()){_,i->
   if(loading||candidateImporting||exportBusy||selected!="imported"||!localLayers.contains(layer))return@setItems
   val effect=options[i];val previous=layerEffects[layer.id]?:"original"
   try{applyLocalLayer(layer,effect);if(effect=="original")layerEffects.remove(layer.id)else layerEffects[layer.id]=effect;saveLocalProject();status.text=layer.label+" · "+effectLabel(effect)+" · 工程已保存"}
   catch(e:Exception){runCatching{applyLocalLayer(layer,previous)}.onFailure{layerEffects.remove(layer.id);resetLocalLayer(layer)};saveLocalProject();status.text="材质效果未应用："+(e.message?:"不兼容");Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()}
  }.setNegativeButton("取消",null).show()
 }
 private fun showLocalRenderSettings(){
  if(selected!="imported"||loading||candidateImporting||exportBusy||viewer.asset==null){Toast.makeText(this,"请先加载本地模型",Toast.LENGTH_SHORT).show();return}
  val labels=arrayOf("最高画质","布光方案","影视/保真切换","近景抗锯齿","渲染参数","保存当前工程")
  android.app.AlertDialog.Builder(this).setTitle("模型渲染设置").setItems(labels){_,i->
   if(loading||candidateImporting||exportBusy)return@setItems
   when(i){0->maximumPreset();1->chooseLightProfile();2->{cinematic=!cinematic;applyStudioLook()};3->toggleDetailAA();4->showLocalSliders();5->status.text="当前工程已保存"}
   syncLocalUi();saveLocalProject()
  }.setNegativeButton("关闭",null).show()
 }
 private fun showLocalSliders(){
  val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(24,8,24,8)}
  fun bar(label:String,current:Float,min:Float,max:Float,update:(Float)->Unit){
   val title=TextView(this);panel.addView(title);fun text(v:Float){title.text=label+" "+String.format(java.util.Locale.ROOT,"%.2f",v)}
   text(current);panel.addView(SeekBar(this).apply{this.max=100;progress=((current-min)/(max-min)*100).toInt().coerceIn(0,100);setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
    override fun onProgressChanged(seekBar:SeekBar?,progress:Int,fromUser:Boolean){if(fromUser){val v=min+(max-min)*progress/100f;update(v);text(v);applyStudioLook()}}
    override fun onStartTrackingTouch(seekBar:SeekBar?){}
    override fun onStopTrackingTouch(seekBar:SeekBar?){saveLocalProject();syncLocalUi()}
   })})
  }
  bar("曝光",exp,.55f,1.7f){exp=it};bar("主光",keyPower,0f,2f){keyPower=it};bar("环境光",ambientPower,0f,2f){ambientPower=it}
  bar("皮肤柔化",skinSoftness,0f,1f){skinSoftness=it;applySkinDetail()};bar("毛孔细节",poreStrength,0f,1f){poreStrength=it;applySkinDetail()}
  android.app.AlertDialog.Builder(this).setTitle("当前模型 · 渲染参数").setView(ScrollView(this).apply{addView(panel)}).setPositiveButton("保存"){_,_->saveLocalProject();syncLocalUi()}.setNegativeButton("关闭"){_,_->saveLocalProject();syncLocalUi()}.show()
 }
 private fun returnToBuiltIn(){
  if(!builtInReady){
   if(viewer.asset==null){selected="full";importedFile=null;candidateMode=0}
   status.text="原角色素材未恢复 · 请从模型库选择模型或重新导入"
   return
  }
  leaveLocalProject()
  selected="full";importedFile=null;candidateMode=0;sourceBaseline=true;diagnostic=false;eyeActive=false;regionModel=false;maxPresetPending=false
  js("window.studioSourceBaseline&&studioSourceBaseline(true)")
  loadMode(selected)
 }
 private fun openImportedNow(f:File,saveOutgoing:Boolean=true):Boolean{
  if(saveOutgoing)saveLocalProject()
  if(selected!="imported"&&!projectPrefs.contains("lastModel"))projectPrefs.edit().putString("builtInLook",localState().toString()).apply()
  restoreLocalProject(f)
  selected="imported";importedFile=f;candidateMode=0;sourceBaseline=false;diagnostic=false;eyeActive=false;regionModel=false;maxPresetPending=false;advancedMask=0;spinning=false
  js("window.studioCandidate&&studioCandidate(0);window.studioSourceBaseline&&studioSourceBaseline(false);window.studioIris&&studioIris(false)")
  return load(f)
 }
 private fun openLibraryModel(f:File,startup:Boolean=false){
  candidateImporting=true;status.text="正在校验本地模型"
  Thread{
   val result=runCatching{ModelFiles.verify(f);require(shaCandidate(f)==f.nameWithoutExtension){"本地文件哈希不匹配"}}
   runOnUiThread{
    candidateImporting=false
    if(isDestroyed||isFinishing)return@runOnUiThread
    result.fold(onSuccess={
     if(!openImportedNow(f))returnToBuiltIn()
     if(startup)startStartupIntro(null,true)
    },onFailure={status.text="本地模型无效："+it.message})
   }
  }.start()
 }
 private fun showModelLibrary(){
  val models=ModelFiles.list(this)
  val labels=arrayOf(if(builtInReady)"返回内置高精度模型" else "恢复原角色素材","场景工程 · 引力奇点") +models.map{f->(prefs.getString("model-name-"+f.name,f.name.take(12)+".glb")?:f.name)+" · "+String.format(java.util.Locale.ROOT,"%.1f MB",f.length()/1000000.0)}.toTypedArray()
  android.app.AlertDialog.Builder(this).setTitle("本地模型库").setItems(labels){_,i->
   if(loading||exportBusy||candidateImporting||modelPickerOpen||intro!=null)return@setItems
   when(i){0->{if(builtInReady)returnToBuiltIn() else showAssetRecovery("原角色素材尚未恢复")};1->openSingularityScene();else->openLibraryModel(models[i-2])}
  }.setNegativeButton("关闭",null).show()
 }
 private fun openSingularityScene(){
  if(modelPickerOpen||candidateImporting||loading||exportBusy)return
  val hash=singularityHash
  val saved=ModelFiles.list(this).firstOrNull{it.name==hash+".glb"}
  if(saved!=null){openLibraryModel(saved);return}
  if(!assets.list("scene-presets").orEmpty().contains("singularity.starling.zip")){
   android.app.AlertDialog.Builder(this).setTitle("引力奇点 · 空间坍缩").setMessage("请选择已下载的引力奇点.starling.zip 工程。导入后自动保存至本地模型库，后续无需重复导入。").setPositiveButton("导入场景"){_,_->beginProjectImport()}.setNegativeButton("取消",null).show()
   return
  }
  candidateImporting=true;status.text="正在校验场景工程"
  Thread{
   val result=runCatching{assets.open("scene-presets/singularity.starling.zip").use{ProjectArchive.read(this,it)}.also{require(it.file.name==singularityHash+".glb"){"场景资产与预期模型不一致"}}}
   runOnUiThread{
    candidateImporting=false
    if(isDestroyed||isFinishing)return@runOnUiThread
    result.fold(onSuccess={project->
     if(projectPrefs.contains("project-"+project.file.name))openLibraryModel(project.file)
     else activateProject(project)
    },onFailure={status.text="场景加载失败："+it.message})
   }
  }.start()
 }
 private fun beginProjectImport(){
  if(modelPickerOpen||candidateImporting||loading||exportBusy)return
  modelPickerOpen=true
  try{startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),86)}
  catch(e:Exception){modelPickerOpen=false;status.text="无法打开工程文件："+e.message}
 }
 private fun beginProjectExport(){
  val f=importedFile
  if(modelPickerOpen||candidateImporting||loading||exportBusy||selected!="imported"||f==null||loadedModelFile!=f||viewer.asset==null){Toast.makeText(this,"请先加载本地模型工程",Toast.LENGTH_SHORT).show();return}
  saveLocalProject()
  val name=prefs.getString("model-name-"+f.name,"model.glb")?:"model.glb"
  pendingProject=ProjectArchive.Snapshot(f,name,localState())
  modelPickerOpen=true
  try{startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/zip").putExtra(Intent.EXTRA_TITLE,name.removeSuffix(".glb")+".starling.zip"),87)}
  catch(e:Exception){pendingProject=null;modelPickerOpen=false;status.text="无法打开工程保存位置："+e.message}
 }
 private fun activateProject(project:ProjectArchive.Snapshot){
  // Save outgoing project first, then restore the imported state. The original GLB is never overwritten.
  saveLocalProject()
  projectPrefs.edit().putString("project-"+project.file.name,project.state.toString()).apply()
  prefs.edit().putString("model-name-"+project.file.name,project.name).apply()
  if(!openImportedNow(project.file,false))returnToBuiltIn()
 }
 private fun beginModelExport(){
  if(modelPickerOpen||candidateImporting||loading||exportBusy)return
  val f=loadedModelFile
  if(f==null||!f.isFile||viewer.asset==null){Toast.makeText(this,"请先完成模型加载",Toast.LENGTH_SHORT).show();return}
  android.app.AlertDialog.Builder(this).setTitle("导出当前 GLB").setMessage("保存当前加载的完整模型文件，包括几何、原始材质、内嵌贴图。工作台实时灯光、镜头和自定义着色器不写入模型。").setNegativeButton("取消",null).setPositiveButton("选择保存位置"){_,_->
   if(loading||exportBusy||candidateImporting||loadedModelFile!=f)return@setPositiveButton
   pendingModelExport=f;modelPickerOpen=true
   val name=if(selected=="imported")prefs.getString("model-name-"+f.name,"model.glb")?: "model.glb" else f.name
   try{startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("model/gltf-binary").putExtra(Intent.EXTRA_TITLE,name),85)}
   catch(e:Exception){pendingModelExport=null;modelPickerOpen=false;status.text="无法打开保存位置："+e.message}
  }.show()
 }
 private fun chooseCandidate(){
  val extra=SignedAssets.ids(this)
  val ids=listOf(0,3,4)+extra
  val labels=arrayOf("返回原始 GLB（相同灯光与镜头）","Candidate 03 · 原镜片纹理"+(if(candidateFile(3).exists())"（已导入）" else "（未导入）"),"Candidate 04 · 镜片高光衰减"+(if(candidateFile(4).exists())"（已导入）" else "（未导入）"))+extra.map{"已签名资产 "+it}.toTypedArray()
  android.app.AlertDialog.Builder(this).setTitle("候选资产 A/B 对照").setItems(labels){_,i->
   if(loading||exportBusy||candidateImporting)return@setItems
   val id=ids[i]
   if(id==0){leaveLocalProject();selected="full";sourceBaseline=true;diagnostic=false;loadMode(selected);js("window.studioSourceBaseline&&studioSourceBaseline(true)")}
   else if(candidateFile(id).exists())openCandidate(id)
   else Toast.makeText(this,"请先导入对应的已验证 GLB 候选模型",Toast.LENGTH_LONG).show()
  }.setNegativeButton("取消",null).show()
 }
 private fun shaCandidate(file:File):String{
  val md=java.security.MessageDigest.getInstance("SHA-256")
  file.inputStream().use{input->val buf=ByteArray(65536);while(true){val n=input.read(buf);if(n<0)break;md.update(buf,0,n)}}
  return md.digest().joinToString(""){"%02x".format(it)}
 }
 private fun openCandidate(id:Int){
  val f=candidateFile(id);val spec=candidateSpec(id)?:return
  candidateImporting=true;status.text="正在校验候选模型 "+id
  Thread{
   val valid=runCatching{f.length()==spec.first&&shaCandidate(f)==spec.second}.getOrDefault(false)
   runOnUiThread{
    candidateImporting=false
    if(isDestroyed||isFinishing)return@runOnUiThread
    if(!valid){status.text="候选哈希不匹配，保留当前模型";return@runOnUiThread}
    leaveLocalProject()
    selected="full";sourceBaseline=false;diagnostic=false;eyeActive=false;regionModel=false;maxPresetPending=false;advancedMask=0
    candidateMode=id;spinning=false
    js("window.studioCandidate&&studioCandidate("+id+");window.studioSourceBaseline&&studioSourceBaseline(false);window.studioIris&&studioIris(false)")
    if(!load(f)){loadMode(selected);status.text="候选加载失败，已返回原模型"}
   }
  }.start()
 }
 private fun toggleSourceBaseline(){
  if(loading||exportBusy||eyePreparing||viewer.asset==null){Toast.makeText(this,"请先完成模型加载",Toast.LENGTH_SHORT).show();return}
  if(selected=="imported"){status.text="本地 GLB 已使用原生材质";return}
  val next=!sourceBaseline
  diagnostic=false;eyeActive=false;maxPresetPending=false;advancedMask=0
  sourceBaseline=next
  // Re-read original full.glb or mobile.glb instead of reusing modified material instances.
  // Preserve current view transform, lens, exposure and lighting.
  loadMode(selected)
  js("window.studioSourceBaseline&&studioSourceBaseline("+sourceBaseline+")")
 }
 private fun restoreSafeMaterials(){
  if(loading||exportBusy||eyePreparing){Toast.makeText(this,"请先完成当前操作",Toast.LENGTH_SHORT).show();return}
  maxPresetPending=false;advancedMask=0
  if(eyeActive){loadMode(selected);return}
  disableSkinShader();disableHairShader();disableClothShader();disableShellShader()
  syncAdvancedUI()
  status.text="已关闭自定义着色器；基础精修可能仍存在。完全原始材质请使用源 GLB 对照"
  Toast.makeText(this,status.text,Toast.LENGTH_SHORT).show()
 }
 private fun compareMaterials(){
  if(eyeActive){Toast.makeText(this,"请先关闭虹膜试验，再进行原 PBR 对照",Toast.LENGTH_SHORT).show();return}
  if(!regionModel||loading||diagnostic){Toast.makeText(this,"需要高精度材质分区模型",Toast.LENGTH_SHORT).show();return}
  val mask=(if(sssInstance!=null)1 else 0) or (if(hairInstance!=null)2 else 0) or (if(clothInstance!=null)4 else 0) or (if(shellInstance!=null)8 else 0)
  if(mask!=0){
   advancedMask=mask
   disableSkinShader();disableHairShader();disableClothShader();disableShellShader()
   status.text="对照：四套自定义材质已关闭，光照和构图不变"
  }else{
   if(advancedMask==0){Toast.makeText(this,"请先逐个开启已修正 UV 的高级材质进行验证",Toast.LENGTH_LONG).show();return}
   val restore=advancedMask
   if(restore and 1!=0)installSkinShader()
   if(restore and 2!=0)installHairShader()
   if(restore and 4!=0)installClothShader()
   if(restore and 8!=0)installShellShader()
   val n=listOf(sssInstance,hairInstance,clothInstance,shellInstance).count{it!=null}
   status.text="对照：高级材质已恢复 "+n+" 套"
  }
  syncAdvancedUI()
 }
 private fun portraitPreset(){
  if(eyeActive){Toast.makeText(this,"请先关闭虹膜反射试验，再进行原 PBR 肖像对照",Toast.LENGTH_LONG).show();return}
  if(loading||exportBusy||diagnostic||!regionModel||viewer.asset==null){
   Toast.makeText(this,"请先恢复正常高精度分区模型，再启用肖像精修",Toast.LENGTH_LONG).show();return
  }
  val labels=arrayOf("A · 仅肖像布光（原 PBR）","B · 皮肤 PBR 精修","C · 头发反射","D · 织物细节","E · 机械清漆","F · 四套高级材质（联合试验）")
  val masks=intArrayOf(0,1,2,4,8,15)
  android.app.AlertDialog.Builder(this).setTitle("肖像精修 · 单项对照").setItems(labels){_,i->
   if(loading||exportBusy||diagnostic||!regionModel||viewer.asset==null)return@setItems
   maxPresetPending=false;advancedMask=0
   disableSkinShader();disableHairShader();disableClothShader();disableShellShader()
   lightProfile=3
   lighting(exp,if(flat)0f else keyPower,if(flat)2f else ambientPower)
   js("window.studioLightProfile&&studioLightProfile(3)")
   val mask=masks[i]
   val results=mutableListOf<String>()
   if(mask and 1!=0)results.add(installSkinShader())
   if(mask and 2!=0)results.add(installHairShader())
   if(mask and 4!=0)results.add(installClothShader())
   if(mask and 8!=0)results.add(installShellShader())
   val actual=(if(sssInstance!=null)1 else 0) or (if(hairInstance!=null)2 else 0) or (if(clothInstance!=null)4 else 0) or (if(shellInstance!=null)8 else 0)
   syncAdvancedUI()
   val report=if(actual==mask)labels[i] else labels[i]+" · 部分材质启用失败"
   modelAudit+="\n肖像对照：请求 "+mask+" · 实际 "+actual+" · "+results.joinToString("；")
   status.text=report
   Toast.makeText(this,report,Toast.LENGTH_SHORT).show()
  }.setNegativeButton("取消",null).show()
 }
 private fun chooseLightProfile(){
  val labels=arrayOf("标准 · 原始主光与 IBL","柔和棚拍 · 独立正面补光","轮廓造型 · 独立背侧轮廓光","角色肖像 · 原始肖像主光","均衡影视 · 肖像主光与独立补光及轮廓","轮廓增强 · 肖像主光与增强背光")
  android.app.AlertDialog.Builder(this).setTitle("灯光校准").setSingleChoiceItems(labels,lightProfile){dialog,i->
   if(loading||exportBusy||eyePreparing){dialog.dismiss();return@setSingleChoiceItems}
   lightProfile=i;dialog.dismiss()
   if(selected!="imported")prefs.edit().putInt("lightProfile",i).apply()
   lighting(exp,if(flat)0f else keyPower,if(flat)2f else ambientPower)
   saveLocalProject()
   status.text=labels[i]
   js("window.studioLightProfile&&studioLightProfile("+i+")")
  }.setNegativeButton("取消",null).show()
 }
 private fun toggleUvProbe(){
  if(!diagnostic||loading||viewer.asset==null){
   Toast.makeText(this,"请先进入纹理诊断 → 仅色彩图诊断",Toast.LENGTH_LONG).show();return
  }
  val rm=viewer.engine.renderableManager
  fun restore(){
   for(b in uvProbeBindings){val ri=rm.getInstance(b.entity);if(ri!=0)rm.setMaterialInstanceAt(ri,b.primitive,b.original)}
   uvProbeBindings.clear()
   uvProbeInstance?.let{viewer.engine.destroyMaterialInstance(it)};uvProbeInstance=null
  }
  if(uvProbeInstance!=null){
   restore();status.text="UV 对照 A · 原 glTF 色彩图";js("window.studioUvProbe&&studioUvProbe(false)");return
  }
  var created:MaterialInstance?=null
  try{
   val asset=viewer.asset?:error("模型未加载")
   val material=uvProbeShader?:run{
    val bytes=resources.openRawResource(R.raw.studio_uv_probe).use{it.readBytes()}
    val buffer=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());buffer.put(bytes);buffer.flip()
    Material.Builder().payload(buffer,bytes.size).build(viewer.engine).also{uvProbeShader=it}
   }
   val eligible=mutableListOf<SkinBinding>()
   for(e in asset.entities){
    val ri=rm.getInstance(e);if(ri==0)continue
    for(i in 0 until rm.getPrimitiveCount(ri)){
     require(rm.getEnabledAttributesAt(ri,i).containsAll(material.requiredAttributes)){"诊断 UV 顶点属性不兼容"}
     eligible.add(SkinBinding(e,i,rm.getMaterialInstanceAt(ri,i)))
    }
   }
   require(eligible.isNotEmpty())
   val mi=material.createInstance("Studio_UV_Probe");created=mi
   val sampler=TextureSampler(TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.REPEAT)
   sampler.setAnisotropy(8f)
   mi.setParameter("baseColorMap",boundAtlas["baseColorMap"]?:error("缺少原始色彩图"),sampler)
   for(b in eligible){uvProbeBindings.add(b);rm.setMaterialInstanceAt(rm.getInstance(b.entity),b.primitive,mi)}
   uvProbeInstance=mi
   status.text="UV 对照 B · 自定义采样器（flipUV=false）"
   js("window.studioUvProbe&&studioUvProbe(true)")
  }catch(e:Exception){
   restore();created?.let{viewer.engine.destroyMaterialInstance(it)}
   status.text="UV 对照未启用："+e.message
   js("window.studioUvProbe&&studioUvProbe(false)")
  }
 }
 // Compare two actual GPU renders, same model, camera, atlas, output and unlit shading.
 // Do not compare background pixels or claim a pass on an empty readback.
 private fun runUvComparison(){
  if(!diagnostic||loading||exportBusy||viewer.asset==null){Toast.makeText(this,"请先进入仅色彩图诊断",Toast.LENGTH_LONG).show();return}
  val vp=viewer.view.viewport
  if(vp.width<=0||vp.height<=0)return
  val w=if(vp.width>=vp.height)1024 else (1024.0*vp.width/vp.height).toInt().coerceAtLeast(1)
  val h=if(vp.height>=vp.width)1024 else (1024.0*vp.height/vp.width).toInt().coerceAtLeast(1)
  val engine=viewer.engine
  var color:Texture?=null;var depth:Texture?=null;var target:RenderTarget?=null;var view:com.google.android.filament.View?=null
  var done=false
  val a=ByteBuffer.allocateDirect(w*h*4);val b=ByteBuffer.allocateDirect(w*h*4)
  fun finish(report:String){
   if(done)return
   done=true
   if(uvProbeInstance!=null)toggleUvProbe()
   view?.let{it.setRenderTarget(null);it.setScene(null);it.setCamera(null);engine.destroyView(it)}
   target?.let{engine.destroyRenderTarget(it)};depth?.let{engine.destroyTexture(it)};color?.let{engine.destroyTexture(it)}
   exportBusy=false;uvResult=report
   js("window.studioExportLock&&studioExportLock(false)")
   if(!isDestroyed){status.text=report;android.app.AlertDialog.Builder(this).setTitle("UV 自动回归检测").setMessage(report).setPositiveButton("关闭",null).show()}
  }
  exportBusy=true
  if(uvProbeInstance!=null)toggleUvProbe()
  js("window.studioExportLock&&studioExportLock(true)")
  status.text="UV 自动检测：正在读取 A/B 两帧"
  try{
   val c=Texture.Builder().width(w).height(h).levels(1).sampler(Texture.Sampler.SAMPLER_2D).format(Texture.InternalFormat.RGBA8).usage(Texture.Usage.COLOR_ATTACHMENT or Texture.Usage.SAMPLEABLE or Texture.Usage.BLIT_SRC).build(engine)
   color=c
   val d=Texture.Builder().width(w).height(h).levels(1).sampler(Texture.Sampler.SAMPLER_2D).format(Texture.InternalFormat.DEPTH24).usage(Texture.Usage.DEPTH_ATTACHMENT).build(engine)
   depth=d
   val rt=RenderTarget.Builder().texture(RenderTarget.AttachmentPoint.COLOR,c).texture(RenderTarget.AttachmentPoint.DEPTH,d).build(engine)
   target=rt
   val off=engine.createView();view=off
   off.setScene(viewer.scene);off.setCamera(viewer.camera);off.setRenderTarget(rt);off.setViewport(Viewport(0,0,w,h))
   off.setPostProcessingEnabled(false);off.setShadowingEnabled(false)
   off.setDynamicResolutionOptions(com.google.android.filament.View.DynamicResolutionOptions().apply{enabled=false})
   off.setMultiSampleAntiAliasingOptions(com.google.android.filament.View.MultiSampleAntiAliasingOptions().apply{enabled=false;sampleCount=1})
   val handler=android.os.Handler(mainLooper)
   fun capture(data:ByteBuffer,callback:Runnable){
    viewer.renderer.renderStandaloneView(off)
    viewer.renderer.readPixels(rt,0,0,w,h,Texture.PixelBufferDescriptor(data,Texture.Format.RGBA,Texture.Type.UBYTE,1,0,0,0,handler,callback))
    engine.flush()
   }
   capture(a,Runnable{
    if(isDestroyed||!active){finish("检测中断：APP 已离开前台");return@Runnable}
    try{
     toggleUvProbe()
     require(uvProbeInstance!=null){"自定义采样器未启用"}
     capture(b,Runnable{
      if(isDestroyed||!active){finish("检测中断：APP 已离开前台");return@Runnable}
      try{
       var foreground=0;var visibleA=0;var visibleB=0;var bad=0;var total=0L
       for(i in 0 until w*h){
        val k=i*4
        val ar=a.get(k).toInt() and 255;val ag=a.get(k+1).toInt() and 255;val ab=a.get(k+2).toInt() and 255
        val br=b.get(k).toInt() and 255;val bg=b.get(k+1).toInt() and 255;val bb=b.get(k+2).toInt() and 255
        val av=maxOf(ar,ag,ab)>8;val bv=maxOf(br,bg,bb)>8
        if(av)visibleA++;if(bv)visibleB++
        if(!av&&!bv)continue
        foreground++
        val dr=kotlin.math.abs(ar-br);val dg=kotlin.math.abs(ag-bg);val db=kotlin.math.abs(ab-bb)
        total+=dr+dg+db
        if(maxOf(dr,dg,db)>12)bad++
       }
       val minVisible=maxOf(256,w*h/100)
       require(visibleA>=minVisible&&visibleB>=minVisible){"有效模型像素不足：请缩放至画面中央后重试"}
       val mean=total.toDouble()/(foreground*3.0)
       val ratio=bad.toDouble()/foreground
       val passed=mean<=2.0&&ratio<=.01
       val fmt=java.util.Locale.US
       val report=(if(passed)"UV A/B 一致性通过" else "UV A/B 存在明显差异")+"\n"+
        "分辨率："+w+"×"+h+"；参与比较像素："+foreground+"\n"+
        "平均通道绝对差："+String.format(fmt,"%.3f",mean)+"/255\n"+
        "差异超过 12 的像素："+String.format(fmt,"%.2f%%",ratio*100)+"\n"+
        "通过阈值：平均差≤2，明显差异≤1%。\n"+
        "仅验证当前视角下原 glTF 与修正采样器一致性，不等于全部材质或全部 UV 已验收。\n已恢复 A 原材质。"
       finish(report)
      }catch(e:Exception){finish("检测无法完成："+e.message)}
     })
    }catch(e:Exception){finish("检测无法完成："+e.message)}
   })
  }catch(e:Exception){finish("检测无法完成："+e.message)}
 }
 private fun showRenderAudit(){
  val vp=viewer.view.viewport
  val n=listOf(sssInstance,hairInstance,clothInstance,shellInstance).count{it!=null}
  val report="实时渲染尺寸："+vp.width+"×"+vp.height+"\n"+
   "模型："+selected+"；独立分区："+regionModel+"\n"+
   "高级材质："+n+"/4；动态分辨率：关闭\n"+
   "候选模型："+candidateMode+"；源 GLB 未修改材质："+sourceBaseline+"；镜头缩放："+lensZoom+"；焦距："+viewer.cameraFocalLength+" mm\n"+
   "IBL：漫反射与镜面反射联动；独立反射调节未启用\n"+
   "近景清晰度："+(if(detailAA&&cinematic&&qualityLevel>=2&&!diagnostic)"B · 实时 MSAA 4×，2K/4K 标准导出关闭 FXAA" else "A · 原影视抗锯齿")+"；8K 保持原导出 AA 策略\n"+
   "最近 UV 检测："+uvResult+"\n"+
   "灯光：主光 DIRECTIONAL；补光与轮廓 SPOT；方案 "+lightProfile+"（A/D 为原始主光基准）\n"+
   "虹膜试验："+(if(eyePreparing)"准备中" else if(eyeActive&&loading)"加载中" else if(eyeActive&&irisBoundSlots>0)"已绑定" else "关闭")+"；强度："+(irisStrength*100).toInt()+"%；最近结果："+irisLastResult+"\n"+
   "皮肤微表面："+(skinMicroDetail*100).toInt()+"%；光学近似："+(skinOpticalDetail*100).toInt()+"%（非真实 SSS）\n"+
   "发束光学近似："+(hairOpticalDetail*100).toInt()+"%（UV 方向，非真实发丝散射）\n"+
   "旧皮肤 Subsurface 已移除，替换为保真 lit PBR；四套候选材质仍须逐项真机验证。虹膜候选面仅 69 个，眼球尚未独立重建。\n"+
   "标准 PNG 共用实时光影配置；离屏抗锯齿与超大尺寸 AO 仍有区别。\n"+
   "16-bit PNG 使用独立线性浮点回读及色调映射，实际精度依赖 GPU。\n\n"+modelAudit
  android.app.AlertDialog.Builder(this).setTitle("渲染诊断 · V8.3").setMessage(report)
   .setNegativeButton("关闭",null).setPositiveButton("复制报告"){_,_->
    val cm=getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
    cm.setPrimaryClip(android.content.ClipData.newPlainText("Starling V8.3",report))
    Toast.makeText(this,"诊断报告已复制",Toast.LENGTH_SHORT).show()
   }.show()
 }
 private fun maximumPreset(){
  if(exportBusy||loading){Toast.makeText(this,"请先完成当前操作",Toast.LENGTH_SHORT).show();return}
  if(selected=="imported"||candidateMode!=0){
   cinematic=true;qualityLevel=2.0;flat=false;detailAA=false;exp=1.04f;keyPower=1f;ambientPower=1f;lightProfile=4;syncDetailAA();applyStudioLook()
   if(selected=="imported"){syncLocalUi();saveLocalProject()}else js("window.studioMaximum&&studioMaximum();studioModel("+JSONObject.quote(selected)+")")
   status.text="当前模型最高画质 · 保留已设置材质效果";return
  }
  val reload=candidateMode!=0||sourceBaseline||!regionModel||selected!="full"||!cinematic||!refineAtlas||diagnostic
  sourceBaseline=false;js("window.studioSourceBaseline&&studioSourceBaseline(false)")
  cinematic=true;refineAtlas=true;diagnostic=false;selected="full";qualityLevel=2.0;flat=false
  exp=1.04f;keyPower=1f;ambientPower=1f;lightProfile=4;detailAA=false;syncDetailAA()
  prefs.edit().putBoolean("cinematic",true).putBoolean("refineAtlas",true).putString("model","full").putInt("lightProfile",4).apply()
  js("window.studioMaximum&&studioMaximum()")
  applyStudioLook()
  if(reload){maxPresetPending=true;loadMode("full")}
  else{restoreSafeMaterials();status.text="最高画质 · 均衡影视 + 基础分区材质；自定义着色器关闭"}
 }
 private fun chooseExport(){
  if(exportBusy||loading||viewer.asset==null||diagnostic){Toast.makeText(this,"请先完成正常模型加载",Toast.LENGTH_SHORT).show();return}
  val frames=arrayOf("当前构图 · 保留原视口","半身近景 · 中心 2×","面部特写 · 中心 3.5×","机械球特写 · 中心 3×")
  android.app.AlertDialog.Builder(this).setTitle("选择渲染构图")
   .setItems(frames){_,framing->
    if(framing!=0&&(!regionModel||selected!="full"||!cinematic||qualityLevel<2.0)){
     Toast.makeText(this,"特写需要先开启最高画质，并等待高精度模型加载完成",Toast.LENGTH_LONG).show();return@setItems
    }
    val start={
     val labels=arrayOf("2K · 长边 2560","4K · 长边 3840","8K · 长边 7680（高内存）")
     android.app.AlertDialog.Builder(this).setTitle("超高清模型渲染输出").setItems(labels){_,i->
      val edge=intArrayOf(2560,3840,7680)[i]
      android.app.AlertDialog.Builder(this).setTitle("选择输出色深").setItems(arrayOf("标准 PNG · 每通道 8-bit · 保持影视后期","高色深 PNG · 每通道 16-bit · 独立色调映射")){_,fmt->exportScene(edge,fmt==1,framing)}.setNegativeButton("取消",null).show()
     }.setNegativeButton("取消",null).show()
    }
    if(framing==0)start() else android.app.AlertDialog.Builder(this).setTitle("独立特写相机 · "+frames[framing])
     .setMessage("特写以当前画面中心为取景点，使用 4:5 画幅。请先平移或旋转，使需要观察的上半身、脸部或机械球位于屏幕中心。\n相机重新原生渲染，不裁切已有 PNG，也不移动模型。")
     .setPositiveButton("中心已对准，继续"){_,_->start()}.setNegativeButton("返回调整",null).show()
   }.setNegativeButton("取消",null).show()
 }
 private fun exportScene(longEdge:Int,highDepth:Boolean,framing:Int=0){
  if(exportBusy||loading||viewer.asset==null||diagnostic)return
  if(android.os.Build.VERSION.SDK_INT<29){Toast.makeText(this,"相册导出需要 Android 10 或以上",Toast.LENGTH_LONG).show();return}
  val vp=viewer.view.viewport
  if(vp.width<=0||vp.height<=0)return
  require(framing in 0..3)
  val crop=floatArrayOf(1f,2f,3.5f,3f)[framing].toDouble()
  if(framing!=0&&(!regionModel||selected!="full"||!cinematic||qualityLevel<2.0||highDepth)){
   Toast.makeText(this,"特写验收请使用最高画质与标准 8-bit PNG",Toast.LENGTH_LONG).show();return
  }
  val sourceAspect=vp.width.toDouble()/vp.height
  val w=if(framing!=0)((longEdge*0.8).toInt()/2)*2 else if(vp.width>=vp.height)longEdge else ((longEdge.toDouble()*vp.width/vp.height).toInt().coerceAtLeast(2)/2)*2
  val h=if(framing!=0)longEdge else if(vp.height>=vp.width)longEdge else ((longEdge.toDouble()*vp.height/vp.width).toInt().coerceAtLeast(2)/2)*2
  val pixels=w.toLong()*h
  val am=getSystemService(ACTIVITY_SERVICE) as android.app.ActivityManager
  val mem=android.app.ActivityManager.MemoryInfo();am.getMemoryInfo(mem)
  // Conservative allowance for HDR, depth, AO, resolved color, readback and PNG bitmap.
  val estimate=pixels*(if(highDepth)96L else if(longEdge<=3840)72L else 48L)+256L*1024*1024
  if(mem.lowMemory||mem.availMem-mem.threshold<estimate){
   Toast.makeText(this,"可用内存不足，未降低分辨率。请选择较低规格。",Toast.LENGTH_LONG).show();return
  }
  exportBusy=true
  js("window.studioExportLock&&studioExportLock(true)")
  status.text="准备离屏渲染 "+w+"×"+h
  Toast.makeText(this,status.text,Toast.LENGTH_SHORT).show()
  // Probe actual GLES framebuffer dimensions on a temporary, non-shared context.
  // Filament owns the display; do not eglTerminate it here.
  Thread{
   val limit=probeRenderLimit(highDepth)
   runOnUiThread{
    if(isDestroyed||!active){exportBusy=false;js("window.studioExportLock&&studioExportLock(false)");return@runOnUiThread}
    if(limit<maxOf(w,h)){
     exportBusy=false;js("window.studioExportLock&&studioExportLock(false)")
     status.text=if(limit<=0)"无法确认 GPU 最大渲染尺寸，未执行导出" else "GPU 最大渲染尺寸 "+limit+"，不支持所选输出"
     Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()
    }else renderExport(w,h,longEdge,highDepth,crop,sourceAspect,framing)
   }
  }.start()
 }
 private fun probeRenderLimit(highDepth:Boolean):Int{
  val d=android.opengl.EGL14.eglGetDisplay(android.opengl.EGL14.EGL_DEFAULT_DISPLAY)
  if(d==android.opengl.EGL14.EGL_NO_DISPLAY)return 0
  var c=android.opengl.EGL14.EGL_NO_CONTEXT
  var p=android.opengl.EGL14.EGL_NO_SURFACE
  try{
   val version=IntArray(2)
   if(!android.opengl.EGL14.eglInitialize(d,version,0,version,1))return 0
   val attrs=intArrayOf(android.opengl.EGL14.EGL_SURFACE_TYPE,android.opengl.EGL14.EGL_PBUFFER_BIT,
    android.opengl.EGL14.EGL_RENDERABLE_TYPE,0x40,android.opengl.EGL14.EGL_RED_SIZE,8,
    android.opengl.EGL14.EGL_GREEN_SIZE,8,android.opengl.EGL14.EGL_BLUE_SIZE,8,android.opengl.EGL14.EGL_NONE)
   val configs=arrayOfNulls<android.opengl.EGLConfig>(1);val count=IntArray(1)
   if(!android.opengl.EGL14.eglChooseConfig(d,attrs,0,configs,0,1,count,0)||count[0]==0)return 0
   val config=configs[0]?:return 0
   c=android.opengl.EGL14.eglCreateContext(d,config,android.opengl.EGL14.EGL_NO_CONTEXT,intArrayOf(android.opengl.EGL14.EGL_CONTEXT_CLIENT_VERSION,3,android.opengl.EGL14.EGL_NONE),0)
   if(c==android.opengl.EGL14.EGL_NO_CONTEXT)return 0
   p=android.opengl.EGL14.eglCreatePbufferSurface(d,config,intArrayOf(android.opengl.EGL14.EGL_WIDTH,1,android.opengl.EGL14.EGL_HEIGHT,1,android.opengl.EGL14.EGL_NONE),0)
   if(p==android.opengl.EGL14.EGL_NO_SURFACE||!android.opengl.EGL14.eglMakeCurrent(d,p,p,c))return 0
   val tex=IntArray(1);val rb=IntArray(1);val viewport=IntArray(2)
   android.opengl.GLES30.glGetIntegerv(android.opengl.GLES30.GL_MAX_TEXTURE_SIZE,tex,0)
   android.opengl.GLES30.glGetIntegerv(android.opengl.GLES30.GL_MAX_RENDERBUFFER_SIZE,rb,0)
   android.opengl.GLES30.glGetIntegerv(android.opengl.GLES30.GL_MAX_VIEWPORT_DIMS,viewport,0)
   if(highDepth){
    val texture=IntArray(1);val framebuffer=IntArray(1)
    android.opengl.GLES30.glGenTextures(1,texture,0)
    android.opengl.GLES30.glGenFramebuffers(1,framebuffer,0)
    try{
     android.opengl.GLES30.glBindTexture(android.opengl.GLES30.GL_TEXTURE_2D,texture[0])
     android.opengl.GLES30.glTexImage2D(android.opengl.GLES30.GL_TEXTURE_2D,0,android.opengl.GLES30.GL_RGBA16F,1,1,0,android.opengl.GLES30.GL_RGBA,android.opengl.GLES30.GL_HALF_FLOAT,null)
     android.opengl.GLES30.glBindFramebuffer(android.opengl.GLES30.GL_FRAMEBUFFER,framebuffer[0])
     android.opengl.GLES30.glFramebufferTexture2D(android.opengl.GLES30.GL_FRAMEBUFFER,android.opengl.GLES30.GL_COLOR_ATTACHMENT0,android.opengl.GLES30.GL_TEXTURE_2D,texture[0],0)
     if(android.opengl.GLES30.glCheckFramebufferStatus(android.opengl.GLES30.GL_FRAMEBUFFER)!=android.opengl.GLES30.GL_FRAMEBUFFER_COMPLETE)return 0
     android.opengl.GLES30.glClearColor(.1234f,.4321f,.731f,1f)
     android.opengl.GLES30.glClear(android.opengl.GLES30.GL_COLOR_BUFFER_BIT)
     val sample=ByteBuffer.allocateDirect(16).order(ByteOrder.nativeOrder()).asFloatBuffer()
     android.opengl.GLES30.glReadPixels(0,0,1,1,android.opengl.GLES30.GL_RGBA,android.opengl.GLES30.GL_FLOAT,sample)
     if(android.opengl.GLES30.glGetError()!=android.opengl.GLES30.GL_NO_ERROR||kotlin.math.abs(sample.get(0)-.1234f)>.0005f||kotlin.math.abs(sample.get(1)-.4321f)>.0005f)return 0
    }finally{
     android.opengl.GLES30.glBindFramebuffer(android.opengl.GLES30.GL_FRAMEBUFFER,0)
     android.opengl.GLES30.glDeleteFramebuffers(1,framebuffer,0);android.opengl.GLES30.glDeleteTextures(1,texture,0)
    }
   }
   return minOf(tex[0],rb[0],viewport[0],viewport[1])
  }catch(e:Exception){return 0}
  finally{
   android.opengl.EGL14.eglMakeCurrent(d,android.opengl.EGL14.EGL_NO_SURFACE,android.opengl.EGL14.EGL_NO_SURFACE,android.opengl.EGL14.EGL_NO_CONTEXT)
   if(p!=android.opengl.EGL14.EGL_NO_SURFACE)android.opengl.EGL14.eglDestroySurface(d,p)
   if(c!=android.opengl.EGL14.EGL_NO_CONTEXT)android.opengl.EGL14.eglDestroyContext(d,c)
   android.opengl.EGL14.eglReleaseThread()
  }
 }
 private fun renderExport(w:Int,h:Int,longEdge:Int,highDepth:Boolean,crop:Double,sourceAspect:Double,framing:Int){
  val engine=viewer.engine
  var color:Texture?=null;var depth:Texture?=null;var target:RenderTarget?=null
  var v:com.google.android.filament.View?=null
  var cameraEntity=0
  var released=false
  fun release(){
   if(released)return
   released=true
   v?.let{it.setRenderTarget(null);it.setScene(null);it.setCamera(null);engine.destroyView(it)}
   if(cameraEntity!=0){engine.destroyCameraComponent(cameraEntity);EntityManager.get().destroy(cameraEntity);cameraEntity=0}
   target?.let{engine.destroyRenderTarget(it)}
   depth?.let{engine.destroyTexture(it)}
   color?.let{engine.destroyTexture(it)}
  }
  try{
   require(viewer.asset!=null&&!loading&&!diagnostic)
   val bytes=Math.multiplyExact(Math.multiplyExact(w,h),if(highDepth)16 else 4)
   val data=ByteBuffer.allocateDirect(bytes).order(ByteOrder.LITTLE_ENDIAN)
   val c=Texture.Builder().width(w).height(h).levels(1).sampler(Texture.Sampler.SAMPLER_2D)
    .format(if(highDepth)Texture.InternalFormat.RGBA16F else Texture.InternalFormat.RGBA8).usage(Texture.Usage.COLOR_ATTACHMENT or Texture.Usage.SAMPLEABLE or Texture.Usage.BLIT_SRC).build(engine)
   color=c
   val d=Texture.Builder().width(w).height(h).levels(1).sampler(Texture.Sampler.SAMPLER_2D)
    .format(Texture.InternalFormat.DEPTH24).usage(Texture.Usage.DEPTH_ATTACHMENT).build(engine)
   depth=d
   val rt=RenderTarget.Builder().texture(RenderTarget.AttachmentPoint.COLOR,c).texture(RenderTarget.AttachmentPoint.DEPTH,d).build(engine)
   target=rt
   val off=engine.createView();v=off
   off.setScene(viewer.scene);off.setRenderTarget(rt)
   if(framing==0)off.setCamera(viewer.camera) else {
    cameraEntity=EntityManager.get().create()
    val camera=engine.createCamera(cameraEntity)
    camera.setModelMatrix(viewer.camera.getModelMatrix(FloatArray(16)))
    val sx=crop*sourceAspect/(w.toDouble()/h);val sy=crop
    fun magnify(p:DoubleArray):DoubleArray{
     // Left-multiply by diag(sx,sy,1,1); preserve depth, perspective, and light geometry.
     for(col in 0..3){p[col*4]*=sx;p[col*4+1]*=sy};return p
    }
    val projection=magnify(viewer.camera.getProjectionMatrix(DoubleArray(16)))
    val culling=magnify(viewer.camera.getCullingProjectionMatrix(DoubleArray(16)))
    camera.setCustomProjection(projection,culling,viewer.camera.getNear().toDouble(),viewer.camera.getCullingFar().toDouble())
    camera.setExposure(16f,1f/100f,100f*exp)
    off.setCamera(camera)
   }
   off.setViewport(Viewport(0,0,w,h))
   configureLook(off,cinematic&&!diagnostic,true,longEdge,highDepth)
   status.text=(if(framing==0)"原构图渲染 " else "独立特写渲染 ")+w+"×"+h
   viewer.renderer.renderStandaloneView(off)
   val handler=android.os.Handler(mainLooper)
   val descriptor=Texture.PixelBufferDescriptor(data,Texture.Format.RGBA,if(highDepth)Texture.Type.FLOAT else Texture.Type.UBYTE,1,0,0,0,handler,Runnable{
    release()
    if(isDestroyed){exportBusy=false;js("window.studioExportLock&&studioExportLock(false)");return@Runnable}
    Thread{
     try{
      if(highDepth){val saved=saveHighDepth(data,w,h);runOnUiThread{rememberExport(saved,w,h,16,framing);exportBusy=false;js("window.studioExportLock&&studioExportLock(false)");status.text="已保存 "+w+"×"+h+" 64-bit PNG";Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()};return@Thread}
      val bitmap=android.graphics.Bitmap.createBitmap(w,h,android.graphics.Bitmap.Config.ARGB_8888)
      try{
       val row=IntArray(w);val rgba=data.asIntBuffer();var hasColor=false
       for(y in 0 until h){
        rgba.position(y*w);rgba.get(row,0,w)
        for(x in 0 until w){val q=row[x];if((q and 0xffffff)!=0)hasColor=true;row[x]=0xff000000.toInt() or ((q and 255) shl 16) or (q and 0xff00) or ((q ushr 16) and 255)}
        bitmap.setPixels(row,0,w,0,y,w,1)
       }
       require(hasColor){"GPU 回读为空，未保存"}
       val fileName="Starling_"+w+"x"+h+"_"+System.currentTimeMillis()+".png"
       val values=android.content.ContentValues().apply{
        put(android.provider.MediaStore.Images.Media.DISPLAY_NAME,fileName)
        put(android.provider.MediaStore.Images.Media.MIME_TYPE,"image/png")
        put(android.provider.MediaStore.Images.Media.RELATIVE_PATH,"Pictures/Starling")
        put(android.provider.MediaStore.Images.Media.IS_PENDING,1)
       }
       val uri=contentResolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,values)?:error("无法创建相册文件")
       try{
        contentResolver.openOutputStream(uri,"w")!!.use{require(bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it))}
        values.clear();values.put(android.provider.MediaStore.Images.Media.IS_PENDING,0);contentResolver.update(uri,values,null,null)
       }catch(e:Throwable){contentResolver.delete(uri,null,null);throw e}
       runOnUiThread{rememberExport(uri,w,h,8,framing);exportBusy=false;js("window.studioExportLock&&studioExportLock(false)");status.text="已保存 "+w+"×"+h+" PNG";Toast.makeText(this,"已保存到相册 / Starling",Toast.LENGTH_LONG).show()}
      }finally{bitmap.recycle()}
     }catch(e:Throwable){runOnUiThread{exportBusy=false;js("window.studioExportLock&&studioExportLock(false)");status.text="输出失败："+e.message;Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()}}
    }.start()
   })
   viewer.renderer.readPixels(rt,0,0,w,h,descriptor)
   engine.flush()
  }catch(e:Throwable){
   release();exportBusy=false;js("window.studioExportLock&&studioExportLock(false)");status.text="离屏渲染失败："+e.message;Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()
  }
 }
 // PNG color type 6, depth 16. Stream filtered rows through zlib and bounded IDAT chunks.
 // Input is actual float readback from RGBA16F; no expansion from an 8-bit screenshot.
 private fun saveHighDepth(data:ByteBuffer,w:Int,h:Int):android.net.Uri{
  val rgba=data.order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
  var valid=false
  for(i in 0 until w*h){val r=rgba.get(i*4);val g=rgba.get(i*4+1);val b=rgba.get(i*4+2);if(r.isFinite()&&g.isFinite()&&b.isFinite()&&maxOf(r,g,b)>.00001f){valid=true;break}}
  require(valid){"高色深 GPU 回读为空，未保存"}
  val values=android.content.ContentValues().apply{
   put(android.provider.MediaStore.Images.Media.DISPLAY_NAME,"Starling_"+w+"x"+h+"_RGBA16_"+System.currentTimeMillis()+".png")
   put(android.provider.MediaStore.Images.Media.MIME_TYPE,"image/png")
   put(android.provider.MediaStore.Images.Media.RELATIVE_PATH,"Pictures/Starling")
   put(android.provider.MediaStore.Images.Media.IS_PENDING,1)
  }
  val uri=contentResolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,values)?:error("无法创建相册文件")
  try{
   contentResolver.openOutputStream(uri,"w")!!.use{raw->
    val out=java.io.DataOutputStream(java.io.BufferedOutputStream(raw))
    fun chunk(type:String,payload:ByteArray,n:Int=payload.size){
     val tag=type.toByteArray(Charsets.US_ASCII);val crc=java.util.zip.CRC32()
     crc.update(tag);crc.update(payload,0,n)
     out.writeInt(n);out.write(tag);out.write(payload,0,n);out.writeInt(crc.value.toInt())
    }
    out.write(byteArrayOf(137.toByte(),80,78,71,13,10,26,10))
    val header=ByteBuffer.allocate(13).order(ByteOrder.BIG_ENDIAN).putInt(w).putInt(h).put(16.toByte()).put(6.toByte()).put(0.toByte()).put(0.toByte()).put(0.toByte()).array()
    chunk("IHDR",header);chunk("sRGB",byteArrayOf(0))
    val row=ByteArray(1+w*8);val compressed=ByteArray(65536);val z=java.util.zip.Deflater(6)
    // Monotonic filmic curve followed by sRGB transfer, independent of preview grading.
    fun quant(v:Float):Int{
     val x=if(v.isFinite())v.toDouble().coerceIn(0.0,65504.0)else 0.0
     val y=((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14)).coerceIn(0.0,1.0)
     val srgb=if(y<=.0031308)12.92*y else 1.055*Math.pow(y,1.0/2.4)-.055
     return (srgb*65535.0+.5).toInt().coerceIn(0,65535)
    }
    try{
     for(y in 0 until h){
      row[0]=1
      for(x in 0 until w){
       val k=(y*w+x)*4;val o=1+x*8
       for(c in 0..3){val q=if(c==3)65535 else quant(rgba.get(k+c));row[o+2*c]=(q ushr 8).toByte();row[o+2*c+1]=q.toByte()}
      }
      // PNG Sub filter, computed backwards to preserve original preceding pixel.
      for(i in row.lastIndex downTo 9)row[i]=(row[i].toInt()-row[i-8].toInt()).toByte()
      z.setInput(row)
      while(!z.needsInput()){val n=z.deflate(compressed);if(n>0)chunk("IDAT",compressed,n)}
     }
     z.finish();while(!z.finished()){val n=z.deflate(compressed);if(n>0)chunk("IDAT",compressed,n)}
    }finally{z.end()}
    chunk("IEND",ByteArray(0));out.flush()
   }
   values.clear();values.put(android.provider.MediaStore.Images.Media.IS_PENDING,0);contentResolver.update(uri,values,null,null)
  }catch(e:Throwable){contentResolver.delete(uri,null,null);throw e}
  return uri
 }
 private fun rememberExport(uri:android.net.Uri,w:Int,h:Int,depth:Int,framing:Int){
  prefs.edit().putString("lastExportUri",uri.toString()).putInt("lastExportW",w).putInt("lastExportH",h).putInt("lastExportDepth",depth).putInt("lastExportFraming",framing).putBoolean("lastExportDetailAA",detailAA&&cinematic&&qualityLevel>=2&&depth==8&&maxOf(w,h)<=3840).apply()
 }
 // Preserve the original PNG byte stream; never decode/recompress its image data.
 private fun packageExportProof(){
  if(exportBusy||loading||eyePreparing)return
  val raw=prefs.getString("lastExportUri",null)
  if(raw==null){Toast.makeText(this,"请先导出一张高清 PNG",Toast.LENGTH_LONG).show();return}
  val source=android.net.Uri.parse(raw)
  val w=prefs.getInt("lastExportW",0);val h=prefs.getInt("lastExportH",0);val bits=prefs.getInt("lastExportDepth",0)
  val framing=prefs.getInt("lastExportFraming",0)
  if(source.scheme!="content"||source.authority!="media"||w<=0||h<=0||bits !in listOf(8,16))return
  exportBusy=true
  js("window.studioExportLock&&studioExportLock(true)")
  status.text="正在核验并打包最近一次原始 PNG"
  Thread{
   var dest:android.net.Uri?=null
   try{
    val values=android.content.ContentValues().apply{
     put(android.provider.MediaStore.Downloads.DISPLAY_NAME,"Starling_Proof_"+w+"x"+h+"_"+bits+"bit_"+System.currentTimeMillis()+".zip")
     put(android.provider.MediaStore.Downloads.MIME_TYPE,"application/zip")
     put(android.provider.MediaStore.Downloads.RELATIVE_PATH,"Download/Starling")
     put(android.provider.MediaStore.Downloads.IS_PENDING,1)
    }
    val target=contentResolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI,values)?:error("无法创建验收文件")
    dest=target
    val report=JSONObject()
    val digest=java.security.MessageDigest.getInstance("SHA-256")
    var total=0L
    val name="Starling_"+w+"x"+h+"_"+bits+"bit.png"
    contentResolver.openInputStream(source)!!.buffered().use{input->
     val head=ByteArray(33)
     java.io.DataInputStream(input).readFully(head)
     val header=ByteBuffer.wrap(head).order(ByteOrder.BIG_ENDIAN)
     require(head.copyOfRange(0,8).contentEquals(byteArrayOf(137.toByte(),80,78,71,13,10,26,10))&&header.getInt(8)==13&&header.getInt(12)==0x49484452){"源文件不是原始 PNG"}
     require(header.getInt(16)==w&&header.getInt(20)==h&&(head[24].toInt() and 255)==bits){"源文件尺寸或色深已改变"}
     val crc=java.util.zip.CRC32();crc.update(head,12,17)
     require(crc.value==(header.getInt(29).toLong() and 0xffffffffL)){"PNG 文件头校验失败"}
     contentResolver.openOutputStream(target,"w")!!.use{out->
      java.util.zip.ZipOutputStream(out.buffered()).use{zip->
       zip.setLevel(0)
       zip.putNextEntry(java.util.zip.ZipEntry(name))
       zip.write(head);digest.update(head);total+=head.size
       val buffer=ByteArray(65536)
       while(true){val n=input.read(buffer);if(n<0)break;zip.write(buffer,0,n);digest.update(buffer,0,n);total+=n}
       zip.closeEntry()
       report.put("filename",name).put("width",w).put("height",h).put("bitsPerChannel",bits)
        .put("bytes",total).put("sha256",digest.digest().joinToString(""){"%02x".format(it)})
        .put("framing",arrayOf("current","half_body_center_2x","face_center_3.5x","mechanical_center_3x")[framing.coerceIn(0,3)])
        .put("detailAA",prefs.getBoolean("lastExportDetailAA",false))
        .put("source","Original saved PNG bytes; IHDR verified; no image recompression")
       zip.putNextEntry(java.util.zip.ZipEntry("render-proof.json"))
       zip.write(report.toString(2).toByteArray(Charsets.UTF_8));zip.closeEntry()
      }
     }
    }
    values.clear();values.put(android.provider.MediaStore.Downloads.IS_PENDING,0)
    require(contentResolver.update(target,values,null,null)>0)
    runOnUiThread{
     exportBusy=false;js("window.studioExportLock&&studioExportLock(false)")
     if(!isDestroyed&&!isFinishing){
      status.text="原始 PNG 验收 ZIP 已保存"
      android.app.AlertDialog.Builder(this).setTitle("原图验收 ZIP")
       .setMessage(w.toString()+"×"+h+" · 每通道 "+bits+" bit\n原 PNG "+total+" 字节\nSHA-256："+report.getString("sha256")+"\n已保存至 Download/Starling")
       .setNegativeButton("关闭",null).setPositiveButton("分享 ZIP"){_,_->
        try{val share=Intent(Intent.ACTION_SEND).setType("application/zip").putExtra(Intent.EXTRA_STREAM,target).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
         share.clipData=android.content.ClipData.newRawUri("Starling ZIP",target)
         startActivity(Intent.createChooser(share,"分享原始渲染文件"))
        }catch(e:Exception){Toast.makeText(this,"请在文件管理器 Download/Starling 中选择 ZIP",Toast.LENGTH_LONG).show()}
       }.show()
     }
    }
   }catch(e:Throwable){
    dest?.let{runCatching{contentResolver.delete(it,null,null)}}
    runOnUiThread{exportBusy=false;js("window.studioExportLock&&studioExportLock(false)");if(!isDestroyed){status.text="验收打包失败："+e.message;Toast.makeText(this,status.text,Toast.LENGTH_LONG).show()}}
   }
  }.start()
 }
 // Shared optical settings; only frame-history AA and very large export AO differ.
 private fun syncDetailAA(){
  js("window.studioDetailAA&&studioDetailAA("+detailAA+","+(cinematic&&qualityLevel>=2&&!diagnostic)+")")
 }
 private fun toggleDetailAA(){
  if(loading||exportBusy||eyePreparing||diagnostic||viewer.asset==null)return
  if(!cinematic||qualityLevel<2){Toast.makeText(this,"请先开启最高画质",Toast.LENGTH_SHORT).show();return}
  detailAA=!detailAA
  applyStudioLook();syncDetailAA()
  status.text=if(detailAA)"近景清晰度 B · 关闭 TAA，保留 4× MSAA" else "近景清晰度 A · 原影视 TAA"
 }
 private fun configureLook(v:com.google.android.filament.View,quality:Boolean,export:Boolean=false,longEdge:Int=0,highDepth:Boolean=false,detailOverride:Boolean=detailAA){
  val msaa=!highDepth&&qualityLevel>1&&(!export||longEdge<=3840)
  val clarity=detailOverride&&quality&&qualityLevel>=2&&msaa
  v.setPostProcessingEnabled(!highDepth)
  val space=isSingularityScene()
  v.bloomOptions=com.google.android.filament.View.BloomOptions().apply{enabled=space&&!spaceSafeLook&&!highDepth&&quality&&!flat;strength=.18f}
  v.fogOptions=com.google.android.filament.View.FogOptions().apply{enabled=space&&!spaceSafeLook&&!highDepth&&quality;density=.012f;color=floatArrayOf(.008f,.014f,.03f)}
  v.setColorGrading(if(quality)cinematicGrading else neutralGrading)
  v.setDynamicResolutionOptions(com.google.android.filament.View.DynamicResolutionOptions().apply{enabled=false})
  v.setShadowingEnabled(quality)
  v.setShadowType(if(quality)com.google.android.filament.View.ShadowType.PCSS else com.google.android.filament.View.ShadowType.PCF)
  v.setSoftShadowOptions(com.google.android.filament.View.SoftShadowOptions().apply{penumbraScale=1.2f;penumbraRatioScale=1f})
  v.setAmbientOcclusionOptions(com.google.android.filament.View.AmbientOcclusionOptions().apply{
   enabled=quality&&!highDepth&&qualityLevel>=1.0
   radius=.035f;intensity=.35f;power=1f
   resolution=if(qualityLevel>=2&&(!export||longEdge<=3840))1f else .5f
   this.quality=com.google.android.filament.View.QualityLevel.HIGH
   lowPassFilter=com.google.android.filament.View.QualityLevel.HIGH
   upsampling=com.google.android.filament.View.QualityLevel.HIGH
  })
  v.setTemporalAntiAliasingOptions(com.google.android.filament.View.TemporalAntiAliasingOptions().apply{
   enabled=quality&&!export&&!highDepth&&!clarity;feedback=.18f;filterWidth=.9f;lodBias=-.5f
   sharpness=.18f;upscaling=false;preventFlickering=true
  })
  v.antiAliasing=if(highDepth||clarity||quality&&!export)com.google.android.filament.View.AntiAliasing.NONE else com.google.android.filament.View.AntiAliasing.FXAA
  v.setRenderQuality(com.google.android.filament.View.RenderQuality().apply{hdrColorBuffer=com.google.android.filament.View.QualityLevel.ULTRA})
  v.setDithering(com.google.android.filament.View.Dithering.NONE)
  v.setMultiSampleAntiAliasingOptions(com.google.android.filament.View.MultiSampleAntiAliasingOptions().apply{
   enabled=msaa
   sampleCount=if(enabled)4 else 1
  })
 }
 private fun applyStudioLook(){
  val quality=cinematic&&!diagnostic
  updateSceneSky()
  syncSceneParticles()
  syncSpaceMist()
  configureLook(viewer.view,quality)
  val lm=viewer.engine.lightManager
  if(mainLamp!=0)lm.setShadowCaster(lm.getInstance(mainLamp),quality)
  val rm=viewer.engine.renderableManager
  viewer.asset?.entities?.forEach{entity->
   val ri=rm.getInstance(entity)
   if(ri!=0){rm.setCastShadows(ri,quality);rm.setReceiveShadows(ri,quality)}
  }
  lighting(exp,if(flat)0f else keyPower,if(flat)2f else ambientPower)
 }

 private fun lighting(e:Float,k:Float,a:Float) {
  viewer.camera.setExposure(16f,1f/100f,100f*e)
  val lm=viewer.engine.lightManager
  // Scene-only warm key, cool fill and violet rim; restore exact portrait colors elsewhere.
  val space=isSingularityScene()
  if(mainLamp!=0)lm.setColor(lm.getInstance(mainLamp),1f,if(space).58f else .96f,if(space).29f else .92f)
  if(fillLamp!=0)lm.setColor(lm.getInstance(fillLamp),if(space).34f else .97f,if(space).64f else .98f,1f)
  if(rimLamp!=0)lm.setColor(lm.getInstance(rimLamp),if(space).62f else .90f,if(space).36f else .96f,1f)
  // Portrait: redistribute light rather than raising global exposure.
  if(mainLamp!=0){
   val mi=lm.getInstance(mainLamp)
   val portrait=lightProfile in 3..5&&!flat
   if(space)lm.setDirection(mi,.32f,-.62f,.72f)else if(portrait)lm.setDirection(mi,.38f,-.43f,-.82f)else lm.setDirection(mi,.58f,-.58f,-.58f)
   lm.setIntensity(mi,(if(space)30000f else if(cinematic)46000f else 38000f)*k*(if(!space&&portrait).84f else 1f))
  }
  // A and D retain the V6.5 effective single-key + IBL baseline.
  // B and C exercise distinct true positional lights; intensities are candela, not lux.
  val fillCd=if(space)85000f else when(lightProfile){1->130000f;2->20000f;4->130000f;5->80000f;else->0f}
  val rimCd=if(space)105000f else when(lightProfile){1->25000f;2->160000f;4->240000f;5->400000f;else->0f}
  positionStudioSpots()
  if(fillLamp!=0)lm.setIntensityCandela(lm.getInstance(fillLamp),if(flat||diagnostic)0f else fillCd*k)
  if(rimLamp!=0)lm.setIntensityCandela(lm.getInstance(rimLamp),if(flat||diagnostic)0f else rimCd*k)
  setEnvironment(if(isSingularityScene())a*.38f else a)
  syncSpaceLens()
 }
 private fun load(f:File):Boolean {
  try {
   val n=f.length(); require(n in 20L..150_000_000L)
   val nativeLocal=selected=="imported"
   val b=if(nativeLocal)namedLocalBuffer(f) else ByteBuffer.allocateDirect(n.toInt()).order(ByteOrder.LITTLE_ENDIAN).apply{
    f.inputStream().channel.use{ch->while(hasRemaining()){if(ch.read(this)<0)error("文件不完整")}}
    flip()
   }
   require(b.getInt(0)==0x46546c67); require(b.getInt(4)==2); require(b.getInt(8)==b.limit())
   val jsonSize=b.getInt(12);require(jsonSize in 2..4_000_000&&jsonSize%4==0&&20+jsonSize+8<=b.limit());require(b.getInt(16)==0x4e4f534a)
   val jsonBytes=ByteArray(jsonSize);b.position(20);b.get(jsonBytes)
   val doc=JSONObject(String(jsonBytes,Charsets.UTF_8).trim())
   val atlas=mutableListOf<Atlas>()
   if(nativeLocal){
    modelAudit="本地文件："+f.name+"\n材质："+(doc.optJSONArray("materials")?.length()?:0)+" · 图像："+(doc.optJSONArray("images")?.length()?:0)+" · 原生 glTF"
   }else{
   val materials=doc.optJSONArray("materials")?:error("缺少材质")
   val images=doc.optJSONArray("images")?:error("缺少纹理")
   val textures=doc.optJSONArray("textures")?:error("缺少纹理绑定")
   var bindings=0
   for(i in 0 until materials.length()){
    val mat=materials.getJSONObject(i)
    val p=mat.optJSONObject("pbrMetallicRoughness")?:continue
    val index=p.optJSONObject("baseColorTexture")?.optInt("index",-1)?:-1
    if(index>=0){require(index<textures.length());val source=textures.getJSONObject(index).getInt("source");require(source in 0 until images.length());bindings++}
   }
   require(bindings>0){"未找到有效色彩图绑定"}
   modelAudit="文件："+f.name+"\n材质："+materials.length()+" · 图像："+images.length()+" · 色彩图绑定："+bindings
   // Only share a GPU atlas across slots when all their texture references match.
   val mat=materials.getJSONObject(0)
   val pbr=mat.getJSONObject("pbrMetallicRoughness")
   val expectedNames=setOf("General","Skin_candidate","Hair_candidate","Blue_fabric_candidate","Painted_shell_candidate","Metal_candidate")
   if(candidateMode!=0){
    require(materials.length()==8){"候选材质数量错误"}
    val names=(0 until materials.length()).map{materials.getJSONObject(it).getString("name")}.toSet()
    require(names==expectedNames+setOf("Goggle_lens_candidate","Eye_surface_candidate")){"候选材质名称错误"}
   }else if(regionModel){
    val expected=if(eyeActive)expectedNames+setOf("Iris_candidate_General","Iris_candidate_Skin_candidate") else expectedNames
    require(materials.length()==expected.size){"分区模型材质数量不一致"}
    val names=(0 until materials.length()).map{materials.getJSONObject(it).getString("name")}.toSet()
    require(names==expected){"分区模型名称不一致"}
   }else require(materials.length()==1){"非分区模型须使用原始单图集"}
   if(candidateMode==0)for(i in 1 until materials.length()){
    val other=materials.getJSONObject(i)
    val op=other.getJSONObject("pbrMetallicRoughness")
    for(key in listOf("baseColorTexture","metallicRoughnessTexture")){
     require(op.optJSONObject(key)?.toString()==pbr.optJSONObject(key)?.toString()){"不同材质图集不可共享："+key}
    }
    val nt=other.optJSONObject("normalTexture")
    val iris=eyeActive&&other.optString("name") in setOf("Iris_candidate_General","Iris_candidate_Skin_candidate")
    if(iris){require(nt?.optInt("index")==mat.getJSONObject("normalTexture").getInt("index")&&nt?.optInt("texCoord",0)==0&&nt?.optDouble("scale")==0.2){"虹膜法线绑定异常"}}
    else require(nt?.toString()==mat.optJSONObject("normalTexture")?.toString()){"法线绑定不一致"}
   }
   val views=doc.getJSONArray("bufferViews")
   val dataStart=28+jsonSize
   fun add(parameter:String,ref:JSONObject?,srgb:Boolean){
    if(ref==null)return
    require(ref.optInt("texCoord",0)==0)
    val source=textures.getJSONObject(ref.getInt("index")).getInt("source")
    val view=views.getJSONObject(images.getJSONObject(source).getInt("bufferView"))
    require(view.optInt("buffer",0)==0)
    val offset=dataStart.toLong()+view.optLong("byteOffset",0)
    val len=view.getInt("byteLength")
    require(len in 1..30_000_000 && offset>=dataStart && offset+len<=b.limit())
    val bytes=ByteArray(len);b.duplicate().apply{position(offset.toInt());get(bytes)}
    atlas.add(Atlas(parameter,bytes,srgb))
   }
   if(candidateMode==0&&!sourceBaseline||diagnostic){
    add("baseColorMap",pbr.optJSONObject("baseColorTexture"),true)
    if(!diagnostic){add("metallicRoughnessMap",pbr.optJSONObject("metallicRoughnessTexture"),false);add("normalMap",mat.optJSONObject("normalTexture"),false)}
   }
   }
   b.rewind()
   val input=if(diagnostic&&!nativeLocal)diagnosticGlb(b,doc,jsonSize) else b
   viewer.destroyModel()
   loadedModelFile=null
   clearExplicit()
   pendingAtlas=atlas
   loadBuffer=input
   loading=true;loadStart=android.os.SystemClock.elapsedRealtime();lastLoadPercent=-1
   android.util.Log.i("StarlingModel","native model load begin; bytes="+n+"; local="+nativeLocal)
   viewer.loadModelGlb(input);require(viewer.asset!=null){"Filament 无法解析模型"}
   android.util.Log.i("StarlingModel","native model parsed")
   viewer.transformToUnitCube()
   val tm=viewer.engine.transformManager
   baseTransform=tm.getTransform(tm.getInstance(viewer.asset!!.root),FloatArray(16))
   loadedModelFile=f
   applyTransform();status.text="正在加载模型纹理";js("window.studioProgress&&studioProgress(0)");return true
  } catch(e:Exception) { loading=false;viewer.destroyModel();clearExplicit();loadBuffer=null;loadedModelFile=null;status.text="加载失败："+e.message;js("window.studioFailure&&studioFailure("+JSONObject.quote(status.text.toString())+")");return false }
 }
 // Temporary diagnostic copy only. The normal rendering path never changes GLB bytes.
 private fun diagnosticGlb(source:ByteBuffer,doc:JSONObject,jsonSize:Int):ByteBuffer{
  val materials=doc.getJSONArray("materials")
  for(i in 0 until materials.length()){
   val m=materials.getJSONObject(i)
   val original=m.getJSONObject("pbrMetallicRoughness")
   val p=JSONObject().put("baseColorFactor",org.json.JSONArray("[1,1,1,1]"))
   p.put("baseColorTexture",original.getJSONObject("baseColorTexture"))
   m.put("pbrMetallicRoughness",p)
   m.remove("normalTexture");m.remove("occlusionTexture");m.remove("emissiveTexture");m.remove("emissiveFactor")
   m.put("extensions",JSONObject().put("KHR_materials_unlit",JSONObject()))
  }
  val used=doc.optJSONArray("extensionsUsed")?:org.json.JSONArray().also{doc.put("extensionsUsed",it)}
  if((0 until used.length()).none{used.optString(it)=="KHR_materials_unlit"})used.put("KHR_materials_unlit")
  val json=doc.toString().toByteArray(Charsets.UTF_8)
  val padded=(json.size+3)/4*4
  source.position(20+jsonSize)
  val out=ByteBuffer.allocateDirect(20+padded+source.remaining()).order(ByteOrder.LITTLE_ENDIAN)
  out.putInt(0x46546c67);out.putInt(2);out.putInt(out.capacity());out.putInt(padded);out.putInt(0x4e4f534a)
  out.put(json);repeat(padded-json.size){out.put(32.toByte())};out.put(source);out.flip()
  return out
 }
 override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
  super.onActivityResult(requestCode,resultCode,data)
  if(requestCode==87){
   modelPickerOpen=false
   val snapshot=pendingProject;pendingProject=null;val uri=data?.data
   if(resultCode!=RESULT_OK||uri==null||snapshot==null)return
   candidateImporting=true;status.text="正在导出完整工程"
   Thread{
    try{
     contentResolver.openOutputStream(uri,"wt")!!.use{ProjectArchive.write(snapshot,it)}
     runOnUiThread{candidateImporting=false;if(!isDestroyed)status.text="工程 ZIP 已导出 · 模型和渲染设置"}
    }catch(e:Exception){runOnUiThread{candidateImporting=false;if(!isDestroyed)status.text="工程导出失败（目标可能不完整）："+e.message}}
   }.start();return
  }
  if(requestCode==86||requestCode==7){
   modelPickerOpen=false
   val uri=data?.data
   if(resultCode!=RESULT_OK||uri==null||candidateImporting||loading||exportBusy)return
   candidateImporting=true;status.text="正在识别并校验模型或工程"
   Thread{
    try{
     val name=runCatching{contentResolver.query(uri,arrayOf(android.provider.OpenableColumns.DISPLAY_NAME),null,null,null)?.use{if(it.moveToFirst())it.getString(0) else null}}.getOrNull()?.replace(Regex("[^\\p{L}\\p{N}._ -]"),"_")?.take(96)?.let{if(it.endsWith(".glb",true))it else it+".glb"}?:"model.glb"
     contentResolver.openInputStream(uri)!!.buffered().use{input->
      val head=ByteArray(4);input.mark(4);var n=0
      while(n<4){val k=input.read(head,n,4-n);if(k<0)break;n+=k}
      input.reset()
      require(n==4){"文件为空或不完整"}
      when{
       head.contentEquals(byteArrayOf(0x50,0x4b,0x03,0x04))->{
        val project=ProjectArchive.read(this,input)
        runOnUiThread{
         candidateImporting=false
         if(isDestroyed||isFinishing)return@runOnUiThread
         if(projectPrefs.contains("project-"+project.file.name)){
          android.app.AlertDialog.Builder(this).setTitle("恢复已存在的模型工程？")
           .setMessage("可保留当前设置并打开模型，或恢复工程备份。不会覆盖模型文件。")
           .setNegativeButton("保留当前设置"){_,_->if(!loading&&!candidateImporting&&!exportBusy)openLibraryModel(project.file)}
           .setPositiveButton("恢复备份"){_,_->if(!loading&&!candidateImporting&&!exportBusy)activateProject(project)}.show()
         }else activateProject(project)
        }
       }
       head.contentEquals(byteArrayOf(0x67,0x6c,0x54,0x46))->{
        val f=ModelFiles.install(this,input)
        prefs.edit().putString("model-name-"+f.name,name).apply()
        runOnUiThread{candidateImporting=false;if(!isDestroyed&&!isFinishing){if(!openImportedNow(f))returnToBuiltIn()}}
       }
       else->error("不支持的文件格式：请选择 GLB 模型或 .starling.zip 工程")
      }
     }
    }catch(e:Exception){runOnUiThread{candidateImporting=false;if(!isDestroyed)status.text="导入失败："+e.message}}
   }.start();return
  }
  if(requestCode==85){
   modelPickerOpen=false
   val f=pendingModelExport;pendingModelExport=null
   val uri=data?.data
   if(resultCode!=RESULT_OK||uri==null||f==null)return
   candidateImporting=true;status.text="正在导出模型"
   Thread{
    try{
     require(f.isFile)
     var count=0L
     contentResolver.openOutputStream(uri,"wt")!!.use{out->f.inputStream().use{count=it.copyTo(out,65536)};out.flush()}
     require(count==f.length()){"导出长度不一致"}
     android.util.Log.i("StarlingModel","export stream complete; bytes="+count)
     runOnUiThread{candidateImporting=false;if(!isDestroyed)status.text="GLB 已导出 · "+count+" 字节"}
    }catch(e:Exception){runOnUiThread{candidateImporting=false;if(!isDestroyed)status.text="导出失败（目标可能存在不完整文件）："+e.message}}
   }.start()
   return
  }
  if(requestCode==84){
   val uri=data?.data
   if(resultCode!=RESULT_OK||uri==null||candidateImporting||loading||exportBusy)return
   candidateImporting=true;status.text="正在验证独立签名资产包"
   Thread{
    try{
     val spec=contentResolver.openInputStream(uri)!!.use{SignedAssets.install(this,it)}
     runOnUiThread{candidateImporting=false;if(!isDestroyed&&!isFinishing){if(spec.profile=="semantic8")openCandidate(spec.id) else status.text="开场动画资产已导入："+spec.characterId}}
    }catch(e:Exception){runOnUiThread{candidateImporting=false;if(!isDestroyed)status.text="资产包未启用："+e.message}}
   }.start()
   return
  }
  if(requestCode==83){
   val uri=data?.data
   if(resultCode!=RESULT_OK||uri==null||candidateImporting||loading||exportBusy)return
   candidateImporting=true;status.text="正在校验本地候选资产"
   Thread{
    val dir=File(filesDir,"studio-candidates").apply{mkdirs()}
    val tmp=File(dir,"incoming.part")
    try{
     require(dir.usableSpace>125_000_000L){"可用空间不足"}
     val md=java.security.MessageDigest.getInstance("SHA-256")
     var total=0L
     contentResolver.openInputStream(uri)!!.use{input->tmp.outputStream().use{out->val buf=ByteArray(65536);while(true){val n=input.read(buf);if(n<0)break;total+=n;require(total<=110485464L){"文件超出候选大小上限"};md.update(buf,0,n);out.write(buf,0,n)}}}
     val digest=md.digest().joinToString(""){"%02x".format(it)}
     val id=candidateSpecs.entries.firstOrNull{it.value.first==total&&it.value.second==digest}?.key?:error("只允许已验证的 Candidate 03 / 04")
     val dst=candidateFile(id)
     if(!dst.exists()||dst.length()!=total||shaCandidate(dst)!=digest){
      require(dst.canonicalFile.parentFile==dir.canonicalFile)
      android.system.Os.rename(tmp.absolutePath,dst.absolutePath)
     }
     runOnUiThread{candidateImporting=false;if(!isDestroyed&&!isFinishing)openCandidate(id)}
    }catch(e:Exception){runOnUiThread{candidateImporting=false;if(!isDestroyed)status.text="候选导入失败："+e.message}}
    finally{tmp.delete()}
   }.start()
   return
  }
  if(requestCode==81){
   val uri=data?.data
   if(resultCode!=RESULT_OK||uri==null){if(!builtInReady)status.text="已取消原角色恢复，可继续导入 GLB";return}
   candidateImporting=true
   val progress=android.app.ProgressDialog(this).apply{setTitle("恢复模型");setMessage("正在读取并校验七项原始素材");setCancelable(false);show()}
   Thread{
    try{
     contentResolver.openInputStream(uri)!!.use{StudioAssets.importBackup(this,it)}
     runOnUiThread{if(!isDestroyed){progress.dismiss();prepareStartupAssets()}}
    }catch(e:Exception){runOnUiThread{candidateImporting=false;if(!isDestroyed){progress.dismiss();status.text="恢复失败："+(e.message?:"备份校验失败")}}}
   }.start()
   return
  }

 }
 private fun sync(approved:String?=null,manual:Boolean=false) {
  if(manual)status.text="保真恢复版：资源更新暂缓，程序更新正常"
 }
 override fun onResume() { super.onResume(); active=true; frames.postFrameCallback(ticker); if(initialized){if(!pausedResources)sync();appUpdates.start()} }
 override fun onDestroy() { intro?.abort();disposeFissurePulses();disposeSpaceMist();disposeSceneParticles();disposeSpaceLens();super.onDestroy() }
 override fun onPause() { startupPaused=true;intro?.abort();saveLocalProject();sceneMotionLast=0L;active=false; frames.removeFrameCallback(ticker); appUpdates.stop(); super.onPause() }
}
EOF
mkdir -p app/src/main/res/xml
cat > app/src/main/res/xml/update_paths.xml <<'EOF'
<paths xmlns:android="http://schemas.android.com/apk/res/android"><files-path name="verified_updates" path="updates/"/></paths>
EOF
cat > app/src/main/java/com/starling/filament/AppUpdates.kt <<'EOF'
package com.starling.filament
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import java.security.MessageDigest
import org.json.JSONObject

class AppUpdates(private val activity:Activity) {
 private val handler=Handler(Looper.getMainLooper())
 private val base="https://raw.githubusercontent.com/xinminyu168-spec/starling-3d-studio/main/"
 private var busy=false
 private var running=false
 private var prompted=0L
 private var dialog:AlertDialog?=null
 private val tick=object:Runnable {
  override fun run(){if(!running)return;check(false);handler.postDelayed(this,30000)}
 }
 fun start(){if(running)return;running=true;handler.post(tick)}
 fun stop(){running=false;handler.removeCallbacks(tick)}
 private fun notify(s:String){Toast.makeText(activity,s,Toast.LENGTH_LONG).show()}
 private fun connect(url:String):HttpsURLConnection{
  val u=URL(url)
  require(u.protocol=="https" && u.userInfo==null && u.port==-1)
  require((u.host=="xinminyu168-spec.github.io" && u.path.startsWith("/starling-3d-studio/"))||(u.host=="raw.githubusercontent.com" && u.path.startsWith("/xinminyu168-spec/starling-3d-studio/main/")))
  return (u.openConnection() as HttpsURLConnection).apply{connectTimeout=15000;readTimeout=30000;instanceFollowRedirects=false;useCaches=false}
 }
 private fun manifest():JSONObject{
  val signer=certs(installed()).singleOrNull()?:error("无法识别应用签名")
  val name=when(signer){
   "065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba"->"app-update-v2.json"
   "393da066780f599c8151cbf70a564b72ff3e60f0bcd05aa38fa52f74dd60efe2"->"app-update.json"
   else->error("此安装签名没有正式更新渠道")
  }
  val c=connect(base+name+"?t="+System.currentTimeMillis())
  try{require(c.responseCode==200);return c.inputStream.use{ val out=java.io.ByteArrayOutputStream();val b=ByteArray(4096);while(true){val n=it.read(b);if(n<0)break;require(out.size()+n<=32768);out.write(b,0,n)};JSONObject(out.toString("UTF-8")) }}
  finally{c.disconnect()}
 }
 @Suppress("DEPRECATION")
 private fun version(p:android.content.pm.PackageInfo):Long=if(Build.VERSION.SDK_INT>=28)p.longVersionCode else p.versionCode.toLong()
 @Suppress("DEPRECATION")
 private fun certs(p:android.content.pm.PackageInfo):Set<String>{
  val a=if(Build.VERSION.SDK_INT>=28)p.signingInfo?.apkContentsSigners else p.signatures
  return a?.map{hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray()))}?.toSet()?:emptySet()
 }
 private fun hex(b:ByteArray)=b.joinToString(""){"%02x".format(it)}
 @Suppress("DEPRECATION")
 private fun installed():android.content.pm.PackageInfo=activity.packageManager.getPackageInfo(activity.packageName,if(Build.VERSION.SDK_INT>=28)PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES)
 @Suppress("DEPRECATION")
 private fun verify(f:File,v:Long){
  val info=activity.packageManager.getPackageArchiveInfo(f.absolutePath,if(Build.VERSION.SDK_INT>=28)PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES)?:error("无效 APK")
  val current=installed()
  require(info.packageName==activity.packageName && version(info)==v && v>version(current)){"版本或包名不匹配"}
  require(certs(info).isNotEmpty() && certs(info)==certs(current)){"签名不匹配"}
 }
 private data class ApprovedUpdate(val version:Long,val hash:String,val size:Long,val url:String)
 fun check(manual:Boolean)=check(manual,null)
 private fun check(manual:Boolean,approved:ApprovedUpdate?){
  if(busy){if(manual)notify("正在检查或下载更新");return}
  busy=true
  if(manual)notify("正在检查程序版本…")
  Thread{
   try{
    val j=manifest()
    require(j.optInt("schema",0)==1){"不支持的更新清单"}
    val signer=certs(installed()).singleOrNull()?:error("无法识别应用签名")
    if(signer=="065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba")require(j.optString("certificateSha256","")==signer){"更新渠道签名不匹配"}
    val v=j.optLong("versionCode",0)
    val current=installed()
    if(!j.optBoolean("enabled",false)||v<=version(current)){handler.post{busy=false;if(manual)notify("当前版本 "+current.versionName+" · "+(if(j.optBoolean("enabled",false))"已是最新版本" else "更新渠道暂未开放"))};return@Thread}
    val expected=j.getString("sha256").lowercase();require(expected.matches(Regex("[0-9a-f]{64}")))
    val size=j.getLong("size");require(size in 1L..900_000_000L)
    val url=j.getString("url")
    val parsed=URL(url)
    val prefix=if(signer=="065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba")"starling-new-v" else "starling-v"
    require(parsed.protocol=="https"&&parsed.host=="raw.githubusercontent.com"&&parsed.port==-1&&parsed.userInfo==null&&parsed.query==null&&parsed.ref==null&&parsed.path=="/xinminyu168-spec/starling-3d-studio/main/updates/"+prefix+v+".apk"){"更新下载地址不匹配"}
    val candidate=ApprovedUpdate(v,expected,size,url)
    if(approved==null){
     handler.post{
      busy=false
      if(!running||activity.isFinishing||activity.isDestroyed||dialog?.isShowing==true||(!manual&&prompted==v))return@post
      prompted=v
      val name=j.optString("versionName",v.toString())
      val note=j.optString("note","程序功能与渲染引擎更新").take(300)
      dialog=AlertDialog.Builder(activity).setTitle("发现新版本 "+name)
       .setMessage(note+"\n下载大小："+String.format(java.util.Locale.CHINA,"%.1f MB",size/1000000.0)+"\n点击立即更新后才开始下载。")
       .setNegativeButton("稍后",null).setPositiveButton("立即更新"){_,_->check(true,candidate)}.show()
     }
     return@Thread
    }
    require(candidate==approved){"云端安装包信息已改变，请重新检查"}
    StudioAssets.prepare(activity)
    val dir=File(activity.filesDir,"updates").apply{mkdirs()}
    val out=File(dir,"update-"+v+".apk")
    fun hash(f:File):String{val md=MessageDigest.getInstance("SHA-256");f.inputStream().use{val b=ByteArray(65536);while(true){val n=it.read(b);if(n<0)break;md.update(b,0,n)}};return hex(md.digest())}
    if(!out.exists()||out.length()!=size||hash(out)!=expected){
     require(dir.usableSpace>size+20_000_000L){"存储空间不足"}
     handler.post{notify("发现新版本，正在下载")}
     val temp=File(dir,"update-"+v+".part.apk")
     val c=connect(url)
     try{
      require(c.responseCode==200)
      val md=MessageDigest.getInstance("SHA-256");var total=0L
      c.inputStream.use{input->temp.outputStream().use{output->val b=ByteArray(65536);while(true){val n=input.read(b);if(n<0)break;total+=n;require(total<=size);output.write(b,0,n);md.update(b,0,n)}}}
      require(total==size&&hex(md.digest())==expected){"文件校验失败"}
      verify(temp,v)
      if(out.exists())out.delete()
      require(temp.renameTo(out))
     }finally{c.disconnect();temp.delete()}
    }
    verify(out,v)
    handler.post{busy=false;if(!activity.isFinishing&&!activity.isDestroyed&&running){prompted=v;showInstall(out,v)}}
   }catch(e:Exception){handler.post{busy=false;if(manual)notify("更新失败："+(e.message?:"网络异常"))}}
  }.start()
 }
 private fun showInstall(f:File,v:Long){
  if(dialog?.isShowing==true)return
  dialog=AlertDialog.Builder(activity).setTitle("新版本已下载").setMessage("已校验安装包及原应用签名。确认后覆盖安装，保留应用数据。").setNegativeButton("稍后",null).setPositiveButton("安装"){_,_->
   if(Build.VERSION.SDK_INT>=26&&!activity.packageManager.canRequestPackageInstalls()){
    prompted=0L
    activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.packageName)))
   }else{
    val uri=FileProvider.getUriForFile(activity,activity.packageName+".updates",f)
    try{activity.startActivity(Intent(Intent.ACTION_INSTALL_PACKAGE).setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).apply{clipData=android.content.ClipData.newRawUri("APK",uri)})}
    catch(e:Exception){prompted=0L;notify("无法启动系统安装器")}
   }
  }.show()
 }
}
EOF
cat > app/src/main/java/com/starling/filament/IrisPatch.kt <<'EOF'
package com.starling.filament
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.zip.InflaterInputStream
import android.util.Base64
// Derived, opt-in cache. Never mutate the canonical resource.
object IrisPatch {
 private const val SOURCE="97c80d3a7f5b8e6412687ab30574fa4efdb5cd4db0a3115356de426ae411e379"
 private const val OUTPUT="e77bea914c1c4f804a0d61f5b17167422e522f02085c772bf4100b8f5dd343e5"
 private const val HEADER="eNrdl91uIjcUx1GlfYFe9RLNVS9oah9/jM1dNt20qbJhFVBUqYoiAw5xO8wgM+xmhXiCfZ++Q9+nD9DjYUImM4EN3VQr5SbCxufn8z8f5mSSDI6/abVa3//96dU/37Zav/Z7Z8vIzOc2j7rL6L31c5elUTeCAxJ1oolNrTd55nGnnxufuHTSvmDtkUnHbmxy257iH+9M0p4Zn7s8GK860XyEhlGXlJ/mUff3ZZRm4+ITuVxddjarZTS185vibGqmaBT1vJu4FJGjG+PNCPlRMAjHSouZd1O86325NHnu3XCRh+UyetfrnwxOemcF8qx3/vbwNOrSTjR489tRr3f+0xWJuoA+OpQwCiYc2aUKtFl1vhgoqkD6DEBZBcIzAOMqkD0DUFWB/BmAugqUzwCkpEqMV0UR3m2UBbquv5+Lok+w/GdD/9bmJknc6DxbTG6wkovLh2Zuj7Ik8wN7my+8DXt4kb0t6gcrtWbTPEYrx46xxkOHoff+zmKztwqd4qcmaTIgdJdJQp8dCIEHx9limNi+G9tx1M39woawlaL6f7r0atO2L0vbL8b5l6rtdbKwV9dm6N3opUp8Z1ya2/EVPu9J8lJFFjpeqrgT7+b32q6+1gNKDsgjKsmBFE8UCvvp/Mpv6v8kF38W3dRMytlquLi+tv7C2Q/rQclN7eDjLASjOPTjHzM7iUKIqgfFIwdnafOc3ApEJ/K172s35tnCj8qJ0kxnifXlqHb3Bd32BTz44nKzKmdPMzl2SRgxuzqGMHS4dLOhFc5JH7yZ9cP4wHW5GpSrADMjHC7mmW8GCz0dZdNZlto0XwsUFGTYXKR5IICUHIn5WvzFmyMWFdcj6QdywIniGrQCpmLBIe6EbOM+UK6kFJpxRSglNC6mmNswVj9mo2P8qGMiCRAmBHQeI9TTQv+D63UG7M2ABoM9xhAbhlCKaiE3jP7R4enheYMS76YwACG1rlPuUkE38V27LBvRUrv5oISMxTY8VPGgFG/g9WfwRABj2/D8gfeC6GauyW6+5lpq2MZXn40Opbv5FKjggmy7gGwu0JpiHC/3zC7lfGtmNUB83z5AONEhXsOPue1dXxf/EVPQBGIt98y5ZNsvJbrSsxRVxaR+KcXeJcVbdX9n9YEpHpeqRbk8tekkvwleM6pjGZQbPwkHGGYR7kU0APcWX8YBLpkWoB5yFFBGY/l0DMOmwRDU3AGGmwpq7rAdHCGZIg138N0DQfkOO0mpYoTX7heaKqrULrsY31NgUPObo3y+S6/U6A8LEXoYfk0Yi+HpejE4NI55TW+oJ0zKHhgmJMEKrGeRaLYPhTNFZT0YLMZfVan2wGDMsTVJPYcSt0kds2mZsl0qFhoTChDaatVut7/769Or1ydnrX8BeUggBA=="
 private fun sha(f:File):String{
  val md=MessageDigest.getInstance("SHA-256")
  f.inputStream().use{input->val b=ByteArray(65536);while(true){val n=input.read(b);if(n<0)break;md.update(b,0,n)}}
  return md.digest().joinToString(""){"%02x".format(it)}
 }
 @Synchronized fun prepare(src:File,dir:File):File{
  require(src.length()==93046212L&&sha(src)==SOURCE){"原模型版本不匹配"}
  val dst=File(dir,"iris-test-v1.glb")
  if(dst.length()==93047080L&&sha(dst)==OUTPUT)return dst
  require(dir.usableSpace>110_000_000L){"缓存空间不足"}
  val tmp=File(dir,"iris-test-v1.part")
  try{
   val head=InflaterInputStream(Base64.decode(HEADER,Base64.DEFAULT).inputStream()).use{it.readBytes()}
   require(head.size==4880)
   RandomAccessFile(src,"r").use{input->
    tmp.outputStream().buffered(65536).use{out->
     out.write(head)
     val buf=ByteArray(65536)
     fun copy(from:Long,to:Long){
      require(from>=0&&to>=from&&to<=93042200L)
      input.seek(4012L+from)
      var n=to-from
      while(n>0){val c=minOf(n,buf.size.toLong()).toInt();input.readFully(buf,0,c);out.write(buf,0,c);n-=c}
     }
     var pos=0L
     fun split(off:Long,count:Int,ids:IntArray){
      require(ids.isNotEmpty()&&ids.all{it in 0 until count}&&ids.toList().zipWithNext().all{it.first<it.second})
      copy(pos,off)
      var start=0
      for(i in ids){copy(off+start*12L,off+i*12L);start=i+1}
      copy(off+start*12L,off+count*12L)
      for(i in ids)copy(off+i*12L,off+(i+1)*12L)
      pos=off+count*12L
     }
     split(69514376L,1075281,((520039..520065).toList()+listOf(520081,520084,520085,520086,520087,520088,520089,520090,520091,520092,520093,520094,520095,520097,520098,520099,520103,520150,520157,520159,520163)).toIntArray())
     split(82417748L,95246,intArrayOf(39528,39530,39531,39532,39533,39534,39543,39544,39545,39546,39547,39548,39549,39550,39611,39612,39613,39614,39615,39616,39684))
     copy(pos,93042200L)
    }
   }
   require(tmp.length()==93047080L&&sha(tmp)==OUTPUT){"虹膜缓存校验失败"}
   if(dst.exists())require(dst.delete())
   require(tmp.renameTo(dst)){"虹膜缓存写入失败"}
   return dst
  }finally{tmp.delete()}
 }
}
EOF
cat > app/src/main/java/com/starling/filament/ModelFiles.kt <<'EOF'
package com.starling.filament
import android.content.Context
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import org.json.JSONObject

object ModelFiles {
 private const val MAX=150_000_000L
 private fun dir(c:Context)=File(c.filesDir,"user-models")
 private fun hex(b:ByteArray)=b.joinToString(""){"%02x".format(it)}
 fun list(c:Context):List<File> = (dir(c).listFiles()?:emptyArray<File>()).filter{it.isFile&&it.name.matches(Regex("[0-9a-f]{64}\\.glb"))}.sortedByDescending{it.lastModified()}
 fun verify(f:File){
  val size=f.length()
  require(size in 28L..MAX){"仅支持不超过 150 MB 的 GLB"}
  RandomAccessFile(f,"r").use{r->
   fun read()=Integer.reverseBytes(r.readInt())
   require(read()==0x46546c67&&read()==2&&read().toLong()==size){"GLB 2.0 文件头错误"}
   val n=read();require(n in 2..4_000_000&&n%4==0&&20L+n+8<=size&&read()==0x4e4f534a){"GLB JSON 块错误"}
   val b=ByteArray(n);r.readFully(b)
   val doc=JSONObject(String(b,Charsets.UTF_8).trim())
   require(doc.getJSONObject("asset").getString("version")=="2.0")
   val bin=read();require(bin>=0&&bin%4==0&&read()==0x004e4942&&r.filePointer+bin==size){"GLB 二进制块错误"}
   val buffers=doc.getJSONArray("buffers");require(buffers.length()==1){"只支持自包含 GLB"}
   val buffer=buffers.getJSONObject(0)
   require(!buffer.has("uri")&&buffer.getLong("byteLength") in 1L..bin.toLong()&&bin-buffer.getLong("byteLength")<=3){"不支持外部缓冲"}
   val views=doc.optJSONArray("bufferViews")?:org.json.JSONArray()
   require(views.length()<=50000)
   for(i in 0 until views.length()){
    val v=views.getJSONObject(i);val offset=v.optLong("byteOffset",0);val length=v.getLong("byteLength")
    require(v.getInt("buffer")==0&&offset in 0L..bin.toLong()&&length in 1L..(buffer.getLong("byteLength")-offset)){"缓冲区范围错误"}
   }
   val images=doc.optJSONArray("images")?:org.json.JSONArray();require(images.length()<=64)
   var pixels=0L
   val dataStart=28L+n
   for(i in 0 until images.length()){
    val image=images.getJSONObject(i)
    require(!image.has("uri")&&image.getString("mimeType") in listOf("image/png","image/jpeg")){"仅支持内嵌 PNG/JPEG 贴图"}
    val v=views.getJSONObject(image.getInt("bufferView"))
    val len=v.getInt("byteLength");require(len in 1..32_000_000){"贴图编码体积超限"}
    val bytes=ByteArray(len);r.seek(dataStart+v.optLong("byteOffset",0));r.readFully(bytes)
    val opt=android.graphics.BitmapFactory.Options().apply{inJustDecodeBounds=true}
    android.graphics.BitmapFactory.decodeByteArray(bytes,0,len,opt)
    require(opt.outWidth in 1..8192&&opt.outHeight in 1..8192){"贴图尺寸超限或格式错误"}
    pixels+=opt.outWidth.toLong()*opt.outHeight;require(pixels<=100_663_296L){"贴图总像素超限"}
   }
   val meshes=doc.getJSONArray("meshes");require(meshes.length() in 1..2048){"网格数量异常"}
   val access=doc.getJSONArray("accessors");require(access.length() in 1..50000)
   var vertices=0L;var triangles=0L;var primitives=0
   for(i in 0 until meshes.length()){
    val ps=meshes.getJSONObject(i).getJSONArray("primitives")
    for(k in 0 until ps.length()){
     primitives++;require(primitives<=8192)
     val p=ps.getJSONObject(k)
     val count=access.getJSONObject(p.getJSONObject("attributes").getInt("POSITION")).getLong("count")
     require(count in 1L..5_000_000L)
     vertices+=count;require(vertices<=12_000_000L){"顶点预算超限"}
     val indexed=if(p.has("indices"))access.getJSONObject(p.getInt("indices")).getLong("count") else count
     require(indexed in 1L..18_000_000L)
     triangles+=indexed;require(triangles<=30_000_000L){"索引预算超限"}
    }
   }
   require(primitives>0)
  }
 }
 @Synchronized fun install(c:Context,input:InputStream):File{
  val d=dir(c).apply{mkdirs()}
  require(d.usableSpace>MAX+10_000_000L){"可用空间不足"}
  val temp=File.createTempFile("incoming-",".part",d)
  try{
   val md=MessageDigest.getInstance("SHA-256");var total=0L
   temp.outputStream().use{out->val b=ByteArray(65536);while(true){val n=input.read(b);if(n<0)break;total+=n;require(total<=MAX){"模型超过 150 MB"};md.update(b,0,n);out.write(b,0,n)};out.fd.sync()}
   verify(temp)
   val dst=File(d,hex(md.digest())+".glb")
   if(dst.exists()){
    val existing=MessageDigest.getInstance("SHA-256")
    dst.inputStream().use{stream->val b=ByteArray(65536);while(true){val n=stream.read(b);if(n<0)break;existing.update(b,0,n)}}
    require(dst.length()==total&&hex(existing.digest())==dst.nameWithoutExtension){"本地模型文件损坏"}
   }else android.system.Os.rename(temp.absolutePath,dst.absolutePath)
   return dst
  }finally{temp.delete()}
 }
}
EOF
cat > app/src/main/java/com/starling/filament/ModelHierarchy.kt <<'EOF'
package com.starling.filament
import org.json.JSONObject

// Stable source glTF node indices. No geometry, transforms, skin or animation references changed.
object ModelHierarchy {
 data class Node(val name:String,val parent:Int,val children:List<Int>)
 data class Row(val id:Int,val depth:Int)
 class Tree(val nodes:List<Node>){
  fun ancestors(id:Int):Set<Int>{
   val result=linkedSetOf<Int>();var p=nodes[id].parent
   while(p>=0&&result.add(p))p=nodes[p].parent
   return result
  }
  fun descendants(id:Int):Set<Int>{
   val result=linkedSetOf<Int>();val stack=java.util.ArrayDeque<Int>();stack.push(id)
   while(!stack.isEmpty()){val n=stack.pop();if(result.add(n))for(child in nodes[n].children)stack.push(child)}
   return result
  }
  fun visible(hidden:Set<Int>,solo:Int=-1):BooleanArray{
   val result=BooleanArray(nodes.size);val stack=java.util.ArrayDeque<Int>()
   for(i in nodes.indices)if(nodes[i].parent<0){result[i]=i !in hidden;stack.push(i)}
   while(!stack.isEmpty()){val n=stack.pop();for(child in nodes[n].children){result[child]=result[n]&&child !in hidden;stack.push(child)}}
   if(solo in nodes.indices){val branch=descendants(solo);for(i in result.indices)if(i !in branch)result[i]=false}
   return result
  }
  fun isolate(id:Int):Set<Int>{
   val keep=descendants(id)+ancestors(id)
   return nodes.indices.filter{it !in keep}.toSet()
  }
  fun rows(renderable:Set<Int>):List<Row>{
   val keep=mutableSetOf<Int>()
   for(id in renderable){var p=id;while(p>=0&&keep.add(p))p=nodes[p].parent}
   val result=mutableListOf<Row>();val stack=java.util.ArrayDeque<Row>()
   for(i in nodes.indices.reversed())if(nodes[i].parent<0&&i in keep)stack.push(Row(i,0))
   while(!stack.isEmpty()){val row=stack.pop();result.add(row);for(child in nodes[row.id].children.asReversed())if(child in keep)stack.push(Row(child,row.depth+1))}
   return result
  }
 }
 fun parse(doc:JSONObject):Tree{
  val a=doc.optJSONArray("nodes")?:return Tree(emptyList())
  require(a.length()<=16384){"几何节点数量超限"}
  val parents=IntArray(a.length()){-1}
  val children=List(a.length()){i->
   val c=a.getJSONObject(i).optJSONArray("children")
   List(c?.length()?:0){j->
    val id=c!!.getInt(j);require(id in parents.indices&&id!=i&&parents[id]<0){"无效节点父子关系"};parents[id]=i;id
   }
  }
  val nodes=List(a.length()){i->Node(a.getJSONObject(i).optString("name","").ifBlank{"部件 "+(i+1)},parents[i],children[i])}
  val queue=java.util.ArrayDeque<Int>();for(i in parents.indices)if(parents[i]<0)queue.add(i)
  var count=0
  while(!queue.isEmpty()){val id=queue.remove();count++;for(child in children[id])queue.add(child)}
  require(count==nodes.size){"节点层级存在循环"}
  return Tree(nodes)
 }
 fun renameNodes(doc:JSONObject){
  parse(doc)
  val a=doc.optJSONArray("nodes")?:return
  for(i in 0 until a.length())a.getJSONObject(i).put("name","Starling_node_"+i)
 }
}
EOF
cat > app/src/main/java/com/starling/filament/ProjectArchive.kt <<'EOF'
package com.starling.filament
import android.content.Context
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import org.json.JSONObject

// Explicit user-owned backup, not a signed resource update. No executable content.
object ProjectArchive {
 private const val MAX=150_000_000L
 private const val META=262144
 data class Snapshot(val file:File,val name:String,val state:JSONObject)
 private fun hash(bytes:ByteArray)=MessageDigest.getInstance("SHA-256").digest(bytes).joinToString(""){"%02x".format(it)}
 private fun digest(file:File):String{
  val md=MessageDigest.getInstance("SHA-256")
  file.inputStream().use{input->val b=ByteArray(65536);while(true){val n=input.read(b);if(n<0)break;md.update(b,0,n)}}
  return md.digest().joinToString(""){"%02x".format(it)}
 }
 private fun safeName(name:String)=name.replace(Regex("[^\\p{L}\\p{N}._ -]"),"_").take(96).ifBlank{"model.glb"}.let{if(it.endsWith(".glb",true))it else it+".glb"}
 fun normalize(state:JSONObject):JSONObject{
  require(state.optInt("schema",0)==1){"不支持的工程版本"}
  val result=JSONObject().put("schema",1)
  fun number(key:String,default:Double,lo:Double,hi:Double){val n=state.optDouble(key,default);require(n.isFinite()&&n>=lo-0.000001&&n<=hi+0.000001){"渲染参数超限："+key};result.put(key,n.coerceIn(lo,hi))}
  number("exposure",1.04,.55,1.7);number("key",1.0,0.0,2.0);number("ambient",1.0,0.0,2.0)
  number("rough",1.13,.65,1.6);number("normal",.38,0.0,1.0);number("reflect",.85,0.0,2.0)
  number("skin",.55,0.0,1.0);number("pores",.35,0.0,1.0);number("quality",2.0,0.0,2.0)
  number("lightProfile",4.0,0.0,5.0);number("yaw",0.0,-360.0,360.0);number("pitch",0.0,-85.0,85.0)
  number("zoom",1.0,.3,2.5);number("x",0.0,-1.5,1.5);number("y",0.0,-1.5,1.5)
  for(key in listOf("flat","cinematic","detailAA","lensZoom"))result.put(key,state.optBoolean(key,key=="cinematic"||key=="lensZoom"))
  val effects=JSONObject()
  state.optJSONObject("effects")?.let{e->
   require(e.length()<=2048)
   for(key in e.keys()){
    require(key.toIntOrNull()?.let{it in 0..2047&&it.toString()==key}==true){"无效材质层编号"}
    val value=e.getString(key);require(value in listOf("skin","hair","cloth","shell","eye","metal")){"未知材质效果"}
    effects.put(key,value)
   }
  }
  val hidden=org.json.JSONArray();val seen=mutableSetOf<Int>()
  state.optJSONArray("hiddenLayers")?.let{a->require(a.length()<=2048);for(i in 0 until a.length()){val id=a.getInt(i);require(id in 0..2047&&seen.add(id)){"隐藏材质编号非法"};hidden.put(id)}}
  val strengths=JSONObject();state.optJSONObject("layerStrengths")?.let{o->require(o.length()<=2048);for(key in o.keys()){require(key.toIntOrNull()?.let{it in 0..2047&&it.toString()==key}==true);val v=o.getDouble(key);require(v.isFinite()&&v in 0.0..1.0){"强度超限"};strengths.put(key,v)}}
  val nodes=org.json.JSONArray();val nodeSeen=mutableSetOf<Int>()
  state.optJSONArray("hiddenNodes")?.let{a->require(a.length()<=16384);for(i in 0 until a.length()){val id=a.getInt(i);require(id in 0..16383&&nodeSeen.add(id)){"隐藏几何编号非法"};nodes.put(id)}}
  val solo=state.optInt("soloNode",-1);require(solo in -1..16383){"隔离几何编号非法"}
  return result.put("effects",effects).put("hiddenLayers",hidden).put("layerStrengths",strengths).put("hiddenNodes",nodes).put("soloNode",solo)
 }
 fun write(snapshot:Snapshot,output:OutputStream){
  val file=snapshot.file;ModelFiles.verify(file)
  val sha=digest(file);require(file.name==sha+".glb"){"源模型校验失败"}
  val state=normalize(snapshot.state).toString().toByteArray(Charsets.UTF_8);require(state.size<=META)
  val manifest=JSONObject().put("format","starling-project").put("schema",1).put("name",safeName(snapshot.name))
   .put("modelBytes",file.length()).put("modelSha256",sha).put("stateSha256",hash(state))
  ZipOutputStream(output).use{zip->
   fun entry(name:String,bytes:ByteArray){zip.putNextEntry(ZipEntry(name));zip.write(bytes);zip.closeEntry()}
   entry("manifest.json",manifest.toString().toByteArray(Charsets.UTF_8))
   entry("project.json",state)
   zip.putNextEntry(ZipEntry("model.glb"));file.inputStream().use{it.copyTo(zip,65536)};zip.closeEntry()
  }
 }
 fun read(c:Context,input:InputStream):Snapshot{
  require(c.cacheDir.usableSpace>MAX*2+10_000_000L){"可用空间不足"}
  val temp=File.createTempFile("starling-project-",".part",c.cacheDir)
  try{
   val data=mutableMapOf<String,ByteArray>();val seen=mutableSetOf<String>()
   ZipInputStream(input).use{zip->
    while(true){
     val e=zip.nextEntry?:break
     require(!e.isDirectory&&e.name in setOf("manifest.json","project.json","model.glb")&&seen.add(e.name)){"工程条目非法或重复"}
     val limit=if(e.name=="model.glb")MAX else META.toLong()
     val buffer=ByteArray(65536);var count=0L
     fun copy(out:OutputStream){while(true){val n=zip.read(buffer);if(n<0)break;count+=n;require(count<=limit){"工程条目超限"};out.write(buffer,0,n)}}
     if(e.name=="model.glb"){temp.outputStream().use{copy(it)}}else{val out=ByteArrayOutputStream();copy(out);data[e.name]=out.toByteArray()}
     zip.closeEntry()
    }
   }
   require(seen==setOf("manifest.json","project.json","model.glb")){"工程缺少必要文件"}
   val manifest=JSONObject(String(data.getValue("manifest.json"),Charsets.UTF_8))
   require(manifest.getString("format")=="starling-project"&&manifest.getInt("schema")==1)
   require(temp.length()==manifest.getLong("modelBytes")&&digest(temp)==manifest.getString("modelSha256")){"工程模型哈希不一致"}
   val raw=data.getValue("project.json");require(hash(raw)==manifest.getString("stateSha256")){"工程参数哈希不一致"}
   val state=normalize(JSONObject(String(raw,Charsets.UTF_8)))
   ModelFiles.verify(temp)
   val file=temp.inputStream().use{ModelFiles.install(c,it)}
   return Snapshot(file,safeName(manifest.getString("name")),state)
  }finally{temp.delete()}
 }
}
EOF
cat > app/src/main/java/com/starling/filament/SignedAssets.kt <<'EOF'
package com.starling.filament
import android.content.Context
import android.content.pm.PackageManager
import android.util.Base64
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.security.Signature
import java.security.cert.CertificateFactory
import java.util.zip.ZipInputStream
import com.starling.intro.*
import org.json.JSONObject

// Opt-in offline asset updates. No network location or executable content.
object SignedAssets {
 private const val CERT="065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba"
 data class Spec(val id:Int,val size:Long,val hash:String)
 private fun dir(c:Context)=File(c.filesDir,"studio-candidates")
 private fun model(c:Context,id:Int)=File(dir(c),"candidate-"+id+".glb")
 private fun meta(c:Context,id:Int)=File(dir(c),"candidate-"+id+".signed.json")
 private fun introDir(c:Context)=File(c.filesDir,"studio-intro")
 private fun shardModel(c:Context,ch:String,hash:String)=File(introDir(c),"shards-"+ch+"-"+hash+".glb")
 private fun shardMeta(c:Context,ch:String)=File(introDir(c),"shards-"+ch+".signed.json")
 private fun hex(b:ByteArray)=b.joinToString(""){"%02x".format(it)}
 private fun digest(f:File):String{
  val md=MessageDigest.getInstance("SHA-256")
  f.inputStream().use{input->val b=ByteArray(65536);while(true){val n=input.read(b);if(n<0)break;md.update(b,0,n)}}
  return hex(md.digest())
 }
 private fun small(input:InputStream,limit:Int):ByteArray{
  val out=java.io.ByteArrayOutputStream();val b=ByteArray(4096)
  while(true){val n=input.read(b);if(n<0)break;require(out.size()+n<=limit){"清单过大"};out.write(b,0,n)}
  return out.toByteArray()
 }
 @Suppress("DEPRECATION")
 private fun verified(c:Context,raw:ByteArray):AssetSpec{
  require(raw.size<=32768)
  val env=JSONObject(String(raw,Charsets.UTF_8))
  val payload=Base64.decode(env.getString("payload"),Base64.NO_WRAP)
  val sig=Base64.decode(env.getString("signature"),Base64.NO_WRAP)
  require(payload.size in 1..8192&&sig.size in 128..1024)
  val pkg=c.packageManager.getPackageInfo(c.packageName,if(android.os.Build.VERSION.SDK_INT>=28)PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES)
  val signer=(if(android.os.Build.VERSION.SDK_INT>=28)pkg.signingInfo?.apkContentsSigners else pkg.signatures)?.singleOrNull()?:error("签名证书不可用")
  val der=signer.toByteArray()
  require(hex(MessageDigest.getInstance("SHA-256").digest(der))==CERT){"非正式版签名"}
  val pub=CertificateFactory.getInstance("X.509").generateCertificate(der.inputStream()).publicKey
  require(Signature.getInstance("SHA256withRSA").apply{initVerify(pub);update(payload)}.verify(sig)){"资产签名无效"}
  val j=JSONObject(String(payload,Charsets.UTF_8))
  val v=if(android.os.Build.VERSION.SDK_INT>=28)pkg.longVersionCode else pkg.versionCode.toLong()
  return ManifestRules.check(PayloadFields(j.getInt("schema"),j.getString("package"),j.getString("profile"),j.getInt("minAppVersion"),j.getInt("id"),j.getLong("size"),j.getString("sha256"),j.getString("sourceSha256"),if(j.has("characterId"))j.getString("characterId") else null),v)
 }
 fun read(c:Context,id:Int):Spec{
  require(id in 5..999999)
  val a=verified(c,meta(c,id).inputStream().use{small(it,32768)})
  require(a.profile=="semantic8"&&a.id==id)
  return Spec(a.id,a.size,a.sha256)
 }
 fun introShards(c:Context,characterId:String):File?=runCatching{
  val a=verified(c,shardMeta(c,characterId).inputStream().use{small(it,32768)})
  val f=shardModel(c,characterId,a.sha256)
  f.takeIf{a.profile=="shards1"&&a.characterId==characterId&&it.length()==a.size&&digest(it)==a.sha256}
 }.getOrNull()
 fun ids(c:Context):List<Int> =(dir(c).listFiles()?:emptyArray<File>()).mapNotNull{f->
  Regex("candidate-([0-9]+)\\.signed\\.json").matchEntire(f.name)?.groupValues?.get(1)?.toIntOrNull()
 }.filter{id->runCatching{val s=read(c,id);model(c,id).length()==s.size}.getOrDefault(false)}.sorted()
 @Synchronized fun install(c:Context,input:InputStream):AssetSpec{
  val d=dir(c).apply{mkdirs()}
  val staged=File.createTempFile("asset-",".part",d)
  val descriptor=File.createTempFile("meta-",".part",d)
  try{
   ZipInputStream(java.io.BufferedInputStream(input)).use{z->
    val first=z.nextEntry?:error("空资产包")
    require(first.name=="manifest.json"&&!first.isDirectory){"首项必须是签名清单"}
    val raw=small(z,32768)
    val spec=verified(c,raw)
    z.closeEntry()
    require(d.usableSpace>spec.size+10_000_000L){"空间不足"}
    val shard=spec.profile=="shards1"
    val dst=if(shard)shardModel(c,spec.characterId!!,spec.sha256) else model(c,spec.id)
    val mdst=if(shard)shardMeta(c,spec.characterId!!) else meta(c,spec.id)
    dst.parentFile!!.mkdirs()
    if(!shard)require(!mdst.exists()||read(c,spec.id).let{it.id==spec.id&&it.size==spec.size&&it.hash==spec.sha256}){"资产编号已占用，请使用新编号"}
    val second=z.nextEntry?:error("缺少模型")
    require(second.name=="model.glb"&&!second.isDirectory){"资产包条目错误"}
    val md=MessageDigest.getInstance("SHA-256");var total=0L
    staged.outputStream().use{out->val b=ByteArray(65536);while(true){val n=z.read(b);if(n<0)break;total+=n;require(total<=spec.size){"模型长度超限"};md.update(b,0,n);out.write(b,0,n)};out.fd.sync()}
    require(total==spec.size&&hex(md.digest())==spec.sha256){"模型哈希不匹配"}
    z.closeEntry();require(z.nextEntry==null){"不允许额外条目"}
    java.io.RandomAccessFile(staged,"r").use{f->require(Integer.reverseBytes(f.readInt())==0x46546c67&&Integer.reverseBytes(f.readInt())==2&&Integer.reverseBytes(f.readInt()).toLong()==total){"无效 GLB"}}
    if(shard)android.system.Os.rename(staged.absolutePath,dst.absolutePath)
    else if(dst.exists()){require(dst.length()==spec.size&&digest(dst)==spec.sha256){"模型编号冲突"}}
    else android.system.Os.rename(staged.absolutePath,dst.absolutePath)
    if(shard||!mdst.exists()){
     descriptor.outputStream().use{it.write(raw);it.fd.sync()}
     android.system.Os.rename(descriptor.absolutePath,mdst.absolutePath)
    }
    return spec
   }
  }finally{staged.delete();descriptor.delete()}
 }
}
EOF
cat > app/src/main/java/com/starling/filament/StudioAssets.kt <<'EOF'
package com.starling.filament
import android.content.Context
import java.io.File
import java.security.MessageDigest
object StudioAssets {
 private val expected=mapOf(
 "viewer.html" to (174910L to "9bffc2df459eebf0bbd871416c811de379bb069938904d10ebf127fb89621376"),
 "studio_env.rgba" to (917504L to "685a171c95fb12ac87563bfd9aee2909ade1450654cedac6d2f710db80cf2efc"),
 "reference.png" to (111244L to "fd04e1f6d3bf8cb10e9865215b52cebc1ec8da852d80bf6b717f0e51bbd6b9fa"),
 "full.glb" to (69516136L to "e094d87c9de30b26d67c7089dac00cf159a4ca9966530f1ef938378c06e55ee6"),
 "mobile.glb" to (14004536L to "d55824a6514a6ab52f0e3d9d0cc0ed9ba3d346207d64e60595326db912fd66f4"),
 "original_source.zip" to (59564696L to "80e95e1adfbc05cda5c527e1d8bc3780feb85806893ae5a1c6cb05570664f27d"),
 "native_full.glb" to (93046212L to "97c80d3a7f5b8e6412687ab30574fa4efdb5cd4db0a3115356de426ae411e379")
 )
 private fun directory(c:Context)=File(c.filesDir,"studio-assets")
 @Synchronized fun prepare(c:Context){
  val dir=directory(c).apply{mkdirs()}
  for((name,spec) in expected){
   val dst=File(dir,name)
   if(dst.exists()&&dst.length()==spec.first)continue
   require(dir.usableSpace>spec.first+10_000_000L){"可用空间不足"}
   val tmp=File(dir,name+".part")
   try{
    val md=MessageDigest.getInstance("SHA-256")
    c.assets.open(name).use{input->tmp.outputStream().use{output->val b=ByteArray(65536);var total=0L;while(true){val n=input.read(b);if(n<0)break;total+=n;require(total<=spec.first);md.update(b,0,n);output.write(b,0,n)};require(total==spec.first)}}
    require(md.digest().joinToString(""){"%02x".format(it)}==spec.second){"内置素材校验失败："+name}
    if(dst.exists())dst.delete()
    require(tmp.renameTo(dst))
   }finally{tmp.delete()}
  }
 }
 // Restore only the immutable, hash-pinned assets, never arbitrary files or preferences.
 @Synchronized fun importBackup(c:Context,input:java.io.InputStream){
  val dir=directory(c)
  val staged=File(c.filesDir,"studio-assets-import")
  val old=File(c.filesDir,"studio-assets-previous")
  // Recover a previous interrupted rename; do not overwrite any preexisting backup.
  if(!dir.exists()&&old.exists())require(old.renameTo(dir)){"上次恢复未完成"}
  require(!old.exists()){"存在旧素材保护副本，请先保留并检查"}
  require(staged.deleteRecursively()&&staged.mkdirs()){"无法准备恢复目录"}
  require(staged.usableSpace>expected.values.sumOf{it.first}+10_000_000L){"可用空间不足"}
  try{
   val seen=mutableSetOf<String>()
   java.util.zip.ZipInputStream(java.io.BufferedInputStream(input)).use{zip->
    while(true){
     val entry=zip.nextEntry?:break
     val name=entry.name
     val spec=expected[name]?:error("不允许的备份条目："+name)
     require(!entry.isDirectory&&seen.add(name)){"重复或无效素材："+name}
     val md=MessageDigest.getInstance("SHA-256")
     File(staged,name).outputStream().use{out->
      val buf=ByteArray(65536);var total=0L
      while(true){val n=zip.read(buf);if(n<0)break;total+=n;require(total<=spec.first){"素材大小超限："+name};md.update(buf,0,n);out.write(buf,0,n)}
      require(total==spec.first){"素材长度不一致："+name}
     }
     require(md.digest().joinToString(""){"%02x".format(it)}==spec.second){"素材哈希不一致："+name}
     zip.closeEntry()
    }
   }
   require(seen==expected.keys){"缺少必需素材"}
   if(dir.exists())require(dir.renameTo(old)){"无法保护旧素材"}
   if(!staged.renameTo(dir)){
    if(old.exists())old.renameTo(dir)
    error("无法提交已校验素材")
   }
   if(old.exists())old.deleteRecursively()
  }finally{staged.deleteRecursively()}
 }
 fun file(c:Context,name:String):File{
  val spec=expected[name]?:error("未知资源")
  val f=File(directory(c),name)
  require(f.exists()&&f.length()==spec.first){"本地素材未准备："+name}
  return f
 }
}
EOF
cat > app/src/main/java/com/starling/filament/ShatterIntro.kt <<'EOF'
package com.starling.filament
import android.app.Activity
import android.opengl.Matrix
import com.google.android.filament.*
import com.google.android.filament.gltfio.AssetLoader
import com.google.android.filament.gltfio.FilamentAsset
import com.google.android.filament.gltfio.ResourceLoader
import com.google.android.filament.gltfio.UbershaderProvider
import com.google.android.filament.utils.ModelViewer
import com.starling.intro.*
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.*

// Shatter -> reassemble intro and its reverse transition. Intro content renders on layer 2; the display
// model keeps layer 1 and is only hidden (never destroyed) until the first flash frame swaps it in.
// ModelViewer keeps its AssetLoader private, so the shard asset gets its own loader and resource loader.
class ShatterIntro(
 private val activity:Activity,
 private val viewer:ModelViewer,
 private val shards:File?,
 private val onSwap:()->Unit,
 private val onDone:()->Unit,
 // Display pose about the (0,0,-4) pivot, the same matrix MainActivity applies before baseTransform.
 private val pose:()->FloatArray={FloatArray(16).also{Matrix.setIdentityM(it,0)}}
){
 private companion object{
  const val SEED=20261128
  const val LAYER=0x2
  const val STAGE_SCALE=.6f
  const val SHARD_DRIFT=1.6f
  const val SLAB_DRIFT=2.5f
  const val GLOWS=160
 }
 private val engine=viewer.engine
 private val tm=engine.transformManager
 private val rm=engine.renderableManager
 private val timeline=IntroTimeline()
 // The dolly lands when FLASH begins so shards and the display model coincide at the swap.
 private val camEnd=(timeline.stageSec+timeline.characterSec)/(timeline.stageSec+timeline.characterSec+timeline.flashSec+timeline.settleSec)
 private var started=false
 private var finished=false
 private var shown=false
 private var swapped=false
 private var reverse=false
 private var onShattered:(()->Unit)?=null
 private var firstTick=0L
 private var clock=0L
 private var lastSec=0f
 private var readyAt:Float?=null
 private var lastBloom=-1f
 private var lastFog=-1f
 private var savedBloom:View.BloomOptions?=null
 private var savedFog:View.FogOptions?=null
 private var buffer:ByteBuffer?=null
 private var provider:UbershaderProvider?=null
 private var loader:AssetLoader?=null
 private var resources:ResourceLoader?=null
 private var asset:FilamentAsset?=null
 private var shardEntities=IntArray(0)
 private var shardRest=arrayOf<FloatArray>()
 private var shardOrder=FloatArray(0)
 // Per-shard local units per unit-cube unit, so the void scatter does not depend on the asset's units (cm vs m).
 private var shardUnit=FloatArray(0)
 private var root=0
 private var feetY=-1f
 private var slabs=listOf<Slab>()
 private var slabEntities=IntArray(0)
 private var slabInstances=listOf<MaterialInstance>()
 private var glowEntities=IntArray(0)
 private var glowSeeds=FloatArray(0)
 private var glowInstance:MaterialInstance?=null
 private var nebulaInstance:MaterialInstance?=null
 private val owned=mutableListOf<Int>()
 private val materials=mutableListOf<Material>()
 private val instances=mutableListOf<MaterialInstance>()
 private val vertexBuffers=mutableListOf<VertexBuffer>()
 private val indexBuffers=mutableListOf<IndexBuffer>()
 private val m=FloatArray(16);private val a=FloatArray(16);private val r=FloatArray(16);private val out=FloatArray(16)

 fun start(){
  if(started)return
  started=true
  try{build()}catch(e:Throwable){finish()}
 }
 /** Transition hook: shatter the display model into the void, call [onShattered], then reassemble. */
 fun startReverse(onShattered:()->Unit){
  if(started)return
  reverse=true;this.onShattered=onShattered
  start()
 }
 fun modelReady(){if(!finished&&!reverse&&readyAt==null)readyAt=if(clock==0L)0f else lastSec}
 fun abort(){timeline.abort();finish()}
 fun tick(frameTimeNanos:Long){
  if(!started||finished)return
  try{step(frameTimeNanos)}catch(e:Throwable){finish()}
 }

 private fun step(t:Long){
  resources?.asyncUpdateLoad()
  // The forward timeline starts at the first tick, so its hard cap and void limit include the texture wait.
  if(firstTick==0L){firstTick=t;clock=t}
  val since=(t-firstTick)/1e9f
  if(!shown){
   if((resources?.asyncGetLoadProgress()?:0f)>=.9999f){
    // Shards join the scene once textured (during VOID); a reverse starts its clock only then.
    buffer=null
    viewer.scene.addEntities(shardEntities)
    if(reverse){viewer.view.setVisibleLayers(0x3,LAYER);clock=t}
    shown=true
   }else if(reverse){
    if(since>6f)finish() else applyState(timeline.reversed(0f),since)
    return
   }
  }
  if(reverse){
   val s=timeline.reversed((t-clock)/1e9f)
   if(s.phase!=Phase.VOID){applyState(s,since);return}
   reverse=false;clock=t;lastSec=0f;readyAt=null
   onShattered?.invoke();onShattered=null
   if(finished)return
  }
  val sec=(t-clock)/1e9f
  lastSec=sec
  val s=timeline.stateAt(sec,readyAt)
  // Never gather untextured shards: leaving VOID without them ends the intro on the real model.
  if(!shown&&s.phase!=Phase.VOID){finish();return}
  if(s.swapNow&&!swapped){
   swapped=true
   if(shardEntities.isNotEmpty())viewer.scene.removeEntities(shardEntities)
   viewer.view.setVisibleLayers(0x3,0x3)
   onSwap()
  }
  if(s.phase==Phase.DONE){finish();return}
  applyState(s,since)
 }

 private fun applyState(s:IntroState,since:Float){
  val fade=if(s.phase==Phase.SETTLE)(s.bloom/.4f).coerceIn(0f,1f) else 1f
  tm.openLocalTransformTransaction()
  try{
   tm.setTransform(tm.getInstance(root),rootMatrix(s.cameraT))
   if(!swapped)for(i in shardEntities.indices){
    val b=ShardMotion.localBlend(s.characterBlend,shardOrder[i])
    tm.setTransform(tm.getInstance(shardEntities[i]),moved(shardRest[i],1f-b,ShardMotion.voidPose(SEED,i,since,SHARD_DRIFT*shardUnit[i]),0f))
   }
   for(i in slabs.indices){
    val sl=slabs[i]
    val b=ShardMotion.localBlend(s.stageBlend,sl.order)
    Matrix.setIdentityM(m,0)
    Matrix.translateM(m,0,sl.cx,sl.cy+.8f*(1f-fade),sl.cz)
    Matrix.rotateM(m,0,sl.tiltX,1f,0f,0f);Matrix.rotateM(m,0,sl.tiltZ,0f,0f,1f)
    if(fade<1f){val sc=.15f+.85f*fade;Matrix.scaleM(m,0,sc,sc,sc)}
    tm.setTransform(tm.getInstance(slabEntities[i]),moved(m,1f-b,ShardMotion.voidPose(SEED+1,i,since,SLAB_DRIFT),-2f))
    val mi=slabInstances[i]
    mi.setParameter("seamGlow",(1f-abs(b-.9f)/.1f).coerceIn(0f,1f)+.15f*s.bloom)
    mi.setParameter("fade",fade)
   }
   val spread=1f-s.stageBlend
   val radius=1.25f+2.2f*spread
   for(i in glowEntities.indices){
    val g0=glowSeeds[i*4];val g1=glowSeeds[i*4+1];val g2=glowSeeds[i*4+2];val g3=glowSeeds[i*4+3]
    val u=6.2831855f*(i+g0)/GLOWS+since*(.25f+.2f*g1)
    val v=6.2831855f*g2+since*(.8f+g3)
    val minor=.12f+.1f*g3+1.2f*spread*g1
    val rr=radius+minor*cos(v)
    val sc=.022f*(.6f+.9f*g1)*(.4f+.6f*fade)
    Matrix.setIdentityM(m,0)
    Matrix.translateM(m,0,rr*cos(u),minor*sin(v)+.1f*sin(since*1.7f+u*3f),rr*sin(u)-4f)
    Matrix.scaleM(m,0,sc,sc,sc)
    tm.setTransform(tm.getInstance(glowEntities[i]),m)
   }
  }finally{tm.commitLocalTransformTransaction()}
  glowInstance?.setParameter("intensity",(.25f+1.5f*s.characterBlend+3f*s.bloom)*fade)
  nebulaInstance?.setParameter("time",since);nebulaInstance?.setParameter("fade",min(1f,since/.6f)*fade)
  // SETTLE ramps bloom and fog to off, so the DONE restore matches the last SETTLE frame.
  setLook((.15f+.6f*s.bloom)*fade,.08f*fade)
 }

 // rest moved toward its void pose by k (0 = rest): translate by k*offset, rotate by k*spin.
 private fun moved(rest:FloatArray,k:Float,p:FloatArray,lift:Float):FloatArray{
  if(k<=0f)return rest
  System.arraycopy(rest,0,r,0,16);r[12]=0f;r[13]=0f;r[14]=0f
  Matrix.setIdentityM(a,0)
  Matrix.translateM(a,0,rest[12]+k*p[0],rest[13]+k*(p[1]+lift),rest[14]+k*p[2])
  val deg=57.29578f*k
  Matrix.rotateM(a,0,p[3]*deg,1f,0f,0f);Matrix.rotateM(a,0,p[4]*deg,0f,1f,0f);Matrix.rotateM(a,0,p[5]*deg,0f,0f,1f)
  Matrix.multiplyMM(out,0,a,0,r,0)
  return out
 }
 // The camera stays at the origin (ModelViewer re-applies its look-at every frame), so the dolly from
 // (0,1.2,9) relative to the pivot is applied inversely to the intro root, then the display pose.
 private fun rootMatrix(cameraT:Float):FloatArray{
  val u=(cameraT/camEnd).coerceIn(0f,1f);val k=1f-u*u*(3f-2f*u)
  val h=1.2f*k;val d=4f+5f*k
  Matrix.setIdentityM(a,0)
  Matrix.rotateM(a,0,atan2(h,d)*57.29578f,1f,0f,0f)
  Matrix.translateM(a,0,0f,-h,4f-d)
  Matrix.multiplyMM(out,0,a,0,pose(),0)
  return out
 }
 private fun setLook(bloom:Float,fog:Float){
  if(abs(bloom-lastBloom)>=.002f||bloom==0f&&lastBloom!=0f){
   lastBloom=bloom
   viewer.view.bloomOptions=View.BloomOptions().apply{enabled=true;strength=bloom}
  }
  if(abs(fog-lastFog)>=.0005f||fog==0f&&lastFog!=0f){
   lastFog=fog
   viewer.view.fogOptions=View.FogOptions().apply{enabled=true;density=fog;color=floatArrayOf(.04f,.11f,.23f)}
  }
 }

 private fun build(){
  val view=viewer.view
  savedBloom=view.bloomOptions;savedFog=view.fogOptions
  root=entity();tm.create(root)
  shards?.let(::buildShards)
  shown=shards==null
  buildStage();buildGlow();buildNebula()
  if(!reverse)view.setVisibleLayers(0x3,LAYER)
  setLook(.15f,.08f)
 }
 private fun buildShards(shards:File){
  val n=shards.length();require(n in 20L..150_000_000L){"碎片资产大小异常"}
  val b=ByteBuffer.allocateDirect(n.toInt()).order(ByteOrder.LITTLE_ENDIAN)
  shards.inputStream().channel.use{ch->while(b.hasRemaining()){if(ch.read(b)<0)error("碎片资产不完整")}}
  b.flip();buffer=b
  val p=UbershaderProvider(engine);provider=p
  val l=AssetLoader(engine,p,EntityManager.get());loader=l
  val res=ResourceLoader(engine);resources=res
  val shardAsset=l.createAsset(b)?:error("碎片资产无法解析");asset=shardAsset
  require(res.asyncBeginLoad(shardAsset)){"碎片纹理无法加载"}
  shardAsset.releaseSourceData()
  // Same normalization as ModelViewer.transformToUnitCube (centered at the (0,0,-4) pivot).
  val c=shardAsset.boundingBox.center;val h=shardAsset.boundingBox.halfExtent
  val s=1f/max(h[0],max(h[1],h[2])).coerceAtLeast(1e-4f)
  Matrix.setIdentityM(m,0);Matrix.translateM(m,0,0f,0f,-4f);Matrix.scaleM(m,0,s,s,s);Matrix.translateM(m,0,-c[0],-c[1],-c[2])
  val ai=tm.getInstance(shardAsset.root)
  tm.setParent(ai,tm.getInstance(root));tm.setTransform(ai,m)
  feetY=-s*h[1]
  shardEntities=shardAsset.renderableEntities
  shardRest=Array(shardEntities.size){tm.getTransform(tm.getInstance(shardEntities[it]),FloatArray(16))}
  // order = normalized rest height (feet first); no reliance on glTF extras.
  val worlds=Array(shardEntities.size){tm.getWorldTransform(tm.getInstance(shardEntities[it]),FloatArray(16))}
  // root is still identity here, so world = unit-cube space; parent scale = |world col0| / |local col0|
  // (covers the 1/s normalization and any node scale inside the asset).
  shardUnit=FloatArray(worlds.size){i->
   val w=worlds[i];val l=shardRest[i]
   val ws=sqrt(w[0]*w[0]+w[1]*w[1]+w[2]*w[2]);val ls=sqrt(l[0]*l[0]+l[1]*l[1]+l[2]*l[2])
   (ls/ws.coerceAtLeast(1e-8f)).takeIf{it.isFinite()&&it>0f}?:(1f/s)
  }
  val ys=FloatArray(worlds.size){worlds[it][13]}
  val lo=ys.minOrNull()?:0f;val span=((ys.maxOrNull()?:1f)-lo).coerceAtLeast(1e-4f)
  shardOrder=FloatArray(ys.size){((ys[it]-lo)/span).coerceIn(0f,1f)}
  for(e in shardEntities){val ri=rm.getInstance(e);if(ri!=0)rm.setLayerMask(ri,0xff,LAYER)}
 }
 private fun entity():Int=EntityManager.get().create().also{owned.add(it)}
 private fun child(parent:Int):Int{val e=entity();tm.create(e);tm.setParent(tm.getInstance(e),tm.getInstance(parent));return e}
 private fun material(id:Int):Material{
  val bytes=activity.resources.openRawResource(id).use{it.readBytes()}
  val b=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());b.put(bytes);b.flip()
  return Material.Builder().payload(b,bytes.size).build(engine).also{materials.add(it)}
 }
 private fun buildStage(){
  slabs=StageLayout.build(SEED)
  val mat=material(R.raw.intro_stage)
  val mesh=Mesh(true)
  val ranges=ArrayList<IntArray>();val boxes=ArrayList<Box>()
  for(slab in slabs){
   val start=mesh.idx.size
   val poly=slab.polygon;val k=poly.size;val th=slab.thickness
   val top=IntArray(k){mesh.vertex(poly[it].x,0f,poly[it].y,0f,1f,0f)}
   val bottom=IntArray(k){mesh.vertex(poly[it].x,-th,poly[it].y,0f,-1f,0f)}
   for(i in 1 until k-1){mesh.tri(top[0],top[i],top[i+1],0f,1f,0f);mesh.tri(bottom[0],bottom[i],bottom[i+1],0f,-1f,0f)}
   for(i in 0 until k){
    val p=poly[i];val q=poly[(i+1)%k]
    var nx=q.y-p.y;var nz=p.x-q.x;val len=sqrt(nx*nx+nz*nz).coerceAtLeast(1e-6f);nx/=len;nz/=len
    if(nx*(p.x+q.x)+nz*(p.y+q.y)<0f){nx=-nx;nz=-nz}
    val v0=mesh.vertex(p.x,0f,p.y,nx,0f,nz);val v1=mesh.vertex(q.x,0f,q.y,nx,0f,nz)
    val v2=mesh.vertex(q.x,-th,q.y,nx,0f,nz);val v3=mesh.vertex(p.x,-th,p.y,nx,0f,nz)
    mesh.tri(v0,v1,v2,nx,0f,nz);mesh.tri(v0,v2,v3,nx,0f,nz)
   }
   var rx=1e-3f;var rz=1e-3f;for(v in poly){rx=max(rx,abs(v.x));rz=max(rz,abs(v.y))}
   ranges.add(intArrayOf(start,mesh.idx.size-start));boxes.add(Box(0f,-th/2f,0f,rx,th/2f,rz))
  }
  val (vb,ib)=upload(mesh)
  val group=child(root)
  Matrix.setIdentityM(m,0);Matrix.translateM(m,0,0f,feetY,-4f);Matrix.scaleM(m,0,STAGE_SCALE,STAGE_SCALE,STAGE_SCALE)
  tm.setTransform(tm.getInstance(group),m)
  val mis=ArrayList<MaterialInstance>()
  slabEntities=IntArray(slabs.size){i->
   val mi=mat.createInstance().also{instances.add(it);mis.add(it)}
   mi.setParameter("baseColor",.30f,.32f,.36f);mi.setParameter("roughness",.82f);mi.setParameter("metallic",0f)
   mi.setParameter("seamGlow",0f);mi.setParameter("fade",1f)
   val e=child(group)
   RenderableManager.Builder(1).boundingBox(boxes[i]).geometry(0,RenderableManager.PrimitiveType.TRIANGLES,vb,ib,ranges[i][0],ranges[i][1])
    .material(0,mi).layerMask(0xff,LAYER).castShadows(false).receiveShadows(true).build(engine,e)
   viewer.scene.addEntity(e);e
  }
  slabInstances=mis
 }
 private fun buildGlow(){
  val mat=material(R.raw.intro_glow)
  val mesh=Mesh(false)
  val g=(1f+sqrt(5f))/2f;val l=sqrt(1f+g*g)
  val v=floatArrayOf(-1f,g,0f,1f,g,0f,-1f,-g,0f,1f,-g,0f,0f,-1f,g,0f,1f,g,0f,-1f,-g,0f,1f,-g,g,0f,-1f,g,0f,1f,-g,0f,-1f,-g,0f,1f)
  val ids=IntArray(12){mesh.vertex(v[it*3]/l,v[it*3+1]/l,v[it*3+2]/l,0f,0f,1f)}
  val f=intArrayOf(0,11,5,0,5,1,0,1,7,0,7,10,0,10,11,1,5,9,5,11,4,11,10,2,10,7,6,7,1,8,3,9,4,3,4,2,3,2,6,3,6,8,3,8,9,4,9,5,2,4,11,6,2,10,8,6,7,9,8,1)
  for(i in 0 until 20)mesh.triOut(ids[f[i*3]],ids[f[i*3+1]],ids[f[i*3+2]])
  val (vb,ib)=upload(mesh)
  val mi=mat.createInstance().also{instances.add(it)};glowInstance=mi
  mi.setParameter("color",.35f,.85f,1f);mi.setParameter("intensity",0f)
  val rnd=java.util.Random(SEED.toLong())
  glowSeeds=FloatArray(GLOWS*4){rnd.nextFloat()}
  glowEntities=IntArray(GLOWS){
   val e=child(root)
   RenderableManager.Builder(1).boundingBox(Box(0f,0f,0f,1f,1f,1f)).geometry(0,RenderableManager.PrimitiveType.TRIANGLES,vb,ib)
    .material(0,mi).layerMask(0xff,LAYER).castShadows(false).receiveShadows(false).build(engine,e)
   viewer.scene.addEntity(e);e
  }
 }
 private fun buildNebula(){
  val mat=material(R.raw.intro_nebula)
  val mesh=Mesh(false);val rings=24;val segs=48;val radius=80f
  val grid=Array(rings+1){i->val th=PI.toFloat()*i/rings;IntArray(segs+1){j->val ph=2f*PI.toFloat()*j/segs
   mesh.vertex(radius*sin(th)*cos(ph),radius*cos(th),radius*sin(th)*sin(ph),0f,0f,1f)}}
  // Wound outward; the material culls front faces, so the inside is what the camera sees.
  for(i in 0 until rings)for(j in 0 until segs){
   mesh.triOut(grid[i][j],grid[i+1][j],grid[i+1][j+1]);mesh.triOut(grid[i][j],grid[i+1][j+1],grid[i][j+1])
  }
  val (vb,ib)=upload(mesh)
  val mi=mat.createInstance().also{instances.add(it)};nebulaInstance=mi
  mi.setParameter("time",0f);mi.setParameter("fade",0f)
  val e=entity();tm.create(e)
  // Lowest priority (drawn first among translucents) so it stays behind; centred on the camera, no fog.
  RenderableManager.Builder(1).boundingBox(Box(0f,0f,0f,radius,radius,radius)).geometry(0,RenderableManager.PrimitiveType.TRIANGLES,vb,ib)
   .material(0,mi).layerMask(0xff,LAYER).priority(0).culling(false).fog(false).castShadows(false).receiveShadows(false).build(engine,e)
  viewer.scene.addEntity(e)
 }
 private class Mesh(val lit:Boolean){
  val pos=ArrayList<Float>();val quat=ArrayList<Float>();val idx=ArrayList<Int>()
  val count get()=pos.size/3
  fun vertex(x:Float,y:Float,z:Float,nx:Float,ny:Float,nz:Float):Int{
   pos.add(x);pos.add(y);pos.add(z)
   if(lit){
    // Tangent-frame quaternion rotating +Z onto the normal.
    if(nz< -.9999f){quat.add(1f);quat.add(0f);quat.add(0f);quat.add(0f)}
    else{val w=1f+nz;val q=sqrt(nx*nx+ny*ny+w*w);quat.add(-ny/q);quat.add(nx/q);quat.add(0f);quat.add(w/q)}
   }
   return count-1
  }
  // Triangle wound counter-clockwise about the outward normal n.
  fun tri(a:Int,b:Int,c:Int,nx:Float,ny:Float,nz:Float){
   val ux=pos[b*3]-pos[a*3];val uy=pos[b*3+1]-pos[a*3+1];val uz=pos[b*3+2]-pos[a*3+2]
   val vx=pos[c*3]-pos[a*3];val vy=pos[c*3+1]-pos[a*3+1];val vz=pos[c*3+2]-pos[a*3+2]
   val d=(uy*vz-uz*vy)*nx+(uz*vx-ux*vz)*ny+(ux*vy-uy*vx)*nz
   idx.add(a);if(d>=0f){idx.add(b);idx.add(c)}else{idx.add(c);idx.add(b)}
  }
  fun triOut(a:Int,b:Int,c:Int)=tri(a,b,c,pos[a*3]+pos[b*3]+pos[c*3],pos[a*3+1]+pos[b*3+1]+pos[c*3+1],pos[a*3+2]+pos[b*3+2]+pos[c*3+2])
 }
 private fun direct(values:List<Float>):ByteBuffer{
  val b=ByteBuffer.allocateDirect(values.size*4).order(ByteOrder.nativeOrder());for(x in values)b.putFloat(x);b.flip();return b
 }
 private fun upload(mesh:Mesh):Pair<VertexBuffer,IndexBuffer>{
  val builder=VertexBuffer.Builder().vertexCount(mesh.count).bufferCount(if(mesh.lit)2 else 1)
   .attribute(VertexBuffer.VertexAttribute.POSITION,0,VertexBuffer.AttributeType.FLOAT3,0,12)
  if(mesh.lit)builder.attribute(VertexBuffer.VertexAttribute.TANGENTS,1,VertexBuffer.AttributeType.FLOAT4,0,16)
  val vb=builder.build(engine).also{vertexBuffers.add(it)}
  vb.setBufferAt(engine,0,direct(mesh.pos))
  if(mesh.lit)vb.setBufferAt(engine,1,direct(mesh.quat))
  val ib=IndexBuffer.Builder().indexCount(mesh.idx.size).bufferType(IndexBuffer.Builder.IndexType.UINT).build(engine).also{indexBuffers.add(it)}
  val ix=ByteBuffer.allocateDirect(mesh.idx.size*4).order(ByteOrder.nativeOrder());for(i in mesh.idx)ix.putInt(i);ix.flip()
  ib.setBuffer(engine,ix)
  return vb to ib
 }

 private fun finish(){
  if(finished)return
  finished=true
  try{cleanup()}catch(e:Throwable){}
  onDone()
 }
 private fun cleanup(){
  val view=viewer.view;val scene=viewer.scene
  // Restore the look first so a failure below never leaves the app dark or the model hidden.
  view.setVisibleLayers(0x3,0x1)
  savedBloom?.let{view.bloomOptions=it};savedFog?.let{view.fogOptions=it}
  asset?.let{scene.removeEntities(it.entities)}
  scene.removeEntities(owned.toIntArray())
  resources?.asyncCancelLoad()
  asset?.let{loader?.destroyAsset(it)};asset=null
  for(e in owned.asReversed()){engine.destroyEntity(e);EntityManager.get().destroy(e)}
  owned.clear();shardEntities=IntArray(0);slabEntities=IntArray(0);glowEntities=IntArray(0)
  for(mi in instances)engine.destroyMaterialInstance(mi)
  instances.clear();slabInstances=emptyList();glowInstance=null;nebulaInstance=null
  for(mt in materials)engine.destroyMaterial(mt)
  materials.clear()
  for(vb in vertexBuffers)engine.destroyVertexBuffer(vb)
  vertexBuffers.clear()
  for(ib in indexBuffers)engine.destroyIndexBuffer(ib)
  indexBuffers.clear()
  resources?.destroy();resources=null
  loader?.destroy();loader=null
  provider?.let{it.destroyMaterials();it.destroy()};provider=null
  buffer=null
 }
}
EOF
cat > app/src/main/assets/studio-controls.js <<'EOF'
'use strict';
const $=id=>document.getElementById(id),cv=$('cv');
const defaults={exposure:1.04,key:1,ambient:1,rough:1.0,normal:.3,skin:.55,reflect:.85};
const names=Object.keys(defaults);
function send(c,d={}){Studio.send(c,JSON.stringify(d))}
let yaw=0,pitch=0,zoom=1,x=0,y=0,spin=false,compare=false;
function pose(){send('pose',{yaw,pitch,zoom,x,y,spin})}
function clamp(n,a,b){return Math.max(a,Math.min(b,n))}
function view(a){yaw=a;pitch=0;zoom=1;x=y=0;spin=false;$('spin').textContent='自动旋转';pose()}
let pointers=new Map(),queued=false;
function queue(){if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;pose()})}}
cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);spin=false;$('spin').textContent='自动旋转';queue()});
cv.addEventListener('pointermove',e=>{let old=pointers.get(e.pointerId);if(!old)return;let now=[e.clientX,e.clientY],other=[...pointers.entries()].find(([id])=>id!==e.pointerId);if(other){let a=other[1],d0=Math.hypot(old[0]-a[0],old[1]-a[1]),d1=Math.hypot(now[0]-a[0],now[1]-a[1]);if(d0>3&&d1>3)zoom=clamp(zoom*d1/d0,.3,2.5);x=clamp(x+(now[0]-old[0])*.003,-1.5,1.5);y=clamp(y-(now[1]-old[1])*.003,-1.5,1.5)}else{yaw=(yaw+(now[0]-old[0])*.5)%360;pitch=clamp(pitch+(now[1]-old[1])*.5,-85,85)}pointers.set(e.pointerId,now);queue()});
for(const e of ['pointerup','pointercancel','lostpointercapture'])cv.addEventListener(e,a=>pointers.delete(a.pointerId));
$('front').onclick=()=>view(0);$('side').onclick=()=>view(90);$('back').onclick=()=>view(180);$('reset').onclick=()=>view(0);
$('spin').onclick=()=>{spin=!spin;$('spin').textContent=spin?'停止旋转':'自动旋转';pose()};
$('settings').onclick=()=>{$('panel').style.display=$('panel').style.display==='block'?'none':'block'};
$('compare').onclick=()=>{compare=!compare;document.body.classList.toggle('compare',compare);$('ref').style.display=compare?'block':'none';send('compare',{show:compare})};
function params(){let p={};for(const n of names){p[n]=Number($(n).value);$(n+'V').value=p[n].toFixed(2)}p.flat=$('light').value==='0';return p}
function apply(p){for(const n of names)if(Number.isFinite(p[n]))$(n).value=p[n];if(typeof p.flat==='boolean')$('light').value=p.flat?'0':'1';send('params',params())}
for(const n of names)$(n).oninput=()=>send('params',params());
for(const n of ['rough','normal']){$(n).disabled=true;$(n).title='保真模式：保留模型原始材质'};$('skin').disabled=true;$('skin').title='独立皮肤候选区微表面柔化，非 SSS';$('skin').parentElement.firstChild.textContent='皮肤细节柔化 ';$('reflect').disabled=true;$('reflect').title='IBL 联动：当前不支持独立环境镜面反射控制';
$('light').options[1].textContent='柔和平光';$('light').onchange=()=>send('params',params());
$('quality').onchange=()=>send('quality',{value:Number($('quality').value)});
$('save').onclick=()=>send('save',params());window.studioDefaults=()=>apply({...defaults,flat:false});$('defaults').onclick=studioDefaults;
window.studioCloud=s=>{try{apply(JSON.parse(s));send('save',params())}catch(e){}};
window.studioRestore=s=>{try{let p=JSON.parse(s||"{}");apply(p)}catch(e){studioDefaults()}};
window.studioStatus=s=>{$('status').textContent=s};
window.studioModel=m=>{let sel=$('model');if(!Array.from(sel.options).some(o=>o.value==='imported')){let o=document.createElement('option');o.value='imported';o.textContent='本地模型工程';sel.appendChild(o)}sel.value=m;$('switchModel').textContent=m==='imported'?'返回内置角色':m==='full'?'切换轻量版':'切换高精度'};
window.studioLocalState=p=>{for(const n of names)if(Number.isFinite(p[n])){$(n).value=p[n];$(n+'V').value=Number(p[n]).toFixed(2)}$('light').value=p.flat?'0':'1';$('quality').value=String(p.quality);yaw=p.yaw;pitch=p.pitch;zoom=p.zoom;x=p.x;y=p.y;spin=false;$('spin').textContent='自动旋转';studioLook(p.cinematic);studioLightProfile(p.lightProfile);studioLensZoom(p.lensZoom);studioModel('imported')};
window.studioLoaded=m=>{$('skin').disabled=true;sssButton.disabled=true;hairButton.disabled=true;shellButton.disabled=true;studioShell(false);clothButton.disabled=true;studioCloth(false);studioSSS(false);studioHair(false);studioModel(m);$('msg').style.display='none';$('modelinfo').textContent=m==='imported'?'本地模型工程 · 独立材质层':m==='full'?'离线高精度模型 · 4K':'离线轻量模型 · 2K'};
function change(m){studioModel(m);$('msg').style.display='block';$('msg').textContent='正在加载模型…';send('model',{mode:m})}
$('model').onchange=()=>change($('model').value);$('switchModel').onclick=()=>change($('model').value==='full'?'mobile':'full');
$('endpoint').value='https://xinminyu168-spec.github.io/starling-3d-studio/';$('endpoint').readOnly=true;$('check').onclick=()=>send('check');$('rollback').onclick=()=>send('rollback');
window.studioProgress=p=>{$('msg').style.display='block';$('msg').textContent='正在加载纹理 '+p+'%';$('modelinfo').textContent='纹理加载 '+p+'%'};
window.studioFailure=s=>{$('msg').style.display='block';$('msg').textContent=s;$('modelinfo').textContent='加载失败'};
window.studioDiagnostic=on=>{uvAutoButton.disabled=!on;uvButton.disabled=!on;if(on)$('modelinfo').textContent='仅色彩图诊断 · 原始 UV';studioUvProbe(false)};
window.studioRegions=on=>{$('skin').disabled=!on;sssButton.disabled=!on;hairButton.disabled=!on;shellButton.disabled=!on;clothButton.disabled=!on;if(on)$('modelinfo').textContent='高精度 · 4K · 独立材质分区'};
window.studioSkin=v=>{$('skin').value=v;$('skinV').value=Number(v).toFixed(2)};
const look=document.createElement("button");look.textContent="影视级 / 保真";look.style.margin="4px";let cine=true;window.studioLook=on=>{cine=on;look.textContent=on?"影视级：开启（点击保真）":"保真：开启（点击影视级）"};look.onclick=()=>send("cinematic",{enabled:!cine});$("check").insertAdjacentElement("afterend",look);
const polish=document.createElement("button");polish.style.margin="4px";let refine=true;window.studioRefine=on=>{refine=on;polish.textContent=on?"材质精修：开启":"材质精修：关闭"};studioRefine(true);polish.onclick=()=>send("refineAtlas",{enabled:!refine});$("check").insertAdjacentElement("afterend",polish);
const face=document.createElement('button');face.textContent='面部近景';face.style.margin='4px';face.onclick=()=>{yaw=0;pitch=0;zoom=2.5;x=0;y=-1.24;spin=false;$('spin').textContent='自动旋转';pose();$('panel').style.display='none'};$('check').insertAdjacentElement('afterend',face);
const sssButton=document.createElement('button');sssButton.style.margin='4px';sssButton.disabled=true;let sss=false;window.studioSSS=on=>{sss=on;const pores=$('studioPoresRange');if(pores)pores.disabled=!on;sssButton.textContent=on?'皮肤 PBR 精修：开启':'皮肤 PBR 精修：关闭（保真测试）'};studioSSS(false);sssButton.onclick=()=>send('sss',{enabled:!sss});$('check').insertAdjacentElement('afterend',sssButton);
const hairButton=document.createElement('button');hairButton.style.margin='4px';hairButton.disabled=true;let hairOn=false;window.studioHair=on=>{hairOn=on;hairButton.textContent=on?'发束反射：开启':'发束反射：关闭（保真测试）'};studioHair(false);hairButton.onclick=()=>send('hair',{enabled:!hairOn});$('check').insertAdjacentElement('afterend',hairButton);
const hairOpticalButton=document.createElement('button');hairOpticalButton.textContent='发束光学精修 · 可调强度';hairOpticalButton.style.margin='4px';hairOpticalButton.onclick=()=>send('hairOpticalDetail');$('check').insertAdjacentElement('afterend',hairOpticalButton);
const hairOpticalEvidence=document.createElement('button');hairOpticalEvidence.textContent='导出发束光学三档对照';hairOpticalEvidence.style.margin='4px';hairOpticalEvidence.onclick=()=>send('hairOpticalEvidence');$('check').insertAdjacentElement('afterend',hairOpticalEvidence);
const clothButton=document.createElement('button');clothButton.style.margin='4px';clothButton.disabled=true;let clothOn=false;window.studioCloth=on=>{clothOn=on;clothButton.textContent=on?'织物微表面：开启':'织物微表面：关闭（保真测试）'};studioCloth(false);clothButton.onclick=()=>send('cloth',{enabled:!clothOn});$('check').insertAdjacentElement('afterend',clothButton);
const fabricDetailButton=document.createElement('button');fabricDetailButton.textContent='近景织物精修 · 可调强度';fabricDetailButton.style.margin='4px';fabricDetailButton.onclick=()=>send('fabricDetail');$('check').insertAdjacentElement('afterend',fabricDetailButton);
const fabricEvidenceButton=document.createElement('button');fabricEvidenceButton.textContent='导出织物三档近景对照';fabricEvidenceButton.style.margin='4px';fabricEvidenceButton.onclick=()=>send('fabricEvidence');$('check').insertAdjacentElement('afterend',fabricEvidenceButton);
const shellButton=document.createElement('button');shellButton.style.margin='4px';shellButton.disabled=true;let shellOn=false;window.studioShell=on=>{shellOn=on;shellButton.textContent=on?'外壳双层烤漆：开启':'外壳双层烤漆：关闭（保真测试）'};studioShell(false);shellButton.onclick=()=>send('shell',{enabled:!shellOn});$('check').insertAdjacentElement('afterend',shellButton);
const shellDetailButton=document.createElement('button');shellDetailButton.textContent='机械漆面精修 · 可调强度';shellDetailButton.style.margin='4px';shellDetailButton.onclick=()=>send('shellDetail');$('check').insertAdjacentElement('afterend',shellDetailButton);
const shellEvidenceButton=document.createElement('button');shellEvidenceButton.textContent='导出机械漆面三档近景对照';shellEvidenceButton.style.margin='4px';shellEvidenceButton.onclick=()=>send('shellEvidence');$('check').insertAdjacentElement('afterend',shellEvidenceButton);
const skinMicroButton=document.createElement('button');skinMicroButton.textContent='皮肤微表面精修 · 可调强度';skinMicroButton.style.margin='4px';skinMicroButton.onclick=()=>send('skinMicroDetail');$('check').insertAdjacentElement('afterend',skinMicroButton);
const skinMicroEvidence=document.createElement('button');skinMicroEvidence.textContent='导出皮肤三档近景对照';skinMicroEvidence.style.margin='4px';skinMicroEvidence.onclick=()=>send('skinMicroEvidence');$('check').insertAdjacentElement('afterend',skinMicroEvidence);
const skinOpticalButton=document.createElement('button');skinOpticalButton.textContent='皮肤光学精修 · 实验';skinOpticalButton.style.margin='4px';skinOpticalButton.onclick=()=>send('skinOpticalDetail');$('check').insertAdjacentElement('afterend',skinOpticalButton);
const skinOpticalEvidence=document.createElement('button');skinOpticalEvidence.textContent='导出皮肤光学三档对照';skinOpticalEvidence.style.margin='4px';skinOpticalEvidence.onclick=()=>send('skinOpticalEvidence');$('check').insertAdjacentElement('afterend',skinOpticalEvidence);
const poreWrap=document.createElement('label');poreWrap.style.display='block';poreWrap.style.margin='8px 4px';poreWrap.textContent='皮肤微细节 ';
const poreValue=document.createElement('span');poreValue.textContent='0.35';poreWrap.appendChild(poreValue);
const poreRange=document.createElement('input');poreRange.type='range';poreRange.id='studioPoresRange';poreRange.min='0';poreRange.max='1';poreRange.step='.01';poreRange.value='.35';poreRange.disabled=true;poreRange.style.width='100%';poreWrap.appendChild(poreRange);sssButton.insertAdjacentElement('afterend',poreWrap);
window.studioPores=v=>{poreRange.value=v;poreValue.textContent=Number(v).toFixed(2)};poreRange.oninput=()=>{const v=Number(poreRange.value);studioPores(v);send('pores',{value:v})};
const maxButton=document.createElement('button');maxButton.textContent='最高画质 · 均衡影视';maxButton.style.margin='4px';maxButton.onclick=()=>send('maximum');$('check').insertAdjacentElement('afterend',maxButton);
window.studioMaximum=()=>{if(window.studioLightProfile)studioLightProfile(4);studioLook(true);studioRefine(true);studioModel('full');$('quality').value='2';studioDefaults();send('quality',{value:2})};
const irisButton=document.createElement('button');irisButton.textContent='虹膜反射 · 试验关闭';irisButton.style.margin='4px';irisButton.onclick=()=>send('irisTest');$('check').insertAdjacentElement('afterend',irisButton);
const irisStrengthButton=document.createElement('button');irisStrengthButton.textContent='虹膜 A/B 对照';irisStrengthButton.style.margin='4px';irisStrengthButton.disabled=true;irisStrengthButton.onclick=()=>send('irisStrength');irisButton.insertAdjacentElement('afterend',irisStrengthButton);
window.studioIris=on=>{irisButton.textContent='虹膜反射 · '+(on?'试验开启':'试验关闭');irisStrengthButton.disabled=!on};
const materialEvidenceButton=document.createElement('button');materialEvidenceButton.textContent='导出六档材质对照';materialEvidenceButton.style.margin='4px';materialEvidenceButton.onclick=()=>send('materialEvidence');$('check').insertAdjacentElement('afterend',materialEvidenceButton);
const irisEvidenceButton=document.createElement('button');irisEvidenceButton.textContent='导出虹膜三档对照';irisEvidenceButton.style.margin='4px';irisEvidenceButton.onclick=()=>send('irisEvidence');irisStrengthButton.insertAdjacentElement('afterend',irisEvidenceButton);
window.studioIrisStrength=t=>{irisStrengthButton.textContent='虹膜 A/B · '+Math.round(t*100)+'%'};
const portraitButton=document.createElement('button');portraitButton.textContent='肖像精修 · 单项对照';portraitButton.style.margin='4px';portraitButton.onclick=()=>send('portrait');$('check').insertAdjacentElement('afterend',portraitButton);
const lightEvidenceButton=document.createElement('button');lightEvidenceButton.textContent='导出六档布光对照';lightEvidenceButton.style.margin='4px';lightEvidenceButton.onclick=()=>send('lightEvidence');$('check').insertAdjacentElement('afterend',lightEvidenceButton);
const lightingButton=document.createElement('button');lightingButton.textContent='灯光校准 · 均衡影视';lightingButton.style.margin='4px';lightingButton.onclick=()=>send('lightProfile');$('check').insertAdjacentElement('afterend',lightingButton);
window.studioLightProfile=i=>{lightingButton.textContent='灯光校准 · '+['标准主光','柔和棚拍','轮廓造型','角色肖像','均衡影视','轮廓增强'][i]};
const modelImportButton=document.createElement('button');modelImportButton.textContent='导入模型 GLB';modelImportButton.style.margin='4px';modelImportButton.onclick=()=>send('modelImport');$('check').insertAdjacentElement('afterend',modelImportButton);
const modelLibraryButton=document.createElement('button');modelLibraryButton.textContent='本地模型库';modelLibraryButton.style.margin='4px';modelLibraryButton.onclick=()=>send('modelLibrary');$('check').insertAdjacentElement('afterend',modelLibraryButton);
const geometryLayersButton=document.createElement('button');geometryLayersButton.textContent='几何部件层 / 模型树';geometryLayersButton.style.margin='4px';geometryLayersButton.onclick=()=>send('geometryLayers');$('check').insertAdjacentElement('afterend',geometryLayersButton);
const modelLayersButton=document.createElement('button');modelLayersButton.textContent='模型材质层 / 效果';modelLayersButton.style.margin='4px';modelLayersButton.onclick=()=>send('modelLayers');$('check').insertAdjacentElement('afterend',modelLayersButton);
const projectSettingsButton=document.createElement('button');projectSettingsButton.textContent='模型渲染设置';projectSettingsButton.style.margin='4px';projectSettingsButton.onclick=()=>send('projectSettings');$('check').insertAdjacentElement('afterend',projectSettingsButton);
const projectExportButton=document.createElement('button');projectExportButton.textContent='导出完整工程 ZIP';projectExportButton.style.margin='4px';projectExportButton.onclick=()=>send('projectExport');$('check').insertAdjacentElement('afterend',projectExportButton);
const projectImportButton=document.createElement('button');projectImportButton.textContent='导入完整工程 ZIP';projectImportButton.style.margin='4px';projectImportButton.onclick=()=>send('projectImport');$('check').insertAdjacentElement('afterend',projectImportButton);
const projectSaveButton=document.createElement('button');projectSaveButton.textContent='保存模型工程';projectSaveButton.style.margin='4px';projectSaveButton.onclick=()=>send('projectSave');$('check').insertAdjacentElement('afterend',projectSaveButton);
const modelExportButton=document.createElement('button');modelExportButton.textContent='导出当前模型 GLB';modelExportButton.style.margin='4px';modelExportButton.onclick=()=>send('modelExport');$('check').insertAdjacentElement('afterend',modelExportButton);
const signedAssetButton=document.createElement('button');signedAssetButton.textContent='导入独立签名资产更新包';signedAssetButton.style.margin='4px';signedAssetButton.onclick=()=>send('signedAssetImport');$('check').insertAdjacentElement('afterend',signedAssetButton);
const candidateImport=document.createElement('button');candidateImport.textContent='导入已验证候选 GLB';candidateImport.style.margin='4px';candidateImport.onclick=()=>send('candidateImport');$('check').insertAdjacentElement('afterend',candidateImport);
const candidateSelect=document.createElement('button');candidateSelect.style.margin='4px';window.studioCandidate=id=>{candidateSelect.textContent=id?'候选 '+id+' · 切换 A/B':'候选资产 A/B 对照'};studioCandidate(0);candidateSelect.onclick=()=>send('candidateSelect');$('check').insertAdjacentElement('afterend',candidateSelect);
const sourceButton=document.createElement('button');sourceButton.style.margin='4px';window.studioSourceBaseline=on=>{sourceButton.textContent=on?'源 GLB 原始材质：开启（点击返回精修）':'源 GLB 原始材质对照'};studioSourceBaseline(false);sourceButton.onclick=()=>send('sourceBaseline');$('check').insertAdjacentElement('afterend',sourceButton);
const lensButton=document.createElement('button');lensButton.style.margin='4px';window.studioLensZoom=on=>{lensButton.textContent=on?'镜头缩放：开启（点击旧版对照）':'旧版模型缩放：开启（点击镜头缩放）'};studioLensZoom(true);lensButton.onclick=()=>send('lensZoom');$('check').insertAdjacentElement('afterend',lensButton);
const safeButton=document.createElement('button');safeButton.textContent='关闭自定义材质（保留基础精修）';safeButton.style.margin='4px';safeButton.onclick=()=>send('safeMaterials');$('check').insertAdjacentElement('afterend',safeButton);
const compareMaterials=document.createElement('button');compareMaterials.textContent='高级材质 / PBR 对照';compareMaterials.style.margin='4px';compareMaterials.onclick=()=>send('materialCompare');$('check').insertAdjacentElement('afterend',compareMaterials);
const auditButton=document.createElement('button');auditButton.textContent='渲染诊断报告';auditButton.style.margin='4px';auditButton.onclick=()=>send('renderAudit');$('check').insertAdjacentElement('afterend',auditButton);
const exportLock=document.createElement('div');exportLock.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.48);color:white;z-index:2147483647;align-items:center;justify-content:center;text-align:center;padding:24px;touch-action:none';exportLock.textContent='正在原生离屏渲染并写入相册，请保持 APP 在前台';document.body.appendChild(exportLock);
window.studioExportLock=on=>{exportLock.style.display=on?'flex':'none';pointers.clear()};
const detailAAButton=document.createElement('button');detailAAButton.textContent='近景清晰度 A · 影视';detailAAButton.style.margin='4px';detailAAButton.onclick=()=>send('detailAA');$('check').insertAdjacentElement('afterend',detailAAButton);
window.studioDetailAA=(on,available)=>{detailAAButton.textContent=on&&available?'近景清晰度 B · MSAA':'近景清晰度 A · 影视'};
const detailEvidenceButton=document.createElement('button');detailEvidenceButton.textContent='导出近景清晰度 A/B 原图';detailEvidenceButton.style.margin='4px';detailEvidenceButton.onclick=()=>send('detailEvidence');$('check').insertAdjacentElement('afterend',detailEvidenceButton);
const proofButton=document.createElement('button');proofButton.textContent='原图验收 ZIP';proofButton.style.margin='4px';proofButton.onclick=()=>send('exportProof');$('check').insertAdjacentElement('afterend',proofButton);
const exportButton=document.createElement('button');exportButton.textContent='超高清渲染输出';exportButton.style.margin='4px';exportButton.onclick=()=>send('export');$('check').insertAdjacentElement('afterend',exportButton);
const uvButton=document.createElement('button');uvButton.style.margin='4px';uvButton.disabled=true;window.studioUvProbe=on=>{uvButton.textContent=on?'UV 对照 B · 点击回到 A':'UV 对照 A · 点击切换 B'};studioUvProbe(false);uvButton.onclick=()=>send('uvProbe');$('check').insertAdjacentElement('afterend',uvButton);
const uvAutoButton=document.createElement('button');uvAutoButton.textContent='自动 UV 一致性检测';uvAutoButton.style.margin='4px';uvAutoButton.disabled=true;uvAutoButton.onclick=()=>send('uvAuto');$('check').insertAdjacentElement('afterend',uvAutoButton);
const diag=document.createElement('button');diag.textContent='纹理诊断';diag.style.margin='4px';diag.onclick=()=>send('diagnose');$('check').insertAdjacentElement('afterend',diag);

/* V8.5: reorganize original DOM nodes, preserving IDs, listeners and runtime state. */
function organizeWorkbench(){
 const panel=$('panel'),footer=document.querySelector('footer'),header=document.querySelector('header');
 const style=document.createElement('style');style.textContent=`
 header{left:12px;right:12px;top:8px}
 header b{font-size:14px;letter-spacing:.2px}header small{display:none}
 #settings{position:static;margin:0!important}
 #studioQuick{position:absolute;top:32px;left:10px;right:10px;z-index:7;display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:6px;pointer-events:none}
 #studioQuick button,#studioBottom button{margin:0!important;padding:10px 5px;min-height:40px;font-size:12px;white-space:nowrap;border-radius:9px}
 #studioQuick button.primary{background:#285cab;border-color:#6090d9;font-weight:650}
 #studioQuick button:last-child{min-width:42px}
 #studioQuick button:active,#studioBottom button:active{background:#547bb5}
 footer{bottom:8px;left:10px;right:10px;z-index:5}
 #studioBottom{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;pointer-events:none}
 #modelinfo,#status{margin:3px 0;font-size:11px;line-height:1.3;max-height:2.6em;overflow:hidden;text-shadow:0 1px 3px #000;pointer-events:none}
 #panel{top:80px;bottom:90px;right:10px;max-height:none;overflow:hidden;width:min(390px,calc(100vw - 20px));padding:10px;z-index:9;background:#171f2bf9;box-shadow:0 12px 40px #0007}
 #studioSettingHead{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
 #studioSettingHead strong{font-size:16px}#studioSettingHead button{margin:0;padding:6px 11px}
 #studioTabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin-bottom:8px}
 #studioTabs button{margin:0!important;padding:8px 2px;min-height:36px;white-space:nowrap;font-size:11px;border-radius:7px}
 #studioTabs button[aria-selected="true"]{background:#345b92;border-color:#80a7e0}
 #studioSections{height:calc(100% - 112px);overflow-y:auto;overscroll-behavior:contain;padding:0 2px 12px}
 #studioSections section[hidden]{display:none!important}
 #studioSections h3{font-size:13px;color:#b9d3f6;margin:12px 0 6px}
 #studioSections h3:first-child{margin-top:3px}
 #studioSections .studioGroup{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin:4px 0 11px}
 #studioSections .studioGroup button{margin:0!important;padding:10px 7px;min-height:42px;text-align:left;font-size:12px;white-space:normal;overflow-wrap:anywhere;border-radius:8px;line-height:1.35}
 #studioSections label,#studioSections input[type=url],#studioSections small{grid-column:1/-1;margin:4px 0!important}
 #studioSections label{font-size:13px;padding:7px 6px;background:#ffffff07;border-radius:6px}
 #studioSections button:disabled{opacity:.45}
 #studioSections select{float:right;max-width:65%}
 #studioSections label:has(select){min-height:40px;line-height:28px}
 #studioSections input[type=range]{margin:7px 0 0}
 #studioSections .studioNote{grid-column:1/-1;color:#9caabd;font-size:11px;line-height:1.5;margin:3px 0 7px}
 @media(orientation:landscape) and (max-height:500px){
  header{left:10px;top:8px;right:auto;max-width:22vw}header b{font-size:12px}
  #studioQuick{top:5px;left:24vw;right:8px;max-width:460px;margin-left:auto}
  #studioQuick button,#studioBottom button{min-height:34px;padding:7px 5px}
  #panel{top:46px;bottom:84px;width:min(390px,56vw);padding:8px}
  #studioTabs{grid-template-columns:repeat(7,minmax(0,1fr))}
  #studioTabs button{min-height:30px;font-size:10px;padding:5px 1px}
  #studioSections{height:calc(100% - 65px)}
  #studioBottom{max-width:460px;margin:auto}
  #studioSettingHead{margin-bottom:5px}
  #studioSettingHead strong{font-size:13px}#studioSettingHead button{padding:3px 9px}
 }
 `;document.head.appendChild(style);
 const el=(tag,id,txt)=>{let n=document.createElement(tag);if(id)n.id=id;if(txt)n.textContent=txt;return n};
 const quick=el('div','studioQuick');document.body.appendChild(quick);
 modelImportButton.textContent='导入模型';modelExportButton.textContent='导出模型';modelLibraryButton.textContent='模型库';
 modelImportButton.classList.add('primary');modelExportButton.classList.add('primary');
 $('settings').textContent='⚙ 设置';quick.append(modelImportButton,modelExportButton,modelLibraryButton,$('settings'));
 const status=$('status'),modelinfo=$('modelinfo');
 const existing=Array.from(panel.children);
 const heading=el('div','studioSettingHead'),title=el('strong',null,'设置'),close=el('button',null,'关闭');
 close.onclick=()=>{panel.style.display='none'};heading.append(title,close);
 const tabs=el('div','studioTabs'),sections=el('div','studioSections');
 tabs.setAttribute('role','tablist');
 const allTabs=[],allSections=[];
 function openTab(index,show=true){allTabs.forEach((t,i)=>{t.setAttribute('aria-selected',String(i===index));allSections[i].hidden=i!==index});sections.scrollTop=0;if(show)panel.style.display='block'}
 function category(name){const t=el('button',null,name),section=el('section');t.type='button';t.setAttribute('role','tab');section.setAttribute('role','tabpanel');const index=allTabs.length;t.onclick=()=>openTab(index);tabs.appendChild(t);sections.appendChild(section);allTabs.push(t);allSections.push(section);return section}
 const model=category('模型'),render=category('画质灯光'),material=category('材质'),view=category('视角'),output=category('输出'),system=category('系统'),pro=category('专业诊断');
 const used=new Set();
 function group(section,label,items,note){section.appendChild(el('h3',null,label));const g=el('div');g.className='studioGroup';if(note){const p=el('div',null,note);p.className='studioNote';g.appendChild(p)}for(const n of items){if(!n||used.has(n))continue;used.add(n);g.appendChild(n)}section.appendChild(g)}
 const label=id=>$(id).closest('label')||$(id);
 const sceneMotionButton=el('button',null,'暂停 / 继续场景动态');sceneMotionButton.onclick=()=>send('sceneMotion');
 group(model,'模型与工程',[label('model'),$('switchModel'),geometryLayersButton,modelLayersButton,projectSaveButton,projectImportButton,projectExportButton,sceneMotionButton],'导入和导出模型位于主界面顶部；完整工程 ZIP 保留效果配置。');
 group(render,'画质与渲染',[label('quality'),maxButton,look,detailAAButton,projectSettingsButton]);
 group(render,'灯光',[lightingButton,label('light'),label('exposure'),label('key'),label('ambient')]);
 group(render,'参数管理',[$('save'),$('defaults')]);
 group(material,'基础材质',[polish,sourceButton,safeButton,label('rough'),label('normal'),label('reflect')],'仅支持的材质与模型会启用相应选项。');
 group(material,'皮肤',[sssButton,label('skin'),poreWrap,skinMicroButton,skinOpticalButton]);
 group(material,'头发与织物',[hairButton,hairOpticalButton,clothButton,fabricDetailButton]);
 group(material,'机械与眼部',[shellButton,shellDetailButton,irisButton,irisStrengthButton]);
 group(view,'镜头与构图',[$('front'),$('side'),$('back'),$('spin'),$('reset'),$('compare'),lensButton,face,portraitButton]);
 group(output,'渲染及工程',[exportButton,proofButton],'模型 GLB 和完整工程 ZIP 分别从顶部与模型分类导出。');
 const introButton=el('button',null,'开场动画：开');
 window.studioIntro=enabled=>{introButton.textContent='开场动画：'+(enabled?'开':'关')};
 introButton.onclick=()=>send('introToggle');
 group(system,'版本与恢复',[$('check'),$('rollback'),$('endpoint'),introButton],'自动检查版本，确认后才下载更新。');
 group(pro,'诊断与候选资产',[diag,uvButton,uvAutoButton,auditButton,compareMaterials,candidateSelect,candidateImport,signedAssetButton]);
 group(pro,'对照报告',[detailEvidenceButton,materialEvidenceButton,lightEvidenceButton,irisEvidenceButton,skinMicroEvidence,skinOpticalEvidence,hairOpticalEvidence,fabricEvidenceButton,shellEvidenceButton]);
 // Keep any future/unknown controls reachable, rather than silently deleting them.
 const residual=existing.filter(n=>n.parentElement===panel&&n!==status&&!['H3','SMALL'].includes(n.tagName));
 if(residual.length)group(pro,'其他',residual);
 panel.replaceChildren(heading,tabs,sections);
 const bottom=el('div','studioBottom');
 const tool=(name,fn)=>{const b=el('button',null,name);b.onclick=fn;bottom.appendChild(b);return b};
 tool('几何层',()=>{if($('model').value==='imported')send('geometryLayers');else openTab(0)});
 tool('材质层',()=>{if($('model').value==='imported')send('modelLayers');else openTab(2)});
 tool('最高画质',()=>send('maximum'));tool('渲染图片',()=>send('export'));
 footer.replaceChildren(bottom,modelinfo,status);
 // Respect the real footer height, including wrapped status and small-screen layouts.
 function fitPanel(){const r=footer.getBoundingClientRect();panel.style.bottom=Math.max(12,Math.ceil(window.innerHeight-r.top+6))+'px'}
 window.addEventListener('resize',fitPanel);
 if(typeof ResizeObserver!=='undefined')new ResizeObserver(fitPanel).observe(footer);
 fitPanel();
 $('settings').onclick=()=>{if(panel.style.display==='block')panel.style.display='none';else openTab(0)};
 openTab(0,false);
}
organizeWorkbench();

window.studioReady=()=>{send('ready');send('restore')};studioReady();
EOF

# Build the same prefiltered environment format used by Filament's Android samples.
# Pinned engine version, public CC0 environment only; no private character data.
if [ "${STARLING_SKIP_IBL:-0}" != 1 ]; then
 tmp="$(mktemp -d)"
 curl --fail --location --retry 3 --max-time 180 'https://github.com/google/filament/releases/download/v1.56.0/filament-v1.56.0-linux.tgz' -o "$tmp/filament.tgz"
 tar -xzf "$tmp/filament.tgz" -C "$tmp"
 cmgen="$(find "$tmp" -type f -name cmgen -print -quit)"
 test -x "$cmgen"
 curl --fail --location --retry 3 --max-time 90 'https://raw.githubusercontent.com/google/filament/v1.56.0/third_party/environments/lightroom_14b.hdr' -o "$tmp/studio.hdr"
 mkdir -p "$tmp/ibl"
 "$cmgen" -q --format=ktx --size=256 --extract-blur=0.1 --deploy="$tmp/ibl" "$tmp/studio.hdr"
 ibl="$(find "$tmp/ibl" -name '*_ibl.ktx' -print -quit)"
 test -s "$ibl"
 cp "$ibl" app/src/main/assets/studio_ibl.ktx
 mkdir -p app/src/main/res/raw
 # Separate display sky; existing studio IBL remains unchanged.
 python3 generate_singularity_sky.py "$tmp/singularity.hdr"
 mkdir -p "$tmp/singularity_env"
 "$cmgen" -q --format=ktx --size=512 --deploy="$tmp/singularity_env" "$tmp/singularity.hdr"
 sky="$(find "$tmp/singularity_env" -name '*_skybox.ktx' -print -quit)"
 test -s "$sky"
 cp "$sky" app/src/main/res/raw/singularity_sky.ktx
 matc="$(find "$tmp" -type f -name matc -print -quit)"
 test -x "$matc"
 cat > "$tmp/singularity_particles.mat" <<'MAT'
material {
    name : Singularity_particles,
    shadingModel : unlit,
    blending : add,
    depthWrite : false,
    culling : none,
    flipUV : false,
    requires : [uv0, uv1],
    variables : [particleFade],
    parameters : [
        { type : float, name : tier },
        { type : float, name : time, precision : high },
        { type : float3, name : tint }
    ]
}
vertex {
    void materialVertex(inout MaterialVertexInputs material) {
        highp vec2 seed = material.uv0;
        highp vec2 cycle = material.uv1;
        highp float t = materialParams.time;
        highp float life = mix(4.0,12.0,cycle.y);
        highp float age = fract(t/life + cycle.x);
        highp float fade = smoothstep(0.0,.14,age)*(1.0-smoothstep(.80,1.0,age));
        highp float tier = materialParams.tier;
        highp float r = mix(5.0,36.0,seed.y);
        highp float angle = seed.x*6.2831853+t*(.13+.24*(1.0-seed.y));
        highp float h = sin(seed.x*37.31)*mix(2.0,8.0,cycle.y);
        if(tier>1.5) {
            r = mix(36.0,5.0,age);
            angle += age*2.5;
            h *= .35;
        } else if(tier>.5) {
            angle = seed.x*6.2831853+t*.045;
            h *= 1.65;
        }
        highp vec3 center = vec3(r*cos(angle),h,r*sin(angle));
        material.worldPosition += getWorldFromModelMatrix()*vec4(center,0.0);
        material.particleFade = vec4(fade,0.0,0.0,0.0);
    }
}
fragment {
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        material.baseColor = vec4(materialParams.tint*variable_particleFade.x*1.8,1.0);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/singularity_particles.filamat "$tmp/singularity_particles.mat"
 test -s app/src/main/res/raw/singularity_particles.filamat
 cat > "$tmp/singularity_lens.mat" <<'MAT'
material {
    name : Singularity_background_lens,
    shadingModel : unlit,
    vertexDomain : device,
    depthWrite : false,
    culling : none,
    variantFilter : [skinning, shadowReceiver, vsm],
    variables : [eyeDirection],
    parameters : [
        { type : samplerCubemap, name : skybox },
        { type : float3, name : axis, precision : high },
        { type : float, name : coreAngle, precision : high },
        { type : float, name : strength },
        { type : float, name : brightness }
    ]
}
vertex {
    void materialVertex(inout MaterialVertexInputs material) {
        highp vec4 p = getPosition();
        p.z = p.z * -0.5 + 0.5;
        material.eyeDirection.xyz = (getWorldFromClipMatrix()*p).xyz;
    }
}
fragment {
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        highp vec3 ray = normalize(variable_eyeDirection.xyz);
        highp vec3 axis = normalize(materialParams.axis);
        highp float c = clamp(dot(ray,axis),-1.0,1.0);
        highp float a = acos(c);
        highp float core = max(materialParams.coreAngle,.0001);
        highp vec3 tangent = (ray-axis*c)/max(length(ray-axis*c),.00001);
        highp float w = (1.0-smoothstep(1.3*core,3.0*core,a))*smoothstep(.15*core,.75*core,a);
        highp float shift = min(materialParams.strength*core/max(a,core),.45*core)*w;
        highp vec3 bent = normalize(ray-tangent*shift);
        vec3 sky = textureLod(materialParams_skybox,bent,0.0).rgb;
        material.baseColor = vec4(min(max(sky,vec3(0.0))*clamp(materialParams.brightness,0.0,1.0),vec3(2.0)),1.0);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/singularity_lens.filamat "$tmp/singularity_lens.mat"
 test -s app/src/main/res/raw/singularity_lens.filamat
 cat > "$tmp/singularity_mist.mat" <<'MAT'
material {
    name : Singularity_local_mist,
    shadingModel : unlit,
    blending : transparent,
    depthWrite : false,
    culling : back,
    variables : [localPosition],
    parameters : [
        { type : float3, name : eyeLocal, precision : high },
        { type : float3, name : tint },
        { type : float, name : opacity },
        { type : float, name : time }
    ]
}
vertex {
    void materialVertex(inout MaterialVertexInputs material) {
        material.localPosition.xyz = getPosition().xyz;
    }
}
fragment {
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        highp vec3 p = normalize(variable_localPosition.xyz);
        highp vec3 direction = normalize(p-materialParams.eyeLocal);
        highp float chord = clamp(-dot(p,direction),0.0,1.0);
        highp float density = chord*chord;
        float n = .78+.12*sin(p.x*8.0+p.y*5.0+materialParams.time*.15)+.10*cos(p.z*9.0-p.y*4.0);
        float a = clamp(materialParams.opacity*density*n,0.0,.12);
        material.baseColor = vec4(materialParams.tint*a,a);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/singularity_mist.filamat "$tmp/singularity_mist.mat"
 test -s app/src/main/res/raw/singularity_mist.filamat
 cat > "$tmp/singularity_fissure.mat" <<'MAT'
material {
    name : Singularity_fissure_emission,
    shadingModel : unlit,
    blending : add,
    depthWrite : false,
    parameters : [
        { type : float3, name : color },
        { type : float, name : intensity }
    ]
}
fragment {
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        material.baseColor = vec4(materialParams.color * materialParams.intensity, 1.0);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/singularity_fissure.filamat "$tmp/singularity_fissure.mat"
 test -s app/src/main/res/raw/singularity_fissure.filamat
 cat > "$tmp/studio_skin.mat" <<'MAT'
material {
    name : Studio_skin_PBR,
    flipUV : false,
    shadingModel : lit,
    requires : [ uv0 ],
    parameters : [
        { type : sampler2d, name : baseColorMap },
        { type : sampler2d, name : normalMap },
        { type : sampler2d, name : metallicRoughnessMap },
        { type : float, name : softness },
        { type : float, name : poreStrength },
        { type : float, name : microDetail },
        { type : float, name : opticalDetail }
    ],
    doubleSided : true
}
fragment {
    void material(inout MaterialInputs material) {
        highp vec2 uv = getUV0();
        float t = clamp(materialParams.softness, 0.0, 1.0);
        vec4 albedo = texture(materialParams_baseColorMap, uv);
        vec3 mr = texture(materialParams_metallicRoughnessMap, uv).rgb;
        vec3 n = texture(materialParams_normalMap, uv).xyz * 2.0 - 1.0;
        // Match the existing Skin_candidate glTF factors before a small optional refinement.
        // Candidate atlas is mixed; these tests are conservative, not anatomical segmentation.
        float warmth = smoothstep(0.025, 0.095, albedo.r-albedo.b);
        float hue = smoothstep(0.005, 0.04, albedo.g-albedo.b);
        float lightness = smoothstep(0.16, 0.32, albedo.g);
        float mask = (1.0-smoothstep(0.015,0.065,mr.b))*warmth*hue*lightness;
        float detail = clamp(materialParams.poreStrength,0.0,1.0);
        float normalScale = 0.55-0.32*t;
        // Optional, band-limited tangent-space microstructure; preserve original UV and atlas.
        float micro = clamp(materialParams.microDetail,0.0,1.0)*mask;
        highp vec2 grid = uv*1400.0;
        highp vec2 fp = fwidth(grid);
        float fade = 1.0-smoothstep(0.10,0.42,max(fp.x,fp.y));
        highp vec2 phase = grid+vec2(0.23*sin(grid.y*2.17),0.21*sin(grid.x*1.83));
        vec2 ripple = vec2(sin(phase.x*6.2831853)*cos(phase.y*3.73),sin(phase.y*6.2831853)*cos(phase.x*4.19));
        vec2 normalXY = n.xy*normalScale*(1.0-0.06*mask*t*detail)+ripple*(0.025*micro*fade);
        material.normal = normalize(vec3(normalXY,n.z));
        prepareMaterial(material);
        material.baseColor = albedo;
        material.metallic = mr.b;
        float baseline = mr.g*(1.0-0.08*(1.0-t));
        float previousRoughness = clamp(baseline + 0.025*mask*t*detail*(1.0-baseline),0.045,1.0);
        material.roughness = clamp(previousRoughness + micro*(0.025+0.015*fade)*(1.0-previousRoughness),0.045,1.0);
        // Bounded artist approximation, not physical light transport or anatomical SSS.
        // Zero optical strength leaves the V7.5 shader unchanged.
        float optical = clamp(materialParams.opticalDetail,0.0,1.0)*mask;
        float grazing = 1.0-smoothstep(0.08,0.65,getNdotV());
        vec3 warmTint = vec3(1.035,0.993,0.975);
        material.baseColor.rgb = mix(albedo.rgb,clamp(albedo.rgb*warmTint,0.0,1.0),optical*grazing);
        material.reflectance = mix(0.5,0.46,optical);
        material.roughness = clamp(material.roughness+0.025*optical*(1.0-material.roughness),0.045,1.0);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/studio_skin.filamat "$tmp/studio_skin.mat"
 test -s app/src/main/res/raw/studio_skin.filamat
 cat > "$tmp/studio_hair.mat" <<'MAT'
material {
    name : Studio_hair_anisotropic,
    flipUV : false,
    shadingModel : lit,
    requires : [ uv0 ],
    parameters : [
        { type : sampler2d, name : baseColorMap },
        { type : sampler2d, name : normalMap },
        { type : sampler2d, name : metallicRoughnessMap },
        { type : float, name : strength },
        { type : float, name : opticalDetail }
    ],
    doubleSided : true
}
fragment {
    void material(inout MaterialInputs material) {
        highp vec2 uv = getUV0();
        vec3 n = texture(materialParams_normalMap, uv).xyz * 2.0 - 1.0;
        vec3 mr = texture(materialParams_metallicRoughnessMap, uv).rgb;
        float strandMask = 1.0 - smoothstep(0.04, 0.25, mr.b);
        float optical = clamp(materialParams.opticalDetail,0.0,1.0)*strandMask;
        // UV-aligned artist approximation: band-limit longitudinal detail to avoid distant shimmer.
        highp vec2 grid = uv*vec2(950.0,85.0);
        highp vec2 fp = fwidth(grid);
        float fade = 1.0-smoothstep(0.10,0.45,max(fp.x,fp.y));
        float striation = sin(grid.x*6.2831853+0.18*sin(grid.y*6.2831853));
        material.normal = normalize(vec3(n.xy*0.48+vec2(striation*0.018*optical*fade,0.0),max(n.z,0.01)));
        prepareMaterial(material);
        material.baseColor = texture(materialParams_baseColorMap, uv);
        material.metallic = mr.b;
        float previousRoughness = clamp(mix(mr.g, max(mr.g, 0.40), strandMask * 0.70), 0.08, 1.0);
        material.roughness = clamp(previousRoughness+optical*(0.045+0.018*striation*fade)*(1.0-previousRoughness),0.08,1.0);
        material.reflectance = mix(0.5, 0.36, strandMask)*(1.0-0.10*optical);
        material.anisotropy = clamp(clamp(materialParams.strength,0.0,0.65)*strandMask+0.08*optical,0.0,0.65);
        material.anisotropyDirection = vec3(0.0, 1.0, 0.0);
        // Weak broad secondary isotropic lobe; not a physical dual-anisotropic hair BSDF.
        material.clearCoat = 0.10*optical;
        material.clearCoatRoughness = 0.55;
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/studio_hair.filamat "$tmp/studio_hair.mat"
 test -s app/src/main/res/raw/studio_hair.filamat
 cat > "$tmp/intro_stage.mat" <<'MAT'
material {
    name : Intro_stage,
    shadingModel : lit,
    blending : fade,
    parameters : [
        { type : float3, name : baseColor },
        { type : float, name : roughness },
        { type : float, name : metallic },
        { type : float, name : seamGlow },
        { type : float, name : fade }
    ]
}
fragment {
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        material.baseColor = vec4(materialParams.baseColor, materialParams.fade);
        material.roughness = clamp(materialParams.roughness, 0.045, 1.0);
        material.metallic = clamp(materialParams.metallic, 0.0, 1.0);
        material.emissive = vec4(vec3(0.3, 0.85, 1.0) * materialParams.seamGlow * 4.0, 1.0);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/intro_stage.filamat "$tmp/intro_stage.mat"
 test -s app/src/main/res/raw/intro_stage.filamat
 cat > "$tmp/intro_nebula.mat" <<'MAT'
material {
    name : Intro_nebula,
    shadingModel : unlit,
    blending : transparent,
    culling : front,
    depthWrite : false,
    parameters : [
        { type : float, name : time },
        { type : float, name : fade }
    ]
}
fragment {
    highp float h31(highp vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }
    highp float vnoise(highp vec3 x) {
        highp vec3 i = floor(x);
        highp vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(h31(i), h31(i + vec3(1.0, 0.0, 0.0)), f.x),
                       mix(h31(i + vec3(0.0, 1.0, 0.0)), h31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
                   mix(mix(h31(i + vec3(0.0, 0.0, 1.0)), h31(i + vec3(1.0, 0.0, 1.0)), f.x),
                       mix(h31(i + vec3(0.0, 1.0, 1.0)), h31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
    }
    highp float fbm(highp vec3 p) {
        highp float a = 0.5;
        highp float s = 0.0;
        for (int i = 0; i < 5; i++) {
            s += a * vnoise(p);
            p *= 2.03;
            a *= 0.5;
        }
        return s;
    }
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        highp vec3 d = normalize(getWorldPosition() - getWorldCameraPosition());
        float t = materialParams.time;
        float n = fbm(d * 2.4 + vec3(0.0, 0.0, t * 0.004));
        vec3 c = mix(vec3(0.004, 0.008, 0.022), vec3(0.01, 0.03, 0.08), smoothstep(0.3, 0.5, n));
        c = mix(c, vec3(0.02, 0.42, 0.62), smoothstep(0.52, 0.66, n));
        c = mix(c, vec3(0.42, 0.12, 1.0), smoothstep(0.64, 0.74, n));
        c = mix(c, vec3(1.0, 0.18, 0.62), smoothstep(0.74, 0.86, n));
        vec3 sub = normalize(vec3(0.0, -0.06, -1.0));
        float halo = pow(clamp((dot(d, sub) - 0.55) / 0.45, 0.0, 1.0), 2.2);
        float band = exp(-28.0 * pow(dot(d, normalize(vec3(0.85, -0.5, 0.12))), 2.0));
        c *= 0.08 + 0.95 * (halo + 0.5 * band);
        highp vec3 g = floor(d * 320.0);
        float r = h31(g);
        highp vec3 f = fract(d * 320.0) - 0.5;
        float star = step(0.985, r) * smoothstep(0.22, 0.0, length(f)) * (0.6 + 0.8 * h31(g + 7.0));
        c += vec3(star) * (1.2 + 0.6 * sin(t * 2.0 + r * 40.0));
        c += vec3(0.02, 0.05, 0.12) * smoothstep(0.2, -0.05, d.y);
        float fd = clamp(materialParams.fade, 0.0, 1.0);
        // Unlit + transparent expects premultiplied alpha. Draw with low render priority (behind everything): depthWrite is false.
        material.baseColor = vec4(c * fd, fd);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/intro_nebula.filamat "$tmp/intro_nebula.mat"
 test -s app/src/main/res/raw/intro_nebula.filamat
 cat > "$tmp/intro_glow.mat" <<'MAT'
material {
    name : Intro_glow,
    shadingModel : unlit,
    blending : add,
    depthWrite : false,
    parameters : [
        { type : float3, name : color },
        { type : float, name : intensity }
    ]
}
fragment {
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        material.baseColor = vec4(materialParams.color * materialParams.intensity, 1.0);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/intro_glow.filamat "$tmp/intro_glow.mat"
 test -s app/src/main/res/raw/intro_glow.filamat
 cat > "$tmp/studio_cloth.mat" <<'MAT'
material {
    name : Studio_cloth_sheen,
    flipUV : false,
    shadingModel : lit,
    requires : [ uv0 ],
    parameters : [
        { type : sampler2d, name : baseColorMap },
        { type : sampler2d, name : normalMap },
        { type : sampler2d, name : metallicRoughnessMap },
        { type : float, name : strength },
        { type : float, name : detailStrength }
    ],
    doubleSided : true
}
fragment {
    void material(inout MaterialInputs material) {
        highp vec2 uv = getUV0();
        vec3 n = texture(materialParams_normalMap, uv).xyz * 2.0 - 1.0;
        vec3 mr = texture(materialParams_metallicRoughnessMap, uv).rgb;
        vec4 albedo = texture(materialParams_baseColorMap, uv);
        float t = clamp(materialParams.strength, 0.0, 1.0);
        float dielectric = 1.0 - smoothstep(0.02, 0.12, mr.b);
        float blue = smoothstep(0.025,0.14,albedo.b-albedo.r);
        float mask = dielectric * max(smoothstep(0.45,0.62,mr.g), blue * smoothstep(0.25,0.48,mr.g));
        highp vec2 grid = uv * 850.0;
        highp vec2 footprint = fwidth(grid);
        float fade = 1.0 - smoothstep(0.18, 0.48, max(footprint.x, footprint.y));
        vec2 weave = vec2(sin(grid.x * 6.2831853) * cos(grid.y * 3.1415927),
                          cos(grid.x * 3.1415927) * sin(grid.y * 6.2831853));
        // Additional procedural detail: no change to atlas, colour or geometry.
        // Band-limit each octave using screen-space footprint to avoid distant moire.
        highp vec2 coarseGrid = uv * 425.0;
        highp vec2 fineGrid = uv * 1700.0;
        highp vec2 dc = fwidth(coarseGrid);
        highp vec2 df = fwidth(fineGrid);
        float fc = 1.0 - smoothstep(0.15, 0.45, max(dc.x,dc.y));
        float ff = 1.0 - smoothstep(0.15, 0.45, max(df.x,df.y));
        highp vec2 coarse = vec2(sin(coarseGrid.x*6.2831853)*cos(coarseGrid.y*3.1415927), cos(coarseGrid.x*3.1415927)*sin(coarseGrid.y*6.2831853));
        highp vec2 fine = vec2(sin(fineGrid.x*6.2831853)*cos(fineGrid.y*3.1415927), cos(fineGrid.x*3.1415927)*sin(fineGrid.y*6.2831853));
        float detail = clamp(materialParams.detailStrength,0.0,1.0);
        vec2 extra = detail * mask * t * (coarse*0.065*fc + weave*0.085*fade + fine*0.045*ff);
        material.normal = normalize(vec3(n.xy * 0.62 + weave * (0.026 * mask * fade * t) + extra, max(n.z, 0.01)));
        prepareMaterial(material);
        material.baseColor = albedo;
        material.metallic = mr.b;
        material.roughness = clamp(mix(mr.g, max(mr.g,0.75), mask*t), 0.08, 1.0);
        material.reflectance = mix(0.5,0.30,mask*t);
        material.sheenColor = sqrt(max(albedo.rgb, vec3(0.0))) * (0.08 * mask * t);
        material.sheenRoughness = 0.85;
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/studio_cloth.filamat "$tmp/studio_cloth.mat"
 test -s app/src/main/res/raw/studio_cloth.filamat
 cat > "$tmp/studio_shell.mat" <<'MAT'
material {
    name : Studio_shell_clearcoat,
    flipUV : false,
    shadingModel : lit,
    requires : [ uv0 ],
    parameters : [
        { type : sampler2d, name : baseColorMap },
        { type : sampler2d, name : normalMap },
        { type : sampler2d, name : metallicRoughnessMap },
        { type : float, name : strength },
        { type : float, name : detailStrength }
    ],
    doubleSided : true
}
fragment {
    void material(inout MaterialInputs material) {
        highp vec2 uv = getUV0();
        vec3 n = texture(materialParams_normalMap, uv).xyz * 2.0 - 1.0;
        vec3 mr = texture(materialParams_metallicRoughnessMap, uv).rgb;
        vec4 albedo = texture(materialParams_baseColorMap, uv);
        float t = clamp(materialParams.strength, 0.0, 1.0);
        float mask = (1.0 - smoothstep(0.04, 0.18, mr.b)) * (1.0 - smoothstep(0.48, 0.72, mr.g));
        // Keep original UV and atlas. Only painted dielectric, not bare metal.
        float detail = clamp(materialParams.detailStrength,0.0,1.0);
        highp vec2 g = uv * 1100.0;
        highp vec2 footprint = fwidth(g);
        float fade = 1.0 - smoothstep(0.14,0.46,max(footprint.x,footprint.y));
        highp vec2 phase = vec2(g.x+0.17*sin(g.y*2.13),g.y+0.19*sin(g.x*1.91));
        vec2 ripple = vec2(sin(phase.x*6.2831853)*cos(phase.y*4.11),sin(phase.y*6.2831853)*cos(phase.x*3.77));
        float amt = detail * mask * t;
        material.normal = normalize(vec3(n.xy * 0.48 + ripple * (0.035 * amt * fade), max(n.z, 0.01)));
        prepareMaterial(material);
        material.baseColor = albedo;
        material.metallic = mr.b;
        float oldRoughness = clamp(mix(mr.g, max(mr.g,0.40),mask*t), 0.08, 1.0);
        material.roughness = mix(oldRoughness, clamp(mr.g,0.12,1.0), amt*0.75);
        material.reflectance = 0.5;
        material.clearCoat = mix(0.24,0.66,detail) * mask * t;
        material.clearCoatRoughness = mix(0.44,0.20,detail*mask);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/studio_shell.filamat "$tmp/studio_shell.mat"
 test -s app/src/main/res/raw/studio_shell.filamat
 cat > "$tmp/studio_uv_probe.mat" <<'MAT'
material {
    name : Studio_UV_Probe,
    flipUV : false,
    shadingModel : unlit,
    requires : [ uv0 ],
    parameters : [
        { type : sampler2d, name : baseColorMap }
    ],
    doubleSided : true
}
fragment {
    void material(inout MaterialInputs material) {
        highp vec2 uv = getUV0();
        prepareMaterial(material);
        material.baseColor = texture(materialParams_baseColorMap, uv);
    }
}
MAT
 # Regression guard: every atlas sampling shader must use glTF orientation.
 for shader in studio_skin studio_hair studio_cloth studio_shell studio_uv_probe; do
  grep -Eq '^ *flipUV *: *false,' "$tmp/$shader.mat"
  grep -Eq 'highp vec2 uv = getUV0\(\);' "$tmp/$shader.mat"
 done
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/studio_uv_probe.filamat "$tmp/studio_uv_probe.mat"
 test -s app/src/main/res/raw/studio_uv_probe.filamat
 cat > "$tmp/studio_hidden.mat" <<'MAT'
material {
    name : Studio_hidden,
    shadingModel : unlit,
    blending : masked,
    maskThreshold : 0.5,
    doubleSided : true,
    colorWrite : false,
    depthWrite : false
}
fragment {
    void material(inout MaterialInputs material) {
        prepareMaterial(material);
        material.baseColor = vec4(0.0);
    }
}
MAT
 "$matc" -p mobile -a opengl -o app/src/main/res/raw/studio_hidden.filamat "$tmp/studio_hidden.mat"
 test -s app/src/main/res/raw/studio_hidden.filamat
 rm -rf "$tmp"
fi
