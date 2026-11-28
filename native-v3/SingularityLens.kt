package com.starling.filament

import android.content.Context
import com.google.android.filament.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.atan2
import kotlin.math.sqrt

/**
 * Artistic sky-ray deflection only. Fullscreen far-depth primitive leaves model depth and UI alone.
 * The supplied cubemap is borrowed from the scene skybox, never destroyed here.
 */
internal class SingularityLens(private val engine:Engine,private val scene:Scene) {
 private var material:Material?=null
 private var instance:MaterialInstance?=null
 private var vb:VertexBuffer?=null
 private var ib:IndexBuffer?=null
 private var entity=0
 private var added=false
 private val rootTransform=FloatArray(16)
 private val cameraPosition=FloatArray(3)
 fun build(context:Context,texture:Texture){
  val bytes=context.resources.openRawResource(R.raw.singularity_lens).use{it.readBytes()}
  val b=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).apply{put(bytes);flip()}
  val m=Material.Builder().payload(b,bytes.size).build(engine);material=m
  val mi=m.createInstance();instance=mi
  mi.setParameter("skybox",texture,TextureSampler(TextureSampler.MagFilter.LINEAR,TextureSampler.WrapMode.CLAMP_TO_EDGE))
  mi.setParameter("axis",0f,0f,-1f)
  mi.setParameter("coreAngle",.08f)
  mi.setParameter("strength",.035f)
  mi.setParameter("brightness",5500f)
  val vertices=VertexBuffer.Builder().vertexCount(3).bufferCount(1)
   .attribute(VertexBuffer.VertexAttribute.POSITION,0,VertexBuffer.AttributeType.FLOAT3,0,12).build(engine)
  vb=vertices
  val pos=ByteBuffer.allocateDirect(36).order(ByteOrder.nativeOrder())
  for(v in floatArrayOf(-1f,-1f,1f,3f,-1f,1f,-1f,3f,1f))pos.putFloat(v)
  pos.flip();vertices.setBufferAt(engine,0,pos)
  val indices=IndexBuffer.Builder().indexCount(3).bufferType(IndexBuffer.Builder.IndexType.USHORT).build(engine)
  ib=indices
  val ix=ByteBuffer.allocateDirect(6).order(ByteOrder.nativeOrder())
  ix.putShort(0);ix.putShort(1);ix.putShort(2);ix.flip();indices.setBuffer(engine,ix)
  entity=EntityManager.get().create()
  engine.transformManager.create(entity)
  RenderableManager.Builder(1).boundingBox(Box(0f,0f,0f,1f,1f,1f))
   .geometry(0,RenderableManager.PrimitiveType.TRIANGLES,vertices,indices)
   .material(0,mi).priority(7).culling(false).fog(false)
   .castShadows(false).receiveShadows(false).build(engine,entity)
 }
 fun update(root:Int,camera:Camera,brightness:Float){
  val tm=engine.transformManager;val ti=tm.getInstance(root);if(ti==0)return
  tm.getTransform(ti,rootTransform)
  camera.getPosition(cameraPosition)
  val x=rootTransform[12]-cameraPosition[0]
  val y=rootTransform[13]-cameraPosition[1]
  val z=rootTransform[14]-cameraPosition[2]
  val dist=sqrt(x*x+y*y+z*z).coerceAtLeast(.001f)
  val scale=sqrt(rootTransform[0]*rootTransform[0]+rootTransform[1]*rootTransform[1]+rootTransform[2]*rootTransform[2])
  val radius=(4f*scale).coerceAtLeast(.0001f)
  instance?.setParameter("axis",x/dist,y/dist,z/dist)
  instance?.setParameter("coreAngle",atan2(radius,dist).coerceIn(.0001f,1.1f))
  instance?.setParameter("brightness",brightness.coerceIn(0f,50000f))
 }
 fun show(visible:Boolean){
  if(entity==0||added==visible)return
  if(visible)scene.addEntity(entity)else scene.remove(entity)
  added=visible
 }
 fun destroy(){
  show(false)
  if(entity!=0){engine.destroyEntity(entity);EntityManager.get().destroy(entity);entity=0}
  instance?.let{engine.destroyMaterialInstance(it)};instance=null
  material?.let{engine.destroyMaterial(it)};material=null
  vb?.let{engine.destroyVertexBuffer(it)};vb=null
  ib?.let{engine.destroyIndexBuffer(it)};ib=null
 }
}
