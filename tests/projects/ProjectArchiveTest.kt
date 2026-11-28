package com.starling.filament
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import java.util.zip.ZipEntry

@RunWith(AndroidJUnit4::class)
class ProjectArchiveTest {
 private val context get()=InstrumentationRegistry.getInstrumentation().targetContext
 private fun fixture()=context.assets.open("test-calibration.glb").use{it.readBytes()}
 private fun archive():ByteArray{
  val source=fixture()
  val f=ModelFiles.install(context,source.inputStream())
  val state=JSONObject("""{"schema":1,"exposure":1.2,"yaw":47,"zoom":1.4,"quality":2,"effects":{"0":"cloth","1":"metal"}}""")
  val out=ByteArrayOutputStream()
  ProjectArchive.write(ProjectArchive.Snapshot(f,"测试模型.glb",state),out)
  return out.toByteArray()
 }
 @Test fun roundtripRestoresIndependentEffectsAndSource(){
  val source=fixture();val bytes=archive()
  val restored=ProjectArchive.read(context,bytes.inputStream())
  assertEquals("测试模型.glb",restored.name)
  assertArrayEquals(source,restored.file.readBytes())
  assertEquals("cloth",restored.state.getJSONObject("effects").getString("0"))
  assertEquals("metal",restored.state.getJSONObject("effects").getString("1"))
  assertEquals(1.2,restored.state.getDouble("exposure"),0.0001)
  assertEquals(47.0,restored.state.getDouble("yaw"),0.0001)
  assertEquals(1.4,restored.state.getDouble("zoom"),0.0001)
  assertEquals(restored.file,ProjectArchive.read(context,bytes.inputStream()).file)
 }
 @Test fun rejectsTamperedAndUnknownEntries(){
  val bytes=archive()
  val entries=linkedMapOf<String,ByteArray>()
  ZipInputStream(bytes.inputStream()).use{zip->while(true){val e=zip.nextEntry?:break;entries[e.name]=zip.readBytes();zip.closeEntry()}}
  fun pack(map:Map<String,ByteArray>):ByteArray{
   val out=ByteArrayOutputStream()
   ZipOutputStream(out).use{zip->for((n,b) in map){zip.putNextEntry(ZipEntry(n));zip.write(b);zip.closeEntry()}}
   return out.toByteArray()
  }
  val baseline=ModelFiles.list(context).map{it.name}.toSet()
  val badState=entries.toMutableMap().apply{put("project.json", """{"schema":1,"effects":{"0":"skin"}}""".toByteArray())}
  val badModel=entries.toMutableMap().apply{put("model.glb",getValue("model.glb").clone().apply{this[lastIndex]=(this[lastIndex].toInt() xor 1).toByte()})}
  val badEntry=entries.toMutableMap().apply{put("../outside.txt",byteArrayOf(1))}
  for(bad in listOf(badState,badModel,badEntry)){
   assertTrue(runCatching{ProjectArchive.read(context,pack(bad).inputStream())}.isFailure)
   assertEquals(baseline,ModelFiles.list(context).map{it.name}.toSet())
  }
 }
 @Test fun validatesEffectNamesAndRanges(){
  assertTrue(runCatching{ProjectArchive.normalize(JSONObject("""{"schema":1,"effects":{"-1":"skin"}}"""))}.isFailure)
  assertTrue(runCatching{ProjectArchive.normalize(JSONObject("""{"schema":1,"effects":{"0":"unknown"}}"""))}.isFailure)
  assertTrue(runCatching{ProjectArchive.normalize(JSONObject("""{"schema":1,"zoom":100}"""))}.isFailure)
  assertEquals(1.7,ProjectArchive.normalize(JSONObject().put("schema",1).put("exposure",1.7f.toDouble())).getDouble("exposure"),0.000001)
 }
}
