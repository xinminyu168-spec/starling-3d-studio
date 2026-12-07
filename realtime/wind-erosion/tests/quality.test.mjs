import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, initialTier, renderPixelRatio, Watchdog } from '../js/quality.js';
test('touch default is mid, desktop high; explicit override wins',()=>{
  assert.equal(initialTier('',true),'mid');
  assert.equal(initialTier('',false),'high');
  assert.equal(initialTier('?q=high',true),'high');
  assert.equal(initialTier('?q=low',false),'low');
  assert.equal(initialTier('?q=toString',true),'mid');
});
test('pixel budget never exceeds device or tier ceiling',()=>{
  for(const tier of Object.values(TIERS)) for(const [w,h,d] of [[390,844,3],[844,390,3],[2560,1600,2],[1920,1080,1],[200,300,0.75]]){
    const r=renderPixelRatio(w,h,d,tier);
    assert.ok(r<=d && r<=tier.dpr);
    assert.ok(w*h*r*r<=tier.maxPixels+1e-6);
  }
});
test('low drops post and distance budgets; high retains original asset coverage',()=>{
  assert.equal(TIERS.low.post,false);assert.equal(TIERS.high.post,true);
  for(const k of ['maxPixels','pillarLOD','smallRange','mediumRange','debrisLOD','dustJitter']){
    assert.ok(TIERS.high[k]>TIERS.mid[k] && TIERS.mid[k]>TIERS.low[k],k);
  }
  assert.equal(TIERS.high.pillarLOD,1);
  assert.equal(TIERS.high.smallRange,30);assert.equal(TIERS.high.mediumRange,95);
});
test('watchdog uses real slow-frame interval, discards visibility gap without re-enabling manual mode',()=>{
  let drops=0;const w=new Watchdog(()=>drops++);
  for(let i=0;i<9;i++)w.tick(1);
  assert.equal(w.fps,1);assert.equal(drops,1);
  w.enabled=false;w.resetWindow();assert.equal(w.fps,0);assert.equal(w.t,0);
  for(let i=0;i<12;i++)w.tick(1);
  assert.equal(drops,1);assert.equal(w.enabled,false);
});
