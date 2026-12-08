import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root=new URL('../',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('upstream-manifest.json',root),'utf8'));
let fail=0;
for(const f of manifest.files){
  try{
    const data=readFileSync(new URL(f.path,root));
    const sha=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
    if(sha!==f.gitBlobSha||data.length!==f.bytes)throw Error('size or SHA mismatch');
  }catch(e){fail++;console.error(f.path,e.message);}
}
const glb=readFileSync(new URL('public/assets/three-snowy-river/scene.glb',root));
if(glb.toString('ascii',0,4)!=='glTF'||glb.readUInt32LE(4)!==2||glb.readUInt32LE(8)!==glb.length||glb.readUInt32LE(16)!==0x4e4f534a)throw Error('Invalid GLB header');
const g=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
const triangles=g.meshes.reduce((n,m)=>n+m.primitives.reduce((a,p)=>a+((p.mode??4)===4?g.accessors[p.indices??p.attributes.POSITION].count/3:0),0),0);
if(g.nodes.length!==105||g.meshes.length!==77||g.materials.length!==24||triangles!==100372||!g.extensionsUsed.includes('KHR_draco_mesh_compression'))throw Error('GLB structure differs');
console.log(JSON.stringify({root:fileURLToPath(root),verified:manifest.files.length-fail,total:manifest.files.length,glb:{nodes:g.nodes.length,meshes:g.meshes.length,materials:g.materials.length,triangles}},null,2));
if(fail)process.exitCode=1;
