package com.starling.filament

import android.content.Intent
import android.os.SystemClock
import android.view.SurfaceView
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.android.filament.utils.ModelViewer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(AndroidJUnit4::class)
class SnowyRiverR08Test {
    private val context=InstrumentationRegistry.getInstrumentation().targetContext
    private fun get(a:MainActivity,n:String):Any?=MainActivity::class.java.getDeclaredField(n).apply{isAccessible=true}.get(a)
    private fun waitFor(s:ActivityScenario<MainActivity>,label:String,predicate:(MainActivity)->Boolean) {
        val end=SystemClock.elapsedRealtime()+90000L
        var status=""
        while(SystemClock.elapsedRealtime()<end){
            var ok=false
            s.onActivity{a->status=(get(a,"status") as TextView).text.toString();ok=predicate(a)}
            if(ok)return
            SystemClock.sleep(150)
        }
        fail("$label; status=$status")
    }
    private fun translation(a:MainActivity):Float {
        val viewer=get(a,"viewer") as ModelViewer
        val asset=viewer.asset?:error("No asset")
        val e=asset.entities.first{asset.getName(it)=="Starling_node_0"}
        val tm=viewer.engine.transformManager
        return tm.getTransform(tm.getInstance(e),FloatArray(16))[12]
    }
    @Test fun projectRoundtripAndNativeAnimation(){
        val src=context.assets.open("test-r08-animated.glb").use{it.readBytes()}
        val saved=ModelFiles.install(context,src.inputStream())
        val zip=ByteArrayOutputStream()
        ProjectArchive.write(ProjectArchive.Snapshot(saved,"R08 synthetic.glb",JSONObject().put("schema",1)),zip)
        val project=ProjectArchive.read(context,zip.toByteArray().inputStream())
        assertArrayEquals(src,project.file.readBytes())
        val intent=Intent(context,MainActivity::class.java)
        ActivityScenario.launch<MainActivity>(intent).use{s->
            waitFor(s,"Native activity did not initialize"){get(it,"initialized")==true&&(get(it,"surface") as SurfaceView).holder.surface.isValid}
            s.onActivity{a->MainActivity::class.java.getDeclaredMethod("activateProject",ProjectArchive.Snapshot::class.java).apply{isAccessible=true}.invoke(a,project)}
            waitFor(s,"Animated project did not load"){get(it,"selected")=="imported"&&get(it,"loading")==false&&get(it,"loadedModelFile")==saved&&get(it,"importedAnimationIndex")==0}
            var initial=0f
            s.onActivity{a->
                val v=get(a,"viewer") as ModelViewer
                assertEquals(1,v.animator!!.animationCount)
                assertEquals(24f,v.animator!!.getAnimationDuration(0),0.001f)
                assertEquals(false,get(a,"importedAnimationFault"))
                initial=translation(a)
            }
            waitFor(s,"Native node transform never advanced"){kotlin.math.abs(translation(it)-initial)>0.02f}
            s.onActivity{a->
                assertEquals(false,get(a,"importedAnimationFault"))
                assertArrayEquals(src,(get(a,"loadedModelFile") as File).readBytes())
            }
        }
    }
}
