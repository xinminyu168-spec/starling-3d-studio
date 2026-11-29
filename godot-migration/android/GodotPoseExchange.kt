package com.starling.filament

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** One-use private cache exchange, not a second project store. */
object GodotPoseExchange {
    private val tokenPattern=Regex("[0-9a-f]{32}")
    private val bounds=mapOf("yaw" to (-360.0 to 360.0),"pitch" to (-85.0 to 85.0),
        "zoom" to (0.3 to 2.5),"x" to (-1.5 to 1.5),"y" to (-1.5 to 1.5))
    fun resultFile(context:Context,token:String):File? {
        if(!tokenPattern.matches(token))return null
        return File(File(context.cacheDir,"godot-pose-results"),"$token.json")
    }
    fun newSession(context:Context):String? = runCatching {
        val dir=File(context.cacheDir,"godot-pose-results")
        check(dir.isDirectory || dir.mkdirs())
        val now=System.currentTimeMillis()
        dir.listFiles()?.filter{it.isFile && now-it.lastModified()>86_400_000L}?.forEach{it.delete()}
        val token=UUID.randomUUID().toString().replace("-","")
        check(resultFile(context,token)?.exists()==false)
        token
    }.getOrNull()
    fun consume(context:Context,token:String,model:String,baseline:String?,current:String?):JSONObject? {
        val path=resultFile(context,token)?:return null
        return try {
            if(baseline==null || baseline!=current || !path.isFile || path.length() !in 1L..4096L)return null
            val result=JSONObject(path.readText(Charsets.UTF_8))
            if(result.keys().asSequence().toSet()!=setOf("schema","session","model","pose"))return null
            if(result.optInt("schema",-1)!=1 || result.optString("session")!=token || result.optString("model")!=model)return null
            val pose=result.getJSONObject("pose")
            if(pose.keys().asSequence().toSet()!=bounds.keys)return null
            val merged=JSONObject(baseline)
            if(merged.optInt("schema",-1)!=1)return null
            for((key,range) in bounds) {
                val value=(pose.get(key) as? Number)?.toDouble()?:return null
                if(!value.isFinite() || value<range.first || value>range.second)return null
                merged.put(key,value)
            }
            merged
        }catch(_:Exception){null}
        finally { path.delete(); File(path.absolutePath+".part").delete() }
    }
}
