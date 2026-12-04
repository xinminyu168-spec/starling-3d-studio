import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gustFactor, windTravel, WindTravel } from '../js/wind-travel.mjs';
const { wind: cfg } = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const { speed, gust: amp, gustPeriod: period } = cfg;
const near = (a,b,eps=1e-8) => assert.ok(Math.abs(a-b)<eps, a+' != '+b);
test('integral derivative matches instantaneous wind; old displacement reverses', () => {
  const dt = 0.0001;
  for (const t of [0, 1, 9, 60, 120, 3600, 86400]) {
    const actual = windTravel(t,t+dt,speed,period,amp)/dt;
    near(actual, speed*gustFactor(t,period,amp), 0.002);
    assert.ok(actual > 0);
  }
  const old = t => t*speed*gustFactor(t,period,amp)*0.85;
  for (const t of [60,120]) assert.ok(old(t+dt)<old(t));
});
test('all three grain classes and initial phases stay downwind and bounded', () => {
  for (const k of [0.025,0.05,0.075,0.32,0.85]) {
    for (const seed of [0,0.37,1]) {
      const offset=50*speed*gustFactor(0,period,amp)*seed;
      for (let t=0;t<3600;t+=0.37) {
        const dt=0.05, a=(windTravel(0,t,speed,period,amp)+offset)*k;
        const b=(windTravel(0,t+dt,speed,period,amp)+offset)*k;
        const v=(b-a)/dt;
        assert.ok(v>=k*speed*(1-amp)-1e-7 && v<=k*speed*(1+amp)+1e-7);
      }
    }
  }
});
test('30/60/120 FPS and variable frame intervals agree with exact travel', () => {
  for (const fps of [30,60,120]) {
    const s = new WindTravel(period,amp,speed);
    for(let i=1;i<=120*fps;i++) s.advanceTo(i/fps,speed);
    near(s.distance,windTravel(0,120,speed,period,amp),1e-7);
  }
  const s = new WindTravel(period,amp,speed);
  for(const t of [0.016,0.042,0.092,0.11,3.7,60,120]) s.advanceTo(t,speed);
  near(s.distance,windTravel(0,120,speed,period,amp),1e-7);
});
test('pause and speed slider do not rewrite displacement; debug seek deterministic', () => {
  const s = new WindTravel(period,amp,speed,60);
  const a=s.distance;
  near(s.advanceTo(60,12),a);
  near(s.advanceTo(60,4),a);
  near(s.advanceTo(61,4),a+windTravel(60,61,4,period,amp));
  near(s.advanceTo(62,12),a+windTravel(60,61,4,period,amp)+windTravel(61,62,12,period,amp));
  near(s.seek(120,speed),windTravel(0,120,speed,period,amp));
  near(s.seek(0,speed),0);
});
