package com.starling.filament

import java.io.File
import java.io.RandomAccessFile
import org.json.JSONObject

/** Conservative automatic-routing policy. Manual preview remains available.
 * No claim of photometric or full glTF feature parity. */
object GodotCompatibility {
    internal fun rejection(doc:JSONObject):String? {
        for(field in listOf("extensionsUsed","extensionsRequired","animations","skins","cameras")){
            if((doc.optJSONArray(field)?.length()?:0)>0)return "素材使用尚未完成兼容验证的功能："+field
        }
        val meshes=doc.optJSONArray("meshes")?:return "素材没有几何数据"
        if(meshes.length()==0)return "素材没有几何数据"
        for(i in 0 until meshes.length()){
            val mesh=meshes.getJSONObject(i)
            if(mesh.has("extensions") || mesh.has("weights"))return "素材使用未验证的网格功能"
            val primitives=mesh.getJSONArray("primitives")
            for(j in 0 until primitives.length()){
                val primitive=primitives.getJSONObject(j)
                if(primitive.has("extensions")||primitive.has("targets")||primitive.optInt("mode",4)!=4)
                    return "素材使用未验证的图元功能"
            }
        }
        val materials=doc.optJSONArray("materials")
        if(materials!=null)for(i in 0 until materials.length()){
            if(materials.getJSONObject(i).has("extensions"))return "素材使用未验证的扩展材质"
        }
        return null
    }
    fun rejection(file:File):String? = try {
        val doc=RandomAccessFile(file,"r").use{input->
            fun read()=Integer.reverseBytes(input.readInt())
            require(read()==0x46546c67 && read()==2 && read().toLong()==file.length())
            val n=read()
            require(n in 2..4_000_000 && n%4==0 && 20L+n<=file.length() && read()==0x4e4f534a)
            val bytes=ByteArray(n);input.readFully(bytes)
            JSONObject(String(bytes,Charsets.UTF_8).trim())
        }
        rejection(doc)
    }catch(_:Exception){"无法验证 Godot 兼容性"}
}
