// Local audit. Place the archived batches in PLANT_OUTPUT or release/.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
import validator from 'gltf-validator';
import assert from 'node:assert/strict';
import {output} from './locations.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const read=p=>fs.readFileSync(path.join(output,p));
const exists=p=>fs.existsSync(path.join(output,p));
const save=(p,b)=>fs.writeFileSync(path.join(output,p),b);
const rows=[],packages=[];
const caps={HD:Infinity,Near:3000,Far:1500};
const totals=Object.fromEntries(Object.keys(caps).map(k=>[k,{count:0,triangles:0,bytes:0,maximum:0}]));
const categories={tree:0,shrub:0,grass:0,flower:0};
const hasCatalog=exists('PLANTS.json');
const catalog=hasCatalog?JSON.parse(read('PLANTS.json')):null;
for(let batch=1;batch<=16;batch++){
  const prefix=String(batch).padStart(2,'0');
  for(const mode of ['HD','Mobile']){
    const name='Arbor-'+mode+'-'+prefix+'.zip';
    const bytes=read(name),sha256=hash(bytes),f=unzipSync(bytes),meta=JSON.parse(Buffer.from(f['manifest.json']));
    assert.equal(meta.name,name);assert.equal(meta.mode,mode);
    assert.equal(meta.revision,'21c190905a4e41a4f18b984d6ff498a951dcbaa7');
    if(catalog)assert.equal(catalog.packages.find(q=>q.name===name)?.sha256,sha256,'Catalog hash mismatch on '+name);
    const sidecar={...meta,sha256,bytes:bytes.length};
    if(exists(name+'.json'))assert.deepEqual(JSON.parse(read(name+'.json')),sidecar);
    packages.push({name,sha256,bytes:bytes.length,count:meta.assets.length});
    for(const item of meta.assets){
      assert.equal(item.id,'PL'+String(item.catalogId+1).padStart(3,'0'));
      assert.equal(item.status,'validated');
      assert.deepEqual(item.models.map(m=>m.type),mode==='HD'?['HD']:['Near','Far']);
      assert(Buffer.from(f[item.thumbnail]).toString('ascii',8,12)==='WEBP');
      const recipe=JSON.parse(Buffer.from(f[item.recipe]));
      assert.equal(recipe.species,item.name);assert.equal(recipe.seed,item.seed);
      if(mode==='HD'){
        assert.equal(item.catalogId,rows.length);
        const {path,triangles,models,...info}=item;
        rows.push({...info,models:{},proof:'LOD-'+prefix+'.jpg'});
        categories[item.category]++;
      }
      const row=rows[item.catalogId];
      assert.equal(item.name,row.name);assert.equal(item.seed,row.seed);
      for(const m of item.models){
        const data=f[m.file];
        assert.equal(hash(data),m.sha256,m.file);
        assert.equal(m.bytes,data.length);
        const raw=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
        const model=JSON.parse(raw.toString('utf8',20,20+raw.readUInt32LE(12)));
        const triangles=model.meshes.flatMap(mesh=>mesh.primitives).reduce((n,p)=>n+model.accessors[p.indices].count/3,0);
        assert.equal(triangles,m.triangles);assert(triangles>0&&triangles<=caps[m.type]);
        assert(model.nodes.some(n=>n.name===item.name));
        assert(model.images.length>0&&model.images.every(img=>img.bufferView!=null&&!img.uri));
        assert(model.materials.every(m=>m.normalTexture&&m.occlusionTexture&&m.pbrMetallicRoughness?.metallicRoughnessTexture&&m.pbrMetallicRoughness?.baseColorTexture));
        const {issues}=await validator.validateBytes(data,{maxIssues:0});
        assert.equal(issues.numErrors+issues.numWarnings,0,m.file);
        const t=totals[m.type];t.count++;t.triangles+=triangles;t.bytes+=m.bytes;t.maximum=Math.max(t.maximum,triangles);
        row.models[m.type]={archive:name,...m};
      }
    }
    if(!exists(name+'.json')) save(name+'.json',JSON.stringify(sidecar,null,2)+'\n');
    console.log('PASS',name,sha256);
  }
}
assert.equal(rows.length,156);assert.equal(new Set(rows.map(x=>x.name)).size,156);
assert.deepEqual(categories,{tree:105,shrub:19,grass:15,flower:17});
assert(Object.values(totals).every(t=>t.count===156));
let proofs=null;
if(exists('Arbor-Proofs-v1.zip')){
  const bytes=read('Arbor-Proofs-v1.zip'),f=unzipSync(bytes);
  const audit=JSON.parse(Buffer.from(f['projection.json']));
  assert.equal(audit.length,156);
  for(const [i,a] of audit.entries()){
    assert.equal(a.id,rows[i].id);
    assert(f[rows[i].proof].length>0);
    assert(a.occupied.length===3&&a.occupied.every(n=>n>5));
    assert(a.edge.every(n=>n===0),'Clipped view: '+a.id);
  }
  proofs={name:'Arbor-Proofs-v1.zip',bytes:bytes.length,sha256:hash(bytes),pages:16};
}
const report={version:1,source:'Arbor Earth 21c190905a4e41a4f18b984d6ff498a951dcbaa7',validator:validator.version(),status:'validated',errors:0,warnings:0,categories,totals,proofs,packages,assets:rows};
const pairs=rows.map(a=>[a.id,a.nameZh,a.name,a.botanicalName,a.category,a.seed,a.form,a.nominalHeightM,...['HD','Near','Far'].map(t=>a.models[t].triangles),a.models.HD.archive,a.models.Near.archive,...['HD','Near','Far'].map(t=>a.models[t].file),a.habitats.join(' / '),a.proof]);
pairs.unshift(['ID','中文名','English','Botanical','分类','种子','形态','标称高度_m','高清三角面','近景三角面','远景三角面','高清包','移动包','高清路径','近景路径','远景路径','生境标签','图鉴页']);
save('PLANTS.csv','\uFEFF'+pairs.map(row=>row.map(x=>'"'+String(x??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n');
save('PLANTS.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({categories,totals,proofs}));

