package com.starling.filament

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

// Continuous color-family weights on a shared UV atlas. They are not semantic
// segmentation; dark hair and lace can overlap, so adjustments remain bounded.
object RegionalArt {
 fun ramp(v:Double,lo:Double,hi:Double)=((v-lo)/(hi-lo)).coerceIn(0.0,1.0)
 fun weights(p:Int,out:DoubleArray){
  val r=((p ushr 16) and 255).toDouble();val g=((p ushr 8) and 255).toDouble();val b=(p and 255).toDouble()
  val lum=(r+g+b)/3
  val skin=ramp(r-g,8.0,24.0)*ramp(r-b,10.0,26.0)*ramp(g,105.0,145.0)*ramp(255-r,8.0,25.0)
  val cloth=ramp(b-g,4.0,16.0)*ramp(r-g,3.0,14.0)*ramp(100-lum,0.0,30.0)
  val neutral=ramp(lum,45.0,85.0)*ramp(175-lum,0.0,30.0)*ramp(26-(maxOf(r,g,b)-minOf(r,g,b)),0.0,18.0)*(1-skin)
  val dark=ramp(65-lum,0.0,32.0)*(1-cloth)
  out[0]=skin;out[1]=cloth;out[2]=neutral;out[3]=dark
 }
 private fun decode(bytes:ByteArray):Bitmap{
  val b=BitmapFactory.Options().apply{inJustDecodeBounds=true}
  BitmapFactory.decodeByteArray(bytes,0,bytes.size,b)
  require(b.outMimeType=="image/jpeg"&&b.outWidth in 1..4096&&b.outHeight in 1..4096)
  return BitmapFactory.decodeByteArray(bytes,0,bytes.size,BitmapFactory.Options().apply{inMutable=true;inPreferredConfig=Bitmap.Config.ARGB_8888})?:error("贴图解码失败")
 }
 private fun jpeg(b:Bitmap,quality:Int)=ByteArrayOutputStream().use{require(b.compress(Bitmap.CompressFormat.JPEG,quality,it));it.toByteArray()}
 private fun chan(p:Int,s:Int)=(p ushr s) and 255
 private fun rounded(v:Double)=v.roundToInt().coerceIn(0,255)
 fun roughness(p:Int,albedo:Int,mask:DoubleArray):Int{
  weights(albedo,mask)
  val shift=(-.10*mask[0]+.015*mask[1]-.045*mask[2]-.06*mask[3])*255*(1-chan(p,0)/255.0)
  return (p and 0xffff00ff.toInt()) or (rounded(chan(p,8)+shift) shl 8)
 }
 // glTF MR stores metallic in BLUE (not RED). R5 uses absolute targets
 // with smooth color-family weights, not semantic material segmentation.
 fun strongWeights(p:Int,out:DoubleArray){
  val r=chan(p,16).toDouble();val g=chan(p,8).toDouble();val b=chan(p,0).toDouble();val lum=(r+g+b)/3
  val skin=ramp(r-g,9.0,25.0)*ramp(r-b,7.0,23.0)*ramp(g,95.0,145.0)*ramp(r,125.0,170.0)
  val cloth=ramp(b-g,3.0,13.0)*ramp(r-g,5.0,19.0)*ramp(120-lum,0.0,40.0)*(1-skin)
  val neutral=ramp(lum,45.0,80.0)*ramp(185-lum,0.0,35.0)*ramp(32-(maxOf(r,g,b)-minOf(r,g,b)),0.0,22.0)*(1-skin)*(1-cloth)
  val dark=ramp(72-lum,0.0,35.0)*(1-cloth)*(1-skin)
  val den=maxOf(1.0,skin+cloth+neutral+dark)
  out[0]=skin/den;out[1]=cloth/den;out[2]=neutral/den;out[3]=dark/den
 }
 fun strongRoughness(p:Int,albedo:Int,mask:DoubleArray):Int{
  strongWeights(albedo,mask)
  val old=chan(p,8)
  val target=105*mask[0]+167*mask[1]+137*mask[2]+115*mask[3]
  val change=.86*(1-chan(p,0)/255.0)*(target-mask.sum()*old)
  return (p and 0xffff00ff.toInt()) or (rounded(old+change) shl 8)
 }
 fun tune(albedoBytes:ByteArray,mrBytes:ByteArray,quality:Int,strong:Boolean=false):Pair<ByteArray,ByteArray>{
  val a=decode(albedoBytes)
  try{
   val m=decode(mrBytes)
   try{
    require(a.width==m.width&&a.height==m.height){"图集尺寸不一致"}
    val w=a.width;val h=a.height;var above=IntArray(w);var row=IntArray(w);var below=IntArray(w)
    val material=IntArray(w);val output=IntArray(w);val mask=DoubleArray(4)
    a.getPixels(row,0,w,0,0,w,1);row.copyInto(above)
    for(y in 0 until h){
     if(y+1<h)a.getPixels(below,0,w,0,y+1,w,1)else row.copyInto(below)
     m.getPixels(material,0,w,0,y,w,1)
     for(x in 0 until w){
      val p=row[x]
      material[x]=if(strong)strongRoughness(material[x],p,mask) else roughness(material[x],p,mask)
      val lift=if(strong)8*mask[0]+9*mask[1]+5*mask[2]+8*mask[3] else 1.8*mask[0]+3*mask[1]+1.2*mask[2]+2*mask[3]
      val sharp=if(strong).15*mask[0]+.85*mask[1]+.48*mask[2]+.65*mask[3] else .045*mask[0]+.19*mask[1]+.12*mask[2]+.10*mask[3]
      val left=row[maxOf(0,x-1)];val right=row[minOf(w-1,x+1)]
      fun adjust(s:Int):Int{
       val v=chan(p,s);val avg=(chan(left,s)+chan(right,s)+chan(above[x],s)+chan(below[x],s))/4.0
       val limit=if(strong)20.0 else 6.0
       val tint=if(strong)when(s){16->5*mask[1]+3*mask[0];8->-2*mask[1]+mask[0];else->8*mask[1]} else 0.0
       return rounded(v+lift+tint+((v-avg)*sharp).coerceIn(-limit,limit))
      }
      output[x]=(p and 0xff000000.toInt()) or (adjust(16) shl 16) or (adjust(8) shl 8) or adjust(0)
     }
     a.setPixels(output,0,w,0,y,w,1);m.setPixels(material,0,w,0,y,w,1)
     val prev=above;above=row;row=below;below=prev
    }
    val mr=if(strong)ByteArrayOutputStream().use{require(m.compress(Bitmap.CompressFormat.PNG,100,it));it.toByteArray()}else jpeg(m,quality)
    return jpeg(a,quality) to mr
   }finally{m.recycle()}
  }finally{a.recycle()}
 }
}
