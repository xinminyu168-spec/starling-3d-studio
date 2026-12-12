// Mobile meshes are generated from Arbor growth grids. The dense canopy is
// partitioned spatially. Each region retains a representative leaf or twig.
import assert from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute,Group} from 'three';

function writer(g){
  const coordinates=[],colors=[],normals=[],uv=[],indices=[];
  const a=g.attributes;
  function point(i,xyz){
    const id=coordinates.length/3;
    for(let j=0;j<3;j++){
      coordinates.push(xyz?xyz[j]:a.position.array[3*i+j]);
      colors.push(a.color.array[3*i+j]);
      normals.push(a.normal.array[3*i+j]);
    }
    uv.push(a.uv.array[2*i],a.uv.array[2*i+1]);
    return id;
  }
  function quad(i,j,k,l){indices.push(i,j,k,i,k,l);}
  function result(){
    const out=new BufferGeometry();
    for(const [key,values,stride] of [['position',coordinates,3],['normal',normals,3],['color',colors,3],['uv',uv,2]]){
      out.setAttribute(key,new Float32BufferAttribute(values,stride));
    }
    out.setIndex(indices);
    return out;
  }
  return {point,quad,result};
}

// Keep the trunk and every primary scaffold. Use estimated projected size
// to rank the secondary forks. Never cut a triangle or a UV island in half.
function scaffold(source,near){
  const grids=source.lodGrids,p=source.attributes.position.array;
  const branches=[],forks=[];
  let start=0;
  const d=(a,b)=>Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2]);
  for(let i=0;i<grids.length;i+=3){
    const rows=grids[i],cols=grids[i+1],depth=grids[i+2];
    const item={start,rows,cols,depth};
    if(depth<2)branches.push(item);
    else if(depth===2) {
      item.area=d(start,start+Math.floor(cols/2))*d(start,start+rows*(cols+1));
      forks.push(item);
    }
    start+=(rows+1)*(cols+1);
  }
  const out=writer(source);
  function emit({start,rows,cols,depth}){
    const h=Math.min(rows,(near?[10,2,1]:[6,1,1])[depth]);
    const w=Math.min(cols,(near?[7,3,3]:[5,3,3])[depth]);
    for(let y=0;y<=h;y++){
      const row=start+Math.round(y*rows/h)*(cols+1);
      for(let x=0;x<=w;x++){
        const k=out.point(row+Math.round(x*cols/w));
        if(y&&x)out.quad(k-w-2,k-w-1,k,k-1);
      }
    }
  }
  branches.forEach(emit);
  const branchCost=(near?140:60)+(branches.length-1)*(near?12:6);
  const maxForks=Math.max(0,Math.floor(((near?875:405)-branchCost)/6));
  forks.sort((a,b)=>b.area-a.area).slice(0,maxForks).forEach(emit);
  return out.result();
}

// Bake small leaf sprays into the four existing atlas quadrants. The normal
// vectors and packed ORM follow each sampled leaf, including in a rotated tile.
function sprays(maps){
  const {data:color,width:n}=maps.albedo.image, normal=maps.normal.image.data, orm=maps.orm.image.data;
  const c=color.slice(),v=normal.slice(),o=orm.slice(),s=n/2;
  const leaves=[];
  for(let i=0;i<7;i++){
    const a=i*2*Math.PI/7;
    leaves.push([Math.sin(a)*.247,Math.cos(a)*.247,.43,.48,a]);
  }
  leaves.push([-.075,.018,.42,.49,-.51],[.091,-.032,.34,.41,.72],[0,.075,.36,.44,0]);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const off=4*(x+n*y),tx=Math.floor(x/s)*s,ty=Math.floor(y/s)*s;
    const u=(x-tx+.5)/s-.5,t=(y-ty+.5)/s-.5;
    color[off+3]=0;
    for(const [cx,cy,w,h,a] of leaves){
      const cs=Math.cos(a),sn=Math.sin(a),dx=u-cx,dy=t-cy;
      const i=Math.floor(((cs*dx-sn*dy)/w+.5)*s),j=Math.floor(((sn*dx+cs*dy)/h+.5)*s);
      if(i<0||j<0||i>=s||j>=s)continue;
      const q=4*(i+tx+n*(j+ty));
      if(c[q+3]<110)continue;
      for(let l=0;l<4;l++){color[off+l]=c[q+l];orm[off+l]=o[q+l];normal[off+l]=v[q+l];}
      const nx=v[q]-127.5,ny=v[q+1]-127.5;
      normal[off]=Math.max(0,Math.min(255,Math.round(127.5+nx*cs+ny*sn)));
      normal[off+1]=Math.max(0,Math.min(255,Math.round(127.5-nx*sn+ny*cs)));
    }
  }
}

function canopy(source,leaves,count,clustered){
  const out=writer(source),pos=source.attributes.position.array;
  const stride=pos.length/(3*leaves);
  assert([6,9].includes(stride));
  const centres=Array.from({length:leaves},(_,i)=>{
    const base=i*stride;
    return [0,1,2].map(j=>(pos[3*(base+1)+j]+pos[3*(base+stride-2)+j])*.5);
  });
  function emit(ids){
    const n=ids.length,centre=[0,0,0];
    for(const i of ids)for(let j=0;j<3;j++)centre[j]+=centres[i][j]/n;
    let closest=Infinity,meanSq=0,representative=ids[0];
    for(const i of ids){
      let d=0;
      for(let j=0;j<3;j++)d+=(centre[j]-centres[i][j])**2;
      meanSq+=d/n;
      if(d<closest){closest=d;representative=i;}
    }
    const start=representative*stride;
    const edge=(a,b)=>Math.hypot(...[0,1,2].map(j=>pos[(start+a)*3+j]-pos[(start+b)*3+j]));
    const width=edge(0,2),height=edge(1,stride-2);
    const reach=Math.sqrt(meanSq);
    const gain=Math.min(n**.46,clustered?8:4.4);
    const sx=Math.min(gain,1+reach*(clustered?2.45:1.65)/Math.max(width,.0001));
    const sy=Math.min(gain,1+reach*(clustered?2.20:1.55)/Math.max(height,.0001));
    const vertices=[];
    for(const k of [0,2,stride-1,stride-3]){
      const row=k<3?1:stride-2;
      const xyz=[0,1,2].map(j=>{
        const mid=pos[(start+row)*3+j];
        return centre[j]+(mid-centres[representative][j])*sy+(pos[(start+k)*3+j]-mid)*sx;
      });
      vertices.push(out.point(start+k,xyz));
    }
    out.quad(...vertices);
  }
  function split(ids,budget){
    if(budget<=1){emit(ids);return;}
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const i of ids)for(let j=0;j<3;j++){
      min[j]=Math.min(min[j],centres[i][j]);
      max[j]=Math.max(max[j],centres[i][j]);
    }
    const extent=max.map((m,j)=>m-min[j]),axis=extent.indexOf(Math.max(...extent));
    ids.sort((a,b)=>centres[a][axis]-centres[b][axis]);
    const left=Math.floor(budget/2),cut=Math.round(ids.length*left/budget);
    split(ids.slice(0,cut),left);
    split(ids.slice(cut),budget-left);
  }
  split(Array.from({length:leaves},(_,i)=>i),Math.min(leaves,count));
  return out.result();
}

export function mobile(tree,createMeshLOD){
  const n=tree.stats.leaves;
  const leaf=tree.children[1].geometry;
  const stride=leaf.attributes.position.count/n;
  const classic=tree.recipe.planes||stride>9;
  const clustered=!classic&&n>4500&&!['frond','sword','needle','scale','fern'].includes(tree.recipe.shape);
  if(clustered)sprays(tree.maps.leaf);
  return [true,false].map(near=>{
    const type=near?'Near':'Far',limit=near?3000:1500;
    let model,method;
    if(classic){
      const factor=tree.recipe.planes?(near?.25:.05):(near?.028:.003);
      model=createMeshLOD(tree,factor);
      method='arbor-grid-'+factor;
    } else {
      const wood=scaffold(tree.children[0].geometry,near);
      const available=Math.floor((limit-wood.index.count/3)/2);
      assert(available>=1);
      // A handful of full-width fronds already fits. Keep every individual
      // leaf, including its crease and original attachment, at this scale.
      const preserve=n<=available&&leaf.index.count/3<=available*2&&near;
      const crown=preserve?leaf.clone():canopy(leaf,n,available,clustered);
      model=new Group();
      model.name=tree.name;
      model.recipe=tree.recipe;
      model.stats={triangles:(wood.index.count+crown.index.count)/3};
      [wood,crown].forEach((geo,i)=>{
        const mesh=tree.children[i].clone(false);
        mesh.geometry=geo;
        model.add(mesh);
      });
      model.dispose=()=>{wood.dispose();crown.dispose();};
      method=preserve?'scaffold-preserved':clustered?'scaffold-kdtree-sprays':'scaffold-kdtree';
    }
    assert(model.stats.triangles<=limit,tree.name+' '+type+' exceeds budget');
    return {type,model,method,limit};
  });
}
