package com.starling.filament

import android.app.Activity
import android.app.Instrumentation
import android.content.ContentValues
import android.content.Intent
import android.content.IntentFilter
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
class ModelRenderTest {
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
        ActivityScenario.launch(Intent(context, MainActivity::class.java).putExtra("starlingTest", true))
    private fun command(s: ActivityScenario<MainActivity>, name: String) =
        s.onActivity { it.Controls().send(name, "{}") }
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
    private fun monitor(action: String, uri: Uri): Instrumentation.ActivityMonitor {
        val result = Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION))
        return instrumentation.addMonitor(IntentFilter(action), result, true)
    }
    private fun evidenceDir(): File = File(context.getExternalFilesDir(null)!!, "model-test-evidence").apply { mkdirs() }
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
    @Test fun providerRoundTripAndFilamentPixels() {
        val source = fixture()
        val suffix = System.currentTimeMillis().toString()
        val inUri = newDownload("starling-test-in-" + suffix + ".glb", source)
        val outUri = newDownload("starling-test-out-" + suffix + ".glb", ByteArray(0))
        try {
            scenario().use { s ->
                waitFor(s, "Surface not ready") { (field(it, "surface") as SurfaceView).holder.surface.isValid }
                // Exercise production intent launch and result callback; only the picker selection is simulated here.
                val input = monitor(Intent.ACTION_OPEN_DOCUMENT, inUri)
                try {
                    command(s, "modelImport")
                    waitFor(s, "GLB import/render did not finish") {
                        field(it, "selected") == "imported" &&
                        field(it, "loading") == false &&
                        field(it, "candidateImporting") == false &&
                        (field(it, "loadedModelFile") as? File)?.isFile == true
                    }
                    assertTrue("ACTION_OPEN_DOCUMENT not dispatched", input.hits > 0)
                } finally { instrumentation.removeMonitor(input) }
                android.os.SystemClock.sleep(1500)
                val bitmap = capture(s)
                File(evidenceDir(), "filament-frame.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                var lit = 0; var blue = 0; var gold = 0
                for (y in 0 until bitmap.height step 2) for (x in 0 until bitmap.width step 2) {
                    val c = bitmap.getPixel(x, y)
                    val r = Color.red(c); val g = Color.green(c); val b = Color.blue(c)
                    if (maxOf(r,g,b) > 35) lit++
                    if (b > r + 15 && b > g + 8 && b > 35) blue++
                    if (r > b + 20 && g > b + 10 && r > 45) gold++
                }
                File(evidenceDir(), "pixel-metrics.txt").writeText("width=" + bitmap.width + "\nheight=" + bitmap.height + "\nlit=" + lit + "\nblue=" + blue + "\ngold=" + gold + "\n")
                bitmap.recycle()
                assertTrue("No visible rendered geometry", lit > 100)
                assertTrue("Checker blue texels missing", blue > 30)
                assertTrue("Checker gold texels missing", gold > 30)
                val output = monitor(Intent.ACTION_CREATE_DOCUMENT, outUri)
                try {
                    command(s, "modelExport")
                    val ok = device.wait(Until.findObject(By.text("选择保存位置")), 15_000)
                    assertNotNull("Export confirmation missing", ok)
                    ok!!.click()
                    waitFor(s, "Export did not complete") {
                        (field(it, "status") as TextView).text.toString().startsWith("GLB 已导出")
                    }
                    assertTrue("ACTION_CREATE_DOCUMENT not dispatched", output.hits > 0)
                    val saved = context.contentResolver.openInputStream(outUri)!!.use { it.readBytes() }
                    assertEquals(hash(source), hash(saved))
                    assertArrayEquals(source, saved)
                    File(evidenceDir(), "roundtrip.txt").writeText("source_sha256=" + hash(source) + "\nexport_sha256=" + hash(saved) + "\nbytes=" + saved.size)
                } finally { instrumentation.removeMonitor(output) }
            }
        } finally {
            context.contentResolver.delete(inUri, null, null)
            context.contentResolver.delete(outUri, null, null)
        }
    }

    @Test fun actualSystemPickerLaunchAndCancel() {
        scenario().use { s ->
            waitFor(s, "Surface not ready") { (field(it, "surface") as SurfaceView).holder.surface.isValid }
            command(s, "modelImport")
            val shown = device.wait(Until.hasObject(By.pkg("com.google.android.documentsui")), 10_000) ||
                device.wait(Until.hasObject(By.pkg("com.android.documentsui")), 10_000)
            assertTrue("Real Android DocumentsUI did not open", shown)
            device.takeScreenshot(File(evidenceDir(), "android-document-picker.png"))
            device.pressBack()
            waitFor(s, "Picker cancel not delivered") {
                field(it, "modelPickerOpen") == false && field(it, "candidateImporting") == false
            }
        }
    }
}
