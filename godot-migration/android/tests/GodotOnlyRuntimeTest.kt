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
class GodotOnlyRuntimeTest {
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

    // JSONObject round-trip canonicalizes 1.0 as 1. Compare recursively,
    // preserving exact numeric values and distinguishing strings and booleans.
    private fun sameJson(a:Any?,b:Any?):Boolean = when {
        a is Number && b is Number -> a.toDouble()==b.toDouble()
        a is org.json.JSONObject && b is org.json.JSONObject ->
            a.keys().asSequence().toSet()==b.keys().asSequence().toSet() &&
            a.keys().asSequence().all{sameJson(a.get(it),b.get(it))}
        a is org.json.JSONArray && b is org.json.JSONArray ->
            a.length()==b.length() && (0 until a.length()).all{sameJson(a.get(it),b.get(it))}
        else -> a==b
    }

    @Test fun coldStartSavedProjectResetDiscardSaveAndReopen() {
        val file=ins.context.assets.open("fixture.glb").use{ModelFiles.install(ctx,it)}
        val hash=ModelFiles.digest(file)
        val output=File(ctx.getExternalFilesDir(null),"godot-evidence").apply{mkdirs()}
        val projects=ctx.getSharedPreferences("studio_model_projects",0)
        val ui=ctx.getSharedPreferences("studio_ui",0)
        val key="project-"+file.name
        val nameKey="model-name-"+file.name
        val previous=projects.getString("lastModel",null)
        val previousState=projects.getString(key,null)
        val previousName=ui.getString(nameKey,null)
        val name="Godot 单引擎验收.glb"
        val baseline=ProjectArchive.normalize(org.json.JSONObject().put("schema",1)
            .put("yaw",35.0).put("pitch",12.0).put("zoom",1.2).put("exposure",1.2))
        fun current()=org.json.JSONObject(checkNotNull(projects.getString(key,null)))
        fun center(marker:String):List<Int>{
            var found:List<Int>?=null
            val pattern=Regex(marker+":[0-9]+,[0-9]+,[0-9]+,[0-9]+")
            waitFor("$marker missing",20){
                found=pattern.findAll(markerLogs()).lastOrNull()?.value?.substringAfter(':')?.split(',')?.map{it.toInt()}
                found!=null
            }
            return checkNotNull(found)
        }
        fun shot(label:String):Bitmap{
            val frame=captureFrame(label)
            File(output,"only-$label.png").outputStream().use{frame.compress(Bitmap.CompressFormat.PNG,100,it)}
            return frame
        }
        fun tap(coords:List<Int>,label:String){
            val frame=shot(label)
            try{
                val (x,y)=physicalCanvasPoint(frame,coords[0],coords[1],coords[2],coords[3])
                assertTrue(device.click(x,y))
            }finally{frame.recycle()}
        }
        fun returned(scenario:ActivityScenario<MainActivity>){
            waitFor("Host not resumed"){scenario.state==Lifecycle.State.RESUMED}
            waitFor("Godot process remains",20){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
            assertEquals(hash,ModelFiles.digest(file))
        }
        try{
            assertEquals(150_000_000L,GodotPreviewBudget.MAX_BYTES)
            assertTrue(ui.edit().putString(nameKey,name).commit())
            assertTrue(projects.edit().putString(key,baseline.toString()).putString("lastModel",file.name).commit())
            shell("logcat -c")
            ActivityScenario.launch(MainActivity::class.java).use{scenario->
                for(round in 0..1){
                    waitFor("Pure Godot did not render"){markerLogs().contains("STARLING_GODOT_ANDROID_FRAME_READY")}
                    assertTrue(markerLogs().contains("STARLING_GODOT_ONLY_OPEN"))
                    val save=center("STARLING_GODOT_SAVE_BUTTON_CANVAS")
                    val reset=center("STARLING_GODOT_CONTROL_RESET")
                    SystemClock.sleep(800)
                    val before=shot("$round-before")
                    tap(reset,"$round-reset-button")
                    waitFor("Reset not drawn",20){markerLogs().contains("STARLING_GODOT_VISIBILITY_FRAME:POSE_RESET")}
                    SystemClock.sleep(500)
                    val after=shot("$round-after")
                    try{assertViewportContrast(after,"pure Godot");assertFrameChanged(before,after,"actual reset")}finally{before.recycle();after.recycle()}
                    if(round==0){
                        device.pressBack()
                        returned(scenario)
                        assertEquals(baseline.toString(),current().toString())
                        shell("logcat -c")
                        val button=device.wait(androidx.test.uiautomator.Until.findObject(androidx.test.uiautomator.By.desc("打开素材 "+name)),10000)
                        assertNotNull("Saved model not in original library",button)
                        button.click()
                    }else{
                        tap(save,"save")
                        returned(scenario)
                        waitFor("Host did not commit"){markerLogs().contains("STARLING_GODOT_ONLY_COMMITTED")}
                        val saved=current()
                        assertEquals(0.0,saved.getDouble("yaw"),0.0001)
                        assertEquals(1.0,saved.getDouble("zoom"),0.0001)
                        for(k in baseline.keys())if(k !in setOf("yaw","pitch","zoom","x","y"))
                            assertTrue("Unrelated state changed: $k (${baseline.get(k)} -> ${saved.opt(k)})",saved.has(k) && sameJson(baseline.get(k),saved.get(k)))
                    }
                }
            }
            shell("logcat -c")
            ActivityScenario.launch(MainActivity::class.java).use{scenario->
                waitFor("Saved model not reopened on cold launch"){markerLogs().contains("STARLING_GODOT_ANDROID_FRAME_READY")}
                val reopened=shot("reopened")
                try{assertViewportContrast(reopened,"reopened")}finally{reopened.recycle()}
                device.pressBack();returned(scenario)
                assertEquals(0.0,current().getDouble("yaw"),0.0001)
                assertEquals(hash,ModelFiles.digest(file))
            }
            File(output,"pure-godot-result.json").writeText(org.json.JSONObject().put("sourceHash",hash)
                .put("coldStart",true).put("discard",true).put("explicitSave",true).put("reopen",true).toString(2))
        }finally{
            val edit=projects.edit()
            if(previous==null)edit.remove("lastModel")else edit.putString("lastModel",previous)
            if(previousState==null)edit.remove(key)else edit.putString(key,previousState)
            edit.commit()
            if(previousName==null)ui.edit().remove(nameKey).commit()else ui.edit().putString(nameKey,previousName).commit()
            if(previousState==null&&previous!=file.name)file.delete()
        }
    }
}
