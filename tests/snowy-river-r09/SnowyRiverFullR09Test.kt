package com.starling.filament

import android.content.Intent
import android.graphics.Bitmap
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.PixelCopy
import android.view.SurfaceView
import android.widget.TextView
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.android.filament.utils.ModelViewer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class SnowyRiverFullR09Test {
    private val ctx=InstrumentationRegistry.getInstrumentation().targetContext
    private fun get(a:MainActivity,n:String):Any?=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
    private fun waitFor(s:ActivityScenario<MainActivity>,label:String,predicate:(MainActivity)->Boolean){
        val end=SystemClock.elapsedRealtime()+120000L
        var status=""
        while(SystemClock.elapsedRealtime()<end){
            var ok=false
            s.onActivity{a->status=(get(a,"status") as TextView).text.toString();ok=predicate(a)}
            if(ok)return
            SystemClock.sleep(200)
        }
        fail("$label; status=$status")
    }
    private fun phase(a:MainActivity)=(get(a,"importedAnimationSeconds") as Float)
    private fun boatY(a:MainActivity):Float {
        val viewer=get(a,"viewer") as ModelViewer
        val asset=viewer.asset?:error("No asset")
        val e=asset.entities.first{asset.getName(it)=="Starling_node_125"}
        val tm=viewer.engine.transformManager
        return tm.getTransform(tm.getInstance(e),FloatArray(16))[13]
    }
    private fun memory(label:String):JSONObject {
        val m=Debug.MemoryInfo();Debug.getMemoryInfo(m)
        return JSONObject().put("stage",label).put("totalPssKiB",m.totalPss).put("nativeHeapAllocatedBytes",Debug.getNativeHeapAllocatedSize())
    }
    private fun capture(s:ActivityScenario<MainActivity>,f:File){
        lateinit var surface:SurfaceView
        s.onActivity{surface=get(it,"surface") as SurfaceView}
        val b=Bitmap.createBitmap(surface.width,surface.height,Bitmap.Config.ARGB_8888)
        try{
            val latch=CountDownLatch(1);var result=-1
            PixelCopy.request(surface,b,{result=it;latch.countDown()},Handler(Looper.getMainLooper()))
            assertTrue(latch.await(15,TimeUnit.SECONDS));assertEquals(PixelCopy.SUCCESS,result)
            f.outputStream().use{assertTrue(b.compress(Bitmap.CompressFormat.PNG,100,it))}
        }finally{b.recycle()}
    }
    @Test fun exactSnowyRiverArchiveLifecycle(){
        assertEquals("com.xs.character.viewer.snowypreview",ctx.packageName)
        val src=File(ctx.filesDir,"r09-input.starling.zip")
        assertTrue("Stage exact R08 or R09 project archive first; no synthetic fallback",src.isFile)
        val report=JSONObject().put("scope","exact R08/R09 archive on actual test device")
        val mem=org.json.JSONArray()
        val out=File(ctx.getExternalFilesDir(null),"r09-evidence").apply{mkdirs()}
        try{
            mem.put(memory("before_import"))
            val project=src.inputStream().use{ProjectArchive.read(ctx,it)}
            val expected=mapOf(
                "ade7831ec0a99abefd477b9f1116a296d1e50d9552a9553d62c7b000a17b5543" to Pair("R08",17457928L),
                "5e8a9f2f098c9230dc252523dad5d5e2284721160adbddff7a409f722eaedf2e" to Pair("R09",16585328L))
            val sha=ModelFiles.digest(project.file)
            val spec=expected[sha]?:error("Unexpected model SHA-256: "+sha)
            assertEquals(spec.second,project.file.length())
            report.put("modelSha256",sha).put("revision",spec.first).put("modelBytes",spec.second)
            ActivityScenario.launch<MainActivity>(Intent(ctx,MainActivity::class.java)).use{s->
                waitFor(s,"init"){get(it,"initialized")==true&&(get(it,"surface") as SurfaceView).holder.surface.isValid}
                val t=SystemClock.elapsedRealtime()
                s.onActivity{a->MainActivity::class.java.getDeclaredMethod("activateProject",ProjectArchive.Snapshot::class.java).apply{isAccessible=true}.invoke(a,project)}
                waitFor(s,"exact model import and animation"){get(it,"loadedModelFile")==project.file&&get(it,"loading")==false&&get(it,"importedAnimationIndex")==0}
                report.put("loadElapsedMs",SystemClock.elapsedRealtime()-t)
                s.onActivity{a->
                    val v=get(a,"viewer") as ModelViewer
                    assertEquals(1,v.animator!!.animationCount)
                    assertEquals(24f,v.animator!!.getAnimationDuration(0),0.001f)
                    assertEquals(false,get(a,"importedAnimationFault"))
                    val asset=v.asset?:error("No asset")
                    val rm=v.engine.renderableManager
                    val morphs=org.json.JSONArray()
                    for(id in listOf(95,422)){
                        val entity=asset.entities.first{asset.getName(it)=="Starling_node_"+id}
                        val instance=rm.getInstance(entity)
                        assertTrue("Missing water renderable "+id,instance!=0)
                        val count=rm.getMorphTargetCount(instance)
                        assertEquals("Water morph target count "+id,4,count)
                        morphs.put(JSONObject().put("node",id).put("morphTargets",count))
                    }
                    report.put("nativeWaterMorphTargets",morphs)
                }
                mem.put(memory("loaded"))
                var y=0f;s.onActivity{y=boatY(it)}
                waitFor(s,"boat animation"){kotlin.math.abs(boatY(it)-y)>.0005f}
                capture(s,File(out,"frame-before-background.png"))
                repeat(3){i->
                    s.moveToState(Lifecycle.State.STARTED)
                    var before=0f;s.onActivity{before=phase(it)}
                    SystemClock.sleep(700)
                    s.onActivity{assertEquals(before,phase(it),.0001f)}
                    s.moveToState(Lifecycle.State.RESUMED)
                    waitFor(s,"resume animation "+i){get(it,"loadedModelFile")==project.file&&get(it,"importedAnimationFault")==false&&kotlin.math.abs(phase(it)-before)>.03f}
                    mem.put(memory("resume_"+(i+1)))
                }
                capture(s,File(out,"frame-after-background.png"))
                report.put("backgroundResumeCycles",3)
                s.onActivity{assertEquals(sha,ModelFiles.digest(get(it,"loadedModelFile") as File))}
            }
            report.put("result","pass")
        }catch(t:Throwable){report.put("result","fail").put("error",t.toString());throw t}
        finally{report.put("memorySamples",mem);File(out,"report.json").writeText(report.toString(2))}
    }
}
