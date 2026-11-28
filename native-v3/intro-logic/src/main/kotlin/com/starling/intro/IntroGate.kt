package com.starling.intro

/** Device and app facts the play decision depends on. Built from Android APIs by the caller. */
data class DeviceFacts(
    val introEnabled: Boolean,
    val shardsPresent: Boolean,
    val shardSourceKnown: Boolean,
    val totalMemBytes: Long,
    /** ActivityManager.MemoryInfo.availMem at decision time. */
    val availMemBytes: Long,
    val lowRamDevice: Boolean,
    /** True when all StudioAssets files were already prepared before this launch. */
    val warmStart: Boolean,
    val animatorScale: Float,
    val stageOnly: Boolean = false,
)

object IntroGate {
    /** Starting threshold (4 GiB); to be tuned after device measurement. */
    const val MIN_TOTAL_MEM = 4L shl 30
    /** Hard floor on currently available memory (1 GiB), applied even on warm starts; to be tuned. */
    const val MIN_AVAIL_MEM = 1L shl 30

    fun shouldPlay(f: DeviceFacts): Boolean {
        if (!f.introEnabled || (!f.stageOnly && (!f.shardsPresent || !f.shardSourceKnown)) || f.animatorScale <= 0f) return false
        if (f.availMemBytes < MIN_AVAIL_MEM) return false
        val lowMemory = f.lowRamDevice || f.totalMemBytes < MIN_TOTAL_MEM
        return !lowMemory || f.warmStart
    }
}
