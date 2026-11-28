package com.starling.intro

import kotlin.math.sin

object ShardMotion {
    /** Per-shard staggered blend: order 0 starts first. */
    fun localBlend(phaseBlend: Float, order: Float, window: Float = 0.35f): Float {
        val start = order.coerceIn(0f, 1f) * (1f - window)
        val u = ((phaseBlend - start) / window).coerceIn(0f, 1f)
        return u * u * (3f - 2f * u)
    }

    private fun hash(seed: Int, index: Int, k: Int): Float {
        var h = seed * -0x61c88647 + index * 0x2c1b3c6d + k * 0x297a2d39
        h = h xor (h ushr 15); h *= -0x7a143595
        h = h xor (h ushr 13); h *= -0x3d4d51cb
        h = h xor (h ushr 16)
        return (h and 0xFFFFFF) / 16777216f
    }

    /** [dx, dy, dz, rx, ry, rz] in meters / radians; smooth sums of sines, spin <= 0.6 rad/s. */
    fun voidPose(seed: Int, index: Int, timeSec: Float, drift: Float): FloatArray {
        val out = FloatArray(6)
        for (c in 0 until 6) {
            val p1 = hash(seed, index, c * 4) * 6.2831855f
            val p2 = hash(seed, index, c * 4 + 1) * 6.2831855f
            if (c < 3) {
                val w1 = 0.4f + hash(seed, index, c * 4 + 2) * 1.2f
                val w2 = 0.4f + hash(seed, index, c * 4 + 3) * 1.2f
                out[c] = drift * 0.5f * (sin(w1 * timeSec + p1) + sin(w2 * timeSec + p2))
            } else {
                // amplitude 0.15 * w(<=2) * 2 sines -> peak rate <= 0.6 rad/s
                val w1 = 0.4f + hash(seed, index, c * 4 + 2) * 1.6f
                val w2 = 0.4f + hash(seed, index, c * 4 + 3) * 1.6f
                out[c] = 0.15f * (sin(w1 * timeSec + p1) + sin(w2 * timeSec + p2))
            }
        }
        return out
    }
}
