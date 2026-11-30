package com.starling.filament

import android.os.Bundle
import org.godotengine.godot.Godot
import org.godotengine.godot.GodotActivity
import org.json.JSONObject

// Non-exported, dedicated :godot_preview process in the SAME application.
// Writes only an explicitly saved pose result to a host-owned one-use cache path.
class GodotPreviewActivity : GodotActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        val id = intent.getStringExtra("model_id").orEmpty()
        val file = ModelFiles.find(this, id)
        val session = intent.getStringExtra("pose_session").orEmpty()
        val resultFile = GodotPoseExchange.resultFile(this, session)
        val preferred = intent.getBooleanExtra("preferred",false)
        val pose = runCatching { JSONObject(intent.getStringExtra("pose") ?: "{}") }.getOrDefault(JSONObject())
        val valid = runCatching {
            require(file != null && resultFile != null && GodotPreviewBudget.rejection(this, file) == null)
            ModelFiles.verifyStored(file)
            if(preferred)require(GodotCompatibility.rejection(file)==null)
            true
        }.getOrDefault(false)
        // GodotActivity consumes its standard command line extra; no external path accepted.
        intent.removeExtra(EXTRA_COMMAND_LINE_PARAMS)
        if (valid && file != null && resultFile != null) {
            val safePose = JSONObject()
            for (key in listOf("yaw","pitch","zoom","x","y")) {
                if (pose.has(key)) {
                    val n = pose.optDouble(key)
                    if (n.isFinite()) safePose.put(key,n)
                }
            }
            // Keep old optical/model zoom mode without adding it to the pose write-back.
            safePose.put("lensZoom",pose.optBoolean("lensZoom",true))
            // Existing project parameters are restored read-only in this migration step.
            for(key in listOf("exposure","key","ambient","rough","normal","reflect","lightProfile")){
                val value=pose.optDouble(key)
                if(value.isFinite())safePose.put(key,value)
            }
            for(key in listOf("flat","cinematic","portraitR4"))safePose.put(key,pose.optBoolean(key,key=="cinematic"))
            val effects=JSONObject()
            pose.optJSONObject("effects")?.let{source->
                if(source.length()<=2048)for(key in source.keys()){
                    val id=key.toIntOrNull()
                    val value=source.optString(key)
                    if(id!=null && id in 0..2047 && key==id.toString() && value in listOf("skin","hair","cloth","shell","eye","metal"))effects.put(key,value)
                }
            }
            safePose.put("effects",effects)
            val strengths=JSONObject()
            pose.optJSONObject("layerStrengths")?.let{source->
                if(source.length()<=2048)for(key in source.keys()){
                    val id=key.toIntOrNull()
                    val value=source.optDouble(key)
                    if(id!=null && id in 0..2047 && key==id.toString() && value.isFinite() && value in 0.0..1.0)strengths.put(key,value)
                }
            }
            safePose.put("layerStrengths",strengths)
            // Copy only bounded legacy geometry indices; never rewrite original project.
            val hidden=org.json.JSONArray()
            val input=pose.optJSONArray("hiddenNodes")
            if(input!=null && input.length()<=16384){
                for(i in 0 until input.length()){
                    val index=input.optInt(i,-1)
                    if(index in 0..16383)hidden.put(index)
                }
            }
            safePose.put("hiddenNodes",hidden)
            safePose.put("soloNode",pose.optInt("soloNode",-1).coerceIn(-1,16383))
            val layers=org.json.JSONArray()
            val inputLayers=pose.optJSONArray("hiddenLayers")
            if(inputLayers!=null && inputLayers.length()<=2048){
                for(i in 0 until inputLayers.length()){
                    val index=inputLayers.optInt(i,-1)
                    if(index in 0..2047)layers.put(index)
                }
            }
            safePose.put("hiddenLayers",layers)
            intent.putExtra(EXTRA_COMMAND_LINE_PARAMS, arrayOf("--", "starling-preview", id, file.absolutePath, safePose.toString(), resultFile.absolutePath, session, if(preferred) "preferred" else "manual"))
        }
        super.onCreate(savedInstanceState)
        if (!valid) returnToWorkspace()
    }
    // Default GodotActivity forceQuit removes the whole task. This is an embedded screen.
    // Finish only this Activity and terminate only its dedicated preview process.
    private fun returnToWorkspace() {
        runOnUiThread {
            if (!isFinishing) finish()
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                android.os.Process.killProcess(android.os.Process.myPid())
            }, 750)
        }
    }
    override fun onGodotForceQuit(instance: Godot) = returnToWorkspace()
    override fun onGodotRestartRequested(instance: Godot) = returnToWorkspace()

}
