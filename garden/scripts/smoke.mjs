// 端到端冒烟测试：真实浏览器里驱动每个画笔，检查结果与控制台错误，并截图。
// 用法：npm run build && npm run smoke            （自动启动 vite preview）
//      SMOKE_URL=http://localhost:5173/ npm run smoke   （测试已运行的开发服务器）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OUT = resolve(process.env.SMOKE_OUT || 'smoke-out');
mkdirSync(OUT, { recursive: true });

let server = null;
let base = process.env.SMOKE_URL;
if (!base) {
  // SMOKE_DIST=dist-web 测试网页版构建（three.js 走 CDN）
  const outDir = process.env.SMOKE_DIST || 'dist';
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort', '--outDir', outDir], { stdio: 'ignore' });
  base = 'http://localhost:4173/';
  await new Promise((r) => setTimeout(r, 2500));
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

// SMOKE_CDN_MAP=1：测试环境无法访问 CDN 时，把 jsdelivr 上同版本的 three.js 映射到本地 node_modules
if (process.env.SMOKE_CDN_MAP) {
  const { readFile } = await import('node:fs/promises');
  const THREE_DIR = resolve('node_modules/three');
  const version = JSON.parse(await readFile(resolve(THREE_DIR, 'package.json'), 'utf8')).version;
  await page.route('https://cdn.jsdelivr.net/npm/three@*/**', async (route) => {
    const url = new URL(route.request().url());
    const m = url.pathname.match(/^\/npm\/three@([^/]+)\/(.+)$/);
    if (!m || m[1] !== version) return route.fulfill({ status: 404, body: `version mismatch: page wants ${m?.[1]}, local ${version}` });
    try {
      const body = await readFile(resolve(THREE_DIR, m[2]));
      await route.fulfill({ status: 200, body, headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' } });
    } catch { await route.fulfill({ status: 404, body: 'not found' }); }
  });
  await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ status: 200, body: '', headers: { 'content-type': 'text/css' } }));
}

try {
  await page.goto(`${base}?autosave=0&quality=low&lang=zh`);
  await page.waitForFunction(() => window.__garden && window.__garden.game.loading === 0, null, { timeout: 180000 });
  await page.waitForTimeout(1500);
  const stats = () => page.evaluate(() => window.__garden.game.stats());
  const s0 = await stats();
  check('世界加载（7x7 块）', s0.chunks >= 49, `chunks=${s0.chunks} props=${s0.props} grass=${s0.grass}`);
  check('起始花园有池塘与萤火虫', s0.ponds === 1 && s0.fireflies > 0);

  // 用真实鼠标画一圈石头
  await page.keyboard.press('5');
  const m = page.mouse;
  const cx = 330, cy = 330, r = 110;
  await m.move(cx + r, cy); await m.down();
  for (let i = 1; i <= 30; i++) { const a = (i / 28) * Math.PI * 2; await m.move(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.6); }
  await m.up();
  await page.waitForTimeout(300);
  const s1 = await stats();
  check('石头画笔：画一圈石头 → 自动生成池塘', s1.ponds === s0.ponds + 1 && s1.userProps > 10, `ponds ${s0.ponds}→${s1.ponds}, stones=${s1.userProps}`);

  // 其余画笔通过工具 API 驱动（与指针事件同一路径，只是跳过像素→地面的射线）
  const stroke = (tool, pts) => page.evaluate(([tool, pts]) => {
    const { game, ui } = window.__garden;
    const T = [...document.querySelectorAll('.tool')].find((b) => b.dataset.tool === tool);
    T.click();
    const t = ui.active;
    const P = (p) => ({ x: p[0], y: game.world.heightAt(p[0], p[1]), z: p[1], clone() { return { ...this }; }, distanceTo(o) { return Math.hypot(this.x - o.x, this.z - o.z); } });
    game.beginEdit(tool);
    t.begin(game, P(pts[0]));
    for (const p of pts.slice(1)) t.move(game, P(p));
    t.end?.(game);
    game.endEdit();
  }, [tool, pts]);
  const line = (x0, z0, x1, z1, n = 12) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n]);

  const pond = await page.evaluate(() => { const p = window.__garden.game.world.ponds.at(-1); const b = p.activeBounds(); return { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2, w: b.maxX - b.minX }; });
  await stroke('water', line(pond.x, pond.z, pond.x + pond.w * 0.9, pond.z, 10));
  const s2 = await stats();
  check('水画笔：拓宽水面', s2.pondArea > s1.pondArea + 3 && s2.ponds === s1.ponds, `area ${s1.pondArea.toFixed(1)}→${s2.pondArea.toFixed(1)}`);

  await stroke('grass', line(-20, 10, -10, 18));
  const s3 = await stats();
  check('草地画笔：修改绘制层', s3.editedChunks >= s2.editedChunks && s3.undo);

  await stroke('flower', line(-16, -16, -8, -16));
  const s4 = await stats();
  check('花朵画笔：撒出花簇', s4.userProps > s3.userProps + 5, `+${s4.userProps - s3.userProps}`);

  await stroke('tree', [[-22, -20]]);
  await stroke('bush', line(-26, 0, -20, 0, 6));
  const s5 = await stats();
  check('树木 / 灌木画笔', s5.userProps >= s4.userProps + 2, `+${s5.userProps - s4.userProps}`);

  await stroke('path', line(20, -20, 30, -10));
  await stroke('light', line(-5, 15, 5, 15, 6));
  const s6 = await stats();
  check('光画笔：放置萤火虫', s6.fireflies > s5.fireflies, `${s5.fireflies}→${s6.fireflies}`);

  await stroke('eraser', [[-12, -16], [-11, -16]]);
  const s7 = await stats();
  check('橡皮：擦掉花', s7.userProps < s6.userProps, `${s6.userProps}→${s7.userProps}`);

  await page.keyboard.press('Control+z');
  const s8 = await stats();
  check('撤销：恢复被擦掉的花', s8.userProps === s6.userProps, `${s7.userProps}→${s8.userProps}`);

  await page.screenshot({ path: `${OUT}/night.png` });
  await page.keyboard.press('d');
  await page.waitForTimeout(2500);
  const s9 = await stats();
  check('日夜切换', s9.night === 0);
  await page.screenshot({ path: `${OUT}/day.png` });
  await page.keyboard.press('d');

  // 存档往返
  const rt = await page.evaluate(async () => {
    const g = window.__garden;
    const before = g.game.stats();
    const data = JSON.parse(JSON.stringify(await g.serialize()));
    await g.applySave(data);
    const after = g.game.stats();
    return { before, after, bytes: JSON.stringify(data).length };
  });
  check('存档往返一致', rt.after.userProps === rt.before.userProps && rt.after.ponds === rt.before.ponds && Math.abs(rt.after.pondArea - rt.before.pondArea) < 1 && rt.after.fireflies === rt.before.fireflies,
    `props=${rt.after.userProps} ponds=${rt.after.ponds} fireflies=${rt.after.fireflies} size=${(rt.bytes / 1024).toFixed(1)}KB`);

  // 开放世界：走远后新块加载、旧块卸载
  await page.evaluate(() => window.__garden.game.rig.setFocus(400, -350, true));
  await page.waitForFunction(() => window.__garden.game.loading === 0, null, { timeout: 120000 });
  const far = await page.evaluate(() => {
    const g = window.__garden.game;
    return { chunks: g.terrain.chunks.size, hasFar: g.terrain.chunks.has('8,-8'), hasOrigin: g.terrain.chunks.has('0,0') };
  });
  check('开放世界流式加载', far.hasFar && !far.hasOrigin && far.chunks <= 81, JSON.stringify(far));
  await page.screenshot({ path: `${OUT}/far.png` });

  // 嵌入协议
  const bridge = await page.evaluate(() => new Promise((res) => {
    const seen = [];
    window.addEventListener('kongjing-garden', (e) => { seen.push(e.detail.type); if (e.detail.type === 'saved') res({ seen, ok: e.detail.payload.format === 'kongjing-garden', id: e.detail.id }); });
    window.KongjingGarden.receive({ ns: 'kongjing-garden', v: 1, type: 'bogus' });
    window.KongjingGarden.receive({ ns: 'kongjing-garden', v: 1, type: 'save', id: 'q1' });
  }));
  check('嵌入桥：save 命令回传存档，非法命令报错', bridge.ok && bridge.id === 'q1' && bridge.seen.includes('error'), JSON.stringify(bridge.seen));

  check('无页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('冒烟测试执行', false, String(e && e.stack || e));
} finally {
  await browser.close();
  server?.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed. Screenshots: ${OUT}`);
process.exit(failed.length ? 1 : 0);
