package com.starling.intro

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot

class StageLayoutTest {
    private val eps = 1e-3f

    private fun world(s: Slab) = s.polygon.map { Vec2(it.x + s.cx, it.y + s.cz) }

    @Test fun deterministicForSeed() {
        assertEquals(StageLayout.build(7), StageLayout.build(7))
        assertTrue(StageLayout.build(7) != StageLayout.build(8))
    }

    @Test fun slabCountInRange() {
        val n = StageLayout.build(1).size
        assertTrue("count=$n", n in 60..400)
    }

    @Test fun polygonsConvexAndCCW() {
        for (s in StageLayout.build(3)) {
            val p = s.polygon
            assertTrue(p.size >= 3)
            for (i in p.indices) {
                val a = p[i]; val b = p[(i + 1) % p.size]; val c = p[(i + 2) % p.size]
                val cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
                assertTrue("cross=$cross", cross >= -1e-5f)
            }
        }
    }

    @Test fun slabsInsideFootprint() {
        val r = 2.6f; val len = 9f; val hw = 1.4f
        for (s in StageLayout.build(5, r, len, hw)) for (v in world(s)) {
            val inDisc = hypot(v.x, v.y) <= r + 0.1f
            val inRoad = v.x >= -hw - 0.1f && v.x <= hw + 0.1f && v.y >= -0.1f && v.y <= len + 0.1f
            assertTrue("vertex $v", inDisc || inRoad)
        }
    }

    private fun overlap(a: List<Vec2>, b: List<Vec2>): Boolean {
        for (poly in listOf(a, b)) for (i in poly.indices) {
            val p = poly[i]; val q = poly[(i + 1) % poly.size]
            val nx = q.y - p.y; val ny = p.x - q.x
            val l = hypot(nx, ny); if (l < 1e-9f) continue
            var minA = Float.MAX_VALUE; var maxA = -Float.MAX_VALUE
            var minB = Float.MAX_VALUE; var maxB = -Float.MAX_VALUE
            for (v in a) { val d = (v.x * nx + v.y * ny) / l; minA = minOf(minA, d); maxA = maxOf(maxA, d) }
            for (v in b) { val d = (v.x * nx + v.y * ny) / l; minB = minOf(minB, d); maxB = maxOf(maxB, d) }
            if (maxA <= minB + eps || maxB <= minA + eps) return false
        }
        return true
    }

    @Test fun gapsDoNotOverlap() {
        val polys = StageLayout.build(11).map { world(it) }
        val boxes = polys.map { p -> floatArrayOf(p.minOf { it.x }, p.maxOf { it.x }, p.minOf { it.y }, p.maxOf { it.y }) }
        for (i in polys.indices) for (j in i + 1 until polys.size) {
            val a = boxes[i]; val b = boxes[j]
            if (a[1] < b[0] || b[1] < a[0] || a[3] < b[2] || b[3] < a[2]) continue
            assertTrue("slabs $i,$j overlap", !overlap(polys[i], polys[j]))
        }
    }

    @Test fun orderInUnitRange() {
        val slabs = StageLayout.build(2)
        assertTrue(slabs.all { it.order in 0f..1f })
        assertTrue(slabs.any { it.order > 0.9f })
    }

    @Test fun outerSlabsAssembleFirst() {
        val slabs = StageLayout.build(2)
        val dist = { s: Slab -> hypot(s.cx, s.cz) }
        val near = slabs.minByOrNull(dist)!!
        val far = slabs.maxByOrNull(dist)!!
        assertTrue("near=${near.order} far=${far.order}", near.order > far.order)
        assertTrue("far=${far.order}", far.order <= 0.05f)
    }
}
