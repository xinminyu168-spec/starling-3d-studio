// Offline CPU rasterizer for geometry, color, UV, cutout and LOD review.
// Leaves material-specific BRDF behavior to the target renderer.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {unzipSync,zipSync} from 'fflate';
import assert from 'node:assert/strict';
import {output as out} from './locations.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const S=512;
const vec=[0,1,2],ca=Math.cos(.51),sa=Math.sin(.51),cb=Math.cos(.18),sb=Math.sin(.18);
async function draw(b,frame){
  const len=b.readUInt32LE(12),g=JSON.parse(b.toString('utf8',20,20+len)),bin=b.subarray(28+len);
  const view=i=>{const v=g.bufferViews[i],o=v.byteOffset||0;return bin.subarray(o,o+v.byteLength)};
  const acc=i=>{
    const x=g.accessors[i],v=view(x.bufferView),T=({5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[x.componentType];
    const stride=g.bufferViews[x.bufferView].byteStride;
    assert(!stride||stride===T.BYTES_PER_ELEMENT*({SCALAR:1,VEC2:2,VEC3:3,VEC4:4})[x.type]);
    return new T(v.buffer,v.byteOffset+(x.byteOffset||0),x.count*({SCALAR:1,VEC2:2,VEC3:3,VEC4:4})[x.type]);
  };
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  const draws=[];
  for(const p of g.meshes.flatMap(m=>m.primitives)){
    const a=p.attributes,m=g.materials[p.material],t=m.pbrMetallicRoughness.baseColorTexture;
    const im=await loadImage(Buffer.from(view(g.images[g.textures[t.index].source].bufferView)));
    const w=im.width,h=im.height,ctx=createCanvas(w,h).getContext('2d');
    ctx.drawImage(im,0,0);
    const pos=acc(a.POSITION),norm=acc(a.NORMAL),uv=acc(a.TEXCOORD_0),col=acc(a.COLOR_0);
    assert.equal(col.length,pos.length);
    const xy=new Float32Array(pos.length),light=new Float32Array(pos.length);
    for(let i=0;i<pos.length;i+=3){
      const x=pos[i]*ca-pos[i+2]*sa,z=pos[i]*sa+pos[i+2]*ca,y=pos[i+1];
      xy[i]=x; xy[i+1]=-cb*y+sb*z; xy[i+2]=sb*y+cb*z;
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,xy[i+1]);y1=Math.max(y1,xy[i+1]);
      const d=norm[i]*-.4+norm[i+1]*.82+norm[i+2]*.4;
      const f=.62+.58*Math.max(0,d)+.12*norm[i+1];
      for(let j=0;j<3;j++)light[i+j]=Math.pow(Math.max(0,col[i+j]*f),1/2.2);
    }
    draws.push({xy,light,uv,indices:acc(p.indices),pixels:ctx.getImageData(0,0,w,h).data,w,h,cutoff:(m.alphaCutoff||0)*255});
  }
  if(!frame)frame={scale:.91*S/Math.max(x1-x0,y1-y0),cx:(x0+x1)*.5,cy:(y0+y1)*.5};
  const {scale,cx,cy}=frame,canvas=createCanvas(S,S),ctx=canvas.getContext('2d'),img=ctx.createImageData(S,S),Z=new Float32Array(S*S).fill(-Infinity);
  const rgba=img.data;
  for(const {xy,light,uv,indices,pixels,w,h,cutoff} of draws){
    for(let i=0;i<xy.length;i+=3){
      xy[i]=(xy[i]-cx)*scale+S*.5;xy[i+1]=(xy[i+1]-cy)*scale+S*.5;
    }
    for(let q=0;q<indices.length;q+=3){
      const A=indices[q],B=indices[q+1],C=indices[q+2],a=3*A,t=3*B,c=3*C;
      const ax=xy[a],ay=xy[a+1],bx=xy[t],by=xy[t+1],cx=xy[c],cy=xy[c+1];
      const det=(bx-ax)*(cy-ay)-(cx-ax)*(by-ay);
      if(Math.abs(det)<.001)continue;
      const xlo=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),xhi=Math.min(S-1,Math.floor(Math.max(ax,bx,cx)));
      const ylo=Math.max(0,Math.ceil(Math.min(ay,by,cy))),yhi=Math.min(S-1,Math.floor(Math.max(ay,by,cy)));
      for(let y=ylo;y<=yhi;y++)for(let x=xlo;x<=xhi;x++){
        const j=((x-ax)*(cy-ay)-(y-ay)*(cx-ax))/det;
        if(j<0||j>1)continue;
        const k=((bx-ax)*(y-ay)-(by-ay)*(x-ax))/det,i=1-j-k;
        if(i<0||k<0)continue;
        const z=xy[a+2]*i+xy[t+2]*j+xy[c+2]*k,pixel=y*S+x;
        if(z<Z[pixel])continue;
        const u=uv[2*A]*i+uv[2*B]*j+uv[2*C]*k,v=uv[2*A+1]*i+uv[2*B+1]*j+uv[2*C+1]*k;
        const src=4*(Math.floor((u-Math.floor(u))*w)+Math.floor((v-Math.floor(v))*h)*w);
        if(pixels[src+3]<cutoff)continue;
        Z[pixel]=z;
        for(let l=0;l<3;l++)rgba[pixel*4+l]=pixels[src+l]*(i*light[a+l]+j*light[t+l]+k*light[c+l]);
        rgba[pixel*4+3]=255;
      }
    }
  }
  let occupied=0,edge=0;
  for(let i=0;i<S*S;i++)if(rgba[i*4+3]){occupied++;if(i%S===0||i%S===S-1||i<S||i>=S*(S-1))edge++;}
  assert(occupied>5,'Empty projection');
  ctx.putImageData(img,0,0);
  return {frame,canvas,occupied,edge};
}
const pageFiles={},audit=[];
const start=Number(process.argv[2]||1),end=Number(process.argv[3]||16);
for(let batch=start;batch<=end;batch++){
  const key=String(batch).padStart(2,'0');
  const unpack=type=>unzipSync(fs.readFileSync(path.join(out,'Arbor-'+type+'-'+key+'.zip')));
  const master=unpack('HD'),mobile=unpack('Mobile');
  const items=files=>JSON.parse(Buffer.from(files['manifest.json'])).assets;
  const hd=items(master),mob=items(mobile);
  const W=1900,H=262+Math.ceil(hd.length/2)*380;
  const page=createCanvas(W,H),ctx=page.getContext('2d');
  const paper='#f4f4ed',ink='#17372e',mute='#506c60',accent='#b8e1a2',rule='#cdd7cb';
  function rect(x,y,w,h,col){ctx.fillStyle=col;ctx.fillRect(x,y,w,h);}
  function label(value,x,y,font,col,maxWidth=900,align='left'){
    ctx.fillStyle=col;ctx.font=font;ctx.textAlign=align;ctx.fillText(value,x,y,maxWidth);
  }
  const cjk='"Microsoft YaHei","Noto Sans CJK SC",sans-serif',latin='"Segoe UI",sans-serif';
  rect(0,0,W,H,paper);rect(0,0,W,154,ink);
  label('EARTH OL     /     ARBOR EARTH      +      GLB',64,54,'bold 23px '+latin,accent);
  label('植物图鉴   ·   同角度模型对照',59,121,'bold 47px '+cjk,'#f5f7ee');
  label(key+'   /   16',W-64,83,'bold 54px '+latin,'#f5f7ee',450,'right');
  label(hd[0].id+' — '+hd.at(-1).id,W-66,121,'24px '+latin,accent,440,'right');
  for(let q=0;q<hd.length;q++){
    const a=hd[q],b=mob[q];assert.equal(a.id,b.id);
    const x=54+(q%2)*919,y=175+Math.floor(q/2)*380;
    rect(x,y+361,873,2,rule);
    if(q%2===0&&q+1<hd.length)rect(949,y+15,1,328,rule);
    label(a.id,x+7,y+38,'bold 22px '+latin,mute,100);
    label(a.nameZh,x+97,y+39,'bold 27px '+cjk,ink,290);
    label(a.name,x+864,y+37,'italic 25px Georgia,serif',mute,460,'right');
    let frame;
    const row={id:a.id,name:a.name,occupied:[],edge:[]};
    for(const [idx,m] of [...a.models,...b.models].entries()){
      const bytes=Buffer.from((idx?mobile:master)[m.file]);assert.equal(hash(bytes),m.sha256);
      const result=await draw(bytes,frame);frame=result.frame;
      row.occupied.push(result.occupied);row.edge.push(result.edge);
      const left=x+idx*291;
      ctx.drawImage(result.canvas,left+10,y+42,272,272);
      const text=['高清','近景','远景'][idx]+'   '+m.triangles.toLocaleString('en-US')+' 面';
      label(text,left+146,y+340,'22px '+cjk,idx?mute:ink,276,'center');
    }
    audit.push(row);
  }
  label('GLB 实际几何与基础色贴图投影  ·  每组保持相同视角与缩放  ·  静态轮廓检查',66,H-30,'21px '+cjk,mute);
  label('ARBOR   /   4.0',W-65,H-30,'bold 21px '+latin,mute,400,'right');
  const bytes=page.toBuffer('image/jpeg',93);
  pageFiles['LOD-'+key+'.jpg']=bytes;
  if(batch===1)fs.writeFileSync(path.join(out,'LOD-01.jpg'),bytes);
  console.log(key,hd.length,bytes.length);
}
if(start===1&&end===16){
  pageFiles['projection.json']=Buffer.from(JSON.stringify(audit,null,2));
  const data=zipSync(pageFiles,{level:1,mtime:new Date(2026,11,12)});
  const target=path.join(out,'Arbor-Proofs-v1.zip');
  fs.writeFileSync(target+'.tmp',data);fs.renameSync(target+'.tmp',target);
  console.log('proofs',data.length,hash(data));
}

