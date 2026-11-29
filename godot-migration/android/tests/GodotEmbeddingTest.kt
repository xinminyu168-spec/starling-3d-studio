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
    @Test fun opensFrameAndReturnsWithoutMutatingModel() {
        val bytes=ins.context.assets.open("fixture.glb").use{it.readBytes()}
        val hash=java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString(""){"%02x".format(it)}
        val dir=File(ctx.filesDir,"user-models").apply{mkdirs()}
        val file=File(dir,hash+".glb")
        check(!file.exists())
        file.writeBytes(bytes)
        val output=File(ctx.getExternalFilesDir(null),"godot-evidence").apply{mkdirs()}
        try {
            ModelFiles.verifyStored(file)
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                repeat(2) { round ->
                    shell("logcat -c")
                    scenario.onActivity { activity ->
                        activity.startActivity(Intent(activity,GodotPreviewActivity::class.java)
                            .putExtra("model_id",file.name).putExtra("pose","{\"yaw\":0,\"pitch\":0,\"zoom\":1,\"x\":0,\"y\":0}"))
                    }
                    waitFor("Godot did not complete rendered frame") {
                        shell("logcat -d -t 2500").contains("STARLING_GODOT_ANDROID_FRAME_READY")
                    }
                    SystemClock.sleep(800)
                    val bitmap=checkNotNull(ins.uiAutomation.takeScreenshot())
                    File(output,"godot-frame-$round.png").outputStream().use{bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
                    // Exclude title/navigation bars; demand a visibly nonuniform viewport.
                    var minR=255;var maxR=0;var minG=255;var maxG=0;var minB=255;var maxB=0
                    for(y in bitmap.height/4 until bitmap.height*3/4 step 4) {
                        for(x in bitmap.width/5 until bitmap.width*4/5 step 4) {
                            val p=bitmap.getPixel(x,y)
                            minR=minOf(minR,Color.red(p));maxR=maxOf(maxR,Color.red(p))
                            minG=minOf(minG,Color.green(p));maxG=maxOf(maxG,Color.green(p))
                            minB=minOf(minB,Color.blue(p));maxB=maxOf(maxB,Color.blue(p))
                        }
                    }
                    bitmap.recycle()
                    assertTrue("No visible contrast in model viewport",maxOf(maxR-minR,maxG-minG,maxB-minB)>25)
                    assertTrue("Touch swipe injection failed",device.swipe(device.displayWidth/4,device.displayHeight/2,device.displayWidth*3/4,device.displayHeight/2,30))
                    waitFor("Godot did not process touchscreen rotation",15){
                        shell("logcat -d -t 2500").contains("STARLING_GODOT_GESTURE_APPLIED")
                    }
                    val after=checkNotNull(ins.uiAutomation.takeScreenshot())
                    File(output,"godot-rotated-$round.png").outputStream().use{after.compress(Bitmap.CompressFormat.PNG,100,it)}
                    after.recycle()
                    device.pressBack()
                    waitFor("Original activity did not resume",30){scenario.state==Lifecycle.State.RESUMED}
                    waitFor("Preview process did not terminate",15){shell("pidof com.xs.character.viewer:godot_preview").trim().isEmpty()}
                    assertArrayEquals(bytes,file.readBytes())
                }
            }
        } finally {
            file.delete()
        }
    }
}
