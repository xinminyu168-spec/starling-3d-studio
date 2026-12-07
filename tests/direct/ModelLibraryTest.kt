package com.starling.filament

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.view.View
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest

@RunWith(AndroidJUnit4::class)
class ModelLibraryTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)

    private fun field(activity: MainActivity, name: String) =
        MainActivity::class.java.getDeclaredField(name).apply { isAccessible = true }

    private fun value(activity: MainActivity, name: String): Any? = field(activity, name).get(activity)

    private fun fixture(tag: String, original: Boolean = false): ByteArray {
        val source = context.assets.open("test-calibration.glb").use { it.readBytes() }
        val jsonSize = ByteBuffer.wrap(source).order(ByteOrder.LITTLE_ENDIAN).getInt(12)
        val doc = JSONObject(String(source, 20, jsonSize, Charsets.UTF_8).trim())
        doc.getJSONObject("asset").put("generator", tag)
        if (original) {
            doc.put("materials", JSONArray().put(doc.getJSONArray("materials").getJSONObject(0)))
            val meshes = doc.getJSONArray("meshes")
            for (i in 0 until meshes.length()) {
                val primitives = meshes.getJSONObject(i).getJSONArray("primitives")
                for (j in 0 until primitives.length()) primitives.getJSONObject(j).put("material", 0)
            }
        }
        val json = if (original) encodeGlbJson(doc) else doc.toString().toByteArray(Charsets.UTF_8)
        val padded = (json.size + 3) and -4
        val tail = 20 + jsonSize
        val length = 20 + padded + source.size - tail
        return ByteBuffer.allocate(length).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(0x46546c67).putInt(2).putInt(length).putInt(padded).putInt(0x4e4f534a)
            put(json)
            repeat(padded - json.size) { put(32.toByte()) }
            put(source, tail, source.size - tail)
        }.array()
    }

    private fun hash(bytes: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun document(name: String, bytes: ByteArray): Uri {
        val properties = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, "model/gltf-binary")
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = checkNotNull(context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, properties))
        context.contentResolver.openOutputStream(uri, "wt")!!.use { it.write(bytes) }
        properties.clear()
        properties.put(MediaStore.MediaColumns.IS_PENDING, 0)
        context.contentResolver.update(uri, properties, null, null)
        return uri
    }

    private fun deliver(activity: MainActivity, uri: Uri) {
        MainActivity::class.java.getDeclaredMethod(
            "onActivityResult", Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, Intent::class.java
        ).apply { isAccessible = true }.invoke(activity, 7, Activity.RESULT_OK, Intent().setData(uri))
    }

    private fun waitUntil(scenario: ActivityScenario<MainActivity>, message: String, condition: (MainActivity) -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + 75_000
        var last = ""
        while (SystemClock.elapsedRealtime() < deadline) {
            var ready = false
            scenario.onActivity {
                ready = condition(it)
                last = (value(it, "status") as TextView).text.toString()
            }
            if (ready) return
            SystemClock.sleep(150)
        }
        fail(message + " · " + last)
    }

    private fun loaded(scenario: ActivityScenario<MainActivity>, file: File) {
        waitUntil(scenario, "Model did not display: " + file.name) {
            value(it, "loadedModelFile") == file && value(it, "loading") == false &&
                value(it, "candidateImporting") == false
        }
    }

    private fun openLibrary() {
        val control = device.wait(Until.findObject(By.clazz("android.widget.Button").text("模型库")), 10_000)
        assertNotNull("Missing model library button", control)
        control!!.click()
    }

    private fun modelRow(label: String) = device.wait(Until.findObject(By.textStartsWith(label)), 10_000)

    @Test fun libraryNamesAndDependentSourceProtection() {
        val tag=SystemClock.elapsedRealtime().toString()
        val bytes=fixture("name-"+tag)
        val source=ModelFiles.install(context,bytes.inputStream())
        val child=ModelFiles.install(context,fixture("child-"+tag).inputStream())
        val projects=context.getSharedPreferences("studio_model_projects",0)
        try {
            assertEquals("角色 素材.glb",ModelFiles.rename(context,source.name,"角色 素材"))
            assertEquals("角色 素材.glb",context.getSharedPreferences("studio_ui",0).getString("model-name-"+source.name,null))
            assertArrayEquals(bytes,source.readBytes())
            assertTrue(runCatching{ModelFiles.rename(context,source.name,"  ")}.isFailure)
            projects.edit().putString("art-parent-"+child.name,source.name).commit()
            assertTrue(ModelFiles.hasDerived(context,source.name))
            assertTrue(runCatching{ModelFiles.remove(context,source.name)}.isFailure)
            assertTrue(source.exists())
            ModelFiles.remove(context,child.name)
            assertFalse(ModelFiles.hasDerived(context,source.name))
            ModelFiles.remove(context,source.name)
            assertNull(ModelFiles.find(context,source.name))
            assertNull(context.getSharedPreferences("studio_ui",0).getString("model-name-"+source.name,null))
            assertTrue(runCatching{ModelFiles.remove(context,"../studio-assets/full.glb")}.isFailure)
        } finally {
            projects.edit().remove("art-parent-"+child.name).commit()
            source.delete();child.delete()
        }
    }

    @Test fun trashPreservesBytesNamesAndProjectAndProtectsParent() {
        val tag=SystemClock.elapsedRealtime().toString()
        val bytes=fixture("trash-parent-"+tag)
        val parent=ModelFiles.install(context,bytes.inputStream())
        val childBytes=fixture("trash-child-"+tag)
        val child=ModelFiles.install(context,childBytes.inputStream())
        val projects=context.getSharedPreferences("studio_model_projects",0)
        val prefs=context.getSharedPreferences("studio_ui",0)
        try {
            ModelFiles.rename(context,child.name,"回收测试")
            projects.edit().putString("art-parent-"+child.name,parent.name).putString("project-"+child.name,"test-project").commit()
            assertTrue(runCatching{ModelFiles.trash(context,parent.name)}.isFailure)
            ModelFiles.trash(context,child.name)
            assertNull(ModelFiles.find(context,child.name))
            assertTrue(ModelFiles.trashed(context).any{it.name==child.name})
            assertTrue(ModelFiles.hasDerived(context,parent.name))
            assertTrue(runCatching{ModelFiles.trash(context,parent.name)}.isFailure)
            assertEquals("test-project",projects.getString("project-"+child.name,null))
            assertEquals("回收测试.glb",prefs.getString("model-name-"+child.name,null))
            val restored=ModelFiles.restoreTrashed(context,child.name)
            assertArrayEquals(childBytes,restored.readBytes())
            assertEquals("test-project",projects.getString("project-"+child.name,null))
            ModelFiles.trash(context,child.name)
            assertEquals(child,ModelFiles.install(context,childBytes.inputStream()))
            assertArrayEquals(childBytes,child.readBytes())
            assertTrue(ModelFiles.trashed(context).none{it.name==child.name})
        } finally {
            projects.edit().remove("art-parent-"+child.name).remove("project-"+child.name).commit()
            prefs.edit().remove("model-name-"+child.name).commit()
            parent.delete();child.delete()
            File(context.filesDir,"user-models-trash/"+child.name).delete()
        }
    }

    @Test fun importsPersistAndSwitchWithOriginalAfterRelaunch() {
        val tag = SystemClock.elapsedRealtime().toString()
        val first = fixture("first-" + tag)
        val second = fixture("second-" + tag)
        val originalBytes = fixture("original-" + tag, original = true)
        val firstName = "LibraryA-" + tag + ".glb"
        val secondName = "LibraryB-" + tag + ".glb"
        val firstUri = document(firstName, first)
        val secondUri = document(secondName, second)
        val invalidUri = document("Bad-" + tag + ".glb", ByteArray(64))
        val firstFile = File(context.filesDir, "user-models/" + hash(first) + ".glb")
        val secondFile = File(context.filesDir, "user-models/" + hash(second) + ".glb")
        val originalFile = File(context.filesDir, "studio-assets/full.glb")
        check(!originalFile.exists())
        originalFile.parentFile!!.mkdirs()
        originalFile.writeBytes(originalBytes)
        // Use a public test model in the original slot. The same original-model loader runs.
        @Suppress("UNCHECKED_CAST")
        val pins = StudioAssets::class.java.getDeclaredField("expected").apply { isAccessible = true }
            .get(StudioAssets) as MutableMap<String, Pair<Long, String>>
        val previousPin = pins.put("full.glb", originalBytes.size.toLong() to hash(originalBytes))!!
        val projects = context.getSharedPreferences("studio_model_projects", 0)
        val previousLast = projects.getString("lastModel", null)
        projects.edit().remove("lastModel").commit()

        try {
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                loaded(scenario, originalFile)
                scenario.onActivity {
                    assertEquals(View.VISIBLE, (value(it, "standaloneBar") as View).visibility)
                    assertEquals(0, it.resources.getIdentifier("intro_stage", "raw", it.packageName))
                    // A result arriving during model initialization must survive until the loader is free.
                    val loading = field(it, "loading")
                    loading.setBoolean(it, true)
                    try {
                        deliver(it, firstUri)
                        assertEquals(firstUri, value(it, "pendingModelImport"))
                    } finally {
                        loading.setBoolean(it, false)
                    }
                }
                loaded(scenario, firstFile)
                waitUntil(scenario, "No import confirmation") {
                    (value(it, "status") as TextView).text.toString().contains("已导入并保存到模型库")
                }
                assertArrayEquals(first, firstFile.readBytes())
                assertTrue(context.contentResolver.delete(firstUri, null, null) > 0)
                scenario.onActivity { it.Controls().send("pose", "{\"yaw\":32}") }

                scenario.onActivity { deliver(it, secondUri) }
                loaded(scenario, secondFile)
                assertArrayEquals(second, secondFile.readBytes())
                assertTrue(context.contentResolver.delete(secondUri, null, null) > 0)
                scenario.onActivity { deliver(it, invalidUri) }
                waitUntil(scenario, "Invalid input did not report the failure") {
                    (value(it, "status") as TextView).text.toString().startsWith("导入失败：")
                }
                loaded(scenario, secondFile)
                assertArrayEquals(first, firstFile.readBytes())
                assertArrayEquals(second, secondFile.readBytes())
                assertNull(ModelFiles.find(context, hash(ByteArray(64)) + ".glb"))
            }
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                loaded(scenario, secondFile)
                // Immersive mode hides controls without replacing the renderer or loaded model.
                device.wait(Until.findObject(By.text("全屏预览")),10_000)!!.click()
                scenario.onActivity {
                    assertEquals(true,value(it,"previewMode"))
                    assertEquals(View.GONE,(value(it,"standaloneBar") as View).visibility)
                    assertEquals(secondFile,value(it,"loadedModelFile"))
                }
                device.wait(Until.findObject(By.desc("退出全屏预览")),10_000)!!.click()
                scenario.onActivity {
                    assertEquals(false,value(it,"previewMode"))
                    assertEquals(View.VISIBLE,(value(it,"standaloneBar") as View).visibility)
                }
                device.wait(Until.findObject(By.text("全屏预览")),10_000)!!.click()
                device.pressBack()
                scenario.onActivity {
                    assertEquals(false,value(it,"previewMode"))
                    assertEquals(secondFile,value(it,"loadedModelFile"))
                }
                // Background network polling must never block opening the local library.
                scenario.onActivity { field(it,"artCheckBusy").setBoolean(it,true) }
                try {
                    openLibrary()
                    assertNotNull("Imported model row missing from visible library",modelRow(secondName))
                    assertNotNull("Original model row missing",modelRow("原模型"))
                } finally {
                    scenario.onActivity { field(it,"artCheckBusy").setBoolean(it,false) }
                }
                val firstRow = modelRow(firstName)
                assertNotNull(firstRow)
                firstRow!!.click()
                loaded(scenario, firstFile)
                scenario.onActivity {
                    assertEquals(32f, value(it, "yaw") as Float, .001f)
                    assertTrue((value(it, "localLayers") as List<*>).isNotEmpty())
                }

                repeat(2) {
                    openLibrary()
                    modelRow("原模型")!!.click()
                    loaded(scenario, originalFile)
                    assertArrayEquals(originalBytes, originalFile.readBytes())
                    openLibrary()
                    modelRow(firstName)!!.click()
                    loaded(scenario, firstFile)
                    assertArrayEquals(first, firstFile.readBytes())
                }

                // Corruption of an already-stored entry must leave the current model active.
                secondFile.writeBytes(ByteArray(64))
                openLibrary()
                modelRow(secondName)!!.click()
                waitUntil(scenario, "Stored model failure was not reported") {
                    (value(it, "status") as TextView).text.toString().startsWith("无法打开")
                }
                loaded(scenario, firstFile)
                assertEquals(secondFile, second.inputStream().use { ModelFiles.install(context, it) })
                assertArrayEquals(second, secondFile.readBytes())

                // Same list: long-press, inline rename, protection, trash and undo.
                openLibrary()
                assertNotNull(device.wait(Until.findObject(By.text("导入素材")), 10_000))
                modelRow(firstName)!!.longClick()
                device.wait(Until.findObject(By.text("重命名")), 10_000)!!.click()
                val editor=device.wait(Until.findObject(By.clazz("android.widget.EditText")),10_000)
                assertNotNull(editor)
                waitUntil(scenario,"Rename field did not receive window focus and open software keyboard"){
                    val input=value(it,"libraryRenameEditor") as? android.widget.EditText
                    input!=null && input.hasFocus() && input.hasWindowFocus() &&
                        (android.os.Build.VERSION.SDK_INT<30 || input.rootWindowInsets?.isVisible(android.view.WindowInsets.Type.ime())==true)
                }
                editor!!.text="Renamed-"+tag
                device.wait(Until.findObject(By.text("保存")),10_000)!!.click()
                val newName="Renamed-"+tag+".glb"
                modelRow(newName)!!.longClick()
                val blocked=device.wait(Until.findObject(By.text("使用中 · 不可删除")),10_000)
                assertNotNull("Active model protection action missing",blocked)
                blocked!!.click()
                assertTrue("Active model must stay in library",firstFile.exists())
                assertFalse(ModelFiles.trashed(context).any{it.name==firstFile.name})
                assertArrayEquals(first,firstFile.readBytes())
                scenario.onActivity { assertEquals(firstFile,value(it,"loadedModelFile")) }
                modelRow("原模型")!!.click()
                loaded(scenario, originalFile)
                openLibrary()
                val savedProject=projects.getString("project-"+firstFile.name,null)
                modelRow(newName)!!.longClick()
                device.wait(Until.findObject(By.text("移入回收站")),10_000)!!.click()
                waitUntil(scenario,"Trashed model still in active library"){!firstFile.exists()}
                assertNull(ModelFiles.find(context,firstFile.name))
                assertEquals(savedProject,projects.getString("project-"+firstFile.name,null))
                assertTrue(ModelFiles.trashed(context).any{it.name==firstFile.name})
                device.wait(Until.findObject(By.text("撤销")),10_000)!!.click()
                waitUntil(scenario,"Undo did not restore file"){ firstFile.isFile && ModelFiles.trashed(context).none{it.name==firstFile.name} }
                assertArrayEquals(first,firstFile.readBytes())
                assertNotNull(modelRow(newName))
                modelRow(newName)!!.longClick()
                device.wait(Until.findObject(By.text("移入回收站")),10_000)!!.click()
                device.wait(Until.findObject(By.text("回收站")),10_000)!!.click()
                assertNotNull(modelRow(newName))
                device.wait(Until.findObject(By.desc("恢复 "+newName)),10_000)!!.click()
                waitUntil(scenario,"Recycle-bin restore did not complete"){ firstFile.isFile && ModelFiles.trashed(context).none{it.name==firstFile.name} }
                assertArrayEquals(first,firstFile.readBytes())
                assertEquals(savedProject,projects.getString("project-"+firstFile.name,null))
                assertArrayEquals(second,secondFile.readBytes())
                assertArrayEquals(originalBytes,originalFile.readBytes())
                assertNull(ModelFiles.find(context,originalFile.name))
            }
        } finally {
            for (uri in listOf(firstUri, secondUri, invalidUri)) {
                runCatching { context.contentResolver.delete(uri, null, null) }
            }
            projects.edit().remove("project-" + firstFile.name).remove("project-" + secondFile.name)
                .putString("lastModel", previousLast).commit()
            pins["full.glb"] = previousPin
            originalFile.delete()
            firstFile.delete()
            secondFile.delete()
        }
    }
}
