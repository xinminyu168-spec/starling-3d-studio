package com.starling.filament

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.view.SurfaceView
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(AndroidJUnit4::class)
class SnowyRiverImportR11Test {
 private val ctx=InstrumentationRegistry.getInstrumentation().targetContext
 private fun field(a:MainActivity,n:String):Any?=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
 private fun waitFor(s:ActivityScenario<MainActivity>,label:String,p:(MainActivity)->Boolean){
  val end=SystemClock.elapsedRealtime()+90000L
  var status=""
  while(SystemClock.elapsedRealtime()<end){
   var ok=false
   s.onActivity{a->status=(field(a,"status") as TextView).text.toString();ok=p(a)}
   if(ok)return
   SystemClock.sleep(150)
  }
  fail("$label; status=$status")
 }
 private fun download(name:String,mime:String,bytes:ByteArray):Uri{
  val values=ContentValues().apply{
   put(MediaStore.MediaColumns.DISPLAY_NAME,name)
   put(MediaStore.MediaColumns.MIME_TYPE,mime)
   put(MediaStore.MediaColumns.RELATIVE_PATH,Environment.DIRECTORY_DOWNLOADS)
   put(MediaStore.MediaColumns.IS_PENDING,1)
  }
  val uri=ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values)?:error("Cannot create test document")
  ctx.contentResolver.openOutputStream(uri,"wt")!!.use{it.write(bytes)}
  ctx.contentResolver.update(uri,ContentValues().apply{put(MediaStore.MediaColumns.IS_PENDING,0)},null,null)
  return uri
 }
 private fun pick(s:ActivityScenario<MainActivity>,uri:Uri){
  s.onActivity{a->
   MainActivity::class.java.getDeclaredMethod("onActivityResult",Int::class.javaPrimitiveType,Int::class.javaPrimitiveType,Intent::class.java)
    .apply{isAccessible=true}.invoke(a,7,android.app.Activity.RESULT_OK,Intent().setData(uri))
  }
 }
 private fun loaded(a:MainActivity,expected:File)=field(a,"selected")=="imported"&&field(a,"loading")==false&&field(a,"candidateImporting")==false&&field(a,"loadedModelFile")==expected
 @Test fun samePickerAcceptsProjectAndGlbRejectsUnknownWithoutReplacingModel(){
  val raw=ctx.assets.open("test-calibration.glb").use{it.readBytes()}
  val animated=ctx.assets.open("test-r08-animated.glb").use{it.readBytes()}
  val original=ModelFiles.install(ctx,raw.inputStream())
  val animationFile=ModelFiles.install(ctx,animated.inputStream())
  val archive=ByteArrayOutputStream()
  ProjectArchive.write(ProjectArchive.Snapshot(original,"R11 import test.glb",JSONObject().put("schema",1).put("exposure",1.22).put("quality",0)),archive)
  val token=System.currentTimeMillis()
  val docs=listOf(
   download("r11-$token.starling.zip","application/zip",archive.toByteArray()),
   download("r11-$token.glb","model/gltf-binary",animated),
   download("r11-invalid-$token.glb","model/gltf-binary","not a model".toByteArray())
  )
  try{
   ActivityScenario.launch<MainActivity>(Intent(ctx,MainActivity::class.java)).use{s->
    waitFor(s,"init"){field(it,"initialized")==true&&(field(it,"surface") as SurfaceView).holder.surface.isValid}
    pick(s,docs[0])
    waitFor(s,"ZIP through model picker"){loaded(it,original)}
    s.onActivity{a->
     assertArrayEquals(raw,(field(a,"loadedModelFile") as File).readBytes())
     val local=MainActivity::class.java.getDeclaredMethod("localState").apply{isAccessible=true}.invoke(a) as JSONObject
     assertEquals(1.22,local.getDouble("exposure"),0.001)
    }
    pick(s,docs[1])
    waitFor(s,"GLB through same model picker"){loaded(it,animationFile)}
    s.onActivity{a->assertArrayEquals(animated,(field(a,"loadedModelFile") as File).readBytes())}
    val saved=ModelFiles.list(ctx).map{it.name}.toSet()
    pick(s,docs[2])
    waitFor(s,"friendly rejection"){field(it,"candidateImporting")==false&&(field(it,"status") as TextView).text.toString().contains("不支持的文件格式")}
    s.onActivity{a->assertTrue(loaded(a,animationFile))}
    assertEquals(saved,ModelFiles.list(ctx).map{it.name}.toSet())
   }
  }finally{for(uri in docs)ctx.contentResolver.delete(uri,null,null)}
 }
}
