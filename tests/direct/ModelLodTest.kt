package com.starling.filament

import android.graphics.Bitmap
import android.graphics.Color
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(AndroidJUnit4::class)
class ModelLodTest {
 private val c=InstrumentationRegistry.getInstrumentation().targetContext
 private fun unpack(raw:ByteArray):Pair<JSONObject,ByteArray>{
  val b=ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN)
  require(b.int==0x46546c67&&b.int==2&&b.int==raw.size)
  val n=b.int;require(b.int==0x4e4f534a);val j=ByteArray(n);b.get(j)
  val m=b.int;require(b.int==0x004e4942);val bin=ByteArray(m);b.get(bin)
  return JSONObject(String(j,Charsets.UTF_8).trim()) to bin
 }
 internal fun fixture(splitSkin:Boolean=false):ByteArray{
  val grid=40;val vc=(grid+1)*(grid+1);val ic=grid*grid*6
  val bytes=ByteArrayOutputStream();val views=JSONArray()
  fun append(data:ByteArray,target:Int=0){
   while(bytes.size()%4!=0)bytes.write(0)
   val v=JSONObject().put("buffer",0).put("byteOffset",bytes.size()).put("byteLength",data.size)
   if(target!=0)v.put("target",target)
   views.put(v);bytes.write(data)
  }
  for(k in 0..2){
   val bm=Bitmap.createBitmap(8,8,Bitmap.Config.ARGB_8888)
   bm.eraseColor(if(k==0)Color.rgb(125,80,70)else if(k==1)Color.rgb(255,128,0)else Color.rgb(128,128,255))
   if(splitSkin&&k==0)for(y in 0..7)for(x in 0..3)bm.setPixel(x,y,Color.rgb(195,155,139))
   val image=ByteArrayOutputStream();assertTrue(bm.compress(if(k==2)Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG,95,image));bm.recycle()
   append(image.toByteArray())
  }
  val p=ByteBuffer.allocate(vc*12).order(ByteOrder.LITTLE_ENDIAN)
  val n=ByteBuffer.allocate(vc*12).order(ByteOrder.LITTLE_ENDIAN)
  val uv=ByteBuffer.allocate(vc*8).order(ByteOrder.LITTLE_ENDIAN)
  for(y in 0..grid)for(x in 0..grid){
   p.putFloat(x.toFloat()/grid).putFloat(y.toFloat()/grid).putFloat(0f)
   n.putFloat(0f).putFloat(0f).putFloat(1f)
   uv.putFloat(x.toFloat()/grid).putFloat(y.toFloat()/grid)
  }
  val ix=ByteBuffer.allocate(ic*4).order(ByteOrder.LITTLE_ENDIAN)
  for(y in 0 until grid)for(x in 0 until grid){
   val a=y*(grid+1)+x;val b=a+grid+1;ix.putInt(a).putInt(a+1).putInt(b);ix.putInt(a+1).putInt(b+1).putInt(b)
  }
  append(p.array(),34962);append(n.array(),34962);append(uv.array(),34962);append(ix.array(),34963)
  val access=JSONArray()
  for(i in 0..3)access.put(JSONObject().put("bufferView",i+3).put("componentType",if(i==3)5125 else 5126).put("count",if(i==3)ic else vc).put("type",arrayOf("VEC3","VEC3","VEC2","SCALAR")[i]))
  access.getJSONObject(0).put("min",JSONArray("[0,0,0]")).put("max",JSONArray("[1,1,0]"))
  val doc=JSONObject("""{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0,"NORMAL":1,"TEXCOORD_0":2},"indices":3,"material":0}]}],"materials":[{"pbrMetallicRoughness":{"baseColorTexture":{"index":0},"metallicRoughnessTexture":{"index":1}},"normalTexture":{"index":2}}],"images":[{"bufferView":0,"mimeType":"image/jpeg"},{"bufferView":1,"mimeType":"image/jpeg"},{"bufferView":2,"mimeType":"image/png"}],"textures":[{"source":0},{"source":1},{"source":2}]}""")
  doc.put("bufferViews",views).put("accessors",access).put("buffers",JSONArray().put(JSONObject().put("byteLength",bytes.size())))
  val json=doc.toString().toByteArray(Charsets.UTF_8);val jp=(json.size+3)/4*4
  val b=ByteBuffer.allocate(28+jp+bytes.size()).order(ByteOrder.LITTLE_ENDIAN)
  b.putInt(0x46546c67).putInt(2).putInt(b.capacity()).putInt(jp).putInt(0x4e4f534a).put(json)
  repeat(jp-json.size){b.put(32.toByte())};b.putInt(bytes.size()).putInt(0x004e4942).put(bytes.toByteArray())
  return b.array()
 }
 @Test fun regionalRoughnessPreservesOtherChannelsAndUsesBoundedWeights(){
  val mask=DoubleArray(4)
  val skin=Color.rgb(195,155,139);val cloth=Color.rgb(65,33,70);val dark=Color.rgb(18,19,20)
  RegionalArt.weights(skin,mask);assertTrue(mask[0]>.9)
  RegionalArt.weights(cloth,mask);assertTrue(mask[1]>.9)
  RegionalArt.weights(dark,mask);assertTrue(mask[3]>.9)
  val mr=Color.rgb(255,190,0)
  val a=RegionalArt.roughness(mr,skin,mask)
  val b=RegionalArt.roughness(mr,cloth,mask)
  val d=RegionalArt.roughness(mr,dark,mask)
  for(p in listOf(a,b,d)){assertEquals(255,Color.red(p));assertEquals(0,Color.blue(p));assertTrue(Color.green(p) in 160..200)}
  assertTrue(Color.green(a)<190);assertTrue(Color.green(b)>190);assertTrue(Color.green(d)<190)
  val metallic=Color.rgb(255,190,255)
  assertEquals(metallic,RegionalArt.roughness(metallic,skin,mask))
  val (doc,bin)=unpack(fixture())
  fun image(i:Int):ByteArray{val v=doc.getJSONArray("bufferViews").getJSONObject(i);val start=v.optInt("byteOffset",0);return bin.copyOfRange(start,start+v.getInt("byteLength"))}
  val pair=RegionalArt.tune(image(0),image(1),93)
  for(bytes in listOf(pair.first,pair.second)){
   val bitmap=android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.size)!!
   assertEquals(8,bitmap.width);assertEquals(8,bitmap.height);bitmap.recycle()
  }
 }
 @Test fun r6SeparatesSkinWithoutLosingAnyTriangles(){
  val raw=fixture(true);val original=ModelFiles.install(c,raw.inputStream());val derived=SkinPartition.split(c,original)
  assertArrayEquals(raw,original.readBytes())
  val (oldDoc,oldBin)=unpack(raw);val (doc,bin)=unpack(derived.readBytes())
  val prims=doc.getJSONArray("meshes").getJSONObject(0).getJSONArray("primitives")
  assertEquals(2,prims.length());assertEquals("R6_Skin_candidate",doc.getJSONArray("materials").getJSONObject(1).getString("name"))
  fun view(j:JSONObject,b:ByteArray,i:Int):ByteArray{val v=j.getJSONArray("bufferViews").getJSONObject(i);val o=v.optInt("byteOffset",0);return b.copyOfRange(o,o+v.getInt("byteLength"))}
  for(i in 0..5)assertArrayEquals(view(oldDoc,oldBin,i),view(doc,bin,i))
  fun triangles(bytes:ByteArray):List<String>{
   val p=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);val out=mutableListOf<String>()
   while(p.remaining()>0)out.add(p.int.toString()+","+p.int+","+p.int)
   return out.sorted()
  }
  assertEquals(triangles(view(oldDoc,oldBin,6)),triangles(view(doc,bin,6)+view(doc,bin,7)))
 }
 @Test fun r5RebuildsRoughnessAndPreservesGeometry(){
  val mask=DoubleArray(4)
  val skin=Color.rgb(195,155,139);val cloth=Color.rgb(65,33,70)
  val mr=Color.rgb(255,245,0)
  val a=RegionalArt.strongRoughness(mr,skin,mask);val b=RegionalArt.strongRoughness(mr,cloth,mask)
  assertTrue(Color.green(a)<140);assertTrue(Color.green(b) in 160..200)
  assertEquals(255,Color.red(a));assertEquals(0,Color.blue(a))
  val metal=Color.rgb(255,245,255);assertEquals(metal,RegionalArt.strongRoughness(metal,skin,mask))
  val raw=fixture();val file=ModelFiles.install(c,raw.inputStream())
  val hash=file.name.removeSuffix(".glb")
  val derived=ModelArtUpdates.apply(c,file,ModelArtUpdates.Update("TEST-R5",hash,"test",.18,.025,false,true,true))
  assertArrayEquals(raw,file.readBytes());ModelFiles.verifyStored(derived)
  val (oldDoc,oldBin)=unpack(raw);val (doc,bin)=unpack(derived.readBytes())
  assertEquals("image/png",doc.getJSONArray("images").getJSONObject(1).getString("mimeType"))
  fun view(j:JSONObject,b:ByteArray,i:Int):ByteArray{val v=j.getJSONArray("bufferViews").getJSONObject(i);val o=v.optInt("byteOffset",0);return b.copyOfRange(o,o+v.getInt("byteLength"))}
  for(i in 2..6)assertArrayEquals(view(oldDoc,oldBin,i),view(doc,bin,i))
 }
 @Test fun lodPreservesTextureBytesAndSource(){
  val src=File.createTempFile("lod-test-",".glb",c.cacheDir)
  val dst=File(c.cacheDir,src.nameWithoutExtension+"-reduced.glb")
  try{
   val original=fixture();src.writeBytes(original);val stats=ModelLod.reduce(c,src,dst)
   assertArrayEquals(original,src.readBytes())
   assertTrue(stats.getInt("indices")<stats.getInt("originalIndices"))
   assertTrue(stats.getDouble("error")<=.002501)
   assertTrue(dst.length()<src.length())
   val (a,ab)=unpack(original);val (b,bb)=unpack(dst.readBytes())
   fun view(doc:JSONObject,bin:ByteArray,i:Int):ByteArray{
    val v=doc.getJSONArray("bufferViews").getJSONObject(i);val off=v.getInt("byteOffset")
    return bin.copyOfRange(off,off+v.getInt("byteLength"))
   }
   for(i in 0..2)assertArrayEquals(view(a,ab,i),view(b,bb,i))
   assertEquals(a.getJSONArray("materials").toString(),b.getJSONArray("materials").toString())
   val indices=ByteBuffer.wrap(view(b,bb,6)).order(ByteOrder.LITTLE_ENDIAN)
   while(indices.hasRemaining())assertTrue(indices.int in 0 until stats.getInt("vertices"))
   ModelFiles.verify(dst)
  }finally{src.delete();dst.delete()}
 }
}
