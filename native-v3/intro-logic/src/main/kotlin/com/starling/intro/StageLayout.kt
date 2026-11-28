package com.starling.intro

import java.util.Random
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sin

data class Vec2(val x: Float, val y: Float)

/**
 * Stone slab. [order] = 1 - (centroid distance from platform center / farthest extent): outer slabs ~0 (assemble first),
 * center slab ~1.
 * [polygon] is local to (cx, cz) on the ground plane (x -> world x, y -> world z), CCW. */
data class Slab(
    val polygon: List<Vec2>,
    val cx: Float, val cy: Float, val cz: Float,
    val thickness: Float,
    val tiltX: Float, val tiltZ: Float,
    val order: Float,
)

/** Voronoi-shard layout of a round platform at the origin with a road running toward +z. */
object StageLayout {
    private const val CELL = 0.62f      // jittered-grid pitch (meters)
    private const val DISC_SIDES = 36

    /** Keep the side of [poly] closer to [site] than to [other] (port of clip_halfplane). */
    internal fun clipHalfplane(poly: List<Vec2>, site: Vec2, other: Vec2): List<Vec2> {
        val mx = (site.x + other.x) * 0.5f
        val my = (site.y + other.y) * 0.5f
        val nx = other.x - site.x
        val ny = other.y - site.y
        val out = ArrayList<Vec2>()
        val n = poly.size
        for (k in 0 until n) {
            val p = poly[k]
            val q = poly[(k + 1) % n]
            val dp = (p.x - mx) * nx + (p.y - my) * ny
            val dq = (q.x - mx) * nx + (q.y - my) * ny
            if (dp <= 0f) out.add(p)
            if ((dp <= 0f) != (dq <= 0f)) {
                val t = dp / (dp - dq)
                out.add(Vec2(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t))
            }
        }
        return out
    }

    fun build(
        seed: Int,
        platformRadius: Float = 2.6f,
        roadLength: Float = 9f,
        roadHalfWidth: Float = 1.4f,
    ): List<Slab> {
        val rng = Random(seed.toLong())
        val r = platformRadius
        val hw = roadHalfWidth
        val len = roadLength

        fun inDisc(x: Float, z: Float) = hypot(x, z) <= r
        fun inRoad(x: Float, z: Float) = x >= -hw && x <= hw && z >= 0f && z <= len

        // Jittered-grid sites over the footprint bounding box.
        val minX = -max(r, hw); val maxX = max(r, hw)
        val minZ = -r; val maxZ = max(r, len)
        val sites = ArrayList<Vec2>()
        var gx = minX
        while (gx < maxX) {
            var gz = minZ
            while (gz < maxZ) {
                val x = gx + rng.nextFloat() * CELL
                val z = gz + rng.nextFloat() * CELL
                if (inDisc(x, z) || inRoad(x, z)) sites.add(Vec2(x, z))
                gz += CELL
            }
            gx += CELL
        }

        val discPoly = (0 until DISC_SIDES).map {
            val a = (2.0 * PI * it / DISC_SIDES).toFloat()
            Vec2(r * cos(a), r * sin(a))
        }
        val roadPoly = listOf(Vec2(-hw, 0f), Vec2(hw, 0f), Vec2(hw, len), Vec2(-hw, len))

        val raw = ArrayList<List<Vec2>>()
        for ((i, s) in sites.withIndex()) {
            // Disc sites are bounded by the disc, road-only sites by the road rectangle (both convex).
            var poly = if (inDisc(s.x, s.y)) discPoly else roadPoly
            val others = sites.indices.filter { it != i }
                .sortedBy { j -> (sites[j].x - s.x).let { it * it } + (sites[j].y - s.y).let { it * it } }
            for (j in others) {
                poly = clipHalfplane(poly, s, sites[j])
                if (poly.size < 3) break
            }
            if (poly.size >= 3) raw.add(poly)
        }

        val farthest = max(r, hypot(max(hw, 0f), len))
        val slabs = ArrayList<Slab>()
        for (poly in raw) {
            val cx = poly.map { it.x }.average().toFloat()
            val cz = poly.map { it.y }.average().toFloat()
            val dist = hypot(cx, cz)
            val outer = (dist / farthest).coerceIn(0f, 1f)
            val gap = 0.04f + 0.06f * outer + rng.nextFloat() * 0.02f
            val shrink = 0.98f - 0.2f * outer * rng.nextFloat()
            // Uniform scale about the centroid keeps the polygon convex and inside its Voronoi cell.
            val meanL = poly.map { hypot(it.x - cx, it.y - cz) }.average().toFloat().let { if (it < 1e-4f) 1e-4f else it }
            val f = max(0.05f, (meanL - gap) / meanL) * shrink
            val local = poly.map { Vec2((it.x - cx) * f, (it.y - cz) * f) }
            val tilt = (2f + 14f * outer) * (0.4f + rng.nextFloat())
            val tiltX = (rng.nextFloat() * 2f - 1f) * tilt
            val tiltZ = (rng.nextFloat() * 2f - 1f) * tilt
            val thickness = (0.35f - 0.15f * outer) * (0.7f + rng.nextFloat() * 0.5f)
            val cy = (rng.nextFloat() - 0.5f) * 0.08f
            slabs.add(Slab(local, cx, cy, cz, thickness, tiltX, tiltZ, 1f - outer))
        }
        return slabs
    }
}
