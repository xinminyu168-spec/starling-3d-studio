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
class ModelDirectRenderTest {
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
    private fun deliver(a:MainActivity, request:Int, uri:Uri){
        val method=MainActivity::class.java.getDeclaredMethod("onActivityResult",Int::class.javaPrimitiveType,Int::class.javaPrimitiveType,Intent::class.java)
        method.isAccessible=true
        method.invoke(a,request,android.app.Activity.RESULT_OK,Intent().setData(uri))
    }
    private fun setField(a:MainActivity,name:String,value:Any?){
        MainActivity::class.java.getDeclaredField(name).apply{isAccessible=true}.set(a,value)
    }
    @Test fun directContentProviderRoundtripAndFrame(){
        val source=fixture()
        val suffix=System.currentTimeMillis().toString()
        val inUri=newDownload("starling-direct-in-"+suffix+".glb",source)
        val outUri=newDownload("starling-direct-out-"+suffix+".glb",ByteArray(0))
        val evidence=evidenceDir()
        try{
            scenario().use{s->
                waitFor(s,"Standalone initialization failed"){
                    field(it,"initialized")==true&&field(it,"builtInReady")==false&&field(it,"standaloneBar")!=null&&
                    (field(it,"surface") as SurfaceView).holder.surface.isValid
                }
                android.util.Log.i("StarlingTest","standalone initialized")
                // Deliver real MediaStore URIs directly to production result callbacks.
                // No DocumentsUI surface transition in this diagnostic.
                s.onActivity{deliver(it,7,inUri)}
                waitFor(s,"Import resource loading failed"){
                    field(it,"selected")=="imported"&&field(it,"loading")==false&&field(it,"candidateImporting")==false&&
                    (field(it,"loadedModelFile") as? File)?.isFile==true
                }
                s.onActivity{a->
                    val file=field(a,"loadedModelFile") as File
                    assertArrayEquals(source,file.readBytes())
                    setField(a,"pendingModelExport",file)
                    deliver(a,85,outUri)
                }
                waitFor(s,"Export callback failed"){(field(it,"status") as TextView).text.toString().startsWith("GLB 已导出")}
                val saved=context.contentResolver.openInputStream(outUri)!!.use{it.readBytes()}
                assertArrayEquals(source,saved)
                val report="source_sha256="+hash(source)+"\nexport_sha256="+hash(saved)+"\nbytes="+saved.size
                File(evidence,"direct-roundtrip.txt").writeText(report)
                android.util.Log.i("StarlingTest","roundtrip verified "+report.replace("\n","; "))
                // Exercise native tuning on the imported model, not built-in character material names.
                s.onActivity{a->
                    val params=org.json.JSONObject("""{"exposure":1.04,"key":1.0,"ambient":1.0,"rough":0.8,"normal":0.7,"reflect":1.1,"skin":0.55,"flat":false}""")
                    val method=MainActivity::class.java.getDeclaredMethod("applyUiParams",org.json.JSONObject::class.java).apply{isAccessible=true}
                    method.invoke(a,params)
                    assertEquals(.8f,field(a,"rough") as Float,.001f)
                    assertEquals(.7f,field(a,"normal") as Float,.001f)
                    assertArrayEquals(source,(field(a,"loadedModelFile") as File).readBytes())
                    assertEquals("Default preview mode",true,field(a,"smoothPreview"))
                    val preview=MainActivity::class.java.getDeclaredMethod("setSmoothPreview",Boolean::class.javaPrimitiveType).apply{isAccessible=true}
                    preview.invoke(a,false)
                    assertEquals(false,field(a,"smoothPreview"))
                    preview.invoke(a,true)
                    assertEquals(true,field(a,"smoothPreview"))
                    assertEquals(.8f,field(a,"rough") as Float,.001f)
                    assertArrayEquals(source,(field(a,"loadedModelFile") as File).readBytes())
                }
                android.os.SystemClock.sleep(1500)
                val bitmap=capture(s)
                File(evidence,"direct-frame.png").outputStream().use{bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
                var lit=0;var blue=0;var gold=0
                for(y in 0 until bitmap.height step 2)for(x in 0 until bitmap.width step 2){
                    val c=bitmap.getPixel(x,y);val r=Color.red(c);val g=Color.green(c);val b=Color.blue(c)
                    if(maxOf(r,g,b)>35)lit++
                    if(b>r+15&&b>g+8&&b>35)blue++
                    if(r>b+20&&g>b+10&&r>45)gold++
                }
                val metrics="width="+bitmap.width+"\nheight="+bitmap.height+"\nlit="+lit+"\nblue="+blue+"\ngold="+gold
                File(evidence,"direct-pixels.txt").writeText(metrics)
                android.util.Log.i("StarlingTest","pixel metrics "+metrics.replace("\n","; "))
                bitmap.recycle()
                assertTrue("No visible rendered geometry",lit>100)
                assertTrue("Checker blue texels missing",blue>30)
                assertTrue("Checker gold texels missing",gold>30)
            }
        }finally{
            context.contentResolver.delete(inUri,null,null)
            context.contentResolver.delete(outUri,null,null)
        }
    }
}
