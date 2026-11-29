package com.starling.filament

import android.content.Context
import android.graphics.BitmapFactory
import org.json.JSONObject
import org.json.JSONArray
import java.io.*
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Exact-layout, opt-in skin candidate split. No vertex, texture or triangle deletion. */
object SkinPartition {
 private fun le(r:RandomAccessFile)=Integer.reverseBytes(r.readInt())
 private fun put(o:DataOutputStream,v:Int)=o.writeInt(Integer.reverseBytes(v))
 private fun copy(r:RandomAccessFile,o:OutputStream,offset:Long,count:Long){
  r.seek(offset);var left=count;val buf=ByteArray(262144)
  while(left>0){val n=minOf(left,buf.size.toLong()).toInt();r.readFully(buf,0,n);o.write(buf,0,n);left-=n}
 }
 fun candidate(p:Int):Boolean{
  val r=(p ushr 16) and 255;val g=(p ushr 8) and 255;val b=p and 255
  return r>=146&&g>=103&&r-g in 12..85&&r-b>=15&&g-b in 1..60
 }
 fun split(c:Context,source:File):File{
  ModelFiles.verifyStored(source)
  require(c.cacheDir.usableSpace>source.length()*3+50_000_000)
  val work=java.nio.file.Files.createTempDirectory(c.cacheDir.toPath(),"r6-skin-").toFile()
  try{
   val target=File(work,"partition.glb")
   RandomAccessFile(source,"r").use{r->
    require(le(r)==0x46546c67&&le(r)==2&&le(r).toLong()==source.length())
    val size=le(r);require(size in 2..4_000_000&&size%4==0&&le(r)==0x4e4f534a)
    val json=ByteArray(size);r.readFully(json);val doc=JSONObject(String(json,Charsets.UTF_8).trim())
    val bin=le(r).toLong();require(le(r)==0x004e4942);val start=r.filePointer
    require(start+bin==source.length()&&!doc.has("skins")&&!doc.has("animations")&&!doc.has("extensionsRequired"))
    val views=doc.getJSONArray("bufferViews");val access=doc.getJSONArray("accessors");val mats=doc.getJSONArray("materials")
    val mesh=doc.getJSONArray("meshes");require(mesh.length()==1&&views.length()==7&&access.length()==4&&mats.length()==1)
    val prims=mesh.getJSONObject(0).getJSONArray("primitives");require(prims.length()==1)
    val pr=prims.getJSONObject(0);val attr=pr.getJSONObject("attributes")
    require(pr.getInt("indices")==3&&pr.optInt("mode",4)==4&&attr.getInt("POSITION")==0&&attr.getInt("NORMAL")==1&&attr.getInt("TEXCOORD_0")==2)
    val uvAcc=access.getJSONObject(2);val ixAcc=access.getJSONObject(3)
    val uvView=views.getJSONObject(5);val ixView=views.getJSONObject(6)
    val vc=uvAcc.getInt("count");val ic=ixAcc.getInt("count")
    val uvOff=uvView.getLong("byteOffset");val ixOff=ixView.getLong("byteOffset")
    require(vc in 3..3_000_000&&ic in 3..15_000_000&&ic%3==0&&uvAcc.getInt("bufferView")==5&&ixAcc.getInt("bufferView")==6&&uvAcc.optInt("byteOffset")==0&&ixAcc.optInt("byteOffset")==0&&uvAcc.getInt("componentType")==5126&&ixAcc.getInt("componentType")==5125)
    require(!uvView.has("byteStride")&&uvView.getLong("byteLength")==vc*8L&&ixView.getLong("byteLength")==ic*4L&&ixOff+ic*4L==bin)
    val material=mats.getJSONObject(0);val pbr=material.getJSONObject("pbrMetallicRoughness")
    val tex=doc.getJSONArray("textures").getJSONObject(pbr.getJSONObject("baseColorTexture").getInt("index"))
    val image=doc.getJSONArray("images").getJSONObject(tex.getInt("source"));val iv=views.getJSONObject(image.getInt("bufferView"))
    val len=iv.getInt("byteLength");require(len in 1..32_000_000)
    val encoded=ByteArray(len);r.seek(start+iv.getLong("byteOffset"));r.readFully(encoded)
    val bmp=BitmapFactory.decodeByteArray(encoded,0,len)?:error("皮肤遮罩图集无法读取")
    val w=bmp.width;val h=bmp.height
    val mask=try{
     require(w in 1..4096&&h in 1..4096);val out=BooleanArray(w*h);val row=IntArray(w)
     for(y in 0 until h){bmp.getPixels(row,0,w,0,y,w,1);for(x in 0 until w)out[y*w+x]=candidate(row[x])}
     out
    }finally{bmp.recycle()}
    val bytes=ByteArray(vc*8);r.seek(start+uvOff);r.readFully(bytes)
    val uv=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
    fun at(u:Float,v:Float):Boolean{
     require(u.isFinite()&&v.isFinite()&&u in 0f..1f&&v in 0f..1f)
     return mask[(v*h).toInt().coerceAtMost(h-1)*w+(u*w).toInt().coerceAtMost(w-1)]
    }
    val yes=BooleanArray(vc){i->at(uv.get(i*2),uv.get(i*2+1))}
    val parts=arrayOf(File(work,"other.idx"),File(work,"skin.idx"))
    val counts=IntArray(2);val mins=IntArray(2){Int.MAX_VALUE};val maxs=IntArray(2)
    FileInputStream(source).use{input->
     input.channel.position(start+ixOff)
     DataInputStream(BufferedInputStream(input,262144)).use{indices->
      DataOutputStream(BufferedOutputStream(parts[0].outputStream(),262144)).use{other->
       DataOutputStream(BufferedOutputStream(parts[1].outputStream(),262144)).use{skin->
        repeat(ic/3){
         val a=Integer.reverseBytes(indices.readInt());val b=Integer.reverseBytes(indices.readInt());val z=Integer.reverseBytes(indices.readInt())
         require(a in 0 until vc&&b in 0 until vc&&z in 0 until vc)
         val k=if(yes[a]&&yes[b]&&yes[z]&&at((uv.get(2*a)+uv.get(2*b)+uv.get(2*z))/3f,(uv.get(2*a+1)+uv.get(2*b+1)+uv.get(2*z+1))/3f))1 else 0
         val o=if(k==1)skin else other
         put(o,a);put(o,b);put(o,z);counts[k]+=3;mins[k]=minOf(mins[k],a,b,z);maxs[k]=maxOf(maxs[k],a,b,z)
        }
       }
      }
     }
    }
    require(counts.sum()==ic&&counts.all{it>0})
    val skinMat=JSONObject(material.toString()).put("name","R6_Skin_candidate");material.put("name","R6_Original_PBR");mats.put(skinMat)
    val newPrims=JSONArray();var offset=ixOff
    for(k in 0..1){
     val v=JSONObject().put("buffer",0).put("byteOffset",offset).put("byteLength",counts[k]*4L).put("target",34963)
     val a=JSONObject().put("bufferView",6+k).put("byteOffset",0).put("componentType",5125).put("count",counts[k]).put("type","SCALAR").put("min",JSONArray().put(mins[k])).put("max",JSONArray().put(maxs[k]))
     if(k==0){views.put(6,v);access.put(3,a)}else{views.put(v);access.put(a)}
     newPrims.put(JSONObject(pr.toString()).put("material",k).put("indices",3+k));offset+=counts[k]*4L
    }
    require(offset==bin);mesh.getJSONObject(0).put("primitives",newPrims)
    doc.remove("extensionsUsed")
    val j=doc.toString().toByteArray(Charsets.UTF_8);val jp=(j.size+3)/4*4;val total=28L+jp+bin
    require(total<=150_000_000L)
    DataOutputStream(BufferedOutputStream(target.outputStream())).use{o->
     put(o,0x46546c67);put(o,2);put(o,total.toInt());put(o,jp);put(o,0x4e4f534a)
     o.write(j);repeat(jp-j.size){o.writeByte(32)};put(o,bin.toInt());put(o,0x004e4942)
     copy(r,o,start,ixOff);for(part in parts)part.inputStream().use{it.copyTo(o,262144)}
    }
    require(target.length()==total)
   }
   ModelFiles.verify(target)
   return target.inputStream().use{ModelFiles.install(c,it)}
  }finally{work.deleteRecursively()}
 }
}
