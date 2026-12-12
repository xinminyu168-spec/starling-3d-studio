#!/usr/bin/env node
// Node 24+, no credentials or network access. Only accepts downloaded, verified packs.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const readJson = f => JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
function scan(dir,map=new Map()){
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name);
    if(e.isSymbolicLink())continue;
    if(e.isDirectory()){if(!['node_modules','.git'].includes(e.name))scan(p,map);}
    else if(e.isFile()){if(!map.has(e.name)) map.set(e.name,[]);map.get(e.name).push(p);}
  }
  return map;
}
function audit(index,dir,names=[]){
  const all=scan(dir),pkg=index.packages;
  assert(Array.isArray(pkg)&&pkg.length>0,'Empty package index');
  const need=new Set(names.length?names:pkg.map(a=>a.name));
  const files=[],failed=[];
  for(const entry of pkg){
    if(!need.has(entry.name))continue;
    need.delete(entry.name);
    const candidates=all.get(entry.name)||[];
    const match=candidates.find(p=>fs.statSync(p).size===Number(entry.bytes)&&sha(fs.readFileSync(p))===entry.sha256);
    if(!match)failed.push({name:entry.name,cause:candidates.length?'hash or size mismatch':'missing',url:entry.url});
    else files.push({name:entry.name,path:match});
  }
  for(const name of need)failed.push({name,cause:'not in this snapshot'});
  return {ok:!failed.length,matched:files.length,failed,files};
}
function extract(file,dest){
  const {unzipSync}=require('fflate');
  const entries=unzipSync(fs.readFileSync(file));
  for(const [name,bytes] of Object.entries(entries)){
    const p=path.resolve(dest,name);
    assert(!name.includes('\\') && !name.includes(':') && !name.split('/').includes('..') && p.startsWith(path.resolve(dest)+path.sep),'Invalid archive path');
    if(name.endsWith('/'))continue;
    fs.mkdirSync(path.dirname(p),{recursive:true});
    fs.writeFileSync(p,bytes,{flag:'wx'});
  }
}
function restore(files,dest){
  assert(!fs.existsSync(dest),'Use an unused destination directory');
  fs.mkdirSync(dest,{recursive:true});
  for(const f of files){
    const d=f.name==='Fauna-source-v1.zip'?dest:
      f.name==='Fauna-15-GLB-v1.zip'?path.join(dest,'Output/Fauna-01/GLB'):
      f.name==='Arbor-Earth-source.zip'?path.join(dest,'Projects/tools/arbor'):
      f.name==='EarthOL-tools-v1.zip'?dest:path.join(dest,'packs',path.basename(f.name,'.zip'));
    if(f.name==='Arbor-Earth-source.zip'){
      const dep=path.join(dest,'Projects/starling-3d-studio/arbor-earth');
      fs.mkdirSync(dep,{recursive:true});fs.copyFileSync(f.path,path.join(dep,f.name),fs.constants.COPYFILE_EXCL);
    }
    if(f.name.endsWith('.zip'))extract(f.path,d);
    else{fs.mkdirSync(d,{recursive:true});fs.copyFileSync(f.path,path.join(d,f.name),fs.constants.COPYFILE_EXCL);}
  }
}
if(require.main===module){
 const [index,dir,...args]=process.argv.slice(2);
 if(!dir)throw Error('node checkpoint.cjs ASSET_INDEX.json DOWNLOADS [--restore NEW_DIR] [FILE ...]');
 const i=args.indexOf('--restore');const dst=i>=0?args.splice(i,2)[1]:null;
 if(i>=0&&!dst)throw Error('Missing destination');
 const r=audit(readJson(index),dir,args);
 console.log(JSON.stringify({ok:r.ok,matched:r.matched,failed:r.failed},null,2));
 if(!r.ok) process.exitCode=1;
 else if(dst){restore(r.files,dst);console.log('Restored '+r.matched+' packages to '+dst);}
}
module.exports={sha,readJson,audit,restore,extract};
