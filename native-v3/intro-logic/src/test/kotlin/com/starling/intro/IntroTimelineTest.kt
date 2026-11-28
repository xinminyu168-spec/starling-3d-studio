package com.starling.intro

import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue

class IntroTimelineTest {
    private val tl get() = IntroTimeline()

    @Test fun phasesAtNominalTimes() {
        val t = tl
        assertEquals(Phase.VOID, t.stateAt(0.5f, 0.5f).phase)
        assertEquals(Phase.GATHER_STAGE, t.stateAt(1.5f, 0.5f).phase)
        assertEquals(Phase.GATHER_CHARACTER, t.stateAt(3.5f, 0.5f).phase)
        val f = t.stateAt(4.55f, 0.5f)
        assertEquals(Phase.FLASH, f.phase)
        assertTrue(f.swapNow)
        assertEquals(1f, f.bloom, 0.05f)
        assertEquals(Phase.SETTLE, t.stateAt(4.8f, 0.5f).phase)
        assertEquals(Phase.DONE, t.stateAt(5.1f, 0.5f).phase)
    }

    @Test fun voidExtendsUntilReady() {
        assertEquals(Phase.VOID, tl.stateAt(2.4f, 2.5f).phase)
        assertEquals(Phase.GATHER_STAGE, tl.stateAt(2.6f, 2.5f).phase)
    }

    @Test fun voidExtensionCappedAt3s() {
        assertEquals(Phase.GATHER_STAGE, tl.stateAt(4.1f, null).phase)
    }

    @Test fun holdUntilReady() {
        val s = tl.stateAt(8.9f, 9f)
        assertEquals(Phase.HOLD, s.phase)
        assertFalse(s.swapNow)
        assertEquals(0.4f, s.bloom, 1e-4f)
        assertEquals(1f, s.stageBlend, 0f); assertEquals(1f, s.characterBlend, 0f)
        assertEquals(Phase.FLASH, tl.stateAt(9.05f, 9f).phase)
    }

    @Test fun holdTimesOut() {
        val s = tl.stateAt(12f, null)
        assertEquals(Phase.DONE, s.phase)
        assertFalse(s.swapNow)
    }

    @Test fun abortGoesDone() {
        val t = tl
        t.abort()
        val s = t.stateAt(1.5f, 0.5f)
        assertEquals(Phase.DONE, s.phase)
        assertFalse(s.swapNow)
        assertEquals(Phase.DONE, t.reversed(0.5f).phase)
    }

    @Test fun swapOnlyInFlash() {
        val t = tl
        val times = (0..1300).map { it * 0.01f }.filter { t.stateAt(it, 3f).swapNow }
        assertTrue(times.isNotEmpty())
        assertTrue(times.last() - times.first() <= 0.15f + 1e-4f)
        assertEquals(times.size, ((times.last() - times.first()) / 0.01f).let { Math.round(it) } + 1)
    }

    @Test fun blendsAndCamera() {
        val t = tl
        val v = t.stateAt(0.5f, 0.5f)
        assertEquals(0f, v.stageBlend, 0f); assertEquals(0f, v.characterBlend, 0f)
        val g = t.stateAt(2f, 0.5f)
        assertEquals(0.5f, g.stageBlend, 1e-3f)
        assertEquals(0f, g.characterBlend, 0f)
        var prev = 0f
        for (i in 0..600) {
            val c = t.stateAt(i * 0.01f, 0.5f).cameraT
            assertTrue(c >= prev - 1e-6f && c in 0f..1f); prev = c
        }
        assertEquals(1f, prev, 1e-4f)
        assertEquals(t.stateAt(7.6f, null).cameraT, t.stateAt(8.9f, null).cameraT, 1e-6f)
        assertEquals(0f, t.stateAt(5.1f, 0.5f).bloom, 0f)
    }

    @Test fun reversedShatters() {
        val t = tl
        assertEquals(1f, t.reversed(0f).characterBlend, 0f)
        assertEquals(0f, t.reversed(2f).characterBlend, 0f)
        assertEquals(Phase.VOID, t.reversed(2.5f).phase)
        assertFalse(t.reversed(1f).swapNow)
    }
}
