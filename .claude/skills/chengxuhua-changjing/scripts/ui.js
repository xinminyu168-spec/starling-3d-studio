const { chromium } = require('playwright');
// 交互测试模板：复制后按项目改按钮 id 和断言。环境变量同 shot.js。
const PKG = (process.env.THREE_PKG || '').replace(/\/?$/, '/');
const BASE = process.env.BASE || 'http://127.0.0.1:8766/index.html';
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await p.route(/cdn\.jsdelivr\.net\/npm\/three@0\.160\.0\/(.*)/, r => r.fulfill({ path: PKG + r.request().url().split('three@0.160.0/')[1], contentType: 'application/javascript' }));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  const errs = []; p.on('console', m => { if (m.type()==='error') errs.push(m.text().slice(0,300)); }); p.on('pageerror', e => errs.push(String(e)));
  await p.goto(BASE + '?wd=0&q=mid');
  await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 150000 });
  const log = [];
  await p.tap('#btn-set'); log.push('set open:' + await p.getAttribute('#btn-set','aria-expanded'));
  for (const t of ['low','high','mid']) { await p.tap(`#seg-tier button[data-t="${t}"]`); await p.waitForTimeout(600); log.push('tier:' + await p.evaluate(() => __spore.tier)); }
  await p.tap('#seg-speed button[data-s="5"]'); log.push('speed5:' + await p.getAttribute('#seg-speed button[data-s="5"]','aria-pressed'));
  await p.tap('#tog-dof'); log.push('dof:' + await p.evaluate(() => __spore.post.p.dofOn));
  await p.tap('#tog-sound'); log.push('sound:' + await p.getAttribute('#tog-sound','aria-pressed'));
  await p.tap('#tog-sound');
  await p.tap('#btn-light'); log.push('light open:' + await p.getAttribute('#btn-light','aria-expanded') + ' set closed:' + await p.getAttribute('#btn-set','aria-expanded'));
  await p.fill('#tod', '1'); await p.dispatchEvent('#tod', 'input'); await p.waitForTimeout(800);
  log.push('tod:' + await p.textContent('#tod-name') + ' night=' + await p.evaluate(() => __spore.shared.uNight.value));
  await p.fill('#tod', '0'); await p.dispatchEvent('#tod', 'input');
  await p.tap('#btn-light');
  await p.tap('#btn-pause'); log.push('pause:' + await p.getAttribute('#btn-pause','aria-pressed')); await p.tap('#btn-pause');
  await p.tap('#btn-grow'); log.push('toast:' + await p.textContent('#toast'));
  await p.tap('#btn-view'); await p.waitForTimeout(300); log.push('view:' + await p.textContent('#view-name'));
  await p.tap('#btn-reset'); await p.waitForTimeout(2500);
  // tap on the hero cluster: project its first mushroom to screen
  await p.evaluate(() => __spore.regrow(500));
  const pt = await p.evaluate(() => { const w = __spore, f = w.fungi.find(f => f.colony === 'hero'); const v = w.bank[f.species].tip.clone().applyMatrix4(f.matrix).project(w.camera); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight }; });
  await p.touchscreen.tap(pt.x, pt.y); await p.waitForTimeout(400);
  log.push('card:' + (await p.isHidden('#card') ? 'hidden' : await p.textContent('#card')));
  await p.screenshot({ path: 'ui-card.png' });
  await p.evaluate(() => { const w = __spore; w.camera.position.set(-0.5, -1, 0.8); });
  await p.waitForTimeout(600);
  log.push('collide:' + await p.evaluate(() => { const w = __spore, c = w.camera.position; return (c.y - w.terrain.height(c.x, c.z)).toFixed(3); }));
  console.log(JSON.stringify({ log, errs }, null, 1));
  await b.close();
})();
