package com.starling.filament

import android.content.Context
import org.json.JSONObject
import org.json.JSONArray
import java.io.*

/** Local LOD for the validated single-mesh static atlas layout, never an arbitrary imported GLB. */
object ModelLod {
 private val loaded by lazy { System.loadLibrary("starling_lod"); true }
 private external fun simplify(input:String,folder:String,pOff:Long,nOff:Long,uvOff:Long,iOff:Long,vc:Int,ic:Int,ratio:Double,maxError:Double):String
 private fun readLE(r:RandomAccessFile)=Integer.reverseBytes(r.readInt())
 private fun writeLE(w:DataOutputStream,n:Int)=w.writeInt(Integer.reverseBytes(n))
 private fun align(n:Long)=(n+3L) and -4L
 private fun copy(r:RandomAccessFile,out:OutputStream,off:Long,len:Long){
  r.seek(off);var remaining=len;val b=ByteArray(262144)
  while(remaining>0){val n=minOf(remaining,b.size.toLong()).toInt();r.readFully(b,0,n);out.write(b,0,n);remaining-=n}
 }
 @Synchronized fun reduce(c:Context,source:File,destination:File,ratio:Double=.4,maxError:Double=.0025):JSONObject{
  require(!destination.exists()&&c.cacheDir.usableSpace>300_000_000L)
  require(loaded)
  ModelFiles.verify(source)
  val work=java.nio.file.Files.createTempDirectory(c.cacheDir.toPath(),"lod-").toFile()
  try{
   RandomAccessFile(source,"r").use{r->
    require(readLE(r)==0x46546c67&&readLE(r)==2&&readLE(r).toLong()==source.length())
    val n=readLE(r);require(n in 2..4_000_000&&n%4==0&&readLE(r)==0x4e4f534a)
    val json=ByteArray(n);r.readFully(json);val doc=JSONObject(String(json,Charsets.UTF_8).trim())
    val binLen=readLE(r).toLong();require(readLE(r)==0x004e4942);val start=r.filePointer
    require(start+binLen==source.length()&&!doc.has("skins")&&!doc.has("animations")&&!doc.has("extensionsRequired"))
    val meshes=doc.getJSONArray("meshes");val views=doc.getJSONArray("bufferViews");val access=doc.getJSONArray("accessors")
    require(meshes.length()==1&&views.length()==7&&access.length()==4&&doc.getJSONArray("images").length()==3)
    val prims=meshes.getJSONObject(0).getJSONArray("primitives");require(prims.length()==1)
    val prim=prims.getJSONObject(0);require(prim.optInt("mode",4)==4&&prim.getInt("indices")==3&&!prim.has("targets")&&!prim.has("extensions"))
    val attrs=prim.getJSONObject("attributes");require(attrs.length()==3&&attrs.getInt("POSITION")==0&&attrs.getInt("NORMAL")==1&&attrs.getInt("TEXCOORD_0")==2)
    val vc=access.getJSONObject(0).getInt("count");val ic=access.getJSONObject(3).getInt("count")
    val stride=intArrayOf(12,12,8,4);val names=arrayOf("position.bin","normal.bin","uv.bin","index.bin")
    val offsets=LongArray(4)
    for(i in 0..3){
     val a=access.getJSONObject(i);val v=views.getJSONObject(i+3);val count=if(i==3)ic else vc
     require(a.getInt("bufferView")==i+3&&a.optInt("byteOffset",0)==0&&!a.has("sparse")&&a.getInt("count")==count)
     require(a.getInt("componentType")==if(i==3)5125 else 5126)
     require(a.getString("type")==arrayOf("VEC3","VEC3","VEC2","SCALAR")[i])
     require(!v.has("byteStride")&&v.getLong("byteLength")==count.toLong()*stride[i])
     offsets[i]=start+v.optLong("byteOffset",0)
    }
    val stats=JSONObject(simplify(source.absolutePath,work.absolutePath,offsets[0],offsets[1],offsets[2],offsets[3],vc,ic,ratio,maxError))
    val vertices=stats.getInt("vertices");val indices=stats.getInt("indices");require(vertices in 3..vc&&indices in 3..ic&&indices%3==0&&indices.toDouble()/ic<=.85)
    val oldImageOffsets=LongArray(3);val imageLengths=LongArray(3);var cursor=0L
    for(i in 0..2){
     val v=views.getJSONObject(i);val img=doc.getJSONArray("images").getJSONObject(i);require(img.getInt("bufferView")==i)
     oldImageOffsets[i]=v.optLong("byteOffset",0);imageLengths[i]=v.getLong("byteLength")
     v.put("byteOffset",cursor);cursor+=align(imageLengths[i])
    }
    val prefixes=arrayOf("p","n","uv")
    for(i in 0..3){
     val f=File(work,names[i]);val count=if(i==3)indices else vertices;require(f.length()==count.toLong()*stride[i])
     views.getJSONObject(i+3).put("byteOffset",cursor).put("byteLength",f.length());cursor+=align(f.length())
     val a=access.getJSONObject(i);a.put("count",count)
     if(i<3){a.put("min",stats.getJSONArray(prefixes[i]+"Min"));a.put("max",stats.getJSONArray(prefixes[i]+"Max"))}
     else{a.put("min",JSONArray().put(0));a.put("max",JSONArray().put(vertices-1))}
    }
    doc.remove("extensionsUsed") // original declares only unused extensions; no extension payload accepted here
    doc.getJSONArray("buffers").getJSONObject(0).put("byteLength",cursor)
    val j=doc.toString().toByteArray(Charsets.UTF_8);val jp=align(j.size.toLong()).toInt();val total=28L+jp+cursor
    require(total<source.length()&&total<=150_000_000L)
    DataOutputStream(BufferedOutputStream(destination.outputStream())).use{out->
     writeLE(out,0x46546c67);writeLE(out,2);writeLE(out,total.toInt());writeLE(out,jp);writeLE(out,0x4e4f534a)
     out.write(j);repeat(jp-j.size){out.writeByte(32)};writeLE(out,cursor.toInt());writeLE(out,0x004e4942)
     for(i in 0..2){copy(r,out,start+oldImageOffsets[i],imageLengths[i]);repeat((align(imageLengths[i])-imageLengths[i]).toInt()){out.writeByte(0)}}
     for(name in names)File(work,name).inputStream().use{it.copyTo(out,262144)}
    }
    require(destination.length()==total);ModelFiles.verify(destination)
    return stats.put("originalIndices",ic).put("originalVertices",vc).put("bytes",total)
   }
  }catch(e:Throwable){destination.delete();throw e}
  finally{work.deleteRecursively()}
 }
}
