package com.starling.filament

import android.os.Bundle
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
            require(file != null && file.length() <= 32_000_000L)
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
            intent.putExtra(EXTRA_COMMAND_LINE_PARAMS, arrayOf("--", "starling-preview", id, file.absolutePath, safePose.toString()))
        }
        super.onCreate(savedInstanceState)
        if (!valid) finish()
    }
}
