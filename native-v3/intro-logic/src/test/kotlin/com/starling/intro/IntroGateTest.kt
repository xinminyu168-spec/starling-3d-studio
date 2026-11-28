package com.starling.intro

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class IntroGateTest {
    private fun facts(
        introEnabled: Boolean = true,
        shardsPresent: Boolean = true,
        shardSourceKnown: Boolean = true,
        totalMemBytes: Long = 8L shl 30,
        availMemBytes: Long = 3L shl 30,
        lowRamDevice: Boolean = false,
        warmStart: Boolean = false,
        animatorScale: Float = 1f,
    ) = DeviceFacts(introEnabled, shardsPresent, shardSourceKnown, totalMemBytes, availMemBytes, lowRamDevice, warmStart, animatorScale)

    @Test fun playsOnCapableDevice() = assertTrue(IntroGate.shouldPlay(facts()))
    @Test fun skipsWhenDisabled() = assertFalse(IntroGate.shouldPlay(facts(introEnabled = false)))
    @Test fun playsStageWithoutShards() =
        assertTrue(IntroGate.shouldPlay(facts(shardsPresent = false, shardSourceKnown = false).copy(stageOnly = true)))
    @Test fun skipsWhenNoShards() = assertFalse(IntroGate.shouldPlay(facts(shardsPresent = false)))
    @Test fun skipsWhenShardSourceUnknown() = assertFalse(IntroGate.shouldPlay(facts(shardSourceKnown = false)))
    @Test fun skipsWhenAnimationsOff() = assertFalse(IntroGate.shouldPlay(facts(animatorScale = 0f)))
    @Test fun lowRamColdSkips() = assertFalse(IntroGate.shouldPlay(facts(totalMemBytes = 3L shl 30, warmStart = false)))
    @Test fun lowRamWarmPlays() = assertTrue(IntroGate.shouldPlay(facts(totalMemBytes = 3L shl 30, warmStart = true)))
    @Test fun lowRamDeviceFlagColdSkips() = assertFalse(IntroGate.shouldPlay(facts(lowRamDevice = true, warmStart = false)))
    @Test fun skipsWhenAvailMemLow() =
        assertFalse(IntroGate.shouldPlay(facts(availMemBytes = IntroGate.MIN_AVAIL_MEM - 1, warmStart = true)))
    @Test fun playsAtExactlyMinAvail() =
        assertTrue(IntroGate.shouldPlay(facts(availMemBytes = IntroGate.MIN_AVAIL_MEM)))
    @Test fun lowRamWarmStillSkipsWhenAvailLow() =
        assertFalse(IntroGate.shouldPlay(facts(totalMemBytes = 3L shl 30, availMemBytes = 512L shl 20, warmStart = true)))
}
