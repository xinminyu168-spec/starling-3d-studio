// Real original/fixed WebGL scene comparison and GPU readback, not an illustration.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const threeRoot = resolve(dirname(require.resolve('three')), '..');
const base = process.argv[2] || 'http://127.0.0.1:8765';
const out = resolve(process.argv[3] || 'wind-erosion-results');
mkdirSync(out, { recursive:true });
const browser = await chromium.launch({ headless:true, args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const report={};
try {
  for (const version of ['before','after']) {
    const page=await browser.newPage({ viewport:{width:960,height:540}, deviceScaleFactor:1 });
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
    await page.route('**/favicon.ico', route => route.fulfill({status:204,body:''}));
    await page.route('https://cdn.jsdelivr.net/npm/three@0.160.0/**', route => {
      const file=resolve(threeRoot,route.request().url().split('three@0.160.0/')[1]);
      return route.fulfill({body:readFileSync(file),contentType:'text/javascript',headers:{'access-control-allow-origin':'*'}});
    });
    await page.goto(base+'/'+version+'/realtime/wind-erosion/?q=low&wd=0&pause&t=60&nopost');
    await page.waitForFunction(()=>document.body.dataset.ready==='1'||!document.querySelector('#err').hidden,{},{timeout:120000});
    assert.equal(await page.locator('#err').evaluate(e=>e.hidden),true,await page.locator('#err-msg').textContent());
    await page.screenshot({path:resolve(out,version+'-scene-60s.png')});
    const result=await page.evaluate(async ()=>{
      const w=window.__wind, T=w.THREE, R=w.renderer;
      const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const target=new T.WebGLRenderTarget(1,1,{type:T.FloatType,depthBuffer:false});
      const pixel=new Float32Array(4), scene=new T.Scene(), cam=new T.Camera();
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute([0,0,0],3));
      geo.setAttribute('aSeed',new T.Float32BufferAttribute([0.5,0.5,0.5,0],4));
      geo.setAttribute('aClass',new T.Float32BufferAttribute([0],1));
      const original=w.grains.material;
      // Instrument the actual production vertex shader, retaining its phase and lift calculation.
      // The phase expression must match exactly; fail loudly if the probe needs updating.
      const phaseExpr='float f = fract(t/T);';
      if(original.vertexShader.split(phaseExpr).length!==2) throw Error('saltation phase probe not installed');
      const source=original.vertexShader
        .replace('varying float vA;', 'varying float vAlong; varying float vPhase; varying float vLift; varying float vA;')
        .replace('float along, y0, lift = 0.;', 'float along, y0, lift = 0.; vPhase=0.;')
        .replace(phaseExpr, 'vPhase=t/T; float f = fract(vPhase);')
        .replace('vW = p; vCls = aClass;', 'vW = p; vCls = aClass; vAlong=along; vLift=lift; gl_Position=vec4(0.,0.,0.,1.); gl_PointSize=1.;');
      if(!source.includes('vAlong=along') || !source.includes('vPhase=0.') || !source.includes('vPhase=t/T') || !source.includes('vLift=lift')) throw Error('grain shader probe not installed');
      const material=new T.ShaderMaterial({ uniforms:original.uniforms,vertexShader:source,
        fragmentShader:'varying float vAlong; varying float vPhase; varying float vLift; void main(){gl_FragColor=vec4(vAlong,vPhase,vLift,1.);}',depthTest:false,depthWrite:false,toneMapped:false });
      const point=new T.Points(geo,material); point.frustumCulled=false; scene.add(point);
      function read(s, channel=0){
        const prev=R.getRenderTarget();
        R.setRenderTarget(target); R.clear(); R.render(s,cam);
        R.readRenderTargetPixels(target,0,0,1,1,pixel); R.setRenderTarget(prev);
        if(!Array.from(pixel).every(Number.isFinite) || pixel[3]<0.99) throw Error('invalid GPU readback: '+pixel);
        return pixel[channel];
      }
      const velocity=[];
      for(const t of [60,120]){
        for(const seed of [0,0.73]){
          geo.attributes.aSeed.setW(0,seed); geo.attributes.aSeed.needsUpdate=true;
          for(const cls of [0,1,2]){
            geo.attributes.aClass.setX(0,cls); geo.attributes.aClass.needsUpdate=true;
            w.setTime(t); await frame(); const a=read(scene);
            w.setTime(t+0.05); await frame(); const b=read(scene);
            velocity.push({t,seed,cls,v:(b-a)/0.05});
          }
        }
      }
      // Verify changing the real UI wind speed while paused cannot move grains.
      w.setTime(120); await frame(); const a=read(scene);
      const slider=document.querySelector('#wind'); slider.value='12'; slider.dispatchEvent(new Event('input'));
      await frame(); const b=read(scene);
      slider.value=String(w.cfg.wind.speed); slider.dispatchEvent(new Event('input')); await frame();
      // Read the unwrapped phase (not its fractional part) from actual GPU execution.
      // At age 600 s the old phase advances about 101 cycles/s for the middle seed.
      geo.attributes.aClass.setX(0,1); geo.attributes.aClass.needsUpdate=true;
      const phaseSamples=[];
      for(const t of [60,600,3600]){
        for(const z of [0,0.5,1]){
          for(const seed of [0,0.73]){
            geo.attributes.aSeed.setZ(0,z); geo.attributes.aSeed.setW(0,seed);
            geo.attributes.aSeed.needsUpdate=true;
            w.setTime(t); await frame(); const phaseA=read(scene,1), liftA=pixel[2];
            w.setTime(t+0.05); await frame(); const phaseB=read(scene,1), liftB=pixel[2];
            phaseSamples.push({t,z,seed,rate:(phaseB-phaseA)/0.05,liftA,liftB});
          }
        }
      }
      geo.attributes.aSeed.setZ(0,0.5); geo.attributes.aSeed.setW(0,0);
      geo.attributes.aSeed.needsUpdate=true;
      w.setTime(600); await frame(); const phaseBefore=read(scene,1);
      slider.value='12'; slider.dispatchEvent(new Event('input')); await frame();
      const phaseAfter=read(scene,1);
      slider.value=String(w.cfg.wind.speed); slider.dispatchEvent(new Event('input')); await frame();
      const tex=w.dunes.contactTexture([{x:2,z:44,r:8,strength:0.8}],512);
      const bounds=tex.userData.bounds;
      const sampleMat=new T.ShaderMaterial({ uniforms:{t:{value:tex},b:{value:bounds},xz:{value:new T.Vector2()}},
        vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:'uniform sampler2D t; uniform vec4 b; uniform vec2 xz; void main(){float c=texture2D(t,(xz-b.xy)/b.zw).r;gl_FragColor=vec4(c,c,c,1.);}',
        depthTest:false,depthWrite:false,toneMapped:false});
      const quad=new T.Mesh(new T.PlaneGeometry(2,2),sampleMat), contactScene=new T.Scene(); quad.frustumCulled=false;contactScene.add(quad);
      function at(x,z){sampleMat.uniforms.xz.value.set(x,z);return read(contactScene);}
      const contact={actual:at(2,44),mirror:at(2,-144),flipY:tex.flipY};
      // Actual full-scene texture displayed with Z increasing top to bottom.
      const mapScene=new T.Scene(), mapMat=new T.ShaderMaterial({
        uniforms:{t:w.shared.uContact},vertexShader:'varying vec2 p; void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:'varying vec2 p; uniform sampler2D t; void main(){float c=texture2D(t,vec2(p.x,1.-p.y)).r;gl_FragColor=vec4(c,c,c,1.);}',toneMapped:false,depthTest:false});
      mapScene.add(new T.Mesh(new T.PlaneGeometry(2,2),mapMat));
      const mapTarget=new T.WebGLRenderTarget(540,720,{depthBuffer:false}), bytes=new Uint8Array(540*720*4);
      R.setRenderTarget(mapTarget);R.render(mapScene,cam);R.readRenderTargetPixels(mapTarget,0,0,540,720,bytes);R.setRenderTarget(null);
      const cv=document.createElement('canvas');cv.width=540;cv.height=720;const ctx=cv.getContext('2d'),im=ctx.createImageData(540,720);
      for(let y=0;y<720;y++) im.data.set(bytes.subarray((719-y)*540*4,(720-y)*540*4),y*540*4);
      ctx.putImageData(im,0,0);
      const mapPNG=cv.toDataURL('image/png');
      mapTarget.dispose();mapMat.dispose();mapScene.children[0].geometry.dispose();
      target.dispose();geo.dispose();material.dispose();quad.geometry.dispose();sampleMat.dispose();tex.dispose();
      w.setTime(120);await frame();
      return {velocity,pausedSliderJump:b-a,phaseSamples,pausedPhaseJump:phaseAfter-phaseBefore,contact,mapPNG};
    });
    writeFileSync(resolve(out,version+'-contact-map.png'),Buffer.from(result.mapPNG.split(',')[1],'base64')); delete result.mapPNG;
    await page.screenshot({path:resolve(out,version+'-scene-120s.png')});
    await page.evaluate(async()=>{window.__wind.setTime(600); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    await page.screenshot({path:resolve(out,version+'-scene-600s.png')});
    report[version]={...result,errors};
    writeFileSync(resolve(out,'results.json'),JSON.stringify(report,null,2));
    await page.close();
  }
  assert.ok(report.before.velocity.some(x=>x.v<0), 'baseline must reproduce reverse motion');
  for(const {v,cls} of report.after.velocity){
    const k=[0.05,0.32,0.85][cls];
    assert.ok(v>=8*k*0.7-0.02 && v<=8*k*1.3+0.02, 'GPU velocity outside bounds: '+v);
  }
  assert.ok(Math.abs(report.after.pausedSliderJump)<0.001);
  const referenceRate=z=>1/(2*Math.sqrt(2*(0.02+0.28*z)/9.81)*2.2);
  assert.ok(report.before.phaseSamples.some(s=>s.t===600 && s.z===0.5 && s.seed===0 && Math.abs(s.rate)>10*referenceRate(s.z)), 'baseline must reproduce age-dependent saltation flicker');
  assert.ok(report.after.phaseSamples.length===18);
  for(const s of report.after.phaseSamples){
    const expected=referenceRate(s.z);
    assert.ok(s.rate>0 && Math.abs(s.rate-expected)<0.06, 'GPU hop rate outside fixed-period tolerance: '+JSON.stringify(s));
    const maxHeight=(0.02+0.28*s.z)*1.6;
    for(const h of [s.liftA,s.liftB]) assert.ok(h>=-1e-6 && h<=maxHeight+1e-6, 'GPU lift outside amplitude bounds: '+h);
  }
  assert.ok(Math.abs(report.after.pausedPhaseJump)<0.001,'paused wind slider must not rewrite the hop phase');
  assert.ok(report.before.contact.actual>0.95 && report.before.contact.mirror<0.3);
  assert.ok(report.after.contact.actual<0.3 && report.after.contact.mirror>0.95);
  for(const r of Object.values(report)) assert.deepEqual(r.errors,[]);
} finally { await browser.close(); }
console.log(JSON.stringify(report,null,2));
