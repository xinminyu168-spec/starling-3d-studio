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
  val state=JSONObject("""{"schema":1,"effects":{"0":"cloth","1":"metal"},"hiddenLayers":[1],"hiddenNodes":[0],"soloNode":0,"layerStrengths":{"0":0.25,"1":0.9}}""")
  val out=ByteArrayOutputStream()
  ProjectArchive.write(ProjectArchive.Snapshot(file,"分层测试.glb",state),out)
  val restored=ProjectArchive.read(c,out.toByteArray().inputStream())
  assertArrayEquals(original,restored.file.readBytes())
  assertEquals(1,restored.state.getJSONArray("hiddenLayers").getInt(0))
  assertEquals(0,restored.state.getJSONArray("hiddenNodes").getInt(0))
  assertEquals(0,restored.state.getInt("soloNode"))
  assertEquals(.25,restored.state.getJSONObject("layerStrengths").getDouble("0"),.000001)
  assertEquals(.9,restored.state.getJSONObject("layerStrengths").getDouble("1"),.000001)
  assertEquals("cloth",restored.state.getJSONObject("effects").getString("0"))
 }
 @Test fun legacyDefaultsAndMalformedLayerState(){
  val legacy=ProjectArchive.normalize(JSONObject("""{"schema":1,"effects":{"0":"skin"}}"""))
  assertEquals(0,legacy.getJSONArray("hiddenLayers").length())
  assertEquals(0,legacy.getJSONArray("hiddenNodes").length())
  assertEquals(-1,legacy.getInt("soloNode"))
  assertEquals(0,legacy.getJSONObject("layerStrengths").length())
  for(json in listOf(
   """{"schema":1,"hiddenLayers":[-1]}""",
   """{"schema":1,"hiddenNodes":[16384]}""",
   """{"schema":1,"hiddenNodes":[2,2]}""",
   """{"schema":1,"hiddenLayers":[1,1]}""",
   """{"schema":1,"layerStrengths":{"0":1.1}}""",
   """{"schema":1,"layerStrengths":{"-1":0.5}}"""
  )) assertTrue(runCatching{ProjectArchive.normalize(JSONObject(json))}.isFailure)
 }
 @Test fun nodeTreeKeepsStableIndicesAndParentVisibility(){
  val doc=JSONObject("""{"nodes":[{"name":"机身","children":[1,2]},{"name":"左臂","children":[3]},{"name":"右臂"},{"name":"夹爪"}]}""")
  val tree=ModelHierarchy.parse(doc)
  assertEquals(listOf(0,1,3,2),tree.rows(setOf(2,3)).map{it.id})
  assertEquals(listOf(0,1,2,1),tree.rows(setOf(2,3)).map{it.depth})
  assertArrayEquals(booleanArrayOf(true,false,true,false),tree.visible(setOf(1)))
  assertEquals(setOf(1,3),tree.descendants(1))
  assertEquals(setOf(1,0),tree.ancestors(3))
  assertEquals(setOf(2),tree.isolate(1))
  assertArrayEquals(booleanArrayOf(false,true,false,true),tree.visible(emptySet(),1))
  ModelHierarchy.renameNodes(doc)
  assertEquals("Starling_node_3",doc.getJSONArray("nodes").getJSONObject(3).getString("name"))
  assertEquals("夹爪",tree.nodes[3].name)
 }
 @Test fun rejectsCyclicOrMultipleParentHierarchy(){
  for(json in listOf(
   """{"nodes":[{"children":[1]},{"children":[0]}]}""",
   """{"nodes":[{"children":[2]},{"children":[2]},{}]}""",
   """{"nodes":[{"children":[9]}]}"""
  ))assertTrue(runCatching{ModelHierarchy.parse(JSONObject(json))}.isFailure)
 }

}
