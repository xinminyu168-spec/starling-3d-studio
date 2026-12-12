// Reproducible local exporter for Arbor Earth revision 21c1909. Node.js 24.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createCanvas,ImageData} from '@napi-rs/canvas';
import {zipSync,unzipSync} from 'fflate';
import validator from 'gltf-validator';
import {root,output} from './locations.mjs';
const src=p=>path.join(root,p);
const from=p=>import(pathToFileURL(src(p)).href);
const hash=x=>createHash('sha256').update(x).digest('hex');
const json=x=>Buffer.from(JSON.stringify(x,null,2)+'\n');
const revision='21c190905a4e41a4f18b984d6ff498a951dcbaa7';
const ref='https://github.com/xinminyu168-spec/starling-3d-studio/blob/'+revision+'/arbor-earth/Arbor-Earth-source.zip';
const {createTree,createMeshLOD,speciesCatalog,rules}=await from('src/index.js');
const {glb}=await from('editor/export.js');
const {speciesName}=await from('editor/botany.js');
globalThis.ImageData=ImageData;
globalThis.document={createElement:()=>createCanvas(1,1)};
globalThis.FileReader=class {
  async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.({target:this});}
};
const mode=process.argv[2]??'HD', first=Number(process.argv[3]??1), last=Number(process.argv[4]??16);
assert(['HD','Mobile'].includes(mode));
assert(Number.isInteger(first)&&Number.isInteger(last)&&first>0&&last<=16&&first<=last);
assert.equal(speciesCatalog.length,156);
assert.equal(new Set(speciesCatalog.map(x=>x.id)).size,156);
const mobile=mode==='Mobile'?(await import('./mobile.mjs')).mobile:null;
fs.mkdirSync(output,{recursive:true});
function save(p,b) {
  const tmp=p+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,b,{flag:'wx'});
  assert.equal(hash(fs.readFileSync(tmp)),hash(b));
  fs.renameSync(tmp,p);
}
async function inspect(data, name, limit){
  const g=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
  const report=await validator.validateBytes(data,{maxIssues:0});
  const {numErrors,numWarnings,numInfos}=report.issues;
  assert.equal(numErrors+numWarnings,0,name+' '+JSON.stringify(report.issues.messages.slice(0,3)));
  assert(g.nodes.some(n=>n.name===name));
  assert(g.images?.length&&g.images.every(i=>i.bufferView!=null&&!i.uri));
  assert(g.buffers.every(b=>!b.uri));
  assert(g.materials.every(m=>m.normalTexture&&m.occlusionTexture&&m.pbrMetallicRoughness?.metallicRoughnessTexture&&m.pbrMetallicRoughness?.baseColorTexture));
  assert(g.materials.some(m=>m.name==='leaf'&&m.alphaMode==='MASK'));
  const parts=g.meshes.flatMap(m=>m.primitives);
  assert(parts.every(m=>(m.mode??4)===4&&m.attributes.TEXCOORD_0!=null&&m.attributes.NORMAL!=null));
  const triangles=parts.reduce((a,m)=>a+g.accessors[m.indices].count/3,0);
  assert(Number.isInteger(triangles)&&triangles>0);
  const attrs=parts.map(m=>g.accessors[m.attributes.POSITION]);
  const min=[0,1,2].map(i=>Math.min(...attrs.map(a=>a.min[i])));
  const max=[0,1,2].map(i=>Math.max(...attrs.map(a=>a.max[i])));
  return {triangles,bytes:data.length,sha256:hash(data),materials:g.materials.map(m=>m.name),images:g.images.length,min,max,errors:numErrors,warnings:numWarnings,infos:numInfos,status:triangles<=limit?'validated':'over-budget'};
}
async function batch(i){
  const name='Arbor-'+mode+'-'+String(i).padStart(2,'0')+'.zip';
  const dest=path.join(output,name);
  if(fs.existsSync(dest)&&fs.existsSync(dest+'.json')){
    const old=JSON.parse(fs.readFileSync(dest+'.json'));
    assert.equal(hash(fs.readFileSync(dest)),old.sha256);
    console.log('Verified existing',name);return;
  }
  const files={'LICENSE.txt':fs.readFileSync(src('LICENSE'))};
  const assets=[];
  for (const item of speciesCatalog.slice((i-1)*10,i*10)){
    const id='PL'+String(item.id+1).padStart(3,'0');
    const folder=id+'-'+item.name.replace(/[^A-Za-z0-9]+/g,'-')+'/';
    const recipe=folder+'recipe.json', thumbnail=folder+'preview.webp';
    const recipeHD=rules({species:item.name});
    const tree=createTree({species:item.name,...(mobile?{resolution:256,barkResolution:0}:{})});
    try {
      assert.equal(tree.recipe.species,item.name);
      files[recipe]=json(recipeHD);
      files[thumbnail]=fs.readFileSync(src('editor/images/'+item.id+'.webp'));
      const versions=mobile?mobile(tree,createMeshLOD):[{type:'HD',model:tree,limit:Infinity,method:'original'}];
      const models=[];
      for(const {type,model,limit,method} of versions){
        const file=folder+id+'-'+type+'.glb';
        const data=Buffer.from(await glb(model));
        const info=await inspect(data,item.name,limit);
        assert.equal(info.triangles,model.stats.triangles);
        if(model!==tree)model.dispose();
        files[file]=data;
        models.push({file,type,method,...info});
      }
      assets.push({id,name:item.name,nameZh:speciesName(item.name),botanicalName:item.botanicalName,
        category:item.kind,catalogId:item.id,seed:tree.recipe.seed,form:tree.recipe.variant??tree.recipe.habit,
        habitats:item.habitats,regions:item.regions,tags:item.traits,nominalHeightM:item.height,recipe,thumbnail,
        status:models.every(m=>m.status==='validated')?'validated':'over-budget',
        path:models[0].file,triangles:models[0].triangles,models});
    } finally {tree.dispose();}
  }
  const meta={name,mode,batch:i,source:ref,revision,units:'m',up:'+Y',validator:validator.version(),assets};
  files['manifest.json']=json(meta);
  files['README.txt']=Buffer.from('Earth OL | Arbor Earth | '+mode+' '+i+'/16\n'+ref+'\n'+
    'Embedded PBR and leaf alpha masks. Static GLB, metres, glTF Y-up. Forest, wind, snow and viewport effects are separate.\n'+
    'Each preview is the original catalog thumbnail. Check actual models before visual sign-off. Habitat tags describe the catalog, not measured ranges.\n'+
    'Materials, recipes and thumbnails are derived from Arbor Earth / ProcThreeTree. See LICENSE.txt.\n'+
    '植物按目录顺序编号。预览沿用原始图鉴，实际模型以 GLB 为准。配方为高清来源，移动档还需运行移动端转换。每款保留原始生长基点，地面以下的少量几何用于接地。\n');
  const bytes=zipSync(files,{level:4,mtime:new Date(2026,11,12)});
  const roundtrip=unzipSync(bytes);
  for(const [file,b] of Object.entries(files))assert.equal(hash(roundtrip[file]),hash(b),file);
  const sha256=hash(bytes);
  if(fs.existsSync(dest))assert.equal(hash(fs.readFileSync(dest)),sha256);
  else save(dest,bytes);
  save(dest+'.json',json({...meta,sha256,bytes:bytes.length}));
  console.log(new Date().toISOString(),name,bytes.length,sha256,assets.filter(a=>a.status!=='validated').map(a=>a.id));
}
for(let n=first;n<=last;n++)await batch(n);

