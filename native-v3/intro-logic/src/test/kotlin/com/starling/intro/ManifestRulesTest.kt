package com.starling.intro

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test

class ManifestRulesTest {
    private val hash = "a".repeat(64)
    private val shardSrc = ManifestRules.SHARD_SOURCES.first()

    private fun sem(min: Int = 82, src: String = ManifestRules.SEMANTIC8_SOURCE) =
        PayloadFields(1, "com.xs.character.viewer", "semantic8", min, 7, 1000L, hash, src, null)

    private fun shd(min: Int = 83, src: String = shardSrc, ch: String? = "starling", profile: String = "shards1") =
        PayloadFields(1, "com.xs.character.viewer", profile, min, 7, 1000L, hash, src, ch)

    private fun rejected(msg: String, p: PayloadFields, app: Long = 83) {
        try { ManifestRules.check(p, app); fail("expected rejection") }
        catch (e: IllegalArgumentException) { assertEquals(msg, e.message) }
    }

    @Test fun semantic8AcceptedAsToday() {
        val s = ManifestRules.check(sem(), 83)
        assertEquals("semantic8", s.profile); assertEquals(7, s.id); assertNull(s.characterId)
    }
    @Test fun semantic8WrongSourceRejected() = rejected("资产协议不匹配", sem(src = shardSrc))
    @Test fun shards1Accepted() {
        val s = ManifestRules.check(shd(), 83)
        assertEquals("shards1", s.profile); assertEquals("starling", s.characterId); assertEquals(shardSrc, s.sourceSha256)
    }
    @Test fun shards1MissingCharacterRejected() = rejected("资产参数不合法", shd(ch = null))
    @Test fun rejectsUnknownSource() = rejected("资产协议不匹配", shd(src = ManifestRules.SEMANTIC8_SOURCE))
    @Test fun unknownProfileRejected() = rejected("资产协议不匹配", shd(profile = "other"))
    @Test fun minAppVersionAboveAppRejected() = rejected("需要更新 APP", shd(), app = 82)
    @Test fun shards1BelowFloorRejected() = rejected("需要更新 APP", shd(min = 82))
    @Test fun semantic8StillAcceptedOnApp82() { ManifestRules.check(sem(), 82) }
    @Test fun characterIdPattern() {
        rejected("资产参数不合法", shd(ch = "../x"))
        rejected("资产参数不合法", shd(ch = "A"))
        rejected("资产参数不合法", shd(ch = "a".repeat(33)))
        rejected("资产参数不合法", shd(ch = ""))
    }
    @Test fun semantic8WithCharacterIdRejected() =
        rejected("资产参数不合法", sem().copy(characterId = "x"))
    @Test fun badSizeOrHashRejected() {
        rejected("资产参数不合法", shd().copy(sha256 = "xyz"))
        rejected("资产参数不合法", shd().copy(size = 5L))
    }
}
