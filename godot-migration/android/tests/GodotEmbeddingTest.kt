package com.starling.filament

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.os.SystemClock
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class GodotEmbeddingTest {
    private val ins = InstrumentationRegistry.getInstrumentation()
    private val ctx = ins.targetContext
    private val device = UiDevice.getInstance(ins)
    private fun shell(command: String): String =
        android.os.ParcelFileDescriptor.AutoCloseInputStream(ins.uiAutomation.executeShellCommand(command))
            .bufferedReader().use { it.readText() }
    private fun markerLogs():String = shell("logcat -d -e STARLING_")
    private fun waitFor(message:String, seconds:Int=90, check:()->Boolean) {
        val end=SystemClock.elapsedRealtime()+seconds*1000L
        while(SystemClock.elapsedRealtime()<end) {
            if(check()) return
            SystemClock.sleep(300)
        }
        fail(message+"\n"+shell("logcat -d -t 100"))
    }
    private fun captureMemory(output:File, stage:String, requirePreview:Boolean) {
        val packageName=ctx.packageName
        val mainPid=shell("pidof $packageName").trim().split(Regex("\\s+")).singleOrNull()?.toIntOrNull()
            ?: throw AssertionError("$stage: main process PID unavailable")
        val previewPid=shell("pidof $packageName:godot_preview").trim().split(Regex("\\s+")).singleOrNull()?.toIntOrNull()
        if(requirePreview)assertNotNull("$stage: preview process PID unavailable",previewPid)
        else assertNull("$stage: preview process must be absent",previewPid)
        val main=shell("dumpsys meminfo $mainPid")
        val preview=previewPid?.let{shell("dumpsys meminfo $it")}
        fun pss(text:String):Long = Regex("TOTAL PSS:\\s*([0-9]+)").find(text)?.groupValues?.get(1)?.toLong()
            ?: throw AssertionError("$stage: no PSS in meminfo")
        val mainPss=pss(main)
        val previewPss=preview?.let(::pss)?:0L
        File(output,"$stage.txt").writeText(main)
        if(preview!=null)File(output,"$stage-godot.txt").writeText(preview)
        File(output,"$stage-summary.json").writeText(org.json.JSONObject()
            .put("stage",stage).put("mainPid",mainPid).put("previewPid",previewPid?:org.json.JSONObject.NULL)
            .put("mainPssKiB",mainPss).put("previewPssKiB",previewPss)
            .put("twoProcessPssKiB",mainPss+previewPss)
            .put("scope","Android process PSS; excludes unaccounted GPU and other helper processes").toString(2))
    }
    private fun captureFrame(label:String): Bitmap {
        val deadline=SystemClock.elapsedRealtime()+20_000L
        while(SystemClock.elapsedRealtime()<deadline) {
            val pid=shell("pidof com.xs.character.viewer:godot_preview").trim()
            assertTrue("$label: Godot process exited",pid.isNotEmpty())
            val top=shell("dumpsys activity activities")
            assertTrue("$label: Godot preview not in activity stack",top.contains("GodotPreviewActivity"))
            val bitmap=ins.uiAutomation.takeScreenshot()
            if(bitmap!=null && bitmap.width==device.displayWidth && bitmap.height==device.displayHeight)return bitmap
            bitmap?.recycle()
            // Real SurfaceFlinger screenshot fallback, not a synthetic image.
            val fallback=runCatching {
                android.os.ParcelFileDescriptor.AutoCloseInputStream(ins.uiAutomation.executeShellCommand("screencap -p")).use {
                    android.graphics.BitmapFactory.decodeStream(it)
                }
            }.getOrNull()
            if(fallback!=null && fallback.width==device.displayWidth && fallback.height==device.displayHeight)return fallback
            fallback?.recycle()
            SystemClock.sleep(500)
        }
        throw AssertionError("$label: Android screenshot returned null for 20 seconds")
    }
    private fun assertViewportContrast(bitmap:Bitmap,label:String) {
        var minR=255;var maxR=0;var minG=255;var maxG=0;var minB=255;var maxB=0
        for(y in bitmap.height/4 until bitmap.height*3/4 step 4) {
            for(x in bitmap.width/5 until bitmap.width*4/5 step 4) {
                val p=bitmap.getPixel(x,y)
                minR=minOf(minR,Color.red(p));maxR=maxOf(maxR,Color.red(p))
                minG=minOf(minG,Color.green(p));maxG=maxOf(maxG,Color.green(p))
                minB=minOf(minB,Color.blue(p));maxB=maxOf(maxB,Color.blue(p))
            }
        }
        assertTrue("$label: No visible contrast in model viewport",maxOf(maxR-minR,maxG-minG,maxB-minB)>25)
    }
    private fun assertFrameChanged(before:Bitmap,after:Bitmap,label:String) {
        assertEquals(before.width,after.width)
        assertEquals(before.height,after.height)
        var samples=0;var changed=0
        for(y in before.height/4 until before.height*3/4 step 8){
            for(x in before.width/5 until before.width*4/5 step 8){
                val a=before.getPixel(x,y);val b=after.getPixel(x,y)
                if(maxOf(kotlin.math.abs(Color.red(a)-Color.red(b)),kotlin.math.abs(Color.green(a)-Color.green(b)),kotlin.math.abs(Color.blue(a)-Color.blue(b)))>18)changed++
                samples++
            }
        }
        assertTrue("$label: rendered model pixels did not change ($changed/$samples)",changed>samples/20)
    }
    // Synthetic test scene has a known flat RGB(23,31,43) background.
    // Derive the actual rendered viewport from its unoccluded lower/right
    // margins, not guessed status-bar height or physical screen aspect.
    private fun physicalCanvasPoint(bitmap:Bitmap,cx:Int,cy:Int,cw:Int,ch:Int):Pair<Int,Int> {
        assertTrue("Invalid logical canvas",cw>0 && ch>0 && cx in 0 until cw && cy in 0 until ch)
        assertEquals(device.displayWidth,bitmap.width)
        assertEquals(device.displayHeight,bitmap.height)
        val bg=Color.rgb(23,31,43)
        val row=bitmap.height*9/10
        val left=(0 until bitmap.width).firstOrNull{bitmap.getPixel(it,row)==bg}
            ?: throw AssertionError("Cannot locate viewport background")
        val right=(bitmap.width-1 downTo left).first{bitmap.getPixel(it,row)==bg}+1
        val probeX=right-3
        val top=(0 until bitmap.height).firstOrNull{bitmap.getPixel(probeX,it)==bg}
            ?: throw AssertionError("Cannot locate viewport top")
        val bottom=(bitmap.height-1 downTo top).first{bitmap.getPixel(probeX,it)==bg}+1
        val sx=(right-left).toDouble()/cw
        val sy=(bottom-top).toDouble()/ch
        assertTrue("Unexpected viewport mapping: $left,$top,$right,$bottom / $cw,$ch",sx>0 && sy>0 && kotlin.math.abs(sx-sy)<0.02)
        val x=(left+cx*sx).toInt()
        val y=(top+cy*sy).toInt()
        assertTrue("Mapped save point is still background",bitmap.getPixel(x,y)!=bg)
        android.util.Log.i("StarlingTest","SAVE_TAP canvas=$cx,$cy/$cw,$ch viewport=$left,$top,$right,$bottom physical=$x,$y")
        return x to y
    }

    @Test fun poseExchangeRejectsBadSessionsAndPreservesOriginalFields() {
        val id="a".repeat(64)+".glb"
        val baseline=org.json.JSONObject().put("schema",1).put("yaw",0).put("exposure",1.2)
            .put("hiddenLayers",org.json.JSONArray().put(3)).put("effects",org.json.JSONObject().put("3","metal")).toString()
        val target=org.json.JSONObject(baseline).put("hiddenNodes",org.json.JSONArray().put(0)).put("soloNode",-1)
        val before=target.toString()
        assertFalse(GodotPoseExchange.mergeVisibility(target,org.json.JSONObject().put("hiddenNodes",org.json.JSONArray().put(1)),3,4))
        assertFalse(GodotPoseExchange.mergeVisibility(target,org.json.JSONObject().put("hiddenLayers",org.json.JSONArray().put(1.5)),3,4))
        assertFalse(GodotPoseExchange.mergeVisibility(target,org.json.JSONObject().put("hiddenLayers",org.json.JSONArray().put(4)),3,4))
        assertFalse(GodotPoseExchange.mergeVisibility(target,org.json.JSONObject().put("hiddenLayers",org.json.JSONArray().put(1).put(1)),3,4))
        assertEquals(before,target.toString())
        assertTrue(GodotPoseExchange.mergeVisibility(target,org.json.JSONObject().put("hiddenNodes",org.json.JSONArray().put(2)).put("soloNode",1),3,4))
        assertEquals(2,target.getJSONArray("hiddenNodes").getInt(0))
        assertEquals(1,target.getInt("soloNode"))
        assertEquals(3,target.getJSONArray("hiddenLayers").getInt(0))
        assertTrue(GodotPoseExchange.mergeVisibility(target,org.json.JSONObject().put("hiddenLayers",org.json.JSONArray()),3,4))
        assertEquals(0,target.getJSONArray("hiddenLayers").length())
        assertEquals(2,target.getJSONArray("hiddenNodes").getInt(0))
        assertEquals(1.2,target.getDouble("exposure"),0.00001)
        val token=checkNotNull(GodotPoseExchange.newSession(ctx))
        val path=checkNotNull(GodotPoseExchange.resultFile(ctx,token))
        fun envelope(session:String=token, model:String=id, yaw:Double=35.0)=org.json.JSONObject()
            .put("schema",1).put("session",session).put("model",model)
            .put("pose",org.json.JSONObject().put("yaw",yaw).put("pitch",5).put("zoom",1.2).put("x",0.1).put("y",-0.2))
        try {
            assertNull(GodotPoseExchange.resultFile(ctx,"../../outside"))
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            path.writeText(envelope(session="other").toString())
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            assertFalse(path.exists())
            path.writeText(envelope(yaw=999.0).toString())
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            path.writeText(envelope(model="b".repeat(64)+".glb").toString())
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            path.writeText(envelope().toString())
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline+" "))
            path.writeText(envelope().put("hiddenLayers",org.json.JSONArray()).toString())
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            val badLook=envelope().put("look",org.json.JSONObject().put("exposure",1.5).put("skin",0.8))
            path.writeText(badLook.toString())
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            val fractional=envelope().put("look",org.json.JSONObject().put("lightProfile",2.5))
            path.writeText(fractional.toString())
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            path.writeText(envelope().put("look",org.json.JSONObject().put("exposure",1.5).put("rough",0.9).put("flat",true)).toString())
            val merged=checkNotNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
            assertEquals(35.0,merged.getDouble("yaw"),0.00001)
            assertEquals(1.5,merged.getDouble("exposure"),0.00001)
            assertEquals(0.9,merged.getDouble("rough"),0.00001)
            assertTrue(merged.getBoolean("flat"))
            assertEquals(3,merged.getJSONArray("hiddenLayers").getInt(0))
            assertEquals("metal",merged.getJSONObject("effects").getString("3"))
            assertNull(GodotPoseExchange.consume(ctx,token,id,baseline,baseline))
        } finally { path.delete() }
    }
    @Test fun visibilityExchangeAndLegacyArchiveRoundTrip() {
        // Exercise both explicit glTF material IDs and the legacy appended
        // default ID when a primitive has no material field.
        visibilityArchiveRoundTrip("parts-fixture.glb",1,2)
        visibilityArchiveRoundTrip("default-fixture.glb",2,3)
    }

    private fun visibilityArchiveRoundTrip(asset:String,hiddenLayer:Int,invalidLayer:Int) {
        val file=ins.context.assets.open(asset).use{ModelFiles.install(ctx,it)}
        val hash=ModelFiles.digest(file)
        val baseline=ProjectArchive.normalize(org.json.JSONObject().put("schema",1).put("exposure",1.2)
            .put("effects",org.json.JSONObject().put("0","metal")).put("hiddenLayers",org.json.JSONArray().put(0)))
        val raw=baseline.toString()
        val token=checkNotNull(GodotPoseExchange.newSession(ctx))
        val result=checkNotNull(GodotPoseExchange.resultFile(ctx,token))
        val patch=org.json.JSONObject().put("hiddenNodes",org.json.JSONArray().put(0)).put("soloNode",2).put("hiddenLayers",org.json.JSONArray().put(hiddenLayer))
        val envelope=org.json.JSONObject().put("schema",1).put("session",token).put("model",file.name)
            .put("pose",org.json.JSONObject().put("yaw",23).put("pitch",-12).put("zoom",1.25).put("x",0.2).put("y",-0.1))
            .put("visibility",patch)
        try {
            // The index immediately beyond the real source slots must fail
            // closed, including when one implicit slot is appended.
            val invalid=org.json.JSONObject(envelope.toString())
            invalid.getJSONObject("visibility").put("hiddenLayers",org.json.JSONArray().put(invalidLayer))
            result.writeText(invalid.toString())
            assertNull("Out-of-range material ID accepted for $asset",GodotPoseExchange.consume(ctx,token,file.name,raw,raw))
            assertFalse(result.exists())
            assertEquals(hash,ModelFiles.digest(file))
            result.writeText(envelope.toString())
            val merged=checkNotNull(GodotPoseExchange.consume(ctx,token,file.name,raw,raw))
            assertEquals(0,merged.getJSONArray("hiddenNodes").getInt(0))
            assertEquals(2,merged.getInt("soloNode"))
            assertEquals(hiddenLayer,merged.getJSONArray("hiddenLayers").getInt(0))
            assertEquals(1.2,merged.getDouble("exposure"),0.00001)
            assertEquals("metal",merged.getJSONObject("effects").getString("0"))
            val archive=java.io.ByteArrayOutputStream()
            ProjectArchive.write(ProjectArchive.Snapshot(file,"Godot archive test",merged),archive)
            val restored=ProjectArchive.read(ctx,java.io.ByteArrayInputStream(archive.toByteArray()))
            assertEquals(hash,ModelFiles.digest(restored.file))
            assertEquals(file.name,restored.file.name)
            val state=restored.state
            assertEquals(0,state.getJSONArray("hiddenNodes").getInt(0))
            assertEquals(2,state.getInt("soloNode"))
            assertEquals(hiddenLayer,state.getJSONArray("hiddenLayers").getInt(0))
            assertEquals(23.0,state.getDouble("yaw"),0.00001)
            assertEquals(1.2,state.getDouble("exposure"),0.00001)
            assertEquals("metal",state.getJSONObject("effects").getString("0"))
            assertEquals(hash,ModelFiles.digest(file))
            assertNull(GodotPoseExchange.consume(ctx,token,file.name,raw,raw))
        }finally{result.delete();file.delete()}
    }

    @Test fun savedLightingChangesActualRenderedPixelsWithoutMutatingProject() {
        val file=ins.context.assets.open("fixture.glb").use{ModelFiles.install(ctx,it)}
        val hash=ModelFiles.digest(file)
        val output=File(ctx.getExternalFilesDir(null),"godot-evidence").apply{mkdirs()}
        val projects=ctx.getSharedPreferences("studio_model_projects",0)
        val previous=projects.getString("lastModel",null)
        val projectKey="project-"+file.name
        val previousState=projects.getString(projectKey,null)
        fun sample(label:String,exposure:Double,ambient:Double):Bitmap {
            val baseline=ProjectArchive.normalize(org.json.JSONObject().put("schema",1)
                .put("exposure",exposure).put("ambient",ambient).put("key",0.0)
                .put("flat",false).put("cinematic",false).put("lightProfile",0))
            assertTrue(projects.edit().putString("lastModel",file.name).putString(projectKey,baseline.toString()).commit())
            return ActivityScenario.launch(MainActivity::class.java).use{scenario->
                fun loaded():Boolean {
                    var ready=false
                    if(scenario.state==Lifecycle.State.RESUMED)scenario.onActivity{a->
                        fun read(n:String)=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
                        ready=read("loadedModelFile")==file && read("loading")==false && read("candidateImporting")==false
                    }
                    return ready
                }
                waitFor("$label: original model did not load"){loaded()}
                shell("logcat -c")
                scenario.onActivity{a->MainActivity::class.java.getDeclaredMethod("openGodotPreview").apply{isAccessible=true}.invoke(a)}
                val before=org.json.JSONObject(checkNotNull(projects.getString(projectKey,null)))
                assertEquals(exposure,before.getDouble("exposure"),0.0001)
                assertEquals(ambient,before.getDouble("ambient"),0.0001)
                waitFor("$label: Godot did not render"){markerLogs().contains("STARLING_GODOT_ANDROID_FRAME_READY")}
                SystemClock.sleep(800)
                val frame=captureFrame(label)
                File(output,"lighting-$label.png").outputStream().use{frame.compress(Bitmap.CompressFormat.PNG,100,it)}
                device.pressBack()
                waitFor("$label: original workspace did not resume",30){scenario.state==Lifecycle.State.RESUMED}
                waitFor("$label: preview process remains",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                waitFor("$label: original model did not restore"){loaded()}
                val after=org.json.JSONObject(checkNotNull(projects.getString(projectKey,null)))
                for(key in before.keys())assertEquals("$label: changed $key",before.get(key).toString(),after.get(key).toString())
                assertEquals(hash,ModelFiles.digest(file))
                frame
            }
        }
        try {
            // Same scene, camera and material state, no direct lights; vary only
            // saved exposure and ambient settings through the real host handoff.
            val low=sample("low",0.55,0.25)
            val high=sample("high",1.7,2.0)
            try{
                assertViewportContrast(high,"high ambient")
                assertFrameChanged(low,high,"saved lighting")
                fun mean(frame:Bitmap):Double{
                    var sum=0.0;var count=0
                    for(y in frame.height*2/5 until frame.height*3/5 step 4)
                        for(x in frame.width*2/5 until frame.width*3/5 step 4){
                            val pixel=frame.getPixel(x,y)
                            sum+=0.2126*Color.red(pixel)+0.7152*Color.green(pixel)+0.0722*Color.blue(pixel)
                            count++
                        }
                    return sum/count
                }
                val lo=mean(low);val hi=mean(high)
                File(output,"lighting-response.json").writeText(org.json.JSONObject()
                    .put("lowMeanLuma",lo).put("highMeanLuma",hi).put("sourceHash",hash)
                    .put("scope","central screenshot sRGB luma; relative response, not photometric calibration").toString(2))
                assertTrue("Saved lighting did not brighten model: $lo -> $hi",hi>lo+10.0)
            }finally{low.recycle();high.recycle()}
        }finally{
            val edit=projects.edit()
            if(previous==null)edit.remove("lastModel")else edit.putString("lastModel",previous)
            if(previousState==null)edit.remove(projectKey)else edit.putString(projectKey,previousState)
            edit.commit()
            if(previousState==null && previous!=file.name)file.delete()
        }
    }

    @Test fun savedVisibilityChangesActualRenderedPixelsWithoutMutatingProject() {
        val file=ins.context.assets.open("parts-fixture.glb").use{ModelFiles.install(ctx,it)}
        val hash=ModelFiles.digest(file)
        val output=File(ctx.getExternalFilesDir(null),"godot-evidence").apply{mkdirs()}
        val projects=ctx.getSharedPreferences("studio_model_projects",0)
        val previous=projects.getString("lastModel",null)
        val projectKey="project-"+file.name
        val previousState=projects.getString(projectKey,null)
        fun sample(label:String,hiddenNodes:List<Int>,hiddenLayers:List<Int>):Bitmap {
            val baseline=ProjectArchive.normalize(org.json.JSONObject().put("schema",1)
                .put("exposure",1.04).put("ambient",1.0).put("key",1.0)
                .put("hiddenNodes",org.json.JSONArray(hiddenNodes)).put("soloNode",-1)
                .put("hiddenLayers",org.json.JSONArray(hiddenLayers))
                .put("flat",false).put("cinematic",false).put("lightProfile",0))
            assertTrue(projects.edit().putString("lastModel",file.name).putString(projectKey,baseline.toString()).commit())
            return ActivityScenario.launch(MainActivity::class.java).use{scenario->
                fun loaded():Boolean {
                    var ready=false
                    if(scenario.state==Lifecycle.State.RESUMED)scenario.onActivity{a->
                        fun read(n:String)=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
                        ready=read("loadedModelFile")==file && read("loading")==false && read("candidateImporting")==false
                    }
                    return ready
                }
                waitFor("$label: original model did not load"){loaded()}
                shell("logcat -c")
                scenario.onActivity{a->MainActivity::class.java.getDeclaredMethod("openGodotPreview").apply{isAccessible=true}.invoke(a)}
                val before=org.json.JSONObject(checkNotNull(projects.getString(projectKey,null)))
                assertEquals(org.json.JSONArray(hiddenNodes).toString(),before.getJSONArray("hiddenNodes").toString())
                assertEquals(org.json.JSONArray(hiddenLayers).toString(),before.getJSONArray("hiddenLayers").toString())
                waitFor("$label: Godot did not render"){markerLogs().contains("STARLING_GODOT_ANDROID_FRAME_READY")}
                SystemClock.sleep(800)
                val frame=captureFrame(label)
                File(output,"visibility-$label.png").outputStream().use{frame.compress(Bitmap.CompressFormat.PNG,100,it)}
                device.pressBack()
                waitFor("$label: original workspace did not resume",30){scenario.state==Lifecycle.State.RESUMED}
                waitFor("$label: preview process remains",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                waitFor("$label: original model did not restore"){loaded()}
                val after=org.json.JSONObject(checkNotNull(projects.getString(projectKey,null)))
                for(key in before.keys())assertEquals("$label: changed $key",before.get(key).toString(),after.get(key).toString())
                assertEquals(hash,ModelFiles.digest(file))
                frame
            }
        }
        try {
            // Coplanar fixture surfaces cannot establish isolated single-layer
            // appearance; test complete removal independently by both mechanisms.
            val frames=mutableListOf<Bitmap>()
            try {
                val visible=sample("visible",emptyList(),emptyList()).also{frames.add(it)}
                val nodes=sample("nodes-hidden",listOf(0,2),emptyList()).also{frames.add(it)}
                val materials=sample("materials-hidden",emptyList(),listOf(0,1)).also{frames.add(it)}
                val restored=sample("restored",emptyList(),emptyList()).also{frames.add(it)}
                assertViewportContrast(visible,"visible geometry")
                assertFrameChanged(visible,nodes,"hidden source nodes including child")
                assertFrameChanged(visible,materials,"hidden source material surfaces")
                fun backgroundFraction(frame:Bitmap):Double {
                    val bg=Color.rgb(23,31,43)
                    var matches=0;var total=0
                    for(y in frame.height*2/5 until frame.height*3/5 step 4)
                        for(x in frame.width*2/5 until frame.width*3/5 step 4){
                            val p=frame.getPixel(x,y)
                            if(maxOf(kotlin.math.abs(Color.red(p)-Color.red(bg)),kotlin.math.abs(Color.green(p)-Color.green(bg)),kotlin.math.abs(Color.blue(p)-Color.blue(bg)))<=4)matches++
                            total++
                        }
                    return matches.toDouble()/total
                }
                val v=backgroundFraction(visible);val n=backgroundFraction(nodes)
                val m=backgroundFraction(materials);val r=backgroundFraction(restored)
                File(output,"visibility-response.json").writeText(org.json.JSONObject()
                    .put("visibleBackgroundFraction",v).put("hiddenNodesBackgroundFraction",n)
                    .put("hiddenMaterialsBackgroundFraction",m).put("restoredBackgroundFraction",r)
                    .put("sourceHash",hash).put("scope","central real screenshot; saved-state restore, not editing UI").toString(2))
                assertTrue("Visible model must occupy central samples: $v",v<0.5)
                assertTrue("Hiding root nodes must remove child geometry: $n",n>0.95)
                assertTrue("Hiding both shared materials must remove all surfaces: $m",m>0.95)
                assertTrue("Restored visible geometry must occupy central samples: $r",r<0.5)
                assertViewportContrast(restored,"restored geometry")
                assertFrameChanged(nodes,restored,"restored geometry")
            }finally{frames.forEach{it.recycle()}}
        }finally{
            val edit=projects.edit()
            if(previous==null)edit.remove("lastModel")else edit.putString("lastModel",previous)
            if(previousState==null)edit.remove(projectKey)else edit.putString(projectKey,previousState)
            edit.commit()
            if(previousState==null && previous!=file.name)file.delete()
        }
    }

    @Test fun actualVisibilityButtonsSaveDiscardAndReopen() {
        val file=ins.context.assets.open("parts-fixture.glb").use{ModelFiles.install(ctx,it)}
        val hash=ModelFiles.digest(file)
        val output=File(ctx.getExternalFilesDir(null),"godot-evidence").apply{mkdirs()}
        val projects=ctx.getSharedPreferences("studio_model_projects",0)
        val key="project-"+file.name
        val previous=projects.getString("lastModel",null)
        val previousState=projects.getString(key,null)
        val baseline=ProjectArchive.normalize(org.json.JSONObject().put("schema",1)
            .put("hiddenNodes",org.json.JSONArray(listOf(0,2))).put("soloNode",-1)
            .put("hiddenLayers",org.json.JSONArray(listOf(0,1))).put("exposure",1.2)
            .put("effects",org.json.JSONObject().put("0","metal")))
        fun state()=org.json.JSONObject(checkNotNull(projects.getString(key,null)))
        fun logs()=markerLogs()
        val cachedCenters=mutableMapOf<String,List<Int>>()
        fun center(marker:String):List<Int> {
            var found:List<Int>?=null
            val pattern=Regex(marker+":[0-9]+,[0-9]+,[0-9]+,[0-9]+")
            waitFor("$marker coordinates missing",15){
                found=pattern.findAll(logs()).lastOrNull()?.value?.substringAfter(':')?.split(',')?.map{it.toInt()}
                found!=null
            }
            return checkNotNull(found)
        }
        fun shot(label:String):Bitmap {
            val frame=captureFrame(label)
            File(output,"visibility-ui-$label.png").outputStream().use{frame.compress(Bitmap.CompressFormat.PNG,100,it)}
            return frame
        }
        fun tap(marker:String,label:String) {
            val match=cachedCenters[marker]?:center(marker)
            val frame=shot(label)
            try{
                val (x,y)=physicalCanvasPoint(frame,match[0],match[1],match[2],match[3])
                assertTrue("$label tap failed",device.click(x,y))
            }finally{frame.recycle()}
        }
        try{
            assertTrue(projects.edit().putString("lastModel",file.name).putString(key,baseline.toString()).commit())
            ActivityScenario.launch(MainActivity::class.java).use{scenario->
                fun loaded():Boolean {
                    var ready=false
                    if(scenario.state==Lifecycle.State.RESUMED)scenario.onActivity{a->
                        fun read(n:String)=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
                        ready=read("loadedModelFile")==file && read("loading")==false && read("candidateImporting")==false
                    }
                    return ready
                }
                fun open(){
                    waitFor("Original workspace not loaded"){loaded()}
                    shell("logcat -c")
                    scenario.onActivity{a->MainActivity::class.java.getDeclaredMethod("openGodotPreview").apply{isAccessible=true}.invoke(a)}
                    waitFor("Godot not rendered"){logs().contains("STARLING_GODOT_ANDROID_FRAME_READY")}
                    cachedCenters.clear()
                    for(marker in listOf("STARLING_GODOT_SAVE_BUTTON_CANVAS","STARLING_GODOT_CONTROL_PARTS","STARLING_GODOT_CONTROL_MATERIALS"))cachedCenters[marker]=center(marker)
                    SystemClock.sleep(500)
                }
                fun returned(){
                    waitFor("Host did not resume",30){scenario.state==Lifecycle.State.RESUMED}
                    waitFor("Preview process remains",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                    waitFor("Original model not restored"){loaded()}
                    assertEquals(hash,ModelFiles.digest(file))
                }
                waitFor("Initial model not loaded"){loaded()}
                val before=state()
                for(round in 0..1){
                    open()
                    val hidden=shot("$round-hidden")
                    tap("STARLING_GODOT_CONTROL_PARTS","$round-parts-menu")
                    tap("STARLING_GODOT_CONTROL_PARTS_ALL","$round-parts-dialog")
                    waitFor("Parts click not rendered",15){logs().contains("STARLING_GODOT_VISIBILITY_FRAME:PARTS_ALL")}
                    tap("STARLING_GODOT_CONTROL_MATERIALS","$round-material-menu")
                    tap("STARLING_GODOT_CONTROL_MATERIALS_ALL","$round-material-dialog")
                    waitFor("Material click not rendered",15){logs().contains("STARLING_GODOT_VISIBILITY_FRAME:MATERIALS_ALL")}
                    SystemClock.sleep(300)
                    val restored=shot("$round-restored")
                    try{
                        assertViewportContrast(restored,"restored through actual controls")
                        assertFrameChanged(hidden,restored,"actual visibility edit")
                    }finally{hidden.recycle();restored.recycle()}
                    if(round==0){
                        device.pressBack()
                        returned()
                        val discarded=state()
                        for(k in before.keys())assertEquals("Discard changed $k",before.get(k).toString(),discarded.get(k).toString())
                    }else{
                        tap("STARLING_GODOT_SAVE_BUTTON_CANVAS","save")
                        waitFor("Explicit save not emitted",15){logs().contains("STARLING_GODOT_POSE_EXPLICIT_SAVE")}
                        returned()
                        assertTrue("Host did not commit",logs().contains("STARLING_GODOT_POSE_COMMITTED"))
                        val saved=state()
                        assertEquals(0,saved.getJSONArray("hiddenNodes").length())
                        assertEquals(-1,saved.getInt("soloNode"))
                        assertEquals(0,saved.getJSONArray("hiddenLayers").length())
                        for(k in before.keys())if(k !in setOf("hiddenNodes","soloNode","hiddenLayers","yaw","pitch","zoom","x","y"))
                            assertEquals("Save changed unrelated $k",before.get(k).toString(),saved.get(k).toString())
                    }
                }
                scenario.recreate()
                waitFor("Recreated workspace not loaded"){loaded()}
                open()
                val reopened=shot("reopened")
                try{assertViewportContrast(reopened,"saved visible model after recreation")}finally{reopened.recycle()}
                device.pressBack()
                returned()
                assertEquals(0,state().getJSONArray("hiddenNodes").length())
                assertEquals(0,state().getJSONArray("hiddenLayers").length())
                File(output,"visibility-ui-save.json").writeText(org.json.JSONObject()
                    .put("sourceHash",hash).put("discardVerified",true).put("explicitSaveVerified",true)
                    .put("activityRecreated",true).put("reopened",true).toString(2))
            }
        }finally{
            val edit=projects.edit()
            if(previous==null)edit.remove("lastModel")else edit.putString("lastModel",previous)
            if(previousState==null)edit.remove(key)else edit.putString(key,previousState)
            edit.commit()
            if(previousState==null && previous!=file.name)file.delete()
        }
    }

    @Test fun actualLookControlsCancelDiscardSaveAndReopen() {
        val file=ins.context.assets.open("fixture.glb").use{ModelFiles.install(ctx,it)}
        val hash=ModelFiles.digest(file)
        val output=File(ctx.getExternalFilesDir(null),"godot-evidence").apply{mkdirs()}
        val projects=ctx.getSharedPreferences("studio_model_projects",0)
        val key="project-"+file.name
        val previous=projects.getString("lastModel",null)
        val previousState=projects.getString(key,null)
        val baseline=ProjectArchive.normalize(org.json.JSONObject().put("schema",1)
            .put("exposure",0.55).put("ambient",1.0).put("key",0.0)
            .put("flat",false).put("cinematic",false).put("lightProfile",0).put("rough",1.137))
        fun state()=org.json.JSONObject(checkNotNull(projects.getString(key,null)))
        fun logs()=markerLogs()
        val cachedCenters=mutableMapOf<String,List<Int>>()
        fun center(marker:String):List<Int> {
            var found:List<Int>?=null
            val pattern=Regex(marker+":[0-9]+,[0-9]+,[0-9]+,[0-9]+")
            waitFor("$marker coordinates missing",15){
                found=pattern.findAll(logs()).lastOrNull()?.value?.substringAfter(':')?.split(',')?.map{it.toInt()}
                found!=null
            }
            return checkNotNull(found)
        }
        fun shot(label:String):Bitmap {
            val frame=captureFrame(label)
            File(output,"look-ui-$label.png").outputStream().use{frame.compress(Bitmap.CompressFormat.PNG,100,it)}
            return frame
        }
        fun tap(marker:String,label:String) {
            val match=cachedCenters[marker]?:center(marker)
            val frame=shot(label)
            try{
                val (x,y)=physicalCanvasPoint(frame,match[0],match[1],match[2],match[3])
                assertTrue("$label tap failed",device.click(x,y))
            }finally{frame.recycle()}
        }
        try{
            assertTrue(projects.edit().putString("lastModel",file.name).putString(key,baseline.toString()).commit())
            ActivityScenario.launch(MainActivity::class.java).use{scenario->
                fun loaded():Boolean {
                    var ready=false
                    if(scenario.state==Lifecycle.State.RESUMED)scenario.onActivity{a->
                        fun read(n:String)=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
                        ready=read("loadedModelFile")==file && read("loading")==false && read("candidateImporting")==false
                    }
                    return ready
                }
                fun open(){
                    waitFor("Original workspace not loaded"){loaded()}
                    shell("logcat -c")
                    scenario.onActivity{a->MainActivity::class.java.getDeclaredMethod("openGodotPreview").apply{isAccessible=true}.invoke(a)}
                    waitFor("Godot not rendered"){logs().contains("STARLING_GODOT_ANDROID_FRAME_READY")}
                    cachedCenters.clear()
                    for(marker in listOf("STARLING_GODOT_SAVE_BUTTON_CANVAS","STARLING_GODOT_CONTROL_LOOK"))cachedCenters[marker]=center(marker)
                    SystemClock.sleep(500)
                }
                fun returned(){
                    waitFor("Host did not resume",30){scenario.state==Lifecycle.State.RESUMED}
                    waitFor("Preview process remains",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                    waitFor("Original model not restored"){loaded()}
                    assertEquals(hash,ModelFiles.digest(file))
                }
                waitFor("Initial model not loaded"){loaded()}
                val before=state()
                var savedExposure=0.0
                for(round in 0..1){
                    open()
                    val low=shot("$round-low")
                    try{
                        // First edit the slider but cancel the dialog: no look patch.
                        if(round==0){
                            tap("STARLING_GODOT_CONTROL_LOOK","cancel-menu")
                            tap("STARLING_GODOT_CONTROL_LOOK_EXPOSURE","cancel-slider")
                            tap("STARLING_GODOT_CONTROL_LOOK_CANCEL","cancel-button")
                            SystemClock.sleep(500)
                            assertFalse("Canceled dialog applied look",logs().contains("STARLING_GODOT_VISIBILITY_FRAME:LOOK_APPLIED"))
                            assertEquals(before.getDouble("exposure"),state().getDouble("exposure"),0.0001)
                            // Remove old dialog markers, retaining cached root controls.
                            shell("logcat -c")
                        }
                        tap("STARLING_GODOT_CONTROL_LOOK","$round-look-menu")
                        tap("STARLING_GODOT_CONTROL_LOOK_EXPOSURE","$round-exposure-slider")
                        tap("STARLING_GODOT_CONTROL_LOOK_APPLY","$round-apply")
                        waitFor("Look click not rendered",15){logs().contains("STARLING_GODOT_VISIBILITY_FRAME:LOOK_APPLIED")}
                        SystemClock.sleep(500)
                        val changed=shot("$round-changed")
                        try{
                            assertViewportContrast(changed,"edited exposure")
                            assertFrameChanged(low,changed,"actual exposure slider")
                        }finally{changed.recycle()}
                    }finally{low.recycle()}
                    if(round==0){
                        device.pressBack()
                        returned()
                        val discarded=state()
                        for(k in before.keys())assertEquals("Discard changed $k",before.get(k).toString(),discarded.get(k).toString())
                    }else{
                        tap("STARLING_GODOT_SAVE_BUTTON_CANVAS","save")
                        waitFor("Explicit save not emitted",15){logs().contains("STARLING_GODOT_POSE_EXPLICIT_SAVE")}
                        returned()
                        assertTrue("Host did not commit",logs().contains("STARLING_GODOT_POSE_COMMITTED"))
                        val saved=state()
                        savedExposure=saved.getDouble("exposure")
                        assertTrue("Exposure slider did not persist",savedExposure>0.8 && savedExposure<=1.7)
                        for(k in before.keys())if(k !in setOf("exposure","yaw","pitch","zoom","x","y"))
                            assertEquals("Save changed unrelated $k",before.get(k).toString(),saved.get(k).toString())
                    }
                }
                scenario.recreate()
                waitFor("Recreated workspace not loaded"){loaded()}
                assertEquals(savedExposure,state().getDouble("exposure"),0.0001)
                open()
                val reopened=shot("reopened")
                try{assertViewportContrast(reopened,"saved exposure after recreation")}finally{reopened.recycle()}
                device.pressBack()
                returned()
                assertEquals(savedExposure,state().getDouble("exposure"),0.0001)
                File(output,"look-ui-save.json").writeText(org.json.JSONObject()
                    .put("sourceHash",hash).put("cancelVerified",true).put("discardVerified",true)
                    .put("explicitSaveVerified",true).put("activityRecreated",true)
                    .put("savedExposure",savedExposure).toString(2))
            }
        }finally{
            val edit=projects.edit()
            if(previous==null)edit.remove("lastModel")else edit.putString("lastModel",previous)
            if(previousState==null)edit.remove(key)else edit.putString(key,previousState)
            edit.commit()
            if(previousState==null && previous!=file.name)file.delete()
        }
    }

    @Test fun preferredEngineRoutesExplicitLibraryOpenOnceAndFallsBack() {
        val file=ins.context.assets.open("fixture.glb").use{ModelFiles.install(ctx,it)}
        val hash=ModelFiles.digest(file)
        val projects=ctx.getSharedPreferences("studio_model_projects",0)
        val ui=ctx.getSharedPreferences("studio_ui",0)
        val previous=projects.getString("lastModel",null)
        val projectKey="project-"+file.name
        val previousState=projects.getString(projectKey,null)
        val hadPref=ui.contains("preferGodot")
        val prevPref=ui.getBoolean("preferGodot",false)
        val baseline=ProjectArchive.normalize(org.json.JSONObject().put("schema",1))
        try{
            assertNull(GodotCompatibility.rejection(file))
            val synthetic=org.json.JSONObject().put("meshes",org.json.JSONArray().put(org.json.JSONObject()
                .put("primitives",org.json.JSONArray().put(org.json.JSONObject()))))
            assertNull(GodotCompatibility.rejection(synthetic))
            for(field in listOf("extensionsUsed","extensionsRequired","animations","skins","cameras")){
                val unsupported=org.json.JSONObject(synthetic.toString()).put(field,org.json.JSONArray().put("test"))
                assertNotNull("Unsupported field accepted: $field",GodotCompatibility.rejection(unsupported))
            }
            assertTrue(ui.edit().putBoolean("preferGodot",true).commit())
            assertTrue(projects.edit().putString("lastModel",file.name).putString(projectKey,baseline.toString()).commit())
            fun loaded(scenario:ActivityScenario<MainActivity>):Boolean{
                var ready=false
                if(scenario.state==Lifecycle.State.RESUMED)scenario.onActivity{a->
                    fun read(n:String)=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
                    ready=read("loadedModelFile")==file && read("loading")==false && read("candidateImporting")==false
                }
                return ready
            }
            fun libraryOpen(scenario:ActivityScenario<MainActivity>){
                scenario.onActivity{a->
                    MainActivity::class.java.getDeclaredMethod("openLibraryModel",File::class.java,Boolean::class.javaPrimitiveType!!)
                        .apply{isAccessible=true}.invoke(a,file,false)
                }
            }
            ActivityScenario.launch(MainActivity::class.java).use{scenario->
                waitFor("Original workspace startup not loaded"){loaded(scenario)}
                assertTrue("Startup should stay in original workspace",shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty())
                shell("logcat -c")
                libraryOpen(scenario)
                waitFor("Preferred route not taken"){markerLogs().contains("STARLING_GODOT_PREFERRED_ROUTE")}
                waitFor("Preferred Godot did not render"){markerLogs().contains("STARLING_GODOT_ANDROID_FRAME_READY")}
                val frame=captureFrame("preferred engine")
                try{assertViewportContrast(frame,"preferred engine")}finally{frame.recycle()}
                device.pressBack()
                waitFor("Original activity not resumed"){scenario.state==Lifecycle.State.RESUMED}
                waitFor("Godot preview did not terminate",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                waitFor("Original model did not recover"){loaded(scenario)}
                SystemClock.sleep(1500)
                assertTrue("Returning must not reopen Godot",shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty())
                assertEquals(1,Regex("STARLING_GODOT_PREFERRED_ROUTE").findAll(markerLogs()).count())
                assertTrue(ui.edit().putBoolean("preferGodot",false).commit())
                shell("logcat -c")
                libraryOpen(scenario)
                SystemClock.sleep(1000)
                assertTrue(loaded(scenario))
                assertFalse(markerLogs().contains("STARLING_GODOT_PREFERRED_ROUTE"))
            }
            // Close the old Activity first: its onPause autosaves the in-memory project.
            // Seed a saved advanced effect only after that write, then launch a fresh host.
            val advanced=org.json.JSONObject(checkNotNull(projects.getString(projectKey,null)))
                .put("effects",org.json.JSONObject().put("0","skin"))
            assertTrue(projects.edit().putString(projectKey,advanced.toString()).commit())
            assertTrue(ui.edit().putBoolean("preferGodot",true).commit())
            ActivityScenario.launch(MainActivity::class.java).use{scenario->
                waitFor("Advanced project did not restore"){loaded(scenario)}
                scenario.onActivity{a->
                    val effects=MainActivity::class.java.getDeclaredField("layerEffects")
                        .apply{isAccessible=true}.get(a) as Map<*,*>
                    assertEquals("Advanced effect fixture was not restored before routing", "skin", effects[0])
                }
                shell("logcat -c")
                libraryOpen(scenario)
                waitFor("Advanced effect was not rejected"){markerLogs().contains("STARLING_GODOT_PREFERRED_REJECTED:effects")}
                assertFalse(markerLogs().contains("STARLING_GODOT_PREFERRED_ROUTE"))
                assertTrue(loaded(scenario))
                assertTrue(shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty())
                assertEquals("skin",org.json.JSONObject(checkNotNull(projects.getString(projectKey,null))).getJSONObject("effects").getString("0"))
                assertEquals(hash,ModelFiles.digest(file))
            }
        }finally{
            val edit=projects.edit()
            if(previous==null)edit.remove("lastModel")else edit.putString("lastModel",previous)
            if(previousState==null)edit.remove(projectKey)else edit.putString(projectKey,previousState)
            edit.commit()
            if(hadPref)ui.edit().putBoolean("preferGodot",prevPref).commit()else ui.edit().remove("preferGodot").commit()
            if(previousState==null && previous!=file.name)file.delete()
        }
    }

    @Test fun opensFrameAndReturnsWithoutMutatingModel() = exercise("fixture.glb",2,false)
    @Test fun loadsLargeRealGeometryAndRestoresOriginal() = exercise("large-fixture.glb",1,true)

    private fun exercise(asset:String, rounds:Int, large:Boolean) {
        val dir=File(ctx.filesDir,"user-models").apply{mkdirs()}
        val temp=File.createTempFile("godot-test-", ".tmp", dir)
        ins.context.assets.open(asset).use{source->temp.outputStream().use{source.copyTo(it,65536)}}
        val hash=ModelFiles.digest(temp)
        val file=File(dir,hash+".glb")
        check(!file.exists())
        check(temp.renameTo(file))
        if(large)assertTrue("Fixture must exceed old 32 MB gate",file.length()>32_000_000L)
        assertTrue(file.length()<=GodotPreviewBudget.MAX_BYTES)
        val output=File(ctx.getExternalFilesDir(null),"godot-evidence").apply{mkdirs()}
        val projects=ctx.getSharedPreferences("studio_model_projects",0)
        val previous=projects.getString("lastModel",null)
        try {
            ModelFiles.verifyStored(file)
            assertTrue(projects.edit().putString("lastModel",file.name).commit())
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                fun loaded():Boolean {
                    var ready=false
                    if(scenario.state==Lifecycle.State.RESUMED)scenario.onActivity { a->
                        fun read(n:String)=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
                        ready=read("loadedModelFile")==file && read("loading")==false && read("candidateImporting")==false
                    }
                    return ready
                }
                waitFor("Original workspace did not load stored fixture"){loaded()}
                // Verify actual Filament view against pinned upstream home camera,
                // not merely the source-code assumption about its eye position.
                scenario.onActivity { activity ->
                    val viewer=MainActivity::class.java.getDeclaredField("viewer").apply{isAccessible=true}.get(activity) as com.google.android.filament.utils.ModelViewer
                    val matrix=viewer.camera.getModelMatrix(FloatArray(16))
                    assertEquals("Filament camera eye X",0.0,matrix[12].toDouble(),0.0001)
                    assertEquals("Filament camera eye Y",0.0,matrix[13].toDouble(),0.0001)
                    assertEquals("Filament camera eye Z",1.0,matrix[14].toDouble(),0.0001)
                    assertEquals("Filament camera forward basis Z",1.0,matrix[10].toDouble(),0.0001)
                    val base=MainActivity::class.java.getDeclaredField("baseTransform").apply{isAccessible=true}.get(activity) as FloatArray
                    // The base transform has normalized scale and center at (0,0,-4).
                    // Capture the actual matrices for cross-engine inspection.
                    File(output,if(large)"large-filament-camera.json" else "small-filament-camera.json").writeText(
                        org.json.JSONObject().put("cameraModel",org.json.JSONArray(matrix.toList()))
                            .put("modelBase",org.json.JSONArray(base.toList()))
                            .put("targetZ",-4).put("expectedDistance",5).toString(2))
                }
                repeat(rounds) { round ->
                    val prefix=if(large)"large" else "small"
                    assertNull("Memory admission denied",GodotPreviewBudget.rejection(ctx,file))
                    captureMemory(output,"$prefix-before-$round",false)
                    shell("logcat -c")
                    scenario.onActivity { activity ->
                        MainActivity::class.java.getDeclaredMethod("openGodotPreview").apply{isAccessible=true}.invoke(activity)
                        val current=MainActivity::class.java.getDeclaredField("loadedModelFile").apply{isAccessible=true}.get(activity)
                        assertNull("Old model must be released before Godot loads",current)
                    }
                    val baseline=org.json.JSONObject(checkNotNull(projects.getString("project-"+file.name,null)))
                    waitFor("Old engine did not release model",10){
                        markerLogs().contains("STARLING_FILAMENT_MODEL_RELEASED")
                    }
                    waitFor("Godot did not complete rendered frame",if(large)180 else 90) {
                        markerLogs().contains("STARLING_GODOT_ANDROID_FRAME_READY")
                    }
                    SystemClock.sleep(800)
                    val bitmap=captureFrame("$prefix initial frame")
                    File(output,"$prefix-frame-$round.png").outputStream().use{bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
                    captureMemory(output,"$prefix-active-$round",true)
                    assertViewportContrast(bitmap,"$prefix initial frame")
                    // The legacy fit fills much more of the viewport. A 240px swipe
                    // on a 480px display rotates ~139 degrees in a 720px canvas,
                    // exposing an untextured face of the calibration cube. Use a
                    // modest rotation that keeps the textured face in view.
                    assertTrue("Touch swipe injection failed",device.swipe(device.displayWidth/3,device.displayHeight/2,device.displayWidth/3+device.displayWidth/8,device.displayHeight/2,30))
                    waitFor("Godot did not process touchscreen rotation",15){
                        markerLogs().contains("STARLING_GODOT_GESTURE_APPLIED")
                    }
                    waitFor("Godot did not render after touchscreen rotation",30){
                        markerLogs().contains("STARLING_GODOT_GESTURE_FRAME_READY")
                    }
                    val after=captureFrame("$prefix rotated frame")
                    // Persist even failing frames for root-cause diagnosis.
                    File(output,"$prefix-rotated-$round.png").outputStream().use{after.compress(Bitmap.CompressFormat.PNG,100,it)}
                    assertViewportContrast(after,"$prefix rotated frame")
                    assertFrameChanged(bitmap,after,"$prefix rotation")
                    bitmap.recycle()
                    // First small cycle and large cycle exercise discard. Second small
                    // cycle taps the actual on-screen save button, not a test-only method.
                    val save=!large && round==1
                    if(save){
                        val log=markerLogs()
                        val center=Regex("STARLING_GODOT_SAVE_BUTTON_CANVAS:([0-9]+),([0-9]+),([0-9]+),([0-9]+)").findAll(log).lastOrNull()
                            ?: throw AssertionError("Actual save button canvas center unavailable")
                        val (x,y)=physicalCanvasPoint(after,center.groupValues[1].toInt(),center.groupValues[2].toInt(),center.groupValues[3].toInt(),center.groupValues[4].toInt())
                        assertTrue("Save button outside screen",x in 0 until device.displayWidth && y in 0 until device.displayHeight)
                        assertTrue("Save tap failed",device.click(x,y))
                        waitFor("Save button did not write result",15){markerLogs().contains("STARLING_GODOT_POSE_EXPLICIT_SAVE")}
                    }else device.pressBack()
                    after.recycle()
                    waitFor("Original activity did not resume",30){scenario.state==Lifecycle.State.RESUMED}
                    waitFor("Preview process did not terminate",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                    waitFor("Original model did not reload after preview"){loaded()}
                    assertEquals(file.name,projects.getString("lastModel",null))
                    assertEquals("Original GLB changed",hash,ModelFiles.digest(file))
                    captureMemory(output,"$prefix-restored-$round",false)
                    val state=org.json.JSONObject(checkNotNull(projects.getString("project-"+file.name,null)))
                    val poseKeys=setOf("yaw","pitch","zoom","x","y")
                    for(key in baseline.keys()){
                        if(key !in poseKeys)assertEquals("Non-pose field changed: $key",baseline.get(key).toString(),state.get(key).toString())
                        else if(!save)assertEquals("Discard changed $key",baseline.getDouble(key),state.getDouble(key),0.0001)
                    }
                    if(save){
                        assertTrue("Save must commit to original workspace",markerLogs().contains("STARLING_GODOT_POSE_COMMITTED"))
                        assertTrue("Rotation was not persisted",kotlin.math.abs(state.getDouble("yaw")-baseline.getDouble("yaw"))>1.0)
                        scenario.recreate()
                        waitFor("Original workspace did not reload after recreation"){loaded()}
                        scenario.onActivity { activity ->
                            val yaw=MainActivity::class.java.getDeclaredField("yaw").apply{isAccessible=true}.getFloat(activity)
                            assertEquals("Saved yaw not restored",state.getDouble("yaw"),yaw.toDouble(),0.0001)
                        }
                        assertEquals(hash,ModelFiles.digest(file))
                        File(output,"pose-save-verification.json").writeText(org.json.JSONObject().put("before",baseline.getDouble("yaw")).put("saved",state.getDouble("yaw")).put("activityRecreated",true).put("originalHash",hash).toString(2))
                    }
                }
            }
        } finally {
            val edit=projects.edit().remove("project-"+file.name)
            if(previous==null)edit.remove("lastModel")else edit.putString("lastModel",previous)
            edit.commit()
            file.delete()
        }
    }
}
