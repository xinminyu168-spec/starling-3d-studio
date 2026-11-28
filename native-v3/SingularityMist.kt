package com.starling.filament

import android.content.Context
import android.opengl.Matrix
import com.google.android.filament.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.*

/** Low opacity, depth-tested artistic proxy, not a volumetric ray marcher. */
internal class SingularityMist(private val engine:Engine,private val scene:Scene) {
 private data class Proxy(val entity:Int,val mi:MaterialInstance,val local:FloatArray)
 private val proxies=mutableListOf<Proxy>()
 private var material:Material?=null
 private var vb:VertexBuffer?=null
 private var ib:IndexBuffer?=null
 private val rootMatrix=FloatArray(16)
 private val world=FloatArray(16)
 private val inverse=FloatArray(16)
 private val cameraPosition=FloatArray(3)
 private val eye=FloatArray(4)
 private val localEye=FloatArray(4)
 private var enabled=false
 fun build(context:Context){
  val bytes=context.resources.openRawResource(R.raw.singularity_mist).use{it.readBytes()}
  val data=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).apply{put(bytes);flip()}
  val mat=Material.Builder().payload(data,bytes.size).build(engine);material=mat
  val rings=16;val slices=24;val count=(rings+1)*(slices+1)
  val positions=ByteBuffer.allocateDirect(count*12).order(ByteOrder.nativeOrder())
  for(i in 0..rings){
   val t=PI*i/rings
   for(j in 0..slices){
    val a=2*PI*j/slices
    positions.putFloat((sin(t)*cos(a)).toFloat());positions.putFloat(cos(t).toFloat());positions.putFloat((sin(t)*sin(a)).toFloat())
   }
  }
  positions.flip()
  val v=VertexBuffer.Builder().vertexCount(count).bufferCount(1)
   .attribute(VertexBuffer.VertexAttribute.POSITION,0,VertexBuffer.AttributeType.FLOAT3,0,12).build(engine);vb=v
  v.setBufferAt(engine,0,positions)
  val indices=ByteBuffer.allocateDirect(rings*slices*6*2).order(ByteOrder.nativeOrder())
  for(i in 0 until rings)for(j in 0 until slices){
   val a=i*(slices+1)+j;val b=a+slices+1
   for(k in intArrayOf(a,a+1,b,a+1,b+1,b))indices.putShort(k.toShort())
  }
  indices.flip()
  val index=IndexBuffer.Builder().indexCount(rings*slices*6).bufferType(IndexBuffer.Builder.IndexType.USHORT).build(engine);ib=index
  index.setBuffer(engine,indices)
  // Original GLB coordinates (Y up): platform centered near (0,-6,+27), rings at r=17–28.
  // center xyz, radii xyz, yaw, opacity, tint RGB.
  val specs=arrayOf(
   floatArrayOf(-10f,-4.4f,26f,4.8f,1.6f,8f,-12f,.095f,.10f,.22f,.43f),
   floatArrayOf(10f,-4.0f,30f,4.2f,1.9f,7f,14f,.085f,.18f,.28f,.52f),
   floatArrayOf(-18f,5.5f,-10f,5.5f,3f,6f,-25f,.075f,.15f,.18f,.40f),
   floatArrayOf(18f,8f,-13f,4.8f,3f,6f,30f,.072f,.21f,.13f,.36f),
   floatArrayOf(9f,4f,-25f,3.5f,2.4f,10f,-25f,.06f,.36f,.22f,.14f)
  )
  for(spec in specs){
   val mi=mat.createInstance()
   val local=FloatArray(16)
   Matrix.setIdentityM(local,0);Matrix.translateM(local,0,spec[0],spec[1],spec[2])
   Matrix.rotateM(local,0,spec[6],0f,1f,0f);Matrix.scaleM(local,0,spec[3],spec[4],spec[5])
   val e=EntityManager.get().create();proxies.add(Proxy(e,mi,local))
   mi.setParameter("opacity",spec[7]);mi.setParameter("tint",spec[8],spec[9],spec[10]);mi.setParameter("eyeLocal",0f,0f,10f);mi.setParameter("time",0f)
   engine.transformManager.create(e)
   RenderableManager.Builder(1).boundingBox(Box(0f,0f,0f,1f,1f,1f))
    .geometry(0,RenderableManager.PrimitiveType.TRIANGLES,v,index).material(0,mi)
    .castShadows(false).receiveShadows(false).fog(false).build(engine,e)
  }
 }
 fun update(root:Int,camera:Camera,time:Float,high:Boolean){
  val tm=engine.transformManager;val ti=tm.getInstance(root);if(ti==0)return
  if(enabled!=high){for(p in proxies){if(high)scene.addEntity(p.entity)else scene.remove(p.entity)};enabled=high}
  if(!high)return
  tm.getTransform(ti,rootMatrix);camera.getPosition(cameraPosition)
  eye[0]=cameraPosition[0];eye[1]=cameraPosition[1];eye[2]=cameraPosition[2];eye[3]=1f
  for(p in proxies){
   Matrix.multiplyMM(world,0,rootMatrix,0,p.local,0)
   tm.setTransform(tm.getInstance(p.entity),world)
   if(!Matrix.invertM(inverse,0,world,0))continue
   Matrix.multiplyMV(localEye,0,inverse,0,eye,0)
   p.mi.setParameter("eyeLocal",localEye[0],localEye[1],localEye[2]);p.mi.setParameter("time",time)
  }
 }
 fun destroy(){
  for(p in proxies){
   if(enabled)scene.remove(p.entity)
   engine.destroyEntity(p.entity);EntityManager.get().destroy(p.entity);engine.destroyMaterialInstance(p.mi)
  }
  proxies.clear();enabled=false
  material?.let{engine.destroyMaterial(it)};material=null
  vb?.let{engine.destroyVertexBuffer(it)};vb=null
  ib?.let{engine.destroyIndexBuffer(it)};ib=null
 }
}
