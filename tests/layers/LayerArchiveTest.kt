package com.starling.filament
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.json.JSONObject
import java.io.ByteArrayOutputStream

@RunWith(AndroidJUnit4::class)
class LayerArchiveTest {
 @Test fun restoresHiddenLayersAndStrengthsWithoutChangingGlb(){
  val c=InstrumentationRegistry.getInstrumentation().targetContext
  val original=c.assets.open("test-calibration.glb").use{it.readBytes()}
  val file=ModelFiles.install(c,original.inputStream())
  val state=JSONObject("""{"schema":1,"effects":{"0":"cloth","1":"metal"},"hiddenLayers":[1],"layerStrengths":{"0":0.25,"1":0.9}}""")
  val out=ByteArrayOutputStream()
  ProjectArchive.write(ProjectArchive.Snapshot(file,"分层测试.glb",state),out)
  val restored=ProjectArchive.read(c,out.toByteArray().inputStream())
  assertArrayEquals(original,restored.file.readBytes())
  assertEquals(1,restored.state.getJSONArray("hiddenLayers").getInt(0))
  assertEquals(.25,restored.state.getJSONObject("layerStrengths").getDouble("0"),.000001)
  assertEquals(.9,restored.state.getJSONObject("layerStrengths").getDouble("1"),.000001)
  assertEquals("cloth",restored.state.getJSONObject("effects").getString("0"))
 }
 @Test fun legacyDefaultsAndMalformedLayerState(){
  val legacy=ProjectArchive.normalize(JSONObject("""{"schema":1,"effects":{"0":"skin"}}"""))
  assertEquals(0,legacy.getJSONArray("hiddenLayers").length())
  assertEquals(0,legacy.getJSONObject("layerStrengths").length())
  for(json in listOf(
   """{"schema":1,"hiddenLayers":[-1]}""",
   """{"schema":1,"hiddenLayers":[1,1]}""",
   """{"schema":1,"layerStrengths":{"0":1.1}}""",
   """{"schema":1,"layerStrengths":{"-1":0.5}}"""
  )) assertTrue(runCatching{ProjectArchive.normalize(JSONObject(json))}.isFailure)
 }
}
