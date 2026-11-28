package com.starling.filament

import android.content.Context
import com.google.android.filament.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Random

// Static seeded geometry, GPU motion. Three renderables, no per-particle CPU transform or allocation.
internal class SingularityParticles(private val engine:Engine, private val scene:Scene) {
 private val entities=mutableListOf<Int>()
 private val vertices=mutableListOf<VertexBuffer>()
 private val indices=mutableListOf<IndexBuffer>()
 private val instances=mutableListOf<MaterialInstance>()
 private var material:Material?=null
 private val transform=FloatArray(16)
 private val counts=intArrayOf(300,1200,800)
 private val offsets=floatArrayOf(1f,0f,0f,-1f,0f,0f,0f,1f,0f,0f,-1f,0f,0f,0f,1f,0f,0f,-1f)
 private val faces=intArrayOf(0,2,4,2,1,4,1,3,4,3,0,4,2,0,5,1,2,5,3,1,5,0,3,5)
 fun build(context:Context,root:Int) {
  val bytes=context.resources.openRawResource(R.raw.singularity_particles).use{it.readBytes()}
  val payload=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).apply{put(bytes);flip()}
  val mat=Material.Builder().payload(payload,bytes.size).build(engine);material=mat
  val rng=Random(71L)
  for(tier in counts.indices){
   val count=counts[tier];val n=count*6
   val data=ByteBuffer.allocateDirect(n*28).order(ByteOrder.nativeOrder())
   val ix=ByteBuffer.allocateDirect(count*24*4).order(ByteOrder.nativeOrder())
   repeat(count){ i->
    val angle=rng.nextFloat();val radial=rng.nextFloat();val phase=rng.nextFloat();val life=rng.nextFloat()
    val size=when(tier){0->.16f+radial*.20f;1->.045f+radial*.065f;else->.075f+radial*.085f}
    repeat(6){v->
     data.putFloat(offsets[v*3]*size);data.putFloat(offsets[v*3+1]*size);data.putFloat(offsets[v*3+2]*size)
     data.putFloat(angle);data.putFloat(radial);data.putFloat(phase);data.putFloat(life)
    }
    for(f in faces)ix.putInt(i*6+f)
   }
   data.flip();ix.flip()
   val vb=VertexBuffer.Builder().vertexCount(n).bufferCount(1)
    .attribute(VertexBuffer.VertexAttribute.POSITION,0,VertexBuffer.AttributeType.FLOAT3,0,28)
    .attribute(VertexBuffer.VertexAttribute.UV0,0,VertexBuffer.AttributeType.FLOAT2,12,28)
    .attribute(VertexBuffer.VertexAttribute.UV1,0,VertexBuffer.AttributeType.FLOAT2,20,28)
    .build(engine).also{vertices.add(it)}
   vb.setBufferAt(engine,0,data)
   val ib=IndexBuffer.Builder().indexCount(count*24).bufferType(IndexBuffer.Builder.IndexType.UINT).build(engine).also{indices.add(it)}
   ib.setBuffer(engine,ix)
   val mi=mat.createInstance().also{instances.add(it)}
   mi.setParameter("tier",tier.toFloat());mi.setParameter("time",0f)
   when(tier){0->mi.setParameter("tint",1f,.48f,.14f);1->mi.setParameter("tint",.30f,.57f,1f);else->mi.setParameter("tint",1f,.72f,.31f)}
   val e=EntityManager.get().create();entities.add(e);engine.transformManager.create(e)
   RenderableManager.Builder(1).boundingBox(Box(0f,0f,0f,42f,42f,42f))
    .geometry(0,RenderableManager.PrimitiveType.TRIANGLES,vb,ib).material(0,mi)
    .culling(false).castShadows(false).receiveShadows(false).build(engine,e)
   scene.addEntity(e)
  }
  update(root,0f,true)
 }
 fun update(root:Int,time:Float,high:Boolean){
  val tm=engine.transformManager;val ri=tm.getInstance(root);if(ri==0)return
  tm.getTransform(ri,transform)
  val rm=engine.renderableManager
  for(i in entities.indices){
   val e=entities[i];tm.setTransform(tm.getInstance(e),transform)
   // Compatibility quality removes the 1200 stardust layer, retaining the 1100 important particles.
   rm.setLayerMask(rm.getInstance(e),0xff,if(high||i!=1)0x01 else 0x00)
   instances[i].setParameter("time",time)
  }
 }
 fun destroy(){
  scene.removeEntities(entities.toIntArray())
  for(e in entities){engine.destroyEntity(e);EntityManager.get().destroy(e)}
  entities.clear()
  for(mi in instances)engine.destroyMaterialInstance(mi)
  instances.clear()
  for(vb in vertices)engine.destroyVertexBuffer(vb)
  vertices.clear()
  for(ib in indices)engine.destroyIndexBuffer(ib)
  indices.clear()
  material?.let{engine.destroyMaterial(it)};material=null
 }
}
