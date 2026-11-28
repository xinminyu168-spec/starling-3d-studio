package com.starling.intro

data class PayloadFields(
    val schema: Int, val pkg: String, val profile: String, val minAppVersion: Int,
    val id: Int, val size: Long, val sha256: String, val sourceSha256: String, val characterId: String?,
)

data class AssetSpec(
    val profile: String, val id: Int, val size: Long, val sha256: String,
    val characterId: String?, val sourceSha256: String,
)

object ManifestRules {
    const val SEMANTIC8_SOURCE = "97c80d3a7f5b8e6412687ab30574fa4efdb5cd4db0a3115356de426ae411e379"
    val SHARD_SOURCES = setOf("d55824a6514a6ab52f0e3d9d0cc0ed9ba3d346207d64e60595326db912fd66f4")
    private const val MAX = 150_000_000L
    private val HEX = Regex("[0-9a-f]{64}")
    private val CHARACTER = Regex("[a-z0-9-]{1,32}")

    /** Validates payload fields (signature is verified by the caller). Throws IllegalArgumentException. */
    fun check(p: PayloadFields, appVersion: Long): AssetSpec {
        val (floor, sourceOk) = when (p.profile) {
            "semantic8" -> 82 to (p.sourceSha256 == SEMANTIC8_SOURCE)
            "shards1" -> 83 to (p.sourceSha256 in SHARD_SOURCES)
            else -> 0 to false
        }
        require(p.schema == 1 && p.pkg == "com.xs.character.viewer" && sourceOk) { "资产协议不匹配" }
        require(p.minAppVersion.toLong() in floor..appVersion) { "需要更新 APP" }
        val characterOk = if (p.profile == "shards1") p.characterId?.let { CHARACTER.matches(it) } == true else p.characterId == null
        require(p.id in 5..999999 && p.size in 20L..MAX && HEX.matches(p.sha256) && characterOk) { "资产参数不合法" }
        return AssetSpec(p.profile, p.id, p.size, p.sha256, p.characterId, p.sourceSha256)
    }
}
