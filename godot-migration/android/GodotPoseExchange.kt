package com.starling.filament

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** One-use private cache exchange, not a second project store. */
object GodotPoseExchange {
    private val tokenPattern=Regex("[0-9a-f]{32}")
    private val bounds=mapOf("yaw" to (-360.0 to 360.0),"pitch" to (-85.0 to 85.0),
        "zoom" to (0.3 to 2.5),"x" to (-1.5 to 1.5),"y" to (-1.5 to 1.5))
    fun resultFile(context:Context,token:String):File? {
        if(!tokenPattern.matches(token))return null
        return File(File(context.cacheDir,"godot-pose-results"),"$token.json")
    }
    fun newSession(context:Context):String? = runCatching {
        val dir=File(context.cacheDir,"godot-pose-results")
        check(dir.isDirectory || dir.mkdirs())
        val now=System.currentTimeMillis()
        dir.listFiles()?.filter{it.isFile && now-it.lastModified()>86_400_000L}?.forEach{it.delete()}
        val token=UUID.randomUUID().toString().replace("-","")
        check(resultFile(context,token)?.exists()==false)
        token
    }.getOrNull()
    /** Only supported, explicit source indices; validate whole patch before any mutation. */
    internal fun mergeVisibility(target:JSONObject,patch:JSONObject,nodeCount:Int,materialCount:Int):Boolean {
        return try {
            val keys=patch.keys().asSequence().toSet()
            val nodeKeys=setOf("hiddenNodes","soloNode")
            val layerKeys=setOf("hiddenLayers")
            if(keys!=nodeKeys && keys!=layerKeys && keys!=nodeKeys+layerKeys)return false
            fun integer(value:Any?,lo:Int,hi:Int):Int {
                val number=(value as? Number)?.toDouble()?:throw IllegalArgumentException("not numeric")
                require(number.isFinite() && number==kotlin.math.floor(number) && number>=lo && number<=hi)
                return number.toInt()
            }
            fun indices(key:String,limit:Int):org.json.JSONArray {
                require(limit in 0..16384)
                val array=patch.getJSONArray(key)
                require(array.length()<=limit)
                val ids=mutableSetOf<Int>()
                for(i in 0 until array.length())require(ids.add(integer(array.get(i),0,limit-1)))
                return org.json.JSONArray(ids.sorted())
            }
            val nodes=if(keys.containsAll(nodeKeys))indices("hiddenNodes",nodeCount.also{require(it in 1..16384)})else null
            val solo=if(nodes!=null)integer(patch.get("soloNode"),-1,nodeCount-1)else null
            val layers=if(keys.contains("hiddenLayers"))indices("hiddenLayers",materialCount.also{require(it in 1..2048)})else null
            if(nodes!=null)target.put("hiddenNodes",nodes).put("soloNode",solo)
            if(layers!=null)target.put("hiddenLayers",layers)
            true
        }catch(_:Exception){false}
    }
    private val lookBounds=mapOf("exposure" to (0.55 to 1.7),"key" to (0.0 to 2.0),"ambient" to (0.0 to 2.0),
        "rough" to (0.65 to 1.6),"normal" to (0.0 to 1.0),"reflect" to (0.0 to 2.0),"lightProfile" to (0.0 to 5.0))
    private val lookFlags=setOf("flat","cinematic","portraitR4")
    internal fun mergeLook(target:JSONObject,patch:JSONObject):Boolean {
        return try {
            if(patch.length()==0 || patch.length()>lookBounds.size+lookFlags.size)return false
            val checked=JSONObject()
            for(key in patch.keys()){
                val raw=patch.get(key)
                val range=lookBounds[key]
                if(range!=null){
                    val n=(raw as? Number)?.toDouble()?:return false
                    if(!n.isFinite() || n<range.first || n>range.second || (key=="lightProfile" && n!=kotlin.math.floor(n)))return false
                    checked.put(key,n)
                }else if(key in lookFlags && raw is Boolean)checked.put(key,raw)
                else return false
            }
            for(key in checked.keys())target.put(key,checked.get(key))
            true
        }catch(_:Exception){false}
    }
    fun consume(context:Context,token:String,model:String,baseline:String?,current:String?):JSONObject? {
        val path=resultFile(context,token)?:return null
        return try {
            if(baseline==null || baseline!=current || !path.isFile || path.length() !in 1L..131072L)return null
            val result=JSONObject(path.readText(Charsets.UTF_8))
            val fields=result.keys().asSequence().toSet()
            if(!fields.containsAll(setOf("schema","session","model","pose")) || fields.any{it !in setOf("schema","session","model","pose","visibility","look")})return null
            if(result.optInt("schema",-1)!=1 || result.optString("session")!=token || result.optString("model")!=model)return null
            val pose=result.getJSONObject("pose")
            if(pose.keys().asSequence().toSet()!=bounds.keys)return null
            val merged=JSONObject(baseline)
            if(merged.optInt("schema",-1)!=1)return null
            for((key,range) in bounds) {
                val value=(pose.get(key) as? Number)?.toDouble()?:return null
                if(!value.isFinite() || value<range.first || value>range.second)return null
                merged.put(key,value)
            }
            if(result.has("visibility")){
                val file=ModelFiles.find(context,model)?:return null
                ModelFiles.verifyStored(file)
                val doc=java.io.RandomAccessFile(file,"r").use { input ->
                    fun read()=Integer.reverseBytes(input.readInt())
                    require(read()==0x46546c67 && read()==2 && read().toLong()==file.length())
                    val n=read()
                    require(n in 2..4_000_000 && n%4==0 && 20L+n<=file.length() && read()==0x4e4f534a)
                    val bytes=ByteArray(n)
                    input.readFully(bytes)
                    JSONObject(String(bytes,Charsets.UTF_8).trim())
                }
                var materialCount=doc.optJSONArray("materials")?.length()?:0
                val meshes=doc.getJSONArray("meshes")
                var defaultSlot=false
                for(i in 0 until meshes.length()){
                    val primitives=meshes.getJSONObject(i).getJSONArray("primitives")
                    for(j in 0 until primitives.length()){
                        if(!primitives.getJSONObject(j).has("material"))defaultSlot=true
                    }
                }
                if(defaultSlot)materialCount++
                if(!mergeVisibility(merged,result.getJSONObject("visibility"),doc.optJSONArray("nodes")?.length()?:0,materialCount))return null
            }
            if(result.has("look") && !mergeLook(merged,result.getJSONObject("look")))return null
            merged
        }catch(_:Exception){null}
        finally { path.delete(); File(path.absolutePath+".part").delete() }
    }
}
