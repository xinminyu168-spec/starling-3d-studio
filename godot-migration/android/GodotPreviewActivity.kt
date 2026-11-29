package com.starling.filament

import android.os.Bundle
import org.godotengine.godot.Godot
import org.godotengine.godot.GodotActivity
import org.json.JSONObject

// Non-exported, dedicated :godot_preview process in the SAME application.
// Never changes model metadata, source file bytes or original project.
class GodotPreviewActivity : GodotActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        val id = intent.getStringExtra("model_id").orEmpty()
        val file = ModelFiles.find(this, id)
        val pose = runCatching { JSONObject(intent.getStringExtra("pose") ?: "{}") }.getOrDefault(JSONObject())
        val valid = runCatching {
            require(file != null && GodotPreviewBudget.rejection(this, file) == null)
            ModelFiles.verifyStored(file)
            true
        }.getOrDefault(false)
        // GodotActivity consumes its standard command line extra; no external path accepted.
        intent.removeExtra(EXTRA_COMMAND_LINE_PARAMS)
        if (valid && file != null) {
            val safePose = JSONObject()
            for (key in listOf("yaw","pitch","zoom","x","y")) {
                if (pose.has(key)) {
                    val n = pose.optDouble(key)
                    if (n.isFinite()) safePose.put(key,n)
                }
            }
            val hidden = org.json.JSONArray()
            pose.optJSONArray("hiddenNodes")?.let { nodes ->
                for (i in 0 until minOf(nodes.length(), 16384)) {
                    val node = nodes.optInt(i, -1)
                    if (node in 0..16383) hidden.put(node)
                }
            }
            safePose.put("hiddenNodes", hidden)
            safePose.put("soloNode", pose.optInt("soloNode", -1).coerceIn(-1, 16383))
            safePose.put("legacy_material_state",
                (pose.optJSONArray("hiddenLayers")?.length() ?: 0) > 0 ||
                (pose.optJSONObject("effects")?.length() ?: 0) > 0 ||
                (pose.optJSONObject("layerStrengths")?.length() ?: 0) > 0)
            intent.putExtra(EXTRA_COMMAND_LINE_PARAMS, arrayOf("--", "starling-preview", id, file.absolutePath, safePose.toString()))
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
