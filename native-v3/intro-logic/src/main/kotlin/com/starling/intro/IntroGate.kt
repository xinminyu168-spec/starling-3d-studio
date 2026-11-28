package com.starling.intro

/** Device and app facts the play decision depends on. Built from Android APIs by the caller. */
data class DeviceFacts(
    val introEnabled: Boolean,
    val shardsPresent: Boolean,
    val shardSourceKnown: Boolean,
    val totalMemBytes: Long,
    val lowRamDevice: Boolean,
    /** True when all StudioAssets files were already prepared before this launch. */
    val warmStart: Boolean,
    val animatorScale: Float,
)

object IntroGate {
    /** Starting threshold (4 GiB); to be tuned after device measurement. */
    const val MIN_TOTAL_MEM = 4L shl 30

    fun shouldPlay(f: DeviceFacts): Boolean {
        if (!f.introEnabled || !f.shardsPresent || !f.shardSourceKnown || f.animatorScale <= 0f) return false
        val lowMemory = f.lowRamDevice || f.totalMemBytes < MIN_TOTAL_MEM
        return !lowMemory || f.warmStart
    }
}
