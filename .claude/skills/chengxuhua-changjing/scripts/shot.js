// 批量截图：node shot.js '<JSON 数组>'
// 每项：{q 网址参数, out 输出文件, w, h, dpr, touch, pre 截图前执行的 JS, wait 毫秒, eval 截图后执行并输出的 JS}
// 环境变量：THREE_PKG = 本地 three@0.160.0 包目录（jsDelivr 请求路由到这里）；BASE = 页面地址（默认 http://127.0.0.1:8766/index.html）
// 页面约定：首帧画完后 document.body.dataset.ready = "1"；出错时显示 #err。
const { chromium } = require('playwright');
const PKG = (process.env.THREE_PKG || '').replace(/\/?$/, '/');
const BASE = process.env.BASE || 'http://127.0.0.1:8766/index.html';
if (!process.env.THREE_PKG) { console.error('请设置 THREE_PKG 为本地 three@0.160.0 包目录'); process.exit(1); }
(async () => {
  const shots = JSON.parse(process.argv[2]);
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  for (const s of shots) {
    const ctx = await b.newContext({ viewport: { width: s.w || 1280, height: s.h || 720 }, deviceScaleFactor: s.dpr || 1, hasTouch: !!s.touch, isMobile: !!s.touch });
    const p = await ctx.newPage();
    await p.route(/cdn\.jsdelivr\.net\/npm\/three@0\.160\.0\/(.*)/, (route) => {
      const rel = route.request().url().split('three@0.160.0/')[1];
      route.fulfill({ path: PKG + rel, contentType: 'application/javascript' });
    });
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
    const errs = [];
    p.on('console', m => { if (m.type()==='error' || m.type()==='warning') errs.push(m.type()+': '+m.text().slice(0,600)); });
    p.on('pageerror', e => errs.push('pageerror: '+String(e)));
    const t0 = Date.now();
    await p.goto(BASE + (s.q || ''));
    try { await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 }); } catch (e) { errs.push('not ready: ' + e.message.slice(0,100)); }
    const tReady = Date.now() - t0;
    if (s.pre) { await p.evaluate(s.pre); }
    await p.waitForTimeout(s.wait || 2500);
    let ev = null;
    if (s.eval) { try { ev = await p.evaluate(s.eval); } catch (e) { ev = 'eval error ' + e.message; } }
    await p.screenshot({ path: s.out });
    const err = await p.evaluate(() => { const e = document.querySelector('#err'); return e && !e.hidden ? e.textContent : null; });
    console.log(JSON.stringify({ out: s.out, readyMs: tReady, overlayErr: err, ev, errs: errs.slice(0, 8) }));
    await ctx.close();
  }
  await b.close();
})();
