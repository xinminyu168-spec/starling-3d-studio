// Real WebGL mobile-viewport comparison. Software-renderer timings are diagnostic, not Android FPS.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const require=createRequire(import.meta.url),threeRoot=resolve(dirname(require.resolve('three')),'..');
const base=process.argv[2]||'http://127.0.0.1:8765',out=resolve(process.argv[3]||'mobile-results');
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const report={engine:'Chromium/SwiftShader; not Android hardware',versions:{}};
try{
  for(const version of ['before','after']){
    const page=await browser.newPage({viewport:{width:390,height:844},screen:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.route('**/favicon.ico',r=>r.fulfill({status:204,body:''}));
    await page.route('https://fonts.googleapis.com/**',r=>r.fulfill({status:200,contentType:'text/css',body:''}));
    await page.route('https://cdn.jsdelivr.net/npm/three@0.160.0/**',r=>r.fulfill({body:readFileSync(resolve(threeRoot,r.request().url().split('three@0.160.0/')[1])),contentType:'text/javascript',headers:{'access-control-allow-origin':'*'}}));
    const q=version==='before'?'&q=mid':'';
    await page.goto(base+'/'+version+'/realtime/wind-erosion/?wd=0&pause&t=60'+q);
    await page.waitForFunction(()=>document.body.dataset.ready==='1'||!document.querySelector('#err').hidden,{},{timeout:180000});
    assert.equal(await page.locator('#err').evaluate(e=>e.hidden),true,await page.locator('#err-msg').textContent());
    const initialTier=await page.evaluate(()=>window.__wind.tier);
    if(version==='after')assert.equal(initialTier,'mid','touch default must be mid');
    const data={initialTier,errors,views:{}};
    async function capture(key,tier,shot=true){
      const m=await page.evaluate(async tier=>{
        const w=window.__wind,R=w.renderer;
        w.setTier(tier);w.setTime(60);
        const frame=()=>new Promise(r=>requestAnimationFrame(r));
        await frame();await frame();
        // Force GPU completion before timing each sample, only diagnostic on SwiftShader.
        const times=[];
        for(let i=0;i<5;i++){
          const a=performance.now();await frame();R.getContext().finish();times.push(performance.now()-a);
        }
        times.sort((a,b)=>a-b);
        const s=w.stats(),quality=w.qualityStats?.()??null;
        const drawing={width:R.domElement.width,height:R.domElement.height,dpr:R.getPixelRatio(),post:!!w.composer};
        const main=w.mainPass();
        return {tier,stats:s,quality,drawing,main,softwareFrameMs:{median:times[2],p95:times[4],samples:times}};
      },tier);
      assert.equal(await page.locator('#err').evaluate(e=>e.hidden),true,await page.locator('#err-msg').textContent());
      data.views[key]=m;
      if(shot)await page.screenshot({path:resolve(out,version+'-'+key+'.png'),scale:'css',timeout:120000});
      report.versions[version]=data;writeFileSync(resolve(out,'mobile-results.json'),JSON.stringify(report,null,2));
      return m;
    }
    const mid=await capture('portrait-mid','mid');
    const low=await capture('portrait-low','low');
    if(version==='after'){
      assert.ok(mid.drawing.post&&!low.drawing.post);
      assert.equal(low.quality.shadowProxy,false);
      assert.equal(low.quality.farDebrisShadows,false);
      assert.ok(low.quality.nearPillars<=mid.quality.nearPillars);
      assert.ok(low.quality.smallDebris<=mid.quality.smallDebris);
      for(const v of [mid,low])assert.equal(v.quality.nearPillars+v.quality.farPillars,v.stats.pillars);
    }
    await page.setViewportSize({width:844,height:390});
    const landscape=await capture('landscape-low','low');
    if(version==='after'){
      const high=await capture('landscape-high','high');
      const restored=await capture('landscape-mid','mid');
      const again=await capture('landscape-low-return','low');
      assert.ok(high.drawing.post&&restored.drawing.post&&!again.drawing.post);
      assert.equal(high.quality.nearPillars+high.quality.farPillars,high.stats.pillars);
      assert.deepEqual(again.quality,landscape.quality,'repeated tier transition must restore same budget');
      for(const v of [mid,low,landscape,high,restored,again]){
        const cap={high:2304000,mid:1440000,low:810000}[v.tier];
        assert.ok(v.drawing.width*v.drawing.height<=cap+2);
      }
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
  const a=report.versions.after.views,b=report.versions.before.views;
  for(const key of ['portrait-low','landscape-low']){
    assert.ok(a[key].main.triangles<=b[key].main.triangles,'lower LOD must not increase geometry');
    assert.ok(a[key].stats.triangles<b[key].stats.triangles,'low tier total triangles should fall');
    assert.ok(a[key].stats.calls<b[key].stats.calls,'low tier total draw calls should fall');
    assert.deepEqual(['pillars','buttes','debris','cells'].map(k=>a[key].stats[k]),['pillars','buttes','debris','cells'].map(k=>b[key].stats[k]));
  }
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
