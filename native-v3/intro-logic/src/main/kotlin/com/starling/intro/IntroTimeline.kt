package com.starling.intro

enum class Phase { VOID, GATHER_STAGE, GATHER_CHARACTER, HOLD, FLASH, SETTLE, DONE }

/** Blends: 0 = scattered, 1 = assembled. bloom 0..1. cameraT 0..1 dolly progress. */
data class IntroState(
    val phase: Phase,
    val stageBlend: Float,
    val characterBlend: Float,
    val bloom: Float,
    val swapNow: Boolean,
    val cameraT: Float,
)

class IntroTimeline(
    val voidSec: Float = 1f,
    val stageSec: Float = 2f,
    val characterSec: Float = 1.5f,
    val flashSec: Float = 0.15f,
    val settleSec: Float = 0.35f,
    val maxExtraWaitSec: Float = 3f,
    val hardCapSec: Float = 12f,
) {
    @Volatile private var aborted = false

    /** After abort every query returns DONE with swapNow=false. */
    fun abort() { aborted = true }

    private fun done(blend: Float = 1f, cameraT: Float = 1f) =
        IntroState(Phase.DONE, blend, blend, 0f, false, cameraT)

    fun stateAt(elapsedSec: Float, modelReadyAtSec: Float?): IntroState {
        if (aborted) return done()
        val voidEnd = (modelReadyAtSec ?: Float.POSITIVE_INFINITY).coerceIn(voidSec, voidSec + maxExtraWaitSec)
        val stageEnd = voidEnd + stageSec
        val charEnd = stageEnd + characterSec
        val flashStart = maxOf(charEnd, modelReadyAtSec ?: Float.POSITIVE_INFINITY)
        val flashEnd = flashStart + flashSec
        val settleEnd = flashEnd + settleSec
        val total = stageSec + characterSec + flashSec + settleSec
        val t = elapsedSec

        // Active (non-hold) time since the stage began, so the camera pauses in HOLD.
        fun cam(): Float {
            val active = when {
                t < voidEnd -> 0f
                t < charEnd -> t - voidEnd
                t < flashStart -> stageSec + characterSec
                else -> stageSec + characterSec + (t - flashStart)
            }
            return (active / total).coerceIn(0f, 1f)
        }

        if (t >= hardCapSec) {
            // Hard cap: stop wherever we are; never swap.
            val sb = if (t >= stageEnd) 1f else if (t >= voidEnd) (t - voidEnd) / stageSec else 0f
            val cb = if (t >= charEnd) 1f else if (t >= stageEnd) (t - stageEnd) / characterSec else 0f
            return IntroState(Phase.DONE, sb.coerceIn(0f, 1f), cb.coerceIn(0f, 1f), 0f, false, cam())
        }
        return when {
            t < voidEnd -> IntroState(Phase.VOID, 0f, 0f, 0f, false, 0f)
            t < stageEnd -> IntroState(Phase.GATHER_STAGE, (t - voidEnd) / stageSec, 0f, 0f, false, cam())
            t < charEnd -> {
                val u = (t - stageEnd) / characterSec
                IntroState(Phase.GATHER_CHARACTER, 1f, u, 0.3f * u * u * (3f - 2f * u), false, cam())
            }
            t < flashStart -> IntroState(Phase.HOLD, 1f, 1f, 0.4f, false, cam())
            t < flashEnd -> {
                val u = (t - flashStart) / flashSec
                val d = kotlin.math.abs(2f * u - 1f) // 0 at center; plateau at 1 for d<0.4
                val bloom = 1f - 0.6f * ((d - 0.4f) / 0.6f).coerceIn(0f, 1f)
                IntroState(Phase.FLASH, 1f, 1f, bloom, true, cam())
            }
            t < settleEnd -> {
                val u = (t - flashEnd) / settleSec
                val e = u * u * (3f - 2f * u)
                IntroState(Phase.SETTLE, 1f, 1f, 0.4f * (1f - e), false, cam())
            }
            else -> done()
        }
    }

    /** Shatter for transitions: blends 1→0 over stageSec, then VOID. Never swaps. */
    fun reversed(elapsedSec: Float): IntroState {
        if (aborted) return done()
        if (elapsedSec >= stageSec) return IntroState(Phase.VOID, 0f, 0f, 0f, false, 0f)
        val b = (1f - elapsedSec / stageSec).coerceIn(0f, 1f)
        return IntroState(Phase.GATHER_STAGE, b, b, 0f, false, b)
    }
}
