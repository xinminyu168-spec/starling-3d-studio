// Prepare only a hash-pinned release. Never execute a post-install script.
import {readFileSync,writeFileSync,existsSync,mkdirSync,lstatSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
import assert from 'node:assert/strict';
const url='https://raw.githubusercontent.com/xinminyu168-spec/starling-3d-studio/21c190905a4e41a4f18b984d6ff498a951dcbaa7/arbor-earth/Arbor-Earth-source.zip';
const expected='b5f229537686c28c601951f97323b329517b80ff33b38c5b0572ef768e098a08';
const home=path.dirname(fileURLToPath(import.meta.url));
const target=path.resolve(home,'vendor','arbor-21c1909');
let bytes;
if(process.argv[2]) bytes=readFileSync(process.argv[2]);
else {
  const response=await fetch(url,{signal:AbortSignal.timeout(120000)});
  assert(response.ok,'Archive request failed '+response.status);
  bytes=Buffer.from(await response.arrayBuffer());
}
assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,'Arbor source failed SHA-256 verification');
const files=unzipSync(bytes);
assert.equal(Object.keys(files).length,282);
for(const [name,file] of Object.entries(files)){
  const dest=path.resolve(target,name);
  assert(dest.startsWith(target+path.sep),'Unexpected archive entry');
  const parents=path.relative(home,path.dirname(dest)).split(path.sep);
  let p=home;
  for (const part of parents){
    p=path.join(p,part);
    if(!existsSync(p))mkdirSync(p);
    assert(lstatSync(p).isDirectory(),'Unsafe output path');
  }
  if(existsSync(dest)) {
    assert(lstatSync(dest).isFile()&&readFileSync(dest).equals(file),'Local changes found in '+name);
  }else writeFileSync(dest,file,{flag:'wx'});
}
console.log('Verified and prepared Arbor Earth 21c1909, 282 files.');

