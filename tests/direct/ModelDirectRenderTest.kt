package com.starling.filament

import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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
        var last=-1
        repeat(3){
            val bitmap = Bitmap.createBitmap(surface.width, surface.height, Bitmap.Config.ARGB_8888)
            val latch = CountDownLatch(1)
            var result = -1
            PixelCopy.request(surface, bitmap, { code -> result = code; latch.countDown() }, Handler(Looper.getMainLooper()))
            assertTrue("PixelCopy timed out", latch.await(10, TimeUnit.SECONDS))
            if(result==PixelCopy.SUCCESS)return bitmap
            last=result;bitmap.recycle()
            if(result!=PixelCopy.ERROR_SOURCE_NO_DATA&&result!=PixelCopy.ERROR_TIMEOUT)fail("PixelCopy status="+result)
            android.os.SystemClock.sleep(750)
        }
        error("PixelCopy failed after bounded retry: "+last)
    }
    private fun deliver(a:MainActivity, request:Int, uri:Uri){
        val method=MainActivity::class.java.getDeclaredMethod("onActivityResult",Int::class.javaPrimitiveType,Int::class.javaPrimitiveType,Intent::class.java)
        method.isAccessible=true
        method.invoke(a,request,android.app.Activity.RESULT_OK,Intent().setData(uri))
    }
    private fun setField(a:MainActivity,name:String,value:Any?){
        MainActivity::class.java.getDeclaredField(name).apply{isAccessible=true}.set(a,value)
    }
    @Test fun localArtRecipeProtectsSourceAndGeometry(){
        fun unpack(raw:ByteArray):Pair<org.json.JSONObject,ByteArray>{
            val b=java.nio.ByteBuffer.wrap(raw).order(java.nio.ByteOrder.LITTLE_ENDIAN)
            assertEquals(0x46546c67,b.int);assertEquals(2,b.int);assertEquals(raw.size,b.int)
            val n=b.int;assertEquals(0x4e4f534a,b.int);val j=ByteArray(n);b.get(j)
            val m=b.int;assertEquals(0x004e4942,b.int);val bin=ByteArray(m);b.get(bin)
            return org.json.JSONObject(String(j,Charsets.UTF_8).trim()) to bin
        }
        val (doc,oldBin)=unpack(fixture())
        val views=doc.getJSONArray("bufferViews")
        val originalViews=views.length()
        val bin=java.io.ByteArrayOutputStream();bin.write(oldBin)
        val images=doc.getJSONArray("images");val textures=doc.getJSONArray("textures")
        fun jpeg(base:Boolean):Int{
            val bm=Bitmap.createBitmap(16,16,Bitmap.Config.ARGB_8888)
            for(y in 0..15)for(x in 0..15)bm.setPixel(x,y,if(base)Color.rgb(70+x*4,100+y*3,130)else Color.rgb(255,90,0))
            val out=java.io.ByteArrayOutputStream();assertTrue(bm.compress(Bitmap.CompressFormat.JPEG,90,out));bm.recycle()
            while(bin.size()%4!=0)bin.write(0)
            val bytes=out.toByteArray()
            val id=views.length();views.put(org.json.JSONObject().put("buffer",0).put("byteOffset",bin.size()).put("byteLength",bytes.size));bin.write(bytes)
            val img=images.length();images.put(org.json.JSONObject().put("bufferView",id).put("mimeType","image/jpeg"))
            val tex=textures.length();textures.put(org.json.JSONObject().put("source",img));return tex
        }
        val base=jpeg(true);val mr=jpeg(false)
        val material=org.json.JSONObject().put("pbrMetallicRoughness",org.json.JSONObject().put("baseColorTexture",org.json.JSONObject().put("index",base)).put("metallicRoughnessTexture",org.json.JSONObject().put("index",mr)))
        doc.put("materials",org.json.JSONArray().put(material))
        val primitives=doc.getJSONArray("meshes").getJSONObject(0).getJSONArray("primitives")
        for(i in 0 until primitives.length())primitives.getJSONObject(i).put("material",0)
        doc.getJSONArray("buffers").getJSONObject(0).put("byteLength",bin.size())
        while(bin.size()%4!=0)bin.write(0)
        val j=doc.toString().toByteArray(Charsets.UTF_8);val jp=(j.size+3)/4*4
        val raw=java.nio.ByteBuffer.allocate(28+jp+bin.size()).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        raw.putInt(0x46546c67).putInt(2).putInt(raw.capacity()).putInt(jp).putInt(0x4e4f534a).put(j)
        repeat(jp-j.size){raw.put(32.toByte())}
        raw.putInt(bin.size()).putInt(0x004e4942).put(bin.toByteArray())
        val source=raw.array()
        val file=ModelFiles.install(context,source.inputStream())
        val update=ModelArtUpdates.Update("TEST-R1",hash(source),"synthetic",.18,.025)
        assertTrue(runCatching{ModelArtUpdates.apply(context,file,update.copy(sourceHash="0".repeat(64)))}.isFailure)
        val derived=ModelArtUpdates.apply(context,file,update)
        assertNotEquals(file.name,derived.name);assertArrayEquals(source,file.readBytes())
        ModelFiles.verifyStored(derived)
        val (newDoc,newBin)=unpack(derived.readBytes())
        assertEquals(doc.getJSONArray("meshes").toString(),newDoc.getJSONArray("meshes").toString())
        val newViews=newDoc.getJSONArray("bufferViews")
        for(i in 0 until originalViews){
            val a=views.getJSONObject(i);val b=newViews.getJSONObject(i)
            val ao=a.optInt("byteOffset",0);val bo=b.optInt("byteOffset",0);val len=a.getInt("byteLength")
            assertEquals(len,b.getInt("byteLength"))
            assertArrayEquals(bin.toByteArray().copyOfRange(ao,ao+len),newBin.copyOfRange(bo,bo+len))
        }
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
                s.onActivity{a->
                    val framing=MainActivity::class.java.getDeclaredMethod("canExportFraming",Int::class.javaPrimitiveType,Boolean::class.javaPrimitiveType).apply{isAccessible=true}
                    assertEquals(true,framing.invoke(a,0,true))
                    assertEquals(true,framing.invoke(a,1,false))
                    assertEquals(true,framing.invoke(a,2,false))
                    assertEquals(false,framing.invoke(a,2,true))
                    assertEquals(false,framing.invoke(a,3,false))
                    val look=MainActivity::class.java.getDeclaredMethod("setPortraitR4",Boolean::class.javaPrimitiveType).apply{isAccessible=true}
                    look.invoke(a,true)
                    assertEquals(true,field(a,"portraitR4"))
                    assertEquals(.8f,field(a,"rough") as Float,.001f)
                    assertArrayEquals(source,(field(a,"loadedModelFile") as File).readBytes())
                    val state=MainActivity::class.java.getDeclaredMethod("localState").apply{isAccessible=true}.invoke(a) as org.json.JSONObject
                    assertTrue(state.getBoolean("portraitR4"))
                }
                android.os.SystemClock.sleep(1000)
                val r4Frame=capture(s)
                File(evidence,"r4-portrait-frame.png").outputStream().use{r4Frame.compress(Bitmap.CompressFormat.PNG,100,it)}
                var r4Lit=0
                for(y in 0 until r4Frame.height step 2)for(x in 0 until r4Frame.width step 2){
                    val p=r4Frame.getPixel(x,y)
                    if(maxOf(Color.red(p),Color.green(p),Color.blue(p))>35)r4Lit++
                }
                r4Frame.recycle()
                assertTrue("R4 rendered frame is empty",r4Lit>100)
                s.onActivity{a->
                    val look=MainActivity::class.java.getDeclaredMethod("setPortraitR4",Boolean::class.javaPrimitiveType).apply{isAccessible=true}
                    look.invoke(a,false)
                    assertEquals(false,field(a,"portraitR4"))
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
                // Verify actual offscreen PNG output from an imported model, not just menu eligibility.
                // Modest test size avoids exhausting emulator RAM; production 2K/4K/8K remains guarded.
                var oldExport:String?=null
                val poseFields=listOf("yaw","pitch","zoom","panX","panY")
                var originalPose:List<Any?> = emptyList()
                s.onActivity{a->
                    val prefs=a.getSharedPreferences("studio_ui",0)
                    oldExport=prefs.getString("lastExportUri",null)
                    originalPose=poseFields.map{field(a,it)}
                    val method=MainActivity::class.java.getDeclaredMethod("exportScene",Int::class.javaPrimitiveType,Boolean::class.javaPrimitiveType,Int::class.javaPrimitiveType).apply{isAccessible=true}
                    method.invoke(a,1024,false,1)
                }
                waitFor(s,"Imported-model offscreen PNG export did not finish",120000){
                    val p=it.getSharedPreferences("studio_ui",0)
                    field(it,"exportBusy")==false&&p.getString("lastExportUri",null)!=null&&p.getString("lastExportUri",null)!=oldExport
                }
                var uri:Uri?=null
                try{
                    s.onActivity{a->
                        val p=a.getSharedPreferences("studio_ui",0)
                        uri=Uri.parse(p.getString("lastExportUri",null)!!)
                        assertEquals(818,p.getInt("lastExportW",0))
                        assertEquals(1024,p.getInt("lastExportH",0))
                        assertEquals(8,p.getInt("lastExportDepth",0))
                        assertEquals(1,p.getInt("lastExportFraming",0))
                        assertEquals(originalPose,poseFields.map{field(a,it)})
                        assertArrayEquals(source,(field(a,"loadedModelFile") as File).readBytes())
                    }
                    val png=context.contentResolver.openInputStream(uri!!)!!.use{it.readBytes()}
                    val out=BitmapFactory.decodeByteArray(png,0,png.size)?:error("Invalid exported PNG")
                    try{
                        assertEquals(818,out.width);assertEquals(1024,out.height)
                        var colorPixels=0
                        for(y in 0 until out.height step 4)for(x in 0 until out.width step 4){
                            val px=out.getPixel(x,y);val rr=Color.red(px);val gg=Color.green(px);val bb=Color.blue(px)
                            if(maxOf(rr,gg,bb)-minOf(rr,gg,bb)>20&&maxOf(rr,gg,bb)>40)colorPixels++
                        }
                        assertTrue("Export missing colored rendered geometry",colorPixels>100)
                        File(evidence,"imported-closeup-2x.png").writeBytes(png)
                        File(evidence,"imported-closeup-proof.txt").writeText("818x1024 PNG\nframing=2x\ncolored_pixels="+colorPixels+"\nsource_sha256="+hash(source)+"\npng_sha256="+hash(png)+"\n")
                    }finally{out.recycle()}
                }finally{uri?.let{context.contentResolver.delete(it,null,null)}}
                // Exercise the production R6 split, actual subsurface material binding,
                // and visible native output on an independent candidate layer.
                val original=ModelFiles.install(context,ModelLodTest().fixture(true).inputStream())
                val split=SkinPartition.split(context,original)
                val expected=split.readBytes()
                s.onActivity{a->
                    val state=org.json.JSONObject("""{"effects":{},"layerStrengths":{"1":0.8},"skin":0.7,"pores":0.55,"quality":2.0,"cinematic":true,"lightProfile":4}""")
                    MainActivity::class.java.getDeclaredMethod("openImportedNow",File::class.java,String::class.java,org.json.JSONObject::class.java)
                        .apply{isAccessible=true}.invoke(a,split,null,state)
                }
                waitFor(s,"R6 partition failed to load"){
                    field(it,"loading")==false&&field(it,"loadedModelFile")==split&&(field(it,"localLayers") as List<*>).size==2
                }
                // GPU resource completion does not guarantee that SurfaceView has presented
                // the new model yet. Require actual warm two-region fixture, not the old checkerboard.
                fun captureR6():Bitmap{
                    repeat(12){
                        android.os.SystemClock.sleep(500)
                        val bm=capture(s)
                        var warm=0;var blue=0
                        for(y in 0 until bm.height step 4)for(x in 0 until bm.width step 4){
                            val px=bm.getPixel(x,y);val r=Color.red(px);val g=Color.green(px);val b=Color.blue(px)
                            if(r>g+8&&r>b+12&&r>60)warm++
                            if(b>r+15&&b>g+8&&b>35)blue++
                        }
                        if(warm>1000&&blue<20)return bm
                        bm.recycle()
                    }
                    error("R6 fixture was not visibly presented; refusing stale frame")
                }
                val before=captureR6()
                File(evidence,"r6-original-pbr.png").outputStream().use{before.compress(Bitmap.CompressFormat.PNG,100,it)}
                s.onActivity{a->
                    val layers=field(a,"localLayers") as List<*>
                    val layer=layers[1]!!
                    MainActivity::class.java.getDeclaredMethod("applyLocalLayer",layer.javaClass,String::class.java)
                        .apply{isAccessible=true}.invoke(a,layer,"skin")
                    val active=field(a,"activeLayerEffects") as Map<*,*>
                    assertEquals(mapOf(1 to "skin"),active)
                    assertNotNull(field(a,"skinSSSShader"))
                    val shaders=field(a,"activeLayerShaders") as Map<*,*>
                    assertEquals(setOf(1),shaders.keys)
                    val other=layers[0]!!
                    val otherBindings=other.javaClass.getDeclaredField("bindings").apply{isAccessible=true}.get(other) as List<*>
                    val nativeViewer=field(a,"viewer") as com.google.android.filament.utils.ModelViewer
                    val nativeRm=nativeViewer.engine.renderableManager
                    for(binding in otherBindings){
                        val obj=binding!!
                        val entity=obj.javaClass.getDeclaredField("entity").apply{isAccessible=true}.getInt(obj)
                        val primitive=obj.javaClass.getDeclaredField("primitive").apply{isAccessible=true}.getInt(obj)
                        val originalInstance=obj.javaClass.getDeclaredField("original").apply{isAccessible=true}.get(obj) as com.google.android.filament.MaterialInstance
                        assertEquals(originalInstance.name,nativeRm.getMaterialInstanceAt(nativeRm.getInstance(entity),primitive).name)
                    }
                    val viewer=field(a,"viewer") as com.google.android.filament.utils.ModelViewer
                    val rm=viewer.engine.renderableManager
                    val bindings=layer.javaClass.getDeclaredField("bindings").apply{isAccessible=true}.get(layer) as List<*>
                    assertTrue(bindings.isNotEmpty())
                    for(binding in bindings){
                        val obj=binding!!
                        val entity=obj.javaClass.getDeclaredField("entity").apply{isAccessible=true}.getInt(obj)
                        val primitive=obj.javaClass.getDeclaredField("primitive").apply{isAccessible=true}.getInt(obj)
                        assertEquals("Studio_project_1",rm.getMaterialInstanceAt(rm.getInstance(entity),primitive).name)
                    }
                    assertArrayEquals(expected,split.readBytes())
                }
                android.os.SystemClock.sleep(1200)
                val after=captureR6()
                try{
                    assertEquals(before.width,after.width);assertEquals(before.height,after.height)
                    var litR6=0;var changed=0
                    for(y in 0 until after.height step 2)for(x in 0 until after.width step 2){
                        val p=after.getPixel(x,y);val b=before.getPixel(x,y)
                        if(maxOf(Color.red(p),Color.green(p),Color.blue(p))>35)litR6++
                        if(kotlin.math.abs(Color.red(p)-Color.red(b))+kotlin.math.abs(Color.green(p)-Color.green(b))+kotlin.math.abs(Color.blue(p)-Color.blue(b))>18)changed++
                    }
                    File(evidence,"r6-subsurface.png").outputStream().use{after.compress(Bitmap.CompressFormat.PNG,100,it)}
                    File(evidence,"r6-shader-proof.txt").writeText("lit="+litR6+"\nchanged="+changed+"\nsource_sha256="+hash(expected)+"\n")
                    assertTrue("R6 frame empty",litR6>100)
                    assertTrue("R6 shader produced no measurable change",changed>20)
                }finally{before.recycle();after.recycle()}
            }
        }finally{
            context.contentResolver.delete(inUri,null,null)
            context.contentResolver.delete(outUri,null,null)
        }
    }
}
