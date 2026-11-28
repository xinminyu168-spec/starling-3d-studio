package com.starling.intro

import kotlin.math.abs
import org.junit.Test
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

class ShardMotionTest {
    @Test fun localBlendOrdering() {
        assertTrue(ShardMotion.localBlend(0.3f, 0f) > ShardMotion.localBlend(0.3f, 1f))
        for (o in listOf(0f, 0.5f, 1f)) {
            assertEquals(0f, ShardMotion.localBlend(0f, o), 0f)
            assertEquals(1f, ShardMotion.localBlend(1f, o), 0f)
            var prev = 0f
            for (i in 0..100) {
                val b = ShardMotion.localBlend(i / 100f, o)
                assertTrue(b >= prev); prev = b
            }
        }
    }

    @Test fun voidPoseDeterministicAndSmooth() {
        assertArrayEquals(ShardMotion.voidPose(7, 3, 1.2f, 1f), ShardMotion.voidPose(7, 3, 1.2f, 1f), 0f)
        for (idx in 0 until 50) for (k in 0..120) {
            val t = k * 0.05f
            val a = ShardMotion.voidPose(42, idx, t, 1f)
            val b = ShardMotion.voidPose(42, idx, t + 1f / 60f, 1f)
            assertEquals(6, a.size)
            for (c in 0 until 6) assertTrue(abs(b[c] - a[c]) < 0.05f)
            for (c in 3 until 6) assertTrue(abs(b[c] - a[c]) * 60f <= 0.6f + 1e-3f)
        }
    }
}
