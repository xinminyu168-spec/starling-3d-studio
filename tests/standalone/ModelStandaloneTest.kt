package com.starling.filament

import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.view.PixelCopy
import android.view.SurfaceView
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class ModelStandaloneTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)
    private fun fixture() = context.assets.open("test-calibration.glb").use { it.readBytes() }
    private fun hash(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    private fun newDownload(name: String, bytes: ByteArray): Uri {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, "model/gltf-binary")
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("Cannot create test document")
        context.contentResolver.openOutputStream(uri, "wt")!!.use { it.write(bytes) }
        context.contentResolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        return uri
    }
    private fun field(activity: MainActivity, name: String): Any? =
        MainActivity::class.java.getDeclaredField(name).apply { isAccessible = true }.get(activity)
    private fun scenario(): ActivityScenario<MainActivity> =
        ActivityScenario.launch(Intent(context, MainActivity::class.java))
    private fun nativeButton(label: String) {
        val button = device.wait(Until.findObject(By.text(label)), 15_000)
        assertNotNull("Native control missing: " + label, button)
        button!!.click()
    }
    private fun openDownloads() {
        val nav = device.findObject(By.descContains("Show roots"))
            ?: device.findObject(By.descContains("Open navigation drawer"))
        if(nav != null) {
            nav.click()
            val downloads = device.wait(Until.findObject(By.text("Downloads")), 8_000)
            assertNotNull("Downloads root not found", downloads)
            downloads!!.click()
        }
    }
    private fun waitForPicker() {
        val shown = device.wait(Until.hasObject(By.pkg("com.google.android.documentsui")), 10_000) ||
            device.wait(Until.hasObject(By.pkg("com.android.documentsui")), 10_000)
        assertTrue("Real Android DocumentsUI did not open", shown)
    }
    private fun waitFor(s: ActivityScenario<MainActivity>, message: String, timeout: Long = 90_000, condition: (MainActivity) -> Boolean) {
        val deadline = android.os.SystemClock.elapsedRealtime() + timeout
        var last = ""
        while (android.os.SystemClock.elapsedRealtime() < deadline) {
            var ok = false
            s.onActivity { a ->
                last = (field(a, "status") as TextView).text.toString()
                ok = condition(a)
            }
            if (ok) return
            android.os.SystemClock.sleep(250)
        }
        fail(message + " ; last status=" + last)
    }
    private fun evidenceDir(): File {
        // Android Gradle test runner collects this directory before uninstalling the APK.
        val output=InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")
        return (if(output!=null) File(output,"model-test-evidence") else File(context.getExternalFilesDir(null)!!,"model-test-evidence")).apply{mkdirs()}
    }
    private fun capture(s: ActivityScenario<MainActivity>): Bitmap {
        lateinit var surface: SurfaceView
        s.onActivity { surface = field(it, "surface") as SurfaceView }
        val bitmap = Bitmap.createBitmap(surface.width, surface.height, Bitmap.Config.ARGB_8888)
        val latch = CountDownLatch(1)
        var result = -1
        PixelCopy.request(surface, bitmap, { code -> result = code; latch.countDown() }, Handler(Looper.getMainLooper()))
        assertTrue("PixelCopy timed out", latch.await(10, TimeUnit.SECONDS))
        assertEquals("PixelCopy status", PixelCopy.SUCCESS, result)
        return bitmap
    }
    @Test fun coldStartRealPickerImportAndExport() {
        val source = fixture()
        val suffix = System.currentTimeMillis().toString()
        val inputStem = "starling-cold-in-" + suffix
        val outputStem = "starling-cold-out-" + suffix
        val outputName = outputStem + ".glb"
        val inUri = newDownload(inputStem + ".glb", source)
        val outPath = "/sdcard/Download/" + outputName
        try {
            scenario().use { s ->
                waitFor(s, "Standalone cold start did not finish") {
                    field(it, "initialized") == true &&
                    field(it, "builtInReady") == false &&
                    field(it, "standaloneBar") != null &&
                    (field(it, "surface") as SurfaceView).holder.surface.isValid
                }
                assertFalse("Unexpected private character assets", File(context.filesDir, "studio-assets/full.glb").exists())
                device.takeScreenshot(File(evidenceDir(), "standalone-start.png"))
                nativeButton("导入 GLB")
                waitForPicker()
                var input = device.wait(Until.findObject(By.textContains(inputStem)), 4000)
                if(input == null) {
                    openDownloads()
                    input = device.wait(Until.findObject(By.textContains(inputStem)), 12000)
                }
                assertNotNull("Input fixture missing in Downloads", input)
                device.takeScreenshot(File(evidenceDir(), "standalone-picker-import.png"))
                input!!.click()
                waitFor(s, "Real document import/render did not finish") {
                    field(it, "selected") == "imported" &&
                    field(it, "loading") == false &&
                    field(it, "candidateImporting") == false &&
                    (field(it, "loadedModelFile") as? File)?.isFile == true
                }
                s.onActivity { a -> assertArrayEquals(source, (field(a, "loadedModelFile") as File).readBytes()) }
                android.os.SystemClock.sleep(1500)
                val bitmap = capture(s)
                File(evidenceDir(), "standalone-filament-frame.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                var lit=0; var blue=0; var gold=0
                for(y in 0 until bitmap.height step 2) for(x in 0 until bitmap.width step 2) {
                    val c=bitmap.getPixel(x,y);val r=Color.red(c);val g=Color.green(c);val b=Color.blue(c)
                    if(maxOf(r,g,b)>35)lit++
                    if(b>r+15&&b>g+8&&b>35)blue++
                    if(r>b+20&&g>b+10&&r>45)gold++
                }
                File(evidenceDir(),"standalone-pixel-metrics.txt").writeText("width="+bitmap.width+"\nheight="+bitmap.height+"\nlit="+lit+"\nblue="+blue+"\ngold="+gold+"\n")
                bitmap.recycle()
                nativeButton("导出 GLB")
                nativeButton("选择保存位置")
                waitForPicker()
                openDownloads()
                val filename = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 12_000)
                assertNotNull("Document save filename field missing",filename)
                filename!!.text = outputName
                val save = device.findObject(By.res("com.google.android.documentsui","action_menu_save"))
                    ?: device.findObject(By.res("com.android.documentsui","action_menu_save"))
                    ?: device.wait(Until.findObject(By.text("Save")),8000)
                    ?: device.findObject(By.text("SAVE"))
                    ?: device.findObject(By.text("保存"))
                assertNotNull("Document save button missing",save)
                device.takeScreenshot(File(evidenceDir(),"standalone-picker-export.png"))
                save!!.click()
                waitFor(s,"Real document export did not complete") {
                    (field(it,"status") as TextView).text.toString().startsWith("GLB 已导出")
                }
                val actualHash=device.executeShellCommand("sha256sum "+outPath).trim().substringBefore(" ")
                val actualLength=device.executeShellCommand("stat -c %s "+outPath).trim()
                File(evidenceDir(),"standalone-roundtrip.txt").writeText("source_sha256="+hash(source)+"\nexport_sha256="+actualHash+"\nsource_bytes="+source.size+"\nexport_bytes="+actualLength+"\n")
                assertEquals(hash(source),actualHash)
                assertEquals(source.size.toString(),actualLength)
                assertTrue("No visible rendered geometry",lit>100)
                assertTrue("Checker blue texels missing",blue>30)
                assertTrue("Checker gold texels missing",gold>30)
            }
        } catch(e:Throwable){
            runCatching{device.takeScreenshot(File(evidenceDir(),"failure-screen.png"))}
            runCatching{device.dumpWindowHierarchy(File(evidenceDir(),"failure-hierarchy.xml"))}
            throw e
        } finally {
            context.contentResolver.delete(inUri,null,null)
            // Only the unique synthetic file created by this test is removed.
            device.executeShellCommand("rm -f "+outPath)
        }
    }
}
