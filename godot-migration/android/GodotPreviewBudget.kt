package com.starling.filament

import android.app.ActivityManager
import android.content.Context
import java.io.File

/** Admission heuristic, not a measurement or guarantee of GPU peak memory. */
object GodotPreviewBudget {
    const val MAX_BYTES = 64_000_000L
    fun rejection(context: Context, file: File): String? {
        val length = file.length()
        if (!file.isFile || length <= 0L) return "素材不存在"
        if (length > MAX_BYTES) return "Godot 实验阶段仅支持 64 MB 以下素材"
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memory = ActivityManager.MemoryInfo().also { manager.getMemoryInfo(it) }
        val reserve = maxOf(768_000_000L, 8L * length + 256_000_000L, memory.threshold + 256_000_000L)
        if (memory.lowMemory || memory.availMem < reserve) return "当前可用内存不足，暂不切换引擎"
        return null
    }
}
