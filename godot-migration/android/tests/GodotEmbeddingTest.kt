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
            if(bitmap!=null)return bitmap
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
                repeat(rounds) { round ->
                    val prefix=if(large)"large" else "small"
                    assertNull("Memory admission denied",GodotPreviewBudget.rejection(ctx,file))
                    File(output,"$prefix-before-$round.txt").writeText(shell("dumpsys meminfo com.xs.character.viewer"))
                    shell("logcat -c")
                    scenario.onActivity { activity ->
                        MainActivity::class.java.getDeclaredMethod("openGodotPreview").apply{isAccessible=true}.invoke(activity)
                        val current=MainActivity::class.java.getDeclaredField("loadedModelFile").apply{isAccessible=true}.get(activity)
                        assertNull("Old model must be released before Godot loads",current)
                    }
                    waitFor("Old engine did not release model",10){
                        shell("logcat -d -t 2500").contains("STARLING_FILAMENT_MODEL_RELEASED")
                    }
                    waitFor("Godot did not complete rendered frame",if(large)180 else 90) {
                        shell("logcat -d -t 2500").contains("STARLING_GODOT_ANDROID_FRAME_READY")
                    }
                    SystemClock.sleep(800)
                    val bitmap=captureFrame("$prefix initial frame")
                    File(output,"$prefix-frame-$round.png").outputStream().use{bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
                    File(output,"$prefix-active-$round.txt").writeText(shell("dumpsys meminfo com.xs.character.viewer"))
                    assertViewportContrast(bitmap,"$prefix initial frame")
                    bitmap.recycle()
                    assertTrue("Touch swipe injection failed",device.swipe(device.displayWidth/4,device.displayHeight/2,device.displayWidth*3/4,device.displayHeight/2,30))
                    waitFor("Godot did not process touchscreen rotation",15){
                        shell("logcat -d -t 2500").contains("STARLING_GODOT_GESTURE_APPLIED")
                    }
                    waitFor("Godot did not render after touchscreen rotation",30){
                        shell("logcat -d -t 2500").contains("STARLING_GODOT_GESTURE_FRAME_READY")
                    }
                    val after=captureFrame("$prefix rotated frame")
                    assertViewportContrast(after,"$prefix rotated frame")
                    File(output,"$prefix-rotated-$round.png").outputStream().use{after.compress(Bitmap.CompressFormat.PNG,100,it)}
                    after.recycle()
                    device.pressBack()
                    waitFor("Original activity did not resume",30){scenario.state==Lifecycle.State.RESUMED}
                    waitFor("Preview process did not terminate",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                    waitFor("Original model did not reload after preview"){loaded()}
                    assertEquals(file.name,projects.getString("lastModel",null))
                    assertEquals("Original GLB changed",hash,ModelFiles.digest(file))
                    File(output,"$prefix-restored-$round.txt").writeText(shell("dumpsys meminfo com.xs.character.viewer"))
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
